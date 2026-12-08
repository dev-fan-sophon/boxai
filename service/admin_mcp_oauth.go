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

// Admin MCP authorizes clients with its own OAuth 2.1 server, issuer
// <origin>/admin-mcp. It shares no clients, requests or credentials with the
// user MCP: approval needs an admin account, and the code exchanges for an
// admin grant token that only /admin-mcp accepts (never a relay key).

var ErrAdminMCPInvalidClient = errors.New("invalid admin MCP client")
var ErrAdminMCPInvalidGrant = errors.New("invalid admin MCP grant")
var ErrAdminMCPNotAdmin = errors.New("admin MCP needs an administrator account")

const (
	adminMCPClientPrefix     = "amcp1."
	adminMCPTokenPrefix      = "bxadm_"
	adminMCPAuthorizationTTL = 10 * time.Minute
	adminMCPGrantTouchEvery  = 60
)

// RegisterAdminMCPClient validates a registration and returns its client_id.
// Like the user MCP, registration is stateless: the signed client_id carries
// the client's name and redirect URIs.
func RegisterAdminMCPClient(name string, redirectURIs []string) (string, MCPClient, error) {
	client := MCPClient{Name: normalizeMCPClientName(name)}
	if len(redirectURIs) == 0 || len(redirectURIs) > mcpMaxRedirectURIs {
		return "", client, ErrAdminMCPInvalidClient
	}
	for _, raw := range redirectURIs {
		if validateMCPRedirect(raw) != nil {
			return "", client, ErrAdminMCPInvalidClient
		}
		client.RedirectURIs = append(client.RedirectURIs, raw)
	}
	secret := mediaFetchSecret()
	if secret == "" {
		return "", client, errors.New("server secret is not configured")
	}
	payload, err := common.Marshal(client)
	if err != nil {
		return "", client, err
	}
	body := base64.RawURLEncoding.EncodeToString(payload)
	return adminMCPClientPrefix + body + "." + adminMCPSignature(secret, "client", body), client, nil
}

func parseAdminMCPClient(clientID string) (MCPClient, error) {
	var client MCPClient
	secret := mediaFetchSecret()
	rest, ok := strings.CutPrefix(clientID, adminMCPClientPrefix)
	if !ok || secret == "" {
		return client, ErrAdminMCPInvalidClient
	}
	body, signature, ok := strings.Cut(rest, ".")
	if !ok || !hmac.Equal([]byte(signature), []byte(adminMCPSignature(secret, "client", body))) {
		return client, ErrAdminMCPInvalidClient
	}
	payload, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil || common.Unmarshal(payload, &client) != nil || len(client.RedirectURIs) == 0 {
		return client, ErrAdminMCPInvalidClient
	}
	return client, nil
}

// adminMCPSignature signs admin MCP values; the purpose keeps a signature for
// one use (client ids, confirmation codes) from verifying as another.
func adminMCPSignature(secret, purpose, body string) string {
	mac := hmac.New(sha256.New, []byte("admin-mcp-v1:"+purpose+":"+secret))
	mac.Write([]byte(body))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// CreateAdminMCPAuthorization starts a browser approval for a registered client.
func CreateAdminMCPAuthorization(clientID, redirect, challenge, method, state string) (*model.AdminMCPAuthorization, error) {
	client, err := parseAdminMCPClient(clientID)
	if err != nil {
		return nil, err
	}
	if !mcpRedirectRegistered(client, redirect) {
		return nil, ErrAdminMCPInvalidClient
	}
	decoded, err := base64.RawURLEncoding.DecodeString(challenge)
	if err != nil || len(decoded) != 32 || method != "S256" || len(state) > 512 {
		return nil, ErrAdminMCPInvalidGrant
	}
	id, err := opaque(24)
	if err != nil {
		return nil, err
	}
	a := &model.AdminMCPAuthorization{
		ID: id, ClientIDHash: secretHash(clientID), ClientName: client.Name, RedirectURI: redirect,
		CodeChallenge: challenge, State: state, Status: "pending",
		ExpiresAt: time.Now().Add(adminMCPAuthorizationTTL).Unix(),
	}
	return a, model.DB.Create(a).Error
}

func GetAdminMCPAuthorization(id string) (*model.AdminMCPAuthorization, error) {
	var a model.AdminMCPAuthorization
	if err := model.DB.Where("id = ? AND expires_at > ?", id, time.Now().Unix()).First(&a).Error; err != nil {
		return nil, ErrAdminMCPInvalidGrant
	}
	return &a, nil
}

// DecideAdminMCPAuthorization records an administrator's decision and returns
// the authorization code when approved.
func DecideAdminMCPAuthorization(id string, userID int, approve bool) (string, *model.AdminMCPAuthorization, error) {
	a, err := GetAdminMCPAuthorization(id)
	if err != nil {
		return "", nil, err
	}
	var user model.User
	if userID <= 0 || model.DB.Where("id = ? AND status = ?", userID, common.UserStatusEnabled).First(&user).Error != nil {
		return "", nil, ErrAdminMCPInvalidGrant
	}
	if approve && user.Role < common.RoleAdminUser {
		return "", nil, ErrAdminMCPNotAdmin
	}
	status, code := "denied", ""
	updates := map[string]any{"status": status, "user_id": userID}
	if approve {
		code, err = opaque(32)
		if err != nil {
			return "", nil, err
		}
		status = "approved"
		updates["status"], updates["code_hash"] = status, secretHash(code)
	}
	r := model.DB.Model(&model.AdminMCPAuthorization{}).Where("id = ? AND status = ? AND expires_at > ?", id, "pending", time.Now().Unix()).Updates(updates)
	if r.Error != nil {
		return "", nil, r.Error
	}
	if r.RowsAffected != 1 {
		return "", nil, ErrAdminMCPInvalidGrant
	}
	a.Status, a.UserID = status, userID
	return code, a, nil
}

// ExchangeAdminMCPCode redeems an approved code once and returns a new admin
// grant token.
func ExchangeAdminMCPCode(clientID, code, verifier, redirect string) (string, error) {
	if !validPKCEValue(code, 43, 43) || !validPKCEValue(verifier, 43, 128) {
		return "", ErrAdminMCPInvalidGrant
	}
	challengeBytes := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(challengeBytes[:])
	var token string
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		// Claim first so the code is single-use on every supported database.
		r := tx.Model(&model.AdminMCPAuthorization{}).
			Where("code_hash = ? AND client_id_hash = ? AND redirect_uri = ? AND status = ? AND expires_at > ?", secretHash(code), secretHash(clientID), redirect, "approved", time.Now().Unix()).
			Update("status", "consumed")
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected != 1 {
			return ErrAdminMCPInvalidGrant
		}
		var a model.AdminMCPAuthorization
		if err := tx.Where("code_hash = ?", secretHash(code)).First(&a).Error; err != nil {
			return err
		}
		// MySQL may compare varchar case-insensitively; recheck byte-for-byte.
		if a.CodeHash == nil || subtle.ConstantTimeCompare([]byte(*a.CodeHash), []byte(secretHash(code))) != 1 ||
			subtle.ConstantTimeCompare([]byte(a.CodeChallenge), []byte(challenge)) != 1 || a.RedirectURI != redirect {
			return ErrAdminMCPInvalidGrant
		}
		var user model.User
		if err := tx.Where("id = ? AND status = ?", a.UserID, common.UserStatusEnabled).First(&user).Error; err != nil {
			return ErrAdminMCPInvalidGrant
		}
		if user.Role < common.RoleAdminUser {
			return ErrAdminMCPNotAdmin
		}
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
	if err := model.DB.Where("token_hash = ? AND revoked_at = ?", secretHash(token), 0).First(&grant).Error; err != nil {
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
