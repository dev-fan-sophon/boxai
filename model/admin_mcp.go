package model

import (
	"errors"
	"time"

	"gorm.io/gorm"
)

// Admin MCP is separate from the user MCP at /mcp: its own OAuth requests,
// its own grants (never relay keys) and its own call log.

// AdminMCPAuthorization is one pending browser approval of an admin MCP client.
type AdminMCPAuthorization struct {
	ID            string  `gorm:"type:varchar(64);primaryKey"`
	ClientIDHash  string  `gorm:"type:varchar(64);not null"`
	ClientName    string  `gorm:"type:varchar(100)"`
	RedirectURI   string  `gorm:"type:varchar(512);not null"`
	CodeChallenge string  `gorm:"type:varchar(64);not null"`
	State         string  `gorm:"type:varchar(512)"`
	Status        string  `gorm:"type:varchar(16);not null"`
	UserID        int     `gorm:"index"`
	CodeHash      *string `gorm:"type:varchar(64);uniqueIndex"`
	ExpiresAt     int64   `gorm:"index"`
}

// AdminMCPGrant is an approved admin MCP client. Only the token hash is kept.
type AdminMCPGrant struct {
	ID         int    `json:"id" gorm:"primaryKey"`
	UserID     int    `json:"user_id" gorm:"index;not null"`
	ClientName string `json:"client_name" gorm:"type:varchar(100)"`
	TokenHash  string `json:"-" gorm:"type:varchar(64);uniqueIndex;not null"`
	CreatedAt  int64  `json:"created_at"`
	LastUsedAt int64  `json:"last_used_at"`
	RevokedAt  int64  `json:"revoked_at" gorm:"index"`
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
	CreatedAt        int64   `json:"created_at" gorm:"index"`
}

var ErrAdminMCPConfirmationUsed = errors.New("confirmation code was already used")

// ListAdminMCPGrants returns active grants, all of them when userID is 0.
func ListAdminMCPGrants(userID int) ([]AdminMCPGrant, error) {
	var grants []AdminMCPGrant
	query := DB.Where("revoked_at = ?", 0)
	if userID > 0 {
		query = query.Where("user_id = ?", userID)
	}
	err := query.Order("id desc").Limit(200).Find(&grants).Error
	return grants, err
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
func ListAdminMCPCalls(userID, page, pageSize int) ([]AdminMCPCall, int64, error) {
	var calls []AdminMCPCall
	var total int64
	query := DB.Model(&AdminMCPCall{})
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
	if call.ConfirmationHash != nil {
		var count int64
		if err := DB.Model(&AdminMCPCall{}).Where("confirmation_hash = ?", *call.ConfirmationHash).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrAdminMCPConfirmationUsed
		}
	}
	err := DB.Create(call).Error
	if err != nil && call.ConfirmationHash != nil && errors.Is(err, gorm.ErrDuplicatedKey) {
		return ErrAdminMCPConfirmationUsed
	}
	return err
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
