package model

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"fmt"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/google/uuid"
)

// AdminMCPResult holds temporary operation output, not a permanent audit log.
// Only async reads have retry arguments. Both blobs are sealed, including CSV
// exports that may contain personal data. Proof files store only the review ID.
type AdminMCPResult struct {
	ID        string `gorm:"type:varchar(36);primaryKey"`
	UserID    int    `gorm:"index;not null"`
	GrantID   int    `gorm:"index;not null"`
	Operation string `gorm:"type:varchar(128);not null"`
	Method    string `gorm:"type:varchar(8)"`
	Path      string `gorm:"type:varchar(512)"`
	Kind      string `gorm:"type:varchar(16)"`
	State     string `gorm:"type:varchar(16)"`
	Args      []byte `json:"-" gorm:"size:2097152"`
	Payload   []byte `json:"-" gorm:"size:16777215"`
	CreatedAt int64
	ExpiresAt int64  `gorm:"index"`
	Scope     string `gorm:"-"`
}

func (r *AdminMCPResult) cipher(field string) (cipher.AEAD, []byte, error) {
	key := sha256.Sum256([]byte("admin-mcp-result-v1:" + common.CryptoSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, nil, err
	}
	aead, err := cipher.NewGCMWithRandomNonce(block)
	aad := fmt.Sprintf("%s:%d:%d:%s:%s:%s:%s", r.ID, r.UserID, r.GrantID, r.Operation, r.Kind, field, r.Path)
	return aead, []byte(aad), err
}

func (r *AdminMCPResult) seal(field string, data []byte) ([]byte, error) {
	if data == nil {
		return nil, nil
	}
	aead, aad, err := r.cipher(field)
	if err != nil {
		return nil, err
	}
	return aead.Seal(nil, nil, data, aad), nil
}

func (r *AdminMCPResult) Open(retry bool) ([]byte, error) {
	field, data := "payload", r.Payload
	if retry {
		field, data = "args", r.Args
	}
	aead, aad, err := r.cipher(field)
	if err != nil {
		return nil, err
	}
	return aead.Open(nil, nil, data, aad)
}

func (r *AdminMCPResult) SaveTemporary(args, payload []byte) error {
	now := time.Now()
	r.ID = uuid.NewString()
	r.CreatedAt, r.ExpiresAt = now.Unix(), now.Add(30*time.Minute).Unix()
	var err error
	if r.Args, err = r.seal("args", args); err != nil {
		return err
	}
	if r.Payload, err = r.seal("payload", payload); err != nil {
		return err
	}
	if err := DB.Where("expires_at <= ?", r.CreatedAt).Delete(&AdminMCPResult{}).Error; err != nil {
		return err
	}
	return DB.Create(r).Error
}

// A browser session has no MCP token; it must own the still-active grant.
func GetAdminMCPResult(id string, userID, grantID int, file bool) (*AdminMCPResult, error) {
	now := time.Now().Unix()
	query := DB.Where("id = ? AND user_id = ? AND expires_at > ?", id, userID, now)
	if file {
		query = query.Where("kind IN ?", []string{"csv", "proof"})
	} else {
		query = query.Where("grant_id = ? AND kind IN ?", grantID, []string{"job", "page"})
	}
	var result AdminMCPResult
	if err := query.Take(&result).Error; err != nil {
		return nil, err
	}
	var grant AdminMCPGrant
	if err := DB.Select("scope").Where("id = ? AND user_id = ? AND revoked_at = 0 AND (expires_at = 0 OR expires_at > ?)", result.GrantID, userID, now).Take(&grant).Error; err != nil {
		return nil, err
	}
	result.Scope = grant.Scope
	return &result, nil
}

// First terminal transition wins, even if another instance cancels the job.
func (r *AdminMCPResult) Finish(state string, payload []byte) (bool, error) {
	sealed, err := r.seal("payload", payload)
	if err != nil {
		return false, err
	}
	values := map[string]any{"state": state, "payload": sealed}
	if state == "completed" {
		values["args"] = nil
	}
	result := DB.Model(&AdminMCPResult{}).Where("id = ? AND state = ? AND expires_at > ?", r.ID, "running", time.Now().Unix()).Updates(values)
	return result.RowsAffected == 1, result.Error
}
