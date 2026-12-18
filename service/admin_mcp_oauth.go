package service

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"gorm.io/gorm"
)

// Admin MCP authorizes clients through the Admin MCP audience of the
// authorization code server, issuer <origin>/admin-mcp. It shares no clients,
// requests or credentials with the user MCP: approval needs an admin account,
// and the code exchanges for an admin grant token that only /admin-mcp
// accepts (never a relay key).

var ErrAdminMCPInvalidGrant = errors.New("invalid admin MCP grant")
var ErrAdminMCPNotAdmin = errors.New("admin MCP needs an administrator account")

const (
	adminMCPTokenPrefix     = "bxadm_"
	adminMCPGrantTouchEvery = 60
)

// RegisterAdminMCPClient validates a registration and returns its client_id.
func RegisterAdminMCPClient(name string, redirectURIs []string) (string, MCPClient, error) {
	return adminMCPClients.register(name, redirectURIs)
}

// adminMCPSignature signs admin MCP confirmation codes; the purpose keeps a
// signature for one use from verifying as another.
func adminMCPSignature(secret, purpose, body string) string {
	mac := hmac.New(sha256.New, []byte("admin-mcp-v1:"+purpose+":"+secret))
	mac.Write([]byte(body))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// CreateAdminMCPAuthorization starts a browser approval for a registered client.
func CreateAdminMCPAuthorization(clientID, redirect, challenge, method, state string) (*model.OAuthAuthorization, error) {
	client, err := adminMCPClients.parse(clientID)
	if err != nil {
		return nil, err
	}
	if !mcpRedirectRegistered(client, redirect) {
		return nil, ErrMCPInvalidClient
	}
	return createOAuthAuthorization(OAuthAudienceAdminMCP, clientID, client.Name, redirect, challenge, method, state)
}

// ExchangeAdminMCPCode redeems an approved code once and returns a new admin
// grant token.
func ExchangeAdminMCPCode(clientID, code, verifier, redirect string) (string, error) {
	var token string
	err := redeemOAuthCode(OAuthAudienceAdminMCP, clientID, code, verifier, redirect, func(tx *gorm.DB, user *model.User, a *model.OAuthAuthorization) error {
		secret, err := opaque(32)
		if err != nil {
			return err
		}
		token = adminMCPTokenPrefix + secret
		now := time.Now().Unix()
		return tx.Create(&model.AdminMCPGrant{
			UserID: user.Id, ClientName: a.ClientName, TokenHash: secretHash(token), CreatedAt: now, LastUsedAt: now,
		}).Error
	})
	if err != nil {
		return "", err
	}
	return token, nil
}

// AuthenticateAdminMCPToken resolves a bearer token to its live grant and an
// enabled administrator. Demoted or banned admins lose access at once.
func AuthenticateAdminMCPToken(token string) (*model.AdminMCPGrant, *model.User, error) {
	if !strings.HasPrefix(token, adminMCPTokenPrefix) {
		return nil, nil, ErrAdminMCPInvalidGrant
	}
	var grant model.AdminMCPGrant
	if err := model.DB.Where("token_hash = ? AND revoked_at = 0 AND (expires_at = 0 OR expires_at > ?)", secretHash(token), time.Now().Unix()).First(&grant).Error; err != nil {
		return nil, nil, ErrAdminMCPInvalidGrant
	}
	// MySQL may compare varchar case-insensitively; recheck byte-for-byte.
	if subtle.ConstantTimeCompare([]byte(grant.TokenHash), []byte(secretHash(token))) != 1 {
		return nil, nil, ErrAdminMCPInvalidGrant
	}
	user, err := model.GetUserById(grant.UserID, false)
	if err != nil || user.Status != common.UserStatusEnabled || user.Role < common.RoleAdminUser {
		return nil, nil, ErrAdminMCPNotAdmin
	}
	if now := time.Now().Unix(); now-grant.LastUsedAt >= adminMCPGrantTouchEvery {
		model.DB.Model(&model.AdminMCPGrant{}).Where("id = ?", grant.ID).Update("last_used_at", now)
		grant.LastUsedAt = now
	}
	return &grant, user, nil
}

// AdminMCPConfirmationCode binds a confirmation to one grant, operation and
// argument set for ten minutes.
func AdminMCPConfirmationCode(grantID int, operation, canonicalArgs string, expiresAt int64) (string, error) {
	secret := mediaFetchSecret()
	if secret == "" {
		return "", errors.New("server secret is not configured")
	}
	expires := strconv.FormatInt(expiresAt, 10)
	body := strings.Join([]string{strconv.Itoa(grantID), operation, canonicalArgs, expires}, "\n")
	return expires + "." + adminMCPSignature(secret, "confirm", body), nil
}

// VerifyAdminMCPConfirmationCode checks a code made by AdminMCPConfirmationCode.
func VerifyAdminMCPConfirmationCode(code string, grantID int, operation, canonicalArgs string) bool {
	expiresRaw, _, ok := strings.Cut(code, ".")
	if !ok {
		return false
	}
	expiresAt, err := strconv.ParseInt(expiresRaw, 10, 64)
	if err != nil || expiresAt <= time.Now().Unix() {
		return false
	}
	want, err := AdminMCPConfirmationCode(grantID, operation, canonicalArgs, expiresAt)
	return err == nil && hmac.Equal([]byte(want), []byte(code))
}

// AdminMCPSecretHash hashes a value the way grants and codes are stored.
func AdminMCPSecretHash(value string) string {
	return secretHash(value)
}
