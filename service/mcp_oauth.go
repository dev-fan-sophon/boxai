package service

import (
	"errors"
	"net"
	"net/url"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"gorm.io/gorm"
)

// BoxAI MCP authorizes clients through the MCP audience of the authorization
// code server (the MCP authorization spec): a client registers itself
// (RFC 7591), the user approves it in the browser, and the code is exchanged
// with PKCE for an ordinary relay key, so billing, limits and revocation work
// exactly as for keys made in the console.

// ErrMCPInvalidClient rejects an unknown, forged or other-audience client_id,
// or a redirect_uri the client did not register.
var ErrMCPInvalidClient = errors.New("invalid MCP client")

const (
	mcpMaxRedirectURIs    = 8
	mcpMaxRedirectURILen  = 512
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
	return mcpClients.register(name, redirectURIs)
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
func CreateMCPAuthorization(clientID, redirect, challenge, method, state string) (*model.OAuthAuthorization, error) {
	client, err := mcpClients.parse(clientID)
	if err != nil {
		return nil, err
	}
	if !mcpRedirectRegistered(client, redirect) {
		return nil, ErrMCPInvalidClient
	}
	return createOAuthAuthorization(OAuthAudienceMCP, clientID, client.Name, redirect, challenge, method, state)
}

// ExchangeMCPCode redeems an approved code once and mints the client's key,
// named after the client so the user can find and revoke it in Keys.
func ExchangeMCPCode(clientID, code, verifier, redirect string) (string, error) {
	var key string
	err := redeemOAuthCode(OAuthAudienceMCP, clientID, code, verifier, redirect, func(tx *gorm.DB, user *model.User, a *model.OAuthAuthorization) error {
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
