package model

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"gorm.io/gorm"
)

// A workspace is one company on Ebox, BoxAI's enterprise edition. A user
// belongs to at most one workspace, so the workspace a request belongs to
// follows from who sent it and never from a client-supplied header.
type Workspace struct {
	Id   int    `json:"id"`
	Name string `json:"name" gorm:"type:varchar(64);not null"`
	// ShortName is the team's subdomain on you-box.com.
	ShortName string `json:"short_name" gorm:"type:varchar(32);not null;uniqueIndex"`
	Status    int    `json:"status" gorm:"type:int;not null"`
	// Quota is the shared balance; UsedQuota what the team has spent. Both
	// are 64-bit wallet amounts.
	Quota               int64    `json:"quota" gorm:"not null;default:0"`
	UsedQuota           int64    `json:"used_quota" gorm:"not null;default:0"`
	Plan                string   `json:"plan" gorm:"type:varchar(64);not null;default:''"`
	ExpiresAt           int64    `json:"expires_at" gorm:"not null;default:0"`
	MonthlyBudget       int64    `json:"monthly_budget" gorm:"not null;default:0"`
	LowBalanceThreshold int64    `json:"low_balance_threshold" gorm:"not null;default:0"`
	AllowedModels       []string `json:"allowed_models" gorm:"type:text;serializer:json"`
	CreatedBy           int      `json:"created_by" gorm:"index"`
	CreatedAt           int64    `json:"created_at" gorm:"bigint"`
	UpdatedAt           int64    `json:"updated_at" gorm:"bigint"`
}

type WorkspaceMember struct {
	Id          int    `json:"id"`
	WorkspaceId int    `json:"workspace_id" gorm:"not null;index"`
	UserId      int    `json:"user_id" gorm:"not null;uniqueIndex"`
	Role        string `json:"role" gorm:"type:varchar(16);not null"`
	// MonthlyLimit caps what the member may spend from the team per UTC
	// month; 0 means no limit. MonthUsed counts MonthKey's month.
	MonthlyLimit int64  `json:"monthly_limit" gorm:"not null;default:0"`
	MonthUsed    int64  `json:"month_used" gorm:"not null;default:0"`
	MonthKey     string `json:"month_key" gorm:"type:varchar(7);not null;default:''"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint"`
}

// WorkspaceInvite is a link or QR code that adds whoever opens it. Only the
// SHA-256 of its code is stored, so the database never holds a usable link.
type WorkspaceInvite struct {
	Id          int    `json:"id"`
	WorkspaceId int    `json:"workspace_id" gorm:"not null;index"`
	CodeHash    string `json:"-" gorm:"type:char(64);not null;uniqueIndex"`
	Role        string `json:"role" gorm:"type:varchar(16);not null"`
	MaxUses     int    `json:"max_uses" gorm:"type:int;not null"`
	Uses        int    `json:"uses" gorm:"type:int;not null"`
	ExpiresAt   int64  `json:"expires_at" gorm:"bigint;not null"`
	RevokedAt   int64  `json:"revoked_at" gorm:"bigint"`
	CreatedBy   int    `json:"created_by"`
	CreatedAt   int64  `json:"created_at" gorm:"bigint"`
}

// WorkspaceAuditEvent records changes to a workspace: who did what to which
// member, invite, or setting. It never holds prompts or model output, and it
// outlives the workspace it describes.
type WorkspaceAuditEvent struct {
	Id          int    `json:"id"`
	WorkspaceId int    `json:"workspace_id" gorm:"not null;index:idx_workspace_audit_time,priority:1"`
	ActorUserId int    `json:"actor_user_id" gorm:"not null"`
	Action      string `json:"action" gorm:"type:varchar(48);not null"`
	TargetType  string `json:"target_type" gorm:"type:varchar(32)"`
	TargetId    int    `json:"target_id"`
	Detail      string `json:"detail" gorm:"type:text"`
	Ip          string `json:"ip" gorm:"type:varchar(64)"`
	CreatedAt   int64  `json:"created_at" gorm:"bigint;index:idx_workspace_audit_time,priority:2"`
}

const (
	WorkspaceStatusActive   = 1
	WorkspaceStatusDisabled = 2
	WorkspaceStatusDeleted  = 3

	WorkspaceRoleAdmin  = "admin"
	WorkspaceRoleMember = "member"

	WorkspaceInviteMaxUses = 1000
	WorkspaceInviteMaxDays = 30
)

var (
	ErrWorkspaceNameInvalid      = errors.New("workspace name must be 1 to 64 characters")
	ErrWorkspaceShortNameInvalid = errors.New("short name must be 3 to 32 lowercase letters, digits, or single hyphens, starting and ending with a letter or digit")
	ErrWorkspaceShortNameTaken   = errors.New("this short name is taken")
	ErrWorkspaceAlreadyMember    = errors.New("you already belong to a workspace")
	ErrWorkspaceNotMember        = errors.New("you do not belong to a workspace")
	ErrWorkspaceAdminRequired    = errors.New("only workspace admins can do this")
	ErrWorkspaceDisabled         = errors.New("this workspace is disabled")
	ErrWorkspaceMemberNotFound   = errors.New("member not found")
	ErrWorkspaceLastAdmin        = errors.New("a workspace needs at least one admin")
	ErrWorkspaceRoleInvalid      = errors.New("invalid role")
	ErrWorkspaceInviteInvalid    = errors.New("this invite link is invalid or has expired")
	ErrWorkspaceInviteLimits     = errors.New("an invite lasts 1 to 30 days and allows 1 to 1000 uses")
)

var workspaceShortNamePattern = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9]|-[a-z0-9]){2,31}$`)

// Short names become subdomains of you-box.com, so names already used by
// the site, and names people would mistake for the site, cannot be taken.
var reservedWorkspaceShortNames = map[string]bool{
	"www": true, "api": true, "api-direct": true, "api-desktop": true, "console": true,
	"assets": true, "dl": true, "agentdemo": true, "doc-builder": true, "cf-bounce": true,
	"admin": true, "app": true, "apps": true, "auth": true, "billing": true, "blog": true,
	"box": true, "boxai": true, "cdn": true, "chat": true, "connect": true, "dashboard": true,
	"dev": true, "docs": true, "ebox": true, "help": true, "login": true, "mail": true,
	"mcp": true, "pay": true, "root": true, "smtp": true, "sso": true, "staging": true,
	"static": true, "status": true, "support": true, "test": true, "webmail": true, "you": true,
}

func ValidateWorkspaceShortName(name string) error {
	if !workspaceShortNamePattern.MatchString(name) {
		return ErrWorkspaceShortNameInvalid
	}
	if reservedWorkspaceShortNames[name] {
		return ErrWorkspaceShortNameTaken
	}
	return nil
}

func normalizeWorkspaceName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 64 {
		return "", ErrWorkspaceNameInvalid
	}
	return name, nil
}

func hashWorkspaceInviteCode(code string) string {
	sum := sha256.Sum256([]byte(code))
	return hex.EncodeToString(sum[:])
}

func addWorkspaceAudit(tx *gorm.DB, event WorkspaceAuditEvent) error {
	event.CreatedAt = time.Now().Unix()
	return tx.Create(&event).Error
}

// GetUserWorkspace returns the user's workspace and membership, or nil
// for both when the user belongs to none.
func GetUserWorkspace(userId int) (*Workspace, *WorkspaceMember, error) {
	var member WorkspaceMember
	err := DB.Where("user_id = ?", userId).Limit(1).Find(&member).Error
	if err != nil || member.Id == 0 {
		return nil, nil, err
	}
	var workspace Workspace
	if err := DB.First(&workspace, member.WorkspaceId).Error; err != nil {
		return nil, nil, err
	}
	// Session validation consumes the effective status. The platform keeps
	// the configured status so extending an expired plan restores access.
	if workspace.Status == WorkspaceStatusActive && !workspace.activeAt(time.Now()) {
		workspace.Status = WorkspaceStatusDisabled
	}
	return &workspace, &member, nil
}

// lockAdminWorkspace locks the actor's workspace row, so changes that must
// keep one admin, or that count invite uses, run one at a time.
func lockAdminWorkspace(tx *gorm.DB, actorId int, requireAdmin bool) (*Workspace, *WorkspaceMember, error) {
	var workspace Workspace
	actorWorkspace := tx.Model(&WorkspaceMember{}).Select("workspace_id").Where("user_id = ?", actorId)
	if err := lockForUpdate(tx).Where("id IN (?)", actorWorkspace).Limit(1).Find(&workspace).Error; err != nil {
		return nil, nil, err
	}
	// Recheck membership after taking the team lock: a platform admin may
	// have removed or demoted this actor while we waited.
	var member WorkspaceMember
	if err := lockForUpdate(tx).Where("workspace_id = ? AND user_id = ?", workspace.Id, actorId).Limit(1).Find(&member).Error; err != nil {
		return nil, nil, err
	}
	if workspace.Id == 0 || member.Id == 0 {
		return nil, nil, ErrWorkspaceNotMember
	}
	if requireAdmin && member.Role != WorkspaceRoleAdmin {
		return nil, nil, ErrWorkspaceAdminRequired
	}
	return &workspace, &member, nil
}

func CreateWorkspace(userId int, name string, shortName string, ip string) (*Workspace, error) {
	return AdminCreateWorkspace(userId, userId, name, shortName, ip)
}

func AdminCreateWorkspace(actorID, userId int, name string, shortName string, ip string) (*Workspace, error) {
	name, err := normalizeWorkspaceName(name)
	if err != nil {
		return nil, err
	}
	shortName = strings.ToLower(strings.TrimSpace(shortName))
	if err := ValidateWorkspaceShortName(shortName); err != nil {
		return nil, err
	}
	now := time.Now().Unix()
	workspace := Workspace{Name: name, ShortName: shortName, Status: WorkspaceStatusActive, CreatedBy: userId, CreatedAt: now, UpdatedAt: now}
	err = DB.Transaction(func(tx *gorm.DB) error {
		if err := checkWorkspaceUser(tx, userId); err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&WorkspaceMember{}).Where("user_id = ?", userId).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrWorkspaceAlreadyMember
		}
		if err := tx.Model(&Workspace{}).Where("short_name = ?", shortName).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrWorkspaceShortNameTaken
		}
		if err := tx.Create(&workspace).Error; err != nil {
			return err
		}
		member := WorkspaceMember{WorkspaceId: workspace.Id, UserId: userId, Role: WorkspaceRoleAdmin, CreatedAt: now}
		if err := tx.Create(&member).Error; err != nil {
			return err
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: actorID, Action: "workspace.create",
			TargetType: "workspace", TargetId: workspace.Id, Detail: shortName, Ip: ip,
		})
	})
	if err != nil {
		// Two requests can pass the checks above at once; the unique
		// indexes reject the second, which reads as the same error.
		if !errors.Is(err, ErrWorkspaceAlreadyMember) && !errors.Is(err, ErrWorkspaceShortNameTaken) {
			if taken, _ := workspaceShortNameExists(shortName); taken {
				return nil, ErrWorkspaceShortNameTaken
			}
			if ws, _, _ := GetUserWorkspace(userId); ws != nil {
				return nil, ErrWorkspaceAlreadyMember
			}
		}
		return nil, err
	}
	return &workspace, nil
}

func workspaceShortNameExists(shortName string) (bool, error) {
	var count int64
	err := DB.Model(&Workspace{}).Where("short_name = ?", shortName).Count(&count).Error
	return count > 0, err
}

func RenameWorkspace(actorId int, name string, ip string) (*Workspace, error) {
	name, err := normalizeWorkspaceName(name)
	if err != nil {
		return nil, err
	}
	var result *Workspace
	err = DB.Transaction(func(tx *gorm.DB) error {
		workspace, _, err := lockAdminWorkspace(tx, actorId, true)
		if err != nil {
			return err
		}
		previous := workspace.Name
		workspace.Name = name
		workspace.UpdatedAt = time.Now().Unix()
		if err := tx.Model(workspace).Updates(map[string]any{"name": name, "updated_at": workspace.UpdatedAt}).Error; err != nil {
			return err
		}
		result = workspace
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: actorId, Action: "workspace.rename",
			TargetType: "workspace", TargetId: workspace.Id, Detail: previous + " → " + name, Ip: ip,
		})
	})
	return result, err
}

// DeleteWorkspace removes the workspace's members and invites and frees its
// short name. The row stays as a tombstone: SQLite hands a deleted row's id
// to the next insert, and the next workspace must not inherit this one's
// audit events.
func DeleteWorkspace(actorId int, ip string) error {
	var serviceUsers []int
	err := DB.Transaction(func(tx *gorm.DB) error {
		workspace, _, err := lockAdminWorkspace(tx, actorId, true)
		if err != nil {
			return err
		}
		if err := tx.Model(&WorkspaceMember{}).Where("workspace_id = ? AND role = ?", workspace.Id, WorkspaceRoleService).
			Pluck("user_id", &serviceUsers).Error; err != nil {
			return err
		}
		if err := disableServiceUsersTx(tx, serviceUsers); err != nil {
			return err
		}
		if err := tx.Where("workspace_id = ?", workspace.Id).Delete(&WorkspaceMember{}).Error; err != nil {
			return err
		}
		if err := tx.Where("workspace_id = ?", workspace.Id).Delete(&WorkspaceInvite{}).Error; err != nil {
			return err
		}
		// "~" never appears in a valid short name, so the tombstone frees it.
		tombstone := map[string]any{
			"status":     WorkspaceStatusDeleted,
			"short_name": "~" + strconv.Itoa(workspace.Id),
			"updated_at": time.Now().Unix(),
		}
		if err := tx.Model(workspace).Updates(tombstone).Error; err != nil {
			return err
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: actorId, Action: "workspace.delete",
			TargetType: "workspace", TargetId: workspace.Id, Detail: workspace.ShortName, Ip: ip,
		})
	})
	if err != nil || len(serviceUsers) == 0 {
		return err
	}
	return revokeServiceUserKeys(serviceUsers)
}

type WorkspaceMemberView struct {
	UserId      int    `json:"user_id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Email       string `json:"email"`
	Role        string `json:"role"`
	CreatedAt   int64  `json:"created_at"`
	// MonthlyLimit is 0 for no limit; MonthUsed counts the current UTC month.
	MonthlyLimit int64  `json:"monthly_limit"`
	MonthUsed    int64  `json:"month_used"`
	MonthKey     string `json:"-"`
}

func ListWorkspaceMembers(workspaceId int) ([]WorkspaceMemberView, error) {
	return listWorkspaceMembers(workspaceId, false)
}

func listWorkspaceMembers(workspaceId int, includeServices bool) ([]WorkspaceMemberView, error) {
	var members []WorkspaceMemberView
	query := DB.Table("workspace_members").Where("workspace_members.workspace_id = ?", workspaceId)
	if !includeServices {
		query = query.Where("workspace_members.role <> ?", WorkspaceRoleService)
	}
	err := query.
		Select("workspace_members.user_id, users.username, users.display_name, users.email, workspace_members.role, workspace_members.created_at, workspace_members.monthly_limit, workspace_members.month_used, workspace_members.month_key").
		Joins("JOIN users ON users.id = workspace_members.user_id AND users.deleted_at IS NULL").
		Order("workspace_members.created_at, workspace_members.id").
		Scan(&members).Error
	month := currentMonthKey(time.Now())
	for i := range members {
		if members[i].MonthKey != month {
			members[i].MonthUsed = 0
		}
	}
	return members, err
}

// A deleted or disabled account cannot take over administration.
func requireOtherWorkspaceAdmin(tx *gorm.DB, workspaceId, targetUserId int) error {
	var count int64
	err := tx.Model(&WorkspaceMember{}).
		Joins("JOIN users ON users.id = workspace_members.user_id AND users.deleted_at IS NULL AND users.status = ?", common.UserStatusEnabled).
		Where("workspace_members.workspace_id = ? AND workspace_members.role = ? AND workspace_members.user_id <> ?", workspaceId, WorkspaceRoleAdmin, targetUserId).Count(&count).Error
	if err != nil {
		return err
	}
	if count == 0 {
		return ErrWorkspaceLastAdmin
	}
	return nil
}

func findWorkspaceMember(tx *gorm.DB, workspaceId int, userId int) (*WorkspaceMember, error) {
	var member WorkspaceMember
	if err := tx.Where("workspace_id = ? AND user_id = ?", workspaceId, userId).Limit(1).Find(&member).Error; err != nil {
		return nil, err
	}
	if member.Id == 0 {
		return nil, ErrWorkspaceMemberNotFound
	}
	return &member, nil
}

func SetWorkspaceMemberRole(actorId int, targetUserId int, role string, ip string) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		workspace, _, err := lockAdminWorkspace(tx, actorId, true)
		if err != nil {
			return err
		}
		return setMemberRole(tx, workspace, actorId, targetUserId, role, ip)
	})
}

func setMemberRole(tx *gorm.DB, workspace *Workspace, actorId, targetUserId int, role, ip string) error {
	if role != WorkspaceRoleAdmin && role != WorkspaceRoleMember {
		return ErrWorkspaceRoleInvalid
	}
	target, err := findWorkspaceMember(tx, workspace.Id, targetUserId)
	if err != nil {
		return err
	}
	if target.Role == WorkspaceRoleService {
		return ErrWorkspaceMemberNotFound
	}
	if target.Role == role {
		return nil
	}
	if target.Role == WorkspaceRoleAdmin {
		if err := requireOtherWorkspaceAdmin(tx, workspace.Id, targetUserId); err != nil {
			return err
		}
	}
	// Update writes the new role into target, so name the change first.
	detail := target.Role + " → " + role
	if err := tx.Model(target).Update("role", role).Error; err != nil {
		return err
	}
	return addWorkspaceAudit(tx, WorkspaceAuditEvent{
		WorkspaceId: workspace.Id, ActorUserId: actorId, Action: "member.role",
		TargetType: "user", TargetId: targetUserId, Detail: detail, Ip: ip,
	})
}

// RemoveWorkspaceMember removes a member. Admins remove anyone; every member
// may remove themselves, which is leaving. The last admin cannot go.
func RemoveWorkspaceMember(actorId int, targetUserId int, ip string) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		leaving := actorId == targetUserId
		workspace, _, err := lockAdminWorkspace(tx, actorId, !leaving)
		if err != nil {
			return err
		}
		return removeWorkspaceMember(tx, workspace, actorId, targetUserId, leaving, ip)
	})
}

func removeWorkspaceMember(tx *gorm.DB, workspace *Workspace, actorId, targetUserId int, leaving bool, ip string) error {
	target, err := findWorkspaceMember(tx, workspace.Id, targetUserId)
	if err != nil {
		return err
	}
	if target.Role == WorkspaceRoleService {
		return ErrWorkspaceMemberNotFound
	}
	if target.Role == WorkspaceRoleAdmin {
		if err := requireOtherWorkspaceAdmin(tx, workspace.Id, targetUserId); err != nil {
			return err
		}
	}
	if err := tx.Delete(target).Error; err != nil {
		return err
	}
	action := "member.remove"
	if leaving {
		action = "member.leave"
	}
	return addWorkspaceAudit(tx, WorkspaceAuditEvent{
		WorkspaceId: workspace.Id, ActorUserId: actorId, Action: action,
		TargetType: "user", TargetId: targetUserId, Ip: ip,
	})
}

// CreateWorkspaceInvite returns the invite and its code. The code is shown
// once; afterwards only its hash exists.
func CreateWorkspaceInvite(actorId int, role string, days int, maxUses int, ip string) (*WorkspaceInvite, string, error) {
	if role != WorkspaceRoleAdmin && role != WorkspaceRoleMember {
		return nil, "", ErrWorkspaceRoleInvalid
	}
	if days < 1 || days > WorkspaceInviteMaxDays || maxUses < 1 || maxUses > WorkspaceInviteMaxUses {
		return nil, "", ErrWorkspaceInviteLimits
	}
	code, err := common.GenerateRandomCharsKey(32)
	if err != nil {
		return nil, "", err
	}
	var invite WorkspaceInvite
	err = DB.Transaction(func(tx *gorm.DB) error {
		workspace, _, err := lockAdminWorkspace(tx, actorId, true)
		if err != nil {
			return err
		}
		if !workspace.activeAt(time.Now()) {
			return ErrWorkspaceDisabled
		}
		now := time.Now()
		invite = WorkspaceInvite{
			WorkspaceId: workspace.Id, CodeHash: hashWorkspaceInviteCode(code), Role: role, MaxUses: maxUses,
			ExpiresAt: now.Add(time.Duration(days) * 24 * time.Hour).Unix(), CreatedBy: actorId, CreatedAt: now.Unix(),
		}
		if err := tx.Create(&invite).Error; err != nil {
			return err
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: actorId, Action: "invite.create",
			TargetType: "invite", TargetId: invite.Id, Detail: role, Ip: ip,
		})
	})
	if err != nil {
		return nil, "", err
	}
	return &invite, code, nil
}

// ListWorkspaceInvites lists the invites that can still add someone.
func ListWorkspaceInvites(workspaceId int) ([]WorkspaceInvite, error) {
	var invites []WorkspaceInvite
	err := DB.Where("workspace_id = ? AND revoked_at = 0 AND expires_at > ? AND uses < max_uses", workspaceId, time.Now().Unix()).
		Order("id DESC").Find(&invites).Error
	return invites, err
}

func RevokeWorkspaceInvite(actorId int, inviteId int, ip string) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		workspace, _, err := lockAdminWorkspace(tx, actorId, true)
		if err != nil {
			return err
		}
		result := tx.Model(&WorkspaceInvite{}).
			Where("id = ? AND workspace_id = ? AND revoked_at = 0", inviteId, workspace.Id).
			Update("revoked_at", time.Now().Unix())
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return ErrWorkspaceInviteInvalid
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: actorId, Action: "invite.revoke",
			TargetType: "invite", TargetId: inviteId, Ip: ip,
		})
	})
}

func findUsableInvite(tx *gorm.DB, code string, lock bool) (*WorkspaceInvite, *Workspace, error) {
	if code == "" || len(code) > 128 {
		return nil, nil, ErrWorkspaceInviteInvalid
	}
	query := tx
	if lock {
		query = lockForUpdate(tx)
	}
	var invite WorkspaceInvite
	if err := query.Where("code_hash = ?", hashWorkspaceInviteCode(code)).Limit(1).Find(&invite).Error; err != nil {
		return nil, nil, err
	}
	if invite.Id == 0 || invite.RevokedAt != 0 || invite.ExpiresAt <= time.Now().Unix() || invite.Uses >= invite.MaxUses {
		return nil, nil, ErrWorkspaceInviteInvalid
	}
	var workspace Workspace
	if err := tx.Limit(1).Find(&workspace, invite.WorkspaceId).Error; err != nil {
		return nil, nil, err
	}
	if workspace.Id == 0 {
		return nil, nil, ErrWorkspaceInviteInvalid
	}
	if !workspace.activeAt(time.Now()) {
		return nil, nil, ErrWorkspaceDisabled
	}
	return &invite, &workspace, nil
}

// PreviewWorkspaceInvite tells someone opening an invite link what they would join.
func PreviewWorkspaceInvite(code string) (*Workspace, *WorkspaceInvite, error) {
	invite, workspace, err := findUsableInvite(DB, code, false)
	return workspace, invite, err
}

func AcceptWorkspaceInvite(userId int, code string, ip string) (*Workspace, error) {
	var joined *Workspace
	err := DB.Transaction(func(tx *gorm.DB) error {
		invite, workspace, err := findUsableInvite(tx, code, true)
		if err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&WorkspaceMember{}).Where("user_id = ?", userId).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrWorkspaceAlreadyMember
		}
		member := WorkspaceMember{WorkspaceId: workspace.Id, UserId: userId, Role: invite.Role, CreatedAt: time.Now().Unix()}
		if err := tx.Create(&member).Error; err != nil {
			return err
		}
		if err := tx.Model(invite).Update("uses", gorm.Expr("uses + 1")).Error; err != nil {
			return err
		}
		joined = workspace
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: userId, Action: "member.join",
			TargetType: "invite", TargetId: invite.Id, Detail: invite.Role, Ip: ip,
		})
	})
	// A concurrent join trips the unique index on user_id instead of the check above.
	if err != nil && !errors.Is(err, ErrWorkspaceAlreadyMember) && !errors.Is(err, ErrWorkspaceInviteInvalid) && !errors.Is(err, ErrWorkspaceDisabled) {
		if ws, _, _ := GetUserWorkspace(userId); ws != nil {
			return nil, ErrWorkspaceAlreadyMember
		}
	}
	return joined, err
}

type WorkspaceAuditView struct {
	WorkspaceAuditEvent
	ActorUsername  string `json:"actor_username"`
	TargetUsername string `json:"target_username"`
}

func ListWorkspaceAuditEvents(workspaceId int, offset int, limit int) ([]WorkspaceAuditView, int64, error) {
	var total int64
	if err := DB.Model(&WorkspaceAuditEvent{}).Where("workspace_id = ?", workspaceId).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var events []WorkspaceAuditView
	err := DB.Table("workspace_audit_events").
		Select("workspace_audit_events.*, actors.username AS actor_username, "+serviceAccountLabel("targets")+" AS target_username").
		Joins("LEFT JOIN users actors ON actors.id = workspace_audit_events.actor_user_id").
		Joins("LEFT JOIN users targets ON targets.id = workspace_audit_events.target_id AND workspace_audit_events.target_type = ?", "user").
		Where("workspace_audit_events.workspace_id = ?", workspaceId).
		Order("workspace_audit_events.id DESC").
		Offset(offset).Limit(limit).
		Scan(&events).Error
	return events, total, err
}

type WorkspaceAdminView struct {
	Workspace
	Members int64  `json:"members"`
	Creator string `json:"creator"`
}

// ListWorkspacesForAdmin lists workspaces for the platform's admin console.
func ListWorkspacesForAdmin(keyword string, offset int, limit int) ([]WorkspaceAdminView, int64, error) {
	query := DB.Model(&Workspace{}).Where("workspaces.status <> ?", WorkspaceStatusDeleted)
	if keyword = strings.TrimSpace(keyword); keyword != "" {
		like := "%" + strings.ToLower(keyword) + "%"
		id, _ := strconv.Atoi(keyword)
		users := DB.Table("workspace_members m").Select("m.workspace_id").
			Joins("JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL").
			Where("u.id = ? OR LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(u.display_name) LIKE ?", id, like, like, like)
		query = query.Where("(workspaces.id = ? OR LOWER(workspaces.name) LIKE ? OR workspaces.short_name LIKE ? OR workspaces.id IN (?))", id, like, like, users)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var views []WorkspaceAdminView
	err := query.Select(`workspaces.*, u.username AS creator,
		(SELECT COUNT(*) FROM workspace_members m JOIN users member_user ON member_user.id = m.user_id
		WHERE m.workspace_id = workspaces.id AND member_user.deleted_at IS NULL AND m.role <> ?) AS members`, WorkspaceRoleService).
		Joins("LEFT JOIN users u ON u.id = workspaces.created_by AND u.deleted_at IS NULL").
		Order("workspaces.id DESC").Offset(offset).Limit(limit).Scan(&views).Error
	return views, total, err
}

// SetWorkspaceStatus lets a platform admin disable or re-enable a workspace.
// Disabled workspaces keep their members but cannot use Ebox or add anyone.
func SetWorkspaceStatus(platformAdminId int, workspaceId int, status int, ip string) error {
	if status != WorkspaceStatusActive && status != WorkspaceStatusDisabled {
		return errors.New("invalid status")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&Workspace{}).Where("id = ? AND status <> ?", workspaceId, WorkspaceStatusDeleted).
			Updates(map[string]any{"status": status, "updated_at": time.Now().Unix()})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		action := "workspace.enable"
		if status == WorkspaceStatusDisabled {
			action = "workspace.disable"
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspaceId, ActorUserId: platformAdminId, Action: action,
			TargetType: "workspace", TargetId: workspaceId, Detail: "platform admin", Ip: ip,
		})
	})
}
