package model

import (
	"errors"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"gorm.io/gorm"
)

// A service account lets a team's own systems call BoxAI with an API key the
// team pays for. It is a user that cannot sign in (its password is random and
// never shown) and belongs to the team with the "service" role, so the team's
// status, balance, and monthly limits apply to it like to any member.

const (
	serviceAccountUsernamePrefix    = "svc-"
	WorkspaceRoleService            = "service"
	WorkspaceServiceAccountMaxPerWs = 20
)

var (
	ErrWorkspaceServiceAccountName  = errors.New("service account name must be 1 to 20 characters")
	ErrWorkspaceServiceAccountLimit = errors.New("a team can have at most 20 service accounts")
)

type WorkspaceServiceAccountView struct {
	UserId       int    `json:"user_id"`
	Name         string `json:"name"`
	MonthlyLimit int64  `json:"monthly_limit"`
	MonthUsed    int64  `json:"month_used"`
	KeyPreview   string `json:"key_preview"`
	CreatedAt    int64  `json:"created_at"`
}

// CreateWorkspaceServiceAccount creates a service account and returns it with
// its API key, which is shown once.
func CreateWorkspaceServiceAccount(actorId int, name string, ip string) (*WorkspaceServiceAccountView, string, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 20 {
		return nil, "", ErrWorkspaceServiceAccountName
	}
	key, err := common.GenerateKey()
	if err != nil {
		return nil, "", err
	}
	password, err := common.Password2Hash(common.GetRandomString(32))
	if err != nil {
		return nil, "", err
	}
	var view *WorkspaceServiceAccountView
	err = DB.Transaction(func(tx *gorm.DB) error {
		workspace, _, err := lockAdminWorkspace(tx, actorId, true)
		if err != nil {
			return err
		}
		if workspace.Status != WorkspaceStatusActive {
			return ErrWorkspaceDisabled
		}
		var count int64
		if err := tx.Model(&WorkspaceMember{}).Where("workspace_id = ? AND role = ?", workspace.Id, WorkspaceRoleService).Count(&count).Error; err != nil {
			return err
		}
		if count >= WorkspaceServiceAccountMaxPerWs {
			return ErrWorkspaceServiceAccountLimit
		}
		user := User{
			Username:    serviceAccountUsernamePrefix + strings.ToLower(common.GetRandomString(12)),
			Password:    password,
			DisplayName: name,
			Role:        common.RoleCommonUser,
			Status:      common.UserStatusEnabled,
			Group:       "default",
			AffCode:     common.GetRandomString(16),
		}
		user.SetSetting(dto.UserSetting{ServiceWorkspaceId: workspace.Id})
		if err := tx.Create(&user).Error; err != nil {
			return err
		}
		now := time.Now().Unix()
		if err := tx.Create(&WorkspaceMember{WorkspaceId: workspace.Id, UserId: user.Id, Role: WorkspaceRoleService, CreatedAt: now}).Error; err != nil {
			return err
		}
		token := Token{
			UserId: user.Id, Name: name, Key: key, Status: common.TokenStatusEnabled,
			CreatedTime: now, AccessedTime: now, ExpiredTime: -1, UnlimitedQuota: true,
		}
		if err := tx.Create(&token).Error; err != nil {
			return err
		}
		view = &WorkspaceServiceAccountView{UserId: user.Id, Name: name, KeyPreview: maskServiceKey(key), CreatedAt: now}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: actorId, Action: "service.create",
			TargetType: "user", TargetId: user.Id, Detail: name, Ip: ip,
		})
	})
	if err != nil {
		return nil, "", err
	}
	return view, "sk-" + key, nil
}

// serviceAccountLabel is the SQL for how a user is named in team views: a
// service account by the name its admin gave it, everyone else by username.
func serviceAccountLabel(table string) string {
	return "CASE WHEN " + table + ".username LIKE '" + serviceAccountUsernamePrefix + "%' THEN " + table + ".display_name ELSE " + table + ".username END"
}

func maskServiceKey(key string) string {
	if len(key) < 8 {
		return "sk-****"
	}
	return "sk-" + key[:4] + "…" + key[len(key)-4:]
}

func ListWorkspaceServiceAccounts(workspaceId int) ([]WorkspaceServiceAccountView, error) {
	var members []WorkspaceMember
	if err := DB.Where("workspace_id = ? AND role = ?", workspaceId, WorkspaceRoleService).Order("id").Find(&members).Error; err != nil {
		return nil, err
	}
	views := make([]WorkspaceServiceAccountView, 0, len(members))
	now := time.Now()
	for _, member := range members {
		var user User
		if err := DB.Select("id", "display_name").Where("id = ?", member.UserId).Limit(1).Find(&user).Error; err != nil {
			return nil, err
		}
		var token Token
		if err := DB.Where("user_id = ?", member.UserId).Order("id").Limit(1).Find(&token).Error; err != nil {
			return nil, err
		}
		views = append(views, WorkspaceServiceAccountView{
			UserId: member.UserId, Name: user.DisplayName, MonthlyLimit: member.MonthlyLimit,
			MonthUsed: member.monthUsed(now), KeyPreview: maskServiceKey(token.Key), CreatedAt: member.CreatedAt,
		})
	}
	return views, nil
}

// DeleteWorkspaceServiceAccount removes a service account from the team,
// disables its user, and deletes its keys, so nothing it issued still works.
func DeleteWorkspaceServiceAccount(actorId int, targetUserId int, ip string) error {
	err := DB.Transaction(func(tx *gorm.DB) error {
		workspace, _, err := lockAdminWorkspace(tx, actorId, true)
		if err != nil {
			return err
		}
		target, err := findWorkspaceMember(tx, workspace.Id, targetUserId)
		if err != nil {
			return err
		}
		if target.Role != WorkspaceRoleService {
			return ErrWorkspaceMemberNotFound
		}
		if err := tx.Delete(target).Error; err != nil {
			return err
		}
		if err := disableServiceUsersTx(tx, []int{targetUserId}); err != nil {
			return err
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{
			WorkspaceId: workspace.Id, ActorUserId: actorId, Action: "service.delete",
			TargetType: "user", TargetId: targetUserId, Ip: ip,
		})
	})
	if err != nil {
		return err
	}
	return revokeServiceUserKeys([]int{targetUserId})
}

func disableServiceUsersTx(tx *gorm.DB, userIds []int) error {
	if len(userIds) == 0 {
		return nil
	}
	return tx.Model(&User{}).Where("id IN ?", userIds).Update("status", common.UserStatusDisabled).Error
}

// revokeServiceUserKeys deletes the users' keys and drops their cached
// entries once the transaction that disabled them committed.
func revokeServiceUserKeys(userIds []int) error {
	var tokens []Token
	if err := DB.Where("user_id IN ?", userIds).Find(&tokens).Error; err != nil {
		return err
	}
	for i := range tokens {
		if err := tokens[i].Delete(); err != nil {
			return err
		}
	}
	for _, id := range userIds {
		if err := InvalidateUserCache(id); err != nil {
			common.SysLog("failed to invalidate service account cache: " + err.Error())
		}
	}
	return nil
}
