package model

import (
	"errors"
	"time"

	"gorm.io/gorm"
)

// Admin MCP is separate from the user MCP at /mcp: its own OAuth audience,
// its own grants (never relay keys) and its own call log.

// AdminMCPGrant is an approved admin MCP client. Only the token hash is kept.
type AdminMCPGrant struct {
	ID         int    `json:"id" gorm:"primaryKey"`
	UserID     int    `json:"user_id" gorm:"index;not null"`
	ClientName string `json:"client_name" gorm:"type:varchar(100)"`
	TokenHash  string `json:"-" gorm:"type:varchar(64);uniqueIndex;not null"`
	CreatedAt  int64  `json:"created_at"`
	LastUsedAt int64  `json:"last_used_at"`
	RevokedAt  int64  `json:"revoked_at" gorm:"index"`
	Scope      string `json:"scope" gorm:"type:varchar(16);not null;default:all"`
	ExpiresAt  int64  `json:"expires_at" gorm:"not null;default:0"`
	MaxQuota   int64  `json:"max_quota" gorm:"not null;default:0"`
	PerMinute  int    `json:"per_minute" gorm:"not null;default:0"`
	RateWindow int64  `json:"-" gorm:"not null;default:0"`
	RateUsed   int    `json:"-" gorm:"not null;default:0"`
}

// AdminMCPCall records every operation an admin MCP client ran.
type AdminMCPCall struct {
	ID         int    `json:"id" gorm:"primaryKey"`
	UserID     int    `json:"user_id" gorm:"index;not null"`
	Username   string `json:"username" gorm:"type:varchar(64)"`
	GrantID    int    `json:"grant_id" gorm:"index"`
	ClientName string `json:"client_name" gorm:"type:varchar(100)"`
	Tool       string `json:"tool" gorm:"type:varchar(32)"`
	Operation  string `json:"operation" gorm:"type:varchar(128);index"`
	Method     string `json:"method" gorm:"type:varchar(8)"`
	Path       string `json:"path" gorm:"type:varchar(512)"`
	Args       string `json:"args" gorm:"type:text"`
	Status     int    `json:"status"`
	Success    bool   `json:"success"`
	Message    string `json:"message" gorm:"type:varchar(512)"`
	DurationMs int64  `json:"duration_ms"`
	// ConfirmationHash makes each execute_confirmed code single-use.
	ConfirmationHash *string `json:"-" gorm:"type:varchar(64);uniqueIndex"`
	RequestHash      *string `json:"-" gorm:"type:varchar(64);uniqueIndex"`
	CreatedAt        int64   `json:"created_at" gorm:"index"`
}

var ErrAdminMCPConfirmationUsed = errors.New("confirmation code was already used")

// ListAdminMCPGrants returns active grants, all of them when userID is 0.
func ListAdminMCPGrants(userID, offset, limit int) ([]AdminMCPGrant, int64, error) {
	var grants []AdminMCPGrant
	var total int64
	query := DB.Model(&AdminMCPGrant{}).Where("revoked_at = 0 AND (expires_at = 0 OR expires_at > ?)", time.Now().Unix())
	if userID > 0 {
		query = query.Where("user_id = ?", userID)
	}
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err := query.Order("id desc").Offset(offset).Limit(limit).Find(&grants).Error
	return grants, total, err
}

// RevokeAdminMCPGrant revokes a grant; userID 0 may revoke any grant.
func RevokeAdminMCPGrant(id, userID int) (bool, error) {
	query := DB.Model(&AdminMCPGrant{}).Where("id = ? AND revoked_at = ?", id, 0)
	if userID > 0 {
		query = query.Where("user_id = ?", userID)
	}
	result := query.Update("revoked_at", time.Now().Unix())
	return result.RowsAffected == 1, result.Error
}

// ListAdminMCPCalls pages the call log, every admin's calls when userID is 0.
func ListAdminMCPCalls(userID, page, pageSize int, operation, client, username string) ([]AdminMCPCall, int64, error) {
	var calls []AdminMCPCall
	var total int64
	query := DB.Model(&AdminMCPCall{})
	if operation != "" {
		query = query.Where("operation LIKE ?", "%"+operation+"%")
	}
	if client != "" {
		query = query.Where("client_name LIKE ?", "%"+client+"%")
	}
	if username != "" {
		query = query.Where("username LIKE ?", "%"+username+"%")
	}
	if userID > 0 {
		query = query.Where("user_id = ?", userID)
	}
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err := query.Order("id desc").Offset((page - 1) * pageSize).Limit(pageSize).Find(&calls).Error
	return calls, total, err
}

// CreateAdminMCPCall stores a call. A reused confirmation code fails with
// ErrAdminMCPConfirmationUsed on every supported database.
func CreateAdminMCPCall(call *AdminMCPCall) error {
	if call.ConfirmationHash == nil {
		return DB.Create(call).Error
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		now := time.Now().Unix()
		var grant AdminMCPGrant
		if err := lockForUpdate(tx).Where("id = ? AND user_id = ? AND revoked_at = 0 AND (expires_at = 0 OR expires_at > ?)", call.GrantID, call.UserID, now).First(&grant).Error; err != nil {
			return ErrAdminMCPApprovalRequired
		}
		var approval AdminMCPApproval
		if err := lockForUpdate(tx).Where("id = ? AND user_id = ? AND grant_id = ? AND operation = ? AND status = ? AND expires_at > ?", *call.ConfirmationHash, call.UserID, call.GrantID, call.Operation, "approved", now).First(&approval).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrAdminMCPApprovalRequired
			}
			return err
		}
		if approval.RequestHash != nil {
			var count int64
			if err := tx.Model(&AdminMCPCall{}).Where("request_hash = ?", *approval.RequestHash).Count(&count).Error; err != nil {
				return err
			}
			if count > 0 {
				return ErrAdminMCPConfirmationUsed
			}
			call.RequestHash = approval.RequestHash
		}
		if err := tx.Create(call).Error; err != nil {
			if errors.Is(err, gorm.ErrDuplicatedKey) {
				return ErrAdminMCPConfirmationUsed
			}
			return err
		}
		return tx.Model(&approval).Updates(map[string]any{"status": "used", "call_id": call.ID}).Error
	})
}

// FinishAdminMCPCall records the outcome of a call created before it ran.
func FinishAdminMCPCall(call *AdminMCPCall) error {
	return DB.Model(&AdminMCPCall{}).Where("id = ?", call.ID).Updates(map[string]any{
		"status":      call.Status,
		"success":     call.Success,
		"message":     call.Message,
		"duration_ms": call.DurationMs,
	}).Error
}

// AdminMCPSecret is a value an administrator typed into the console for an
// admin MCP client. The client only ever holds its id; the value is sealed
// with AES-GCM and expires with the row.
type AdminMCPSecret struct {
	ID         string `json:"id" gorm:"type:varchar(64);primaryKey"`
	UserID     int    `json:"user_id" gorm:"index;not null"`
	GrantID    int    `json:"grant_id" gorm:"index"`
	ClientName string `json:"client_name" gorm:"type:varchar(100)"`
	Label      string `json:"label" gorm:"type:varchar(200)"`
	Sealed     string `json:"-" gorm:"type:text"`
	Status     string `json:"status" gorm:"type:varchar(16);not null"`
	CreatedAt  int64  `json:"created_at"`
	ExpiresAt  int64  `json:"expires_at" gorm:"index"`
}
