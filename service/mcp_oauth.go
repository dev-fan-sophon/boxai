package service

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net"
	"net/url"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"gorm.io/gorm"
)

// BoxAI MCP authorizes clients with OAuth 2.1 (the MCP authorization spec):
// a client registers itself (RFC 7591), the user approves it in the browser,
// and the code is exchanged with PKCE for an ordinary relay key, so billing,
// limits and revocation work exactly as for keys made in the console.
//
// Registration is stateless: the client_id carries the client's name and
// redirect URIs, signed with the server secret, so no table grows with every
// client that registers and never comes back.

var ErrMCPInvalidClient = errors.New("invalid MCP client")
var ErrMCPInvalidGrant = errors.New("invalid MCP grant")

const (
	mcpClientPrefix       = "mcp1."
	mcpMaxRedirectURIs    = 8
	mcpMaxRedirectURILen  = 512
	mcpAuthorizationTTL   = 10 * time.Minute
	mcpTokenNamePrefix    = "MCP · "
	mcpDefaultClientName  = "MCP client"
	mcpMaxClientNameRunes = 60
)

// MCPClient is a registered MCP client as its client_id describes it.
type MCPClient struct {
	Name         string   `json:"n"`
	RedirectURIs []string `json:"r"`
}

// RegisterMCPClient validates a registration and returns its client_id.
func RegisterMCPClient(name string, redirectURIs []string) (string, MCPClient, error) {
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
	return mcpClientPrefix + body + "." + mcpClientSignature(secret, body), client, nil
}

// ParseMCPClient verifies a client_id and returns what it registered.
func ParseMCPClient(clientID string) (MCPClient, error) {
	var client MCPClient
	secret := mediaFetchSecret()
	rest, ok := strings.CutPrefix(clientID, mcpClientPrefix)
	if !ok || secret == "" {
		return client, ErrMCPInvalidClient
	}
	body, signature, ok := strings.Cut(rest, ".")
	if !ok || !hmac.Equal([]byte(signature), []byte(mcpClientSignature(secret, body))) {
		return client, ErrMCPInvalidClient
	}
	payload, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil || common.Unmarshal(payload, &client) != nil || len(client.RedirectURIs) == 0 {
		return client, ErrMCPInvalidClient
	}
	return client, nil
}

func mcpClientSignature(secret, body string) string {
	mac := hmac.New(sha256.New, []byte("mcp-client-v1:"+secret))
	mac.Write([]byte(body))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func normalizeMCPClientName(name string) string {
	name = strings.Join(strings.FieldsFunc(name, func(r rune) bool { return r < ' ' || r == 0x7f || r == ' ' }), " ")
	if name == "" {
		return mcpDefaultClientName
	}
	if runes := []rune(name); len(runes) > mcpMaxClientNameRunes {
		name = string(runes[:mcpMaxClientNameRunes])
	}
	return name
}

// validateMCPRedirect accepts https redirects, http only to a loopback
// address, and an app's own scheme (cursor://, vscode://). Script-capable
// and file schemes are refused.
func validateMCPRedirect(raw string) error {
	if raw == "" || len(raw) > mcpMaxRedirectURILen {
		return errors.New("invalid redirect_uri")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Fragment != "" || u.User != nil || u.Scheme == "" {
		return errors.New("invalid redirect_uri")
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
		if u.Host == "" {
			return errors.New("invalid redirect_uri")
		}
	case "http":
		if !isLoopbackHost(u.Hostname()) {
			return errors.New("http redirect_uri must be a loopback address")
		}
	case "javascript", "data", "file", "vbscript", "blob", "about":
		return errors.New("invalid redirect_uri scheme")
	default:
		// Private-use scheme (RFC 8252 §7.1): reverse-domain or app name.
		if !strings.ContainsAny(u.Scheme, ".") && len(u.Scheme) < 3 {
			return errors.New("invalid redirect_uri scheme")
		}
	}
	return nil
}

func isLoopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// mcpRedirectRegistered matches a request's redirect_uri to the registered
// ones; a loopback redirect may use any port (RFC 8252 §7.3).
func mcpRedirectRegistered(client MCPClient, redirect string) bool {
	given, err := url.Parse(redirect)
	if err != nil {
		return false
	}
	for _, registered := range client.RedirectURIs {
		if registered == redirect {
			return true
		}
		want, err := url.Parse(registered)
		if err != nil || want.Scheme != "http" || !isLoopbackHost(want.Hostname()) {
			continue
		}
		if given.Scheme == "http" && given.Hostname() == want.Hostname() && given.Path == want.Path && given.RawQuery == want.RawQuery {
			return true
		}
	}
	return false
}

// CreateMCPAuthorization starts a browser approval for a registered client.
func CreateMCPAuthorization(clientID, redirect, challenge, method, state string) (*model.MCPAuthorization, error) {
	client, err := ParseMCPClient(clientID)
	if err != nil {
		return nil, err
	}
	if !mcpRedirectRegistered(client, redirect) {
		return nil, ErrMCPInvalidClient
	}
	decoded, err := base64.RawURLEncoding.DecodeString(challenge)
	if err != nil || len(decoded) != 32 || method != "S256" || len(state) > 512 {
		return nil, ErrMCPInvalidGrant
	}
	id, err := opaque(24)
	if err != nil {
		return nil, err
	}
	a := &model.MCPAuthorization{
		ID: id, ClientIDHash: secretHash(clientID), ClientName: client.Name, RedirectURI: redirect,
		CodeChallenge: challenge, State: state, Status: "pending",
		ExpiresAt: time.Now().Add(mcpAuthorizationTTL).Unix(),
	}
	return a, model.DB.Create(a).Error
}

func GetMCPAuthorization(id string) (*model.MCPAuthorization, error) {
	var a model.MCPAuthorization
	if err := model.DB.Where("id = ? AND expires_at > ?", id, time.Now().Unix()).First(&a).Error; err != nil {
		return nil, ErrMCPInvalidGrant
	}
	return &a, nil
}

// DecideMCPAuthorization records the signed-in user's decision and returns
// the authorization code when approved.
func DecideMCPAuthorization(id string, userID int, approve bool) (string, *model.MCPAuthorization, error) {
	a, err := GetMCPAuthorization(id)
	if err != nil {
		return "", nil, err
	}
	var user model.User
	if userID <= 0 || model.DB.Where("id = ? AND status = ?", userID, common.UserStatusEnabled).First(&user).Error != nil {
		return "", nil, ErrMCPInvalidGrant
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
	r := model.DB.Model(&model.MCPAuthorization{}).Where("id = ? AND status = ? AND expires_at > ?", id, "pending", time.Now().Unix()).Updates(updates)
	if r.Error != nil {
		return "", nil, r.Error
	}
	if r.RowsAffected != 1 {
		return "", nil, ErrMCPInvalidGrant
	}
	a.Status, a.UserID = status, userID
	return code, a, nil
}

// ExchangeMCPCode redeems an approved code once and mints the client's key,
// named after the client so the user can find and revoke it in Keys.
func ExchangeMCPCode(clientID, code, verifier, redirect string) (string, error) {
	if !validPKCEValue(code, 43, 43) || !validPKCEValue(verifier, 43, 128) {
		return "", ErrMCPInvalidGrant
	}
	challengeBytes := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(challengeBytes[:])
	var key string
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		// Claim first so the code is single-use on every supported database.
		r := tx.Model(&model.MCPAuthorization{}).
			Where("code_hash = ? AND client_id_hash = ? AND redirect_uri = ? AND status = ? AND expires_at > ?", secretHash(code), secretHash(clientID), redirect, "approved", time.Now().Unix()).
			Update("status", "consumed")
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected != 1 {
			return ErrMCPInvalidGrant
		}
		var a model.MCPAuthorization
		if err := tx.Where("code_hash = ?", secretHash(code)).First(&a).Error; err != nil {
			return err
		}
		// MySQL may compare varchar case-insensitively; recheck byte-for-byte.
		if a.CodeHash == nil || subtle.ConstantTimeCompare([]byte(*a.CodeHash), []byte(secretHash(code))) != 1 ||
			subtle.ConstantTimeCompare([]byte(a.CodeChallenge), []byte(challenge)) != 1 || a.RedirectURI != redirect {
			return ErrMCPInvalidGrant
		}
		var user model.User
		if err := tx.Where("id = ? AND status = ?", a.UserID, common.UserStatusEnabled).First(&user).Error; err != nil {
			return ErrMCPInvalidGrant
		}
		var err error
		key, err = common.GenerateKey()
		if err != nil {
			return err
		}
		now := common.GetTimestamp()
		return tx.Create(&model.Token{
			UserId: user.Id, Name: mcpTokenNamePrefix + a.ClientName, Key: key, Status: common.TokenStatusEnabled,
			CreatedTime: now, AccessedTime: now, ExpiredTime: -1, UnlimitedQuota: true,
		}).Error
	})
	if err != nil {
		return "", err
	}
	return "sk-" + key, nil
}
