package model

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// A team pays for what its members do in Ebox, and for its service accounts,
// from one shared balance. Each member may also have a monthly limit. The
// billing source recorded on a request is "workspace:<id>", so an async task
// settles against the same team even if the member leaves meanwhile.

const workspaceBillingSourcePrefix = "workspace:"

var (
	ErrWorkspaceQuotaInsufficient = errors.New("team balance insufficient")
	ErrWorkspaceMemberLimit       = errors.New("your monthly limit in this team is used up")
	ErrWorkspaceBillingMember     = errors.New("not a member of this team")
)

func WorkspaceBillingSource(workspaceId int) string {
	return workspaceBillingSourcePrefix + strconv.Itoa(workspaceId)
}

// ParseWorkspaceBillingSource returns the team a billing source charges, or 0.
func ParseWorkspaceBillingSource(source string) int {
	if !strings.HasPrefix(source, workspaceBillingSourcePrefix) {
		return 0
	}
	id, err := strconv.Atoi(strings.TrimPrefix(source, workspaceBillingSourcePrefix))
	if err != nil || id <= 0 {
		return 0
	}
	return id
}

// WorkspaceUsage totals one member's net charges to the team per day and model.
type WorkspaceUsage struct {
	Id          int    `json:"-"`
	WorkspaceId int    `json:"workspace_id" gorm:"not null;uniqueIndex:idx_workspace_usage_key,priority:1"`
	Day         string `json:"day" gorm:"type:varchar(10);not null;uniqueIndex:idx_workspace_usage_key,priority:2"`
	UserId      int    `json:"user_id" gorm:"not null;uniqueIndex:idx_workspace_usage_key,priority:3"`
	ModelName   string `json:"model_name" gorm:"type:varchar(128);not null;uniqueIndex:idx_workspace_usage_key,priority:4"`
	Quota       int64  `json:"quota" gorm:"not null"`
	Requests    int64  `json:"requests" gorm:"not null"`
}

func currentMonthKey(now time.Time) string {
	return now.UTC().Format("2006-01")
}

// monthUsed is what the member spent from the team this month.
func (m *WorkspaceMember) monthUsed(now time.Time) int64 {
	if m.MonthKey != currentMonthKey(now) {
		return 0
	}
	return m.MonthUsed
}

// Read the indexed daily ledger rather than summing current members: former
// members and usage before a budget was first set still count.
func (workspace *Workspace) availableBalance(tx *gorm.DB, now time.Time) (int64, error) {
	if !workspace.activeAt(now) {
		return 0, ErrWorkspaceDisabled
	}
	if workspace.Quota <= 0 {
		return 0, ErrWorkspaceQuotaInsufficient
	}
	if workspace.MonthlyBudget == 0 {
		return workspace.Quota, nil
	}
	// MySQL's repeatable-read journal transaction can have an older snapshot
	// than the locked team. A locking read sees the latest committed spend.
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) && tx != DB {
		tx = lockForUpdate(tx)
	}
	var used int64
	err := tx.Model(&WorkspaceUsage{}).Select("COALESCE(SUM(quota), 0)").
		Where("workspace_id = ? AND day BETWEEN ? AND ?", workspace.Id, currentMonthKey(now)+"-01", now.UTC().Format(time.DateOnly)).Scan(&used).Error
	if err != nil {
		return 0, err
	}
	if used >= workspace.MonthlyBudget {
		return 0, fmt.Errorf("monthly budget exhausted: %w", ErrWorkspaceQuotaInsufficient)
	}
	return min(workspace.Quota, workspace.MonthlyBudget-max(used, 0)), nil
}

// WorkspaceAvailableQuota applies both team and individual monthly caps.
func WorkspaceAvailableQuota(workspaceId int, userId int) (int64, error) {
	var workspace Workspace
	if err := DB.Where("id = ?", workspaceId).First(&workspace).Error; err != nil {
		return 0, err
	}
	var member WorkspaceMember
	if err := DB.Where("workspace_id = ? AND user_id = ?", workspaceId, userId).Limit(1).Find(&member).Error; err != nil {
		return 0, err
	}
	if member.Id == 0 {
		return 0, ErrWorkspaceBillingMember
	}
	now := time.Now()
	available, err := workspace.availableBalance(DB, now)
	if err != nil {
		return 0, err
	}
	if member.MonthlyLimit > 0 {
		left := member.MonthlyLimit - member.monthUsed(now)
		if left <= 0 {
			return 0, ErrWorkspaceMemberLimit
		}
		available = min(available, left)
	}
	return available, nil
}

// ReserveWorkspaceQuota takes amount from the team for userId's request. Like
// the wallet, a request that costs more than the team or the member's monthly
// limit has left is refused.
func ReserveWorkspaceQuota(workspaceId int, userId int, modelName string, amount int) error {
	if amount < 0 {
		return errors.New("negative workspace reservation")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		return reserveWorkspaceQuotaTx(tx, workspaceId, userId, modelName, int64(amount), true)
	})
}

func IncreaseWorkspaceReservation(workspaceId, userId int, modelName string, delta int) error {
	if delta <= 0 {
		return errors.New("invalid workspace reservation increase")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		return reserveWorkspaceQuotaTx(tx, workspaceId, userId, modelName, int64(delta), false)
	})
}

// eboxSmallModels run Ebox's background work (titles, translations, filing),
// which no member picks, so a team's model allowlist does not apply to them.
// Keep in step with the defaults in ebox/server/src/small-model.ts.
var eboxSmallModels = []string{"glm-5.3-flash", "deepseek-v4.1-flash"}

func reserveWorkspaceQuotaTx(tx *gorm.DB, workspaceId int, userId int, modelName string, amount int64, initial bool) error {
	workspace, member, err := lockWorkspaceBilling(tx, workspaceId, userId)
	if err != nil {
		return err
	}
	now := time.Now()
	available, err := workspace.availableBalance(tx, now)
	if err != nil {
		return err
	}
	if len(workspace.AllowedModels) > 0 && !slices.Contains(workspace.AllowedModels, modelName) && !slices.Contains(eboxSmallModels, modelName) {
		return fmt.Errorf("model not allowed by team policy: %w", ErrWorkspaceDisabled)
	}
	if available < amount {
		return fmt.Errorf("%w, need=%d", ErrWorkspaceQuotaInsufficient, amount)
	}
	if member.MonthlyLimit > 0 {
		left := member.MonthlyLimit - member.monthUsed(now)
		if left <= 0 || left < amount {
			return ErrWorkspaceMemberLimit
		}
	}
	return applyWorkspaceCharge(tx, workspace, member, modelName, amount, initial, now)
}

// AdjustWorkspaceQuota applies a settlement or refund. A positive delta may
// overdraw the team and the member's limit, as a wallet settlement may: the
// work already ran.
func AdjustWorkspaceQuota(workspaceId int, userId int, modelName string, delta int) error {
	if delta == 0 {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		return adjustWorkspaceQuotaTx(tx, workspaceId, userId, modelName, int64(delta))
	})
}

// Settlements and refunds belong to the original team even after a member leaves.
func adjustWorkspaceQuotaTx(tx *gorm.DB, workspaceId int, userId int, modelName string, delta int64) error {
	var workspace Workspace
	if err := lockForUpdate(tx).Where("id = ?", workspaceId).First(&workspace).Error; err != nil {
		return err
	}
	var member WorkspaceMember
	if err := lockForUpdate(tx).Where("workspace_id = ? AND user_id = ?", workspaceId, userId).Limit(1).Find(&member).Error; err != nil {
		return err
	}
	return applyWorkspaceCharge(tx, &workspace, &member, modelName, delta, false, time.Now())
}

func lockWorkspaceBilling(tx *gorm.DB, workspaceId int, userId int) (*Workspace, *WorkspaceMember, error) {
	var workspace Workspace
	if err := lockForUpdate(tx).Where("id = ?", workspaceId).First(&workspace).Error; err != nil {
		return nil, nil, err
	}
	var member WorkspaceMember
	if err := lockForUpdate(tx).Where("workspace_id = ? AND user_id = ?", workspaceId, userId).Limit(1).Find(&member).Error; err != nil {
		return nil, nil, err
	}
	if member.Id == 0 {
		return nil, nil, ErrWorkspaceBillingMember
	}
	return &workspace, &member, nil
}

// applyWorkspaceCharge moves delta from the team's balance to its spend, the
// member's month, and the usage table. member.Id is 0 for a member who left.
func applyWorkspaceCharge(tx *gorm.DB, workspace *Workspace, member *WorkspaceMember, modelName string, delta int64, isRequest bool, now time.Time) error {
	if err := tx.Model(&Workspace{}).Where("id = ?", workspace.Id).Updates(map[string]any{
		"quota":      gorm.Expr("quota - ?", delta),
		"used_quota": gorm.Expr("used_quota + ?", delta),
	}).Error; err != nil {
		return err
	}
	if member.Id != 0 {
		used := max(member.monthUsed(now)+delta, 0)
		if err := tx.Model(&WorkspaceMember{}).Where("id = ?", member.Id).
			Updates(map[string]any{"month_used": used, "month_key": currentMonthKey(now)}).Error; err != nil {
			return err
		}
	}
	requests := int64(0)
	if isRequest {
		requests = 1
	}
	if len(modelName) > 128 {
		modelName = modelName[:128]
	}
	usage := WorkspaceUsage{
		WorkspaceId: workspace.Id, Day: now.UTC().Format("2006-01-02"), UserId: member.UserId,
		ModelName: modelName, Quota: delta, Requests: requests,
	}
	if member.Id == 0 {
		usage.UserId = 0
	}
	return tx.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "workspace_id"}, {Name: "day"}, {Name: "user_id"}, {Name: "model_name"}},
		DoUpdates: clause.Assignments(map[string]any{
			"quota":    gorm.Expr(workspaceUsageColumn("quota")+" + ?", delta),
			"requests": gorm.Expr(workspaceUsageColumn("requests")+" + ?", requests),
		}),
	}).Create(&usage).Error
}

// The upsert's update must name the existing row's column; PostgreSQL and
// SQLite need the table name there to tell it from the excluded row.
func workspaceUsageColumn(name string) string {
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		return name
	}
	return "workspace_usages." + name
}

// AddWorkspaceQuota is a platform admin's top-up (positive) or correction
// (negative) of a team's balance. The result must stay a valid wallet amount.
func AddWorkspaceQuota(platformAdminId int, workspaceId int, delta int64, note string, ip string) error {
	if delta == 0 {
		return errors.New("amount is zero")
	}
	if err := common.ValidateWalletQuota(int(abs64(delta))); err != nil {
		return err
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var workspace Workspace
		if err := lockForUpdate(tx).Where("id = ? AND status <> ?", workspaceId, WorkspaceStatusDeleted).First(&workspace).Error; err != nil {
			return err
		}
		next := workspace.Quota + delta
		if next > common.MaxWalletQuota || next < -common.MaxWalletQuota {
			return errors.New("team balance would be out of range")
		}
		if err := tx.Model(&workspace).Update("quota", next).Error; err != nil {
			return err
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: platformAdminId, Action: "billing.topup",
			TargetType: "workspace", TargetId: workspace.Id,
			Detail: fmt.Sprintf("%+d (%s)", delta, strings.TrimSpace(note)), Ip: ip,
		})
	})
}

func abs64(v int64) int64 {
	if v < 0 {
		return -v
	}
	return v
}

// SetWorkspaceMemberLimit sets a member's monthly limit in quota; 0 is none.
func SetWorkspaceMemberLimit(actorId int, targetUserId int, limit int64, ip string) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		workspace, _, err := lockAdminWorkspace(tx, actorId, true)
		if err != nil {
			return err
		}
		return setMemberLimit(tx, workspace, actorId, targetUserId, limit, ip)
	})
}

func setMemberLimit(tx *gorm.DB, workspace *Workspace, actorId, targetUserId int, limit int64, ip string) error {
	if limit < 0 || limit > common.MaxWalletQuota {
		return errors.New("invalid monthly limit")
	}
	target, err := findWorkspaceMember(tx, workspace.Id, targetUserId)
	if err != nil {
		return err
	}
	if err := tx.Model(target).Update("monthly_limit", limit).Error; err != nil {
		return err
	}
	return addWorkspaceAudit(tx, WorkspaceAuditEvent{
		WorkspaceId: workspace.Id, ActorUserId: actorId, Action: "member.limit",
		TargetType: "user", TargetId: targetUserId, Detail: strconv.FormatInt(limit, 10), Ip: ip,
	})
}

type WorkspaceUsageRow struct {
	Day       string `json:"day"`
	UserId    int    `json:"user_id"`
	Username  string `json:"username"`
	ModelName string `json:"model_name"`
	Quota     int64  `json:"quota"`
	Requests  int64  `json:"requests"`
}

// ListWorkspaceUsage returns the team's daily usage per member and model since `since` (YYYY-MM-DD).
func ListWorkspaceUsage(workspaceId int, since string) ([]WorkspaceUsageRow, error) {
	var rows []WorkspaceUsageRow
	err := DB.Table("workspace_usages").
		Select("workspace_usages.day, workspace_usages.user_id, "+serviceAccountLabel("users")+" AS username, workspace_usages.model_name, workspace_usages.quota, workspace_usages.requests").
		Joins("LEFT JOIN users ON users.id = workspace_usages.user_id").
		Where("workspace_usages.workspace_id = ? AND workspace_usages.day >= ?", workspaceId, since).
		Order("workspace_usages.day DESC, workspace_usages.quota DESC").
		Limit(5000).
		Scan(&rows).Error
	return rows, err
}
