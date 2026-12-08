package service

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"gorm.io/gorm"
)

// BoxAI runs one OAuth 2.1 authorization code server (PKCE S256 only, public
// clients only). BoxAI Connect, the user MCP and the Admin MCP are separate
// audiences of it: each has its own endpoints, clients and credential, and a
// request, code or client made for one audience is never accepted by another.
// Only the credential each audience issues on redemption differs.

const (
	OAuthAudienceConnect  = "connect"
	OAuthAudienceMCP      = "mcp"
	OAuthAudienceAdminMCP = "admin_mcp"

	oauthAuthorizationTTL = 10 * time.Minute
	oauthMaxStateLen      = 512
)

var ErrOAuthInvalidGrant = errors.New("invalid authorization grant")

// ErrOAuthInsufficientRole means the signed-in account may not approve this
// audience, such as a non-administrator approving an Admin MCP client.
var ErrOAuthInsufficientRole = errors.New("this account cannot approve the client")

// oauthAudienceMinRole is the role an account needs to approve, and later
// redeem, a code of each audience.
var oauthAudienceMinRole = map[string]int{
	OAuthAudienceConnect:  common.RoleCommonUser,
	OAuthAudienceMCP:      common.RoleCommonUser,
	OAuthAudienceAdminMCP: common.RoleAdminUser,
}

// oauthClientRegistry issues stateless client_ids: the client's name and
// redirect URIs, signed with the server secret, so no table grows with every
// client that registers and never comes back. The prefix and MAC key differ
// per audience, so one audience's client_id never verifies for another.
type oauthClientRegistry struct {
	prefix string
	macKey string
}

var (
	mcpClients      = oauthClientRegistry{prefix: "mcp1.", macKey: "mcp-client-v1:"}
	adminMCPClients = oauthClientRegistry{prefix: "amcp1.", macKey: "admin-mcp-v1:client:"}
)

func (r oauthClientRegistry) signature(secret, body string) string {
	mac := hmac.New(sha256.New, []byte(r.macKey+secret))
	mac.Write([]byte(body))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (r oauthClientRegistry) register(name string, redirectURIs []string) (string, MCPClient, error) {
	client := MCPClient{Name: normalizeMCPClientName(name)}
	if len(redirectURIs) == 0 || len(redirectURIs) > mcpMaxRedirectURIs {
		return "", client, ErrMCPInvalidClient
	}
	for _, raw := range redirectURIs {
		if validateMCPRedirect(raw) != nil {
			return "", client, ErrMCPInvalidClient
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
	return r.prefix + body + "." + r.signature(secret, body), client, nil
}

func (r oauthClientRegistry) parse(clientID string) (MCPClient, error) {
	var client MCPClient
	secret := mediaFetchSecret()
	rest, ok := strings.CutPrefix(clientID, r.prefix)
	if !ok || secret == "" {
		return client, ErrMCPInvalidClient
	}
	body, signature, ok := strings.Cut(rest, ".")
	if !ok || !hmac.Equal([]byte(signature), []byte(r.signature(secret, body))) {
		return client, ErrMCPInvalidClient
	}
	payload, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil || common.Unmarshal(payload, &client) != nil || len(client.RedirectURIs) == 0 {
		return client, ErrMCPInvalidClient
	}
	return client, nil
}

// createOAuthAuthorization stores a pending approval once the audience has
// validated its client and redirect_uri.
func createOAuthAuthorization(audience, clientID, clientName, redirect, challenge, method, state string) (*model.OAuthAuthorization, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(challenge)
	if err != nil || len(decoded) != sha256.Size || method != "S256" || len(state) > oauthMaxStateLen {
		return nil, ErrOAuthInvalidGrant
	}
	id, err := opaque(24)
	if err != nil {
		return nil, err
	}
	a := &model.OAuthAuthorization{
		ID: id, Audience: audience, ClientIDHash: secretHash(clientID), ClientName: clientName,
		RedirectURI: redirect, CodeChallenge: challenge, State: state, Status: "pending",
		ExpiresAt: time.Now().Add(oauthAuthorizationTTL).Unix(),
	}
	return a, model.DB.Create(a).Error
}

// GetOAuthAuthorization returns an unexpired request of the audience.
func GetOAuthAuthorization(audience, id string) (*model.OAuthAuthorization, error) {
	var a model.OAuthAuthorization
	if err := model.DB.Where("id = ? AND audience = ? AND expires_at > ?", id, audience, time.Now().Unix()).First(&a).Error; err != nil {
		return nil, ErrOAuthInvalidGrant
	}
	return &a, nil
}

// enabledOAuthUser loads the account behind a decision or redemption; a
// disabled or deleted account can do neither.
func enabledOAuthUser(tx *gorm.DB, userID int) (*model.User, error) {
	var user model.User
	if userID <= 0 || tx.Where("id = ? AND status = ?", userID, common.UserStatusEnabled).First(&user).Error != nil {
		return nil, ErrOAuthInvalidGrant
	}
	return &user, nil
}

// DecideOAuthAuthorization records the signed-in user's decision once and
// returns the authorization code when approved.
func DecideOAuthAuthorization(audience, id string, userID int, approve bool) (string, *model.OAuthAuthorization, error) {
	a, err := GetOAuthAuthorization(audience, id)
	if err != nil {
		return "", nil, err
	}
	user, err := enabledOAuthUser(model.DB, userID)
	if err != nil {
		return "", nil, err
	}
	if approve && user.Role < oauthAudienceMinRole[audience] {
		return "", nil, ErrOAuthInsufficientRole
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
	r := model.DB.Model(&model.OAuthAuthorization{}).
		Where("id = ? AND audience = ? AND status = ? AND expires_at > ?", id, audience, "pending", time.Now().Unix()).
		Updates(updates)
	if r.Error != nil {
		return "", nil, r.Error
	}
	if r.RowsAffected != 1 {
		return "", nil, ErrOAuthInvalidGrant
	}
	a.Status, a.UserID = status, userID
	return code, a, nil
}

// redeemOAuthCode claims an approved code exactly once, verifies the PKCE
// verifier, client and redirect_uri, rechecks the approving account, and runs
// issue in the same transaction so a failed issue leaves the code unclaimed.
func redeemOAuthCode(audience, clientID, code, verifier, redirect string, issue func(tx *gorm.DB, user *model.User, a *model.OAuthAuthorization) error) error {
	if !validPKCEValue(code, 43, 43) || !validPKCEValue(verifier, 43, 128) {
		return ErrOAuthInvalidGrant
	}
	challengeBytes := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(challengeBytes[:])
	codeHash := secretHash(code)
	return model.DB.Transaction(func(tx *gorm.DB) error {
		// Claim first: this serializes SQLite writers and makes the code
		// single-use on every supported database.
		r := tx.Model(&model.OAuthAuthorization{}).
			Where("code_hash = ? AND audience = ? AND client_id_hash = ? AND redirect_uri = ? AND status = ? AND expires_at > ?",
				codeHash, audience, secretHash(clientID), redirect, "approved", time.Now().Unix()).
			Update("status", "consumed")
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected != 1 {
			return ErrOAuthInvalidGrant
		}
		var a model.OAuthAuthorization
		if err := tx.Where("code_hash = ?", codeHash).First(&a).Error; err != nil {
			return err
		}
		// MySQL may compare varchar case-insensitively; recheck byte-for-byte.
		if a.CodeHash == nil || subtle.ConstantTimeCompare([]byte(*a.CodeHash), []byte(codeHash)) != 1 ||
			subtle.ConstantTimeCompare([]byte(a.CodeChallenge), []byte(challenge)) != 1 ||
			a.RedirectURI != redirect || a.Audience != audience {
			return ErrOAuthInvalidGrant
		}
		user, err := enabledOAuthUser(tx, a.UserID)
		if err != nil {
			return err
		}
		if user.Role < oauthAudienceMinRole[audience] {
			return ErrOAuthInsufficientRole
		}
		return issue(tx, user, &a)
	})
}

func validPKCEValue(value string, minLength, maxLength int) bool {
	if len(value) < minLength || len(value) > maxLength {
		return false
	}
	for _, char := range value {
		if (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') ||
			(char >= '0' && char <= '9') || char == '-' || char == '.' || char == '_' || char == '~' {
			continue
		}
		return false
	}
	return true
}

func opaque(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func secretHash(s string) string {
	h := sha256.Sum256([]byte(s))
	return base64.RawURLEncoding.EncodeToString(h[:])
}

// validateConnectRedirect accepts only BoxAI Connect's loopback callback on an explicit
// port, at either the RFC 8252 /callback path or the older /auth/callback.
func validateConnectRedirect(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return errors.New("invalid redirect_uri")
	}
	validPath := u.Path == "/auth/callback" || u.Path == "/callback"
	if u.Scheme != "http" || u.Hostname() != "127.0.0.1" || !validPath || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return errors.New("invalid redirect_uri")
	}
	_, p, err := net.SplitHostPort(u.Host)
	if err != nil {
		return errors.New("redirect_uri requires a port")
	}
	port, err := strconv.Atoi(p)
	if err != nil || port < 1 || port > 65535 {
		return errors.New("invalid redirect_uri port")
	}
	return nil
}
