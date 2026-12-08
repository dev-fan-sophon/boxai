package controller

import (
	"net/http"
	"net/url"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
)

// oauthNoStore keeps authorization responses, which carry one-time codes and
// credentials, out of every cache.
func oauthNoStore(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Header("Pragma", "no-cache")
}
func oauthError(c *gin.Context, status int, code, description string) {
	oauthNoStore(c)
	c.JSON(status, gin.H{"error": code, "error_description": description})
}

// GetConnectorJWKS publishes the key that signs connector session access
// tokens so they can be verified at the edge.
func GetConnectorJWKS(c *gin.Context) {
	keys, err := service.ConnectorJWKS()
	if err != nil {
		common.SysError("failed to build connector JWKS: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"keys": []any{}})
		return
	}
	c.JSON(http.StatusOK, keys)
}

// GetConnectorAuthorization backs the approval page that the legacy
// /api/v1/connector/authorize flow sends the browser to.
func GetConnectorAuthorization(c *gin.Context) {
	a, err := service.GetConnectorAuthorization(c.Param("id"))
	if err != nil {
		oauthError(c, 404, "invalid_request", "authorization request not found")
		return
	}
	oauthNoStore(c)
	c.JSON(200, gin.H{"id": a.ID, "client_id": a.ClientID, "client_name": a.ClientName, "redirect_uri": a.RedirectURI, "status": a.Status, "expires_at": a.ExpiresAt})
}
func DecideConnectorAuthorization(c *gin.Context) {
	var r struct {
		Approve bool `json:"approve"`
	}
	if c.ShouldBindJSON(&r) != nil {
		oauthError(c, 400, "invalid_request", "invalid JSON")
		return
	}
	code, a, err := service.DecideConnectorAuthorization(c.Param("id"), c.GetInt("id"), r.Approve)
	if err != nil {
		oauthError(c, 409, "invalid_request", "request already decided or expired")
		return
	}
	target := a.RedirectURI
	u, _ := url.Parse(target)
	q := u.Query()
	if r.Approve {
		q.Set("code", code)
	} else {
		q.Set("error", "access_denied")
	}
	q.Set("state", a.State)
	u.RawQuery = q.Encode()
	oauthNoStore(c)
	c.JSON(200, gin.H{"status": a.Status, "redirect_uri": u.String()})
}
