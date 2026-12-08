package controller

import (
	"errors"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/dev-fan-sophon/boxai/service"
)

// OAuth 2.1 for BoxAI Admin MCP. Its issuer is <origin>/admin-mcp, so
// metadata lives at the path-inserted well-known URLs (RFC 8414 §3) and never
// shares clients, approvals or credentials with the user MCP at /mcp.

const adminMCPOAuthScope = "admin"

func adminMCPIssuer(c *gin.Context) string {
	return publicOrigin(c) + "/admin-mcp"
}

// AdminMCPResourceMetadataURL is where a 401 from /admin-mcp points the client.
func AdminMCPResourceMetadataURL(c *gin.Context) string {
	return publicOrigin(c) + "/.well-known/oauth-protected-resource/admin-mcp"
}

func GetAdminMCPProtectedResourceMetadata(c *gin.Context) {
	c.Header("Cache-Control", "public, max-age=3600")
	c.JSON(http.StatusOK, gin.H{
		"resource":                 publicOrigin(c) + "/admin-mcp",
		"authorization_servers":    []string{adminMCPIssuer(c)},
		"scopes_supported":         []string{adminMCPOAuthScope},
		"bearer_methods_supported": []string{"header"},
		"resource_name":            "BoxAI Admin MCP",
		"resource_documentation":   publicOrigin(c) + "/admin/mcp",
	})
}

func GetAdminMCPAuthorizationServerMetadata(c *gin.Context) {
	origin := publicOrigin(c)
	c.Header("Cache-Control", "public, max-age=3600")
	c.JSON(http.StatusOK, gin.H{
		"issuer":                                adminMCPIssuer(c),
		"authorization_endpoint":                origin + "/api/admin-mcp/oauth/authorize",
		"token_endpoint":                        origin + "/api/admin-mcp/oauth/token",
		"registration_endpoint":                 origin + "/api/admin-mcp/oauth/register",
		"scopes_supported":                      []string{adminMCPOAuthScope},
		"response_types_supported":              []string{"code"},
		"grant_types_supported":                 []string{"authorization_code"},
		"code_challenge_methods_supported":      []string{"S256"},
		"token_endpoint_auth_methods_supported": []string{"none"},
		"service_documentation":                 origin + "/admin/mcp",
	})
}

func RegisterAdminMCPOAuthClient(c *gin.Context) {
	var request struct {
		ClientName   string   `json:"client_name"`
		RedirectURIs []string `json:"redirect_uris"`
	}
	if c.ShouldBindJSON(&request) != nil {
		desktopOAuthError(c, http.StatusBadRequest, "invalid_client_metadata", "invalid JSON")
		return
	}
	clientID, client, err := service.RegisterAdminMCPClient(request.ClientName, request.RedirectURIs)
	if err != nil {
		code := "invalid_redirect_uri"
		if !errors.Is(err, service.ErrAdminMCPInvalidClient) {
			code = "server_error"
		}
		desktopOAuthError(c, http.StatusBadRequest, code, "redirect_uris must be https, loopback http, or an app scheme")
		return
	}
	desktopNoStore(c)
	c.JSON(http.StatusCreated, gin.H{
		"client_id":                  clientID,
		"client_name":                client.Name,
		"redirect_uris":              client.RedirectURIs,
		"grant_types":                []string{"authorization_code"},
		"response_types":             []string{"code"},
		"token_endpoint_auth_method": "none",
		"scope":                      adminMCPOAuthScope,
	})
}

func StartAdminMCPOAuthAuthorization(c *gin.Context) {
	if c.Query("response_type") != "code" {
		desktopOAuthError(c, http.StatusBadRequest, "unsupported_response_type", "response_type must be code")
		return
	}
	method := c.DefaultQuery("code_challenge_method", "S256")
	a, err := service.CreateAdminMCPAuthorization(c.Query("client_id"), c.Query("redirect_uri"), c.Query("code_challenge"), method, c.Query("state"))
	if errors.Is(err, service.ErrAdminMCPInvalidClient) {
		desktopOAuthError(c, http.StatusBadRequest, "invalid_client", "unknown client or unregistered redirect_uri; register the client again")
		return
	}
	if err != nil {
		redirect, parseErr := url.Parse(c.Query("redirect_uri"))
		if parseErr != nil {
			desktopOAuthError(c, http.StatusBadRequest, "invalid_request", "invalid authorization request")
			return
		}
		q := redirect.Query()
		q.Set("error", "invalid_request")
		q.Set("error_description", "PKCE with S256 is required")
		if state := c.Query("state"); state != "" {
			q.Set("state", state)
		}
		redirect.RawQuery = q.Encode()
		c.Redirect(http.StatusFound, redirect.String())
		return
	}
	desktopNoStore(c)
	c.Redirect(http.StatusFound, "/admin/mcp/authorize?request="+url.QueryEscape(a.ID))
}

func GetAdminMCPOAuthAuthorization(c *gin.Context) {
	a, err := service.GetAdminMCPAuthorization(c.Param("id"))
	if err != nil {
		desktopOAuthError(c, http.StatusNotFound, "invalid_request", "authorization request not found")
		return
	}
	redirectHost := a.RedirectURI
	if u, err := url.Parse(a.RedirectURI); err == nil {
		redirectHost = u.Scheme + "://" + u.Host
	}
	desktopNoStore(c)
	c.JSON(http.StatusOK, gin.H{"id": a.ID, "client_id": "boxai-admin-mcp", "client_name": a.ClientName, "redirect_uri": redirectHost, "status": a.Status, "expires_at": a.ExpiresAt})
}

func DecideAdminMCPOAuthAuthorization(c *gin.Context) {
	var request struct {
		Approve *bool `json:"approve"`
	}
	if c.ShouldBindJSON(&request) != nil || request.Approve == nil {
		desktopOAuthError(c, http.StatusBadRequest, "invalid_request", "approve is required")
		return
	}
	code, a, err := service.DecideAdminMCPAuthorization(c.Param("id"), c.GetInt("id"), *request.Approve)
	if errors.Is(err, service.ErrAdminMCPNotAdmin) {
		desktopOAuthError(c, http.StatusForbidden, "access_denied", "Admin MCP needs an administrator account")
		return
	}
	if err != nil {
		desktopOAuthError(c, http.StatusConflict, "invalid_request", "request already decided or expired")
		return
	}
	u, err := url.Parse(a.RedirectURI)
	if err != nil {
		desktopOAuthError(c, http.StatusBadRequest, "invalid_request", "invalid redirect_uri")
		return
	}
	q := u.Query()
	if a.State != "" {
		q.Set("state", a.State)
	}
	if *request.Approve {
		q.Set("code", code)
		q.Set("iss", adminMCPIssuer(c))
	} else {
		q.Set("error", "access_denied")
	}
	u.RawQuery = q.Encode()
	desktopNoStore(c)
	c.JSON(http.StatusOK, gin.H{"status": a.Status, "redirect_uri": u.String()})
}

func ExchangeAdminMCPOAuthToken(c *gin.Context) {
	var request struct {
		GrantType    string `form:"grant_type" json:"grant_type"`
		Code         string `form:"code" json:"code"`
		CodeVerifier string `form:"code_verifier" json:"code_verifier"`
		RedirectURI  string `form:"redirect_uri" json:"redirect_uri"`
		ClientID     string `form:"client_id" json:"client_id"`
	}
	if c.ShouldBind(&request) != nil {
		desktopOAuthError(c, http.StatusBadRequest, "invalid_request", "invalid token request")
		return
	}
	if request.GrantType != "authorization_code" {
		desktopOAuthError(c, http.StatusBadRequest, "unsupported_grant_type", "grant_type must be authorization_code")
		return
	}
	if strings.TrimSpace(request.ClientID) == "" {
		desktopOAuthError(c, http.StatusUnauthorized, "invalid_client", "client_id is required")
		return
	}
	token, err := service.ExchangeAdminMCPCode(request.ClientID, request.Code, request.CodeVerifier, request.RedirectURI)
	if err != nil {
		desktopOAuthError(c, http.StatusBadRequest, "invalid_grant", "code is invalid or expired")
		return
	}
	desktopNoStore(c)
	c.JSON(http.StatusOK, gin.H{"access_token": token, "token_type": "Bearer", "scope": adminMCPOAuthScope})
}
