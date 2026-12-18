package model

import (
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/dev-fan-sophon/boxai/common"
	"gorm.io/gorm"
)

var (
	ErrWorkspaceInvalidUser   = errors.New("an enabled human user is required")
	ErrWorkspaceInvalidPolicy = errors.New("invalid workspace policy")
	ErrWorkspaceInvalidLimits = errors.New("provide 1 to 100 unique members with valid monthly limits")
)

func (w *Workspace) activeAt(now time.Time) bool {
	return w.Status == WorkspaceStatusActive && (w.ExpiresAt == 0 || w.ExpiresAt > now.Unix())
}

func checkWorkspaceUser(tx *gorm.DB, userID int) error {
	var user User
	if err := lockForUpdate(tx).Select("id", "setting").Where("id = ? AND status = ?", userID, common.UserStatusEnabled).Limit(1).Find(&user).Error; err != nil {
		return err
	}
	if user.Id <= 0 || user.GetSetting().ServiceWorkspaceId != 0 {
		return ErrWorkspaceInvalidUser
	}
	return nil
}

func lockPlatformWorkspace(tx *gorm.DB, id int) (*Workspace, error) {
	var workspace Workspace
	err := lockForUpdate(tx).Where("id = ? AND status <> ?", id, WorkspaceStatusDeleted).First(&workspace).Error
	return &workspace, err
}

type WorkspacePolicyUpdate struct {
	Plan                *string   `json:"plan,omitempty"`
	ExpiresAt           *int64    `json:"expires_at,omitempty"`
	MonthlyBudget       *int64    `json:"monthly_budget,omitempty"`
	LowBalanceThreshold *int64    `json:"low_balance_threshold,omitempty"`
	AllowedModels       *[]string `json:"allowed_models,omitempty"`
}

func AdminSetWorkspacePolicy(actorID, id int, policy WorkspacePolicyUpdate, ip string) error {
	if policy == (WorkspacePolicyUpdate{}) {
		return ErrWorkspaceInvalidPolicy
	}
	if policy.Plan != nil {
		plan := strings.TrimSpace(*policy.Plan)
		if utf8.RuneCountInString(plan) > 64 || strings.IndexFunc(plan, unicode.IsControl) >= 0 {
			return ErrWorkspaceInvalidPolicy
		}
		policy.Plan = &plan
	}
	if policy.ExpiresAt != nil && (*policy.ExpiresAt < 0 || *policy.ExpiresAt > 253402300799) { // Unix seconds, through year 9999
		return ErrWorkspaceInvalidPolicy
	}
	for _, amount := range []*int64{policy.MonthlyBudget, policy.LowBalanceThreshold} {
		if amount != nil && (*amount < 0 || *amount > common.MaxWalletQuota) {
			return ErrWorkspaceInvalidPolicy
		}
	}
	if policy.AllowedModels != nil {
		if len(*policy.AllowedModels) > 256 {
			return ErrWorkspaceInvalidPolicy
		}
		seen := make(map[string]bool)
		for _, name := range *policy.AllowedModels {
			if name == "" || len(name) > 128 || strings.TrimSpace(name) != name || strings.IndexFunc(name, unicode.IsControl) >= 0 || seen[name] {
				return ErrWorkspaceInvalidPolicy
			}
			seen[name] = true
		}
	}
	detail, err := common.Marshal(policy)
	if err != nil || len(detail) > 60000 {
		return ErrWorkspaceInvalidPolicy
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		w, err := lockPlatformWorkspace(tx, id)
		if err != nil {
			return err
		}
		if policy.Plan != nil {
			w.Plan = *policy.Plan
		}
		if policy.ExpiresAt != nil {
			w.ExpiresAt = *policy.ExpiresAt
		}
		if policy.MonthlyBudget != nil {
			w.MonthlyBudget = *policy.MonthlyBudget
		}
		if policy.LowBalanceThreshold != nil {
			w.LowBalanceThreshold = *policy.LowBalanceThreshold
		}
		if policy.AllowedModels != nil {
			w.AllowedModels = *policy.AllowedModels
		}
		if err := tx.Model(w).Select("plan", "expires_at", "monthly_budget", "low_balance_threshold", "allowed_models", "updated_at").Updates(w).Error; err != nil {
			return err
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{WorkspaceId: id, ActorUserId: actorID, Action: "workspace.policy",
			TargetType: "workspace", TargetId: id, Detail: string(detail), Ip: ip})
	})
}

func AdminAddWorkspaceMember(actorID, id, userID int, role, ip string) error {
	if role != WorkspaceRoleMember && role != WorkspaceRoleAdmin {
		return ErrWorkspaceRoleInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		workspace, err := lockPlatformWorkspace(tx, id)
		if err != nil {
			return err
		}
		if !workspace.activeAt(time.Now()) {
			return ErrWorkspaceDisabled
		}
		if err := checkWorkspaceUser(tx, userID); err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&WorkspaceMember{}).Where("user_id = ?", userID).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrWorkspaceAlreadyMember
		}
		if err := tx.Create(&WorkspaceMember{WorkspaceId: id, UserId: userID, Role: role}).Error; err != nil {
			return err
		}
		return addWorkspaceAudit(tx, WorkspaceAuditEvent{WorkspaceId: id, ActorUserId: actorID, Action: "member.add",
			TargetType: "user", TargetId: userID, Detail: role, Ip: ip})
	})
}

func AdminRemoveWorkspaceMember(actorID, id, userID int, ip string) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		workspace, err := lockPlatformWorkspace(tx, id)
		if err != nil {
			return err
		}
		return removeWorkspaceMember(tx, workspace, actorID, userID, false, ip)
	})
}

type WorkspaceMemberLimit struct {
	UserID       int    `json:"user_id"`
	MonthlyLimit *int64 `json:"monthly_limit"`
}

func AdminSetWorkspaceMemberLimits(actorID, id int, limits []WorkspaceMemberLimit, ip string) error {
	if len(limits) < 1 || len(limits) > 100 {
		return ErrWorkspaceInvalidLimits
	}
	seen := make(map[int]bool)
	for _, item := range limits {
		if item.UserID <= 0 || seen[item.UserID] || item.MonthlyLimit == nil || *item.MonthlyLimit < 0 || *item.MonthlyLimit > common.MaxWalletQuota {
			return ErrWorkspaceInvalidLimits
		}
		seen[item.UserID] = true
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		workspace, err := lockPlatformWorkspace(tx, id)
		if err != nil {
			return err
		}
		for _, item := range limits {
			if err := setMemberLimit(tx, workspace, actorID, item.UserID, *item.MonthlyLimit, ip); err != nil {
				return err
			}
		}
		return nil
	})
}
