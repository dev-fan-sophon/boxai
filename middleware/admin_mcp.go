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
// running any of them. A route guarded by RequirePermission is walked on to
// it, with authentication skipped, so the permission is reported too;
// RequirePermission then ends the probe before any handler runs.
func AdminMCPCatalogProbe() gin.HandlerFunc {
	return func(c *gin.Context) {
		probe := common.AdminMCPProbe(c.Request.Context())
		if probe == nil {
			c.Next()
			return
		}
		probe.Path = c.FullPath()
		probe.Names = c.HandlerNames()
		for _, name := range probe.Names {
			if strings.Contains(name, ".RequirePermission.") {
				c.Next()
				break
			}
		}
		c.AbortWithStatus(http.StatusNoContent)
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
		c.Set("admin_mcp_scope", grant.Scope)
		c.Set("admin_mcp_max_quota", grant.MaxQuota)
		c.Set("admin_mcp_per_minute", grant.PerMinute)
		c.Set("admin_mcp_client_name", grant.ClientName)
		c.Next()
	}
}
