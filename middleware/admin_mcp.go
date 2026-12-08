package middleware

import (
	"net/http"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/service"

	"github.com/gin-gonic/gin"
)

// AdminMCPCatalogProbe must be the first route middleware. For a probe
// request it reports the matched route's handler chain and stops, so Admin
// MCP can tell which console routes need AdminAuth or RootAuth without
// running any of them.
func AdminMCPCatalogProbe() gin.HandlerFunc {
	return func(c *gin.Context) {
		if names := common.AdminMCPProbe(c.Request.Context()); names != nil {
			*names = c.HandlerNames()
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// AdminMCPAuth accepts only an admin MCP grant token. A 401 points the client
// at the admin MCP resource metadata so it can start OAuth.
func AdminMCPAuth(resourceMetadataURL func(c *gin.Context) string) gin.HandlerFunc {
	return func(c *gin.Context) {
		token, ok := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
		grant, user, err := service.AuthenticateAdminMCPToken(strings.TrimSpace(token))
		if !ok || err != nil {
			c.Header("WWW-Authenticate", `Bearer resource_metadata="`+resourceMetadataURL(c)+`", scope="admin"`)
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error":             "invalid_token",
				"error_description": "sign in to BoxAI Admin MCP with an administrator account",
			})
			return
		}
		c.Set("id", user.Id)
		c.Set("username", user.Username)
		c.Set("role", user.Role)
		c.Set("admin_mcp_grant_id", grant.ID)
		c.Set("admin_mcp_client_name", grant.ClientName)
		c.Next()
	}
}
