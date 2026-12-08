package controller

import (
	"errors"
	"net/http"
	"net/url"

	"github.com/gin-gonic/gin"

	"github.com/dev-fan-sophon/boxai/service"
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

// The approval page of every authorization code audience (Connect, MCP,
// Admin MCP) reads and decides its request through these two handlers; only
// the audience, the client label and the issuer differ.

func getOAuthAuthorizationRequest(c *gin.Context, audience, clientLabel string) {
	a, err := service.GetOAuthAuthorization(audience, c.Param("id"))
	if err != nil {
		oauthError(c, http.StatusNotFound, "invalid_request", "authorization request not found")
		return
	}
	redirectHost := a.RedirectURI
	if u, err := url.Parse(a.RedirectURI); err == nil {
		redirectHost = u.Scheme + "://" + u.Host
	}
	oauthNoStore(c)
	c.JSON(http.StatusOK, gin.H{"id": a.ID, "client_id": clientLabel, "client_name": a.ClientName, "redirect_uri": redirectHost, "status": a.Status, "expires_at": a.ExpiresAt})
}

func decideOAuthAuthorizationRequest(c *gin.Context, audience, issuer string) {
	var request struct {
		Approve *bool `json:"approve"`
	}
	if c.ShouldBindJSON(&request) != nil || request.Approve == nil {
		oauthError(c, http.StatusBadRequest, "invalid_request", "approve is required")
		return
	}
	code, a, err := service.DecideOAuthAuthorization(audience, c.Param("id"), c.GetInt("id"), *request.Approve)
	if errors.Is(err, service.ErrOAuthInsufficientRole) {
		oauthError(c, http.StatusForbidden, "access_denied", "this account cannot approve the client")
		return
	}
	if err != nil {
		oauthError(c, http.StatusConflict, "invalid_request", "request already decided or expired")
		return
	}
	u, err := url.Parse(a.RedirectURI)
	if err != nil {
		oauthError(c, http.StatusBadRequest, "invalid_request", "invalid redirect_uri")
		return
	}
	q := u.Query()
	if a.State != "" {
		q.Set("state", a.State)
	}
	if *request.Approve {
		q.Set("code", code)
		q.Set("iss", issuer)
	} else {
		q.Set("error", "access_denied")
	}
	u.RawQuery = q.Encode()
	oauthNoStore(c)
	c.JSON(http.StatusOK, gin.H{"status": a.Status, "redirect_uri": u.String()})
}
