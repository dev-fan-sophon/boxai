package model

import (
	"errors"
	"time"

	"gorm.io/gorm"
)

var ErrAdminMCPApprovalRequired = errors.New("a live approval from the administrator is required")

// ID is the digest of the signed grant, operation, arguments and expiry. No
// executable arguments or reusable confirmation codes are stored here.
type AdminMCPApproval struct {
	ID          string  `json:"id" gorm:"type:varchar(64);primaryKey"`
	UserID      int     `json:"user_id" gorm:"index"`
	GrantID     int     `json:"grant_id" gorm:"index"`
	ClientName  string  `json:"client_name" gorm:"type:varchar(100)"`
	Operation   string  `json:"operation" gorm:"type:varchar(128)"`
	Preview     string  `json:"preview" gorm:"type:text"`
	RequestHash *string `json:"-" gorm:"type:varchar(64);index"`
	Status      string  `json:"status" gorm:"type:varchar(16)"`
	CreatedAt   int64   `json:"created_at" gorm:"index"`
	ExpiresAt   int64   `json:"expires_at"`
	DecidedAt   int64   `json:"decided_at"`
	CallID      int     `json:"call_id"`
}

func RequestAdminMCPApproval(a *AdminMCPApproval) error {
	if a.RequestHash != nil {
		var count int64
		if err := DB.Model(&AdminMCPCall{}).Where("request_hash = ?", *a.RequestHash).Count(&count).Error; err != nil {
			return err
		}
		if count != 0 {
			return ErrAdminMCPConfirmationUsed
		}
	}
	return DB.Where("id = ?", a.ID).FirstOrCreate(a).Error
}

func ListAdminMCPApprovals(userID, offset, limit int, id string) ([]AdminMCPApproval, int64, error) {
	var rows []AdminMCPApproval
	var total int64
	query := DB.Model(&AdminMCPApproval{}).Where("user_id = ?", userID)
	if id != "" {
		query = query.Where("id = ?", id)
	}
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err := query.Order("created_at DESC, id DESC").Offset(offset).Limit(limit).Find(&rows).Error
	now := time.Now().Unix()
	for i, a := range rows {
		if a.ExpiresAt <= now && (a.Status == "pending" || a.Status == "approved") {
			rows[i].Status = "expired"
		}
	}
	return rows, total, err
}

func DecideAdminMCPApproval(userID int, id string, approve bool) error {
	status := "rejected"
	if approve {
		status = "approved"
	}
	now := time.Now().Unix()
	active := DB.Model(&AdminMCPGrant{}).Select("id").Where("user_id = ? AND revoked_at = 0 AND (expires_at = 0 OR expires_at > ?)", userID, now)
	result := DB.Model(&AdminMCPApproval{}).Where("id = ? AND user_id = ? AND status = ? AND expires_at > ? AND grant_id IN (?)", id, userID, "pending", now, active).Updates(map[string]any{"status": status, "decided_at": now})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrAdminMCPApprovalRequired
	}
	return nil
}

func UpdateAdminMCPPolicy(userID, id int, policy AdminMCPGrant) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var grant AdminMCPGrant
		q := lockForUpdate(tx).Where("id = ? AND revoked_at = 0 AND (expires_at = 0 OR expires_at > ?)", id, time.Now().Unix())
		if userID != 0 {
			q = q.Where("user_id = ?", userID)
		}
		if err := q.First(&grant).Error; err != nil {
			return err
		}
		if err := tx.Model(&grant).Select("Scope", "ExpiresAt", "MaxQuota", "PerMinute").Updates(policy).Error; err != nil {
			return err
		}
		return tx.Model(&AdminMCPApproval{}).Where("grant_id = ? AND status IN ?", id, []string{"pending", "approved"}).Update("status", "expired").Error
	})
}

// Count tool calls, not HTTP requests: one batch may contain many operations.
func AllowAdminMCPTool(id int) (bool, error) {
	window := time.Now().Unix() / 60
	result := DB.Model(&AdminMCPGrant{}).Where("id = ? AND revoked_at = 0 AND (rate_window <> ? OR rate_used < per_minute)", id, window).Updates(map[string]any{
		"rate_used": gorm.Expr("CASE WHEN rate_window = ? THEN rate_used + 1 ELSE 1 END", window), "rate_window": window,
	})
	return result.RowsAffected == 1, result.Error
}
