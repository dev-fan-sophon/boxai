package service

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/model"
)

// Admin MCP secrets let an administrator hand a key to an operation without
// the AI client ever seeing it: the client asks for a secret, the admin types
// it into a console dialog, and operations receive it through a reference
// that the server replaces just before running the console route.

var ErrAdminMCPSecretNotFound = errors.New("secret request not found or expired")
var ErrAdminMCPSecretPending = errors.New("the administrator has not entered this secret yet")

const (
	adminMCPSecretPrefix   = "sec_"
	adminMCPSecretTTL      = 30 * time.Minute
	AdminMCPSecretMaxBytes = 64 << 10
)

func adminMCPSecretAEAD() (cipher.AEAD, error) {
	secret := mediaFetchSecret()
	if secret == "" {
		return nil, errors.New("server secret is not configured")
	}
	key := sha256.Sum256([]byte("admin-mcp-secret-v1:" + secret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// CreateAdminMCPSecretRequest opens a request the administrator fills in the
// console. Expired requests are swept on the way.
func CreateAdminMCPSecretRequest(userID, grantID int, clientName, label string) (*model.AdminMCPSecret, error) {
	now := time.Now()
	model.DB.Where("expires_at < ?", now.Unix()).Delete(&model.AdminMCPSecret{})
	id, err := opaque(24)
	if err != nil {
		return nil, err
	}
	label = strings.TrimSpace(label)
	if runes := []rune(label); len(runes) > 200 {
		label = string(runes[:200])
	}
	request := &model.AdminMCPSecret{
		ID: adminMCPSecretPrefix + id, UserID: userID, GrantID: grantID, ClientName: clientName,
		Label: label, Status: "pending", CreatedAt: now.Unix(), ExpiresAt: now.Add(adminMCPSecretTTL).Unix(),
	}
	return request, model.DB.Create(request).Error
}

// GetAdminMCPSecretRequest returns a live request owned by the user.
func GetAdminMCPSecretRequest(id string, userID int) (*model.AdminMCPSecret, error) {
	var request model.AdminMCPSecret
	if !strings.HasPrefix(id, adminMCPSecretPrefix) || userID <= 0 ||
		model.DB.Where("id = ? AND user_id = ? AND expires_at > ?", id, userID, time.Now().Unix()).First(&request).Error != nil ||
		request.ID != id {
		return nil, ErrAdminMCPSecretNotFound
	}
	return &request, nil
}

// StoreAdminMCPSecret seals the value the administrator entered.
func StoreAdminMCPSecret(id string, userID int, value string) error {
	if value == "" || len(value) > AdminMCPSecretMaxBytes {
		return errors.New("enter a value up to 64 KB")
	}
	request, err := GetAdminMCPSecretRequest(id, userID)
	if err != nil {
		return err
	}
	aead, err := adminMCPSecretAEAD()
	if err != nil {
		return err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	// The request id is the associated data, so a sealed value cannot be
	// moved to another request.
	sealed := aead.Seal(nonce, nonce, []byte(value), []byte(request.ID))
	return model.DB.Model(&model.AdminMCPSecret{}).Where("id = ? AND user_id = ?", request.ID, userID).
		Updates(map[string]any{"sealed": base64.RawStdEncoding.EncodeToString(sealed), "status": "ready"}).Error
}

// ResolveAdminMCPSecret opens a ready secret for the user's own operation.
func ResolveAdminMCPSecret(id string, userID, grantID int) (string, error) {
	request, err := GetAdminMCPSecretRequest(id, userID)
	if err != nil {
		return "", err
	}
	if request.GrantID != grantID {
		return "", ErrAdminMCPSecretNotFound
	}
	if request.Status != "ready" {
		return "", ErrAdminMCPSecretPending
	}
	aead, err := adminMCPSecretAEAD()
	if err != nil {
		return "", err
	}
	sealed, err := base64.RawStdEncoding.DecodeString(request.Sealed)
	if err != nil || len(sealed) < aead.NonceSize() {
		return "", ErrAdminMCPSecretNotFound
	}
	plain, err := aead.Open(nil, sealed[:aead.NonceSize()], sealed[aead.NonceSize():], []byte(request.ID))
	if err != nil {
		return "", ErrAdminMCPSecretNotFound
	}
	return string(plain), nil
}
