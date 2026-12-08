package router

import (
	"fmt"
	"net/http"
	"os"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/controller"
	"github.com/dev-fan-sophon/boxai/middleware"

	"github.com/gin-gonic/gin"
)

func SetRouter(router *gin.Engine, assets WebAssets) {
	// Published at the well-known path so the desktop connector broker can
	// discover the desktop token signing key without extra configuration.
	router.GET("/.well-known/jwks.json", middleware.RouteTag("api"), controller.GetDesktopJWKS)
	// MCP authorization discovery (RFC 9728, RFC 8414). Browser-based MCP
	// clients read these cross-origin.
	mcpDiscovery := router.Group("/.well-known", middleware.RouteTag("api"), middleware.CORS())
	{
		mcpDiscovery.GET("/oauth-protected-resource", controller.GetMCPProtectedResourceMetadata)
		mcpDiscovery.GET("/oauth-protected-resource/mcp", controller.GetMCPProtectedResourceMetadata)
		mcpDiscovery.GET("/oauth-authorization-server", controller.GetMCPAuthorizationServerMetadata)
		mcpDiscovery.GET("/oauth-authorization-server/mcp", controller.GetMCPAuthorizationServerMetadata)
		// Admin MCP is a separate resource with its own issuer, <origin>/admin-mcp.
		mcpDiscovery.GET("/oauth-protected-resource/admin-mcp", controller.GetAdminMCPProtectedResourceMetadata)
		mcpDiscovery.GET("/oauth-authorization-server/admin-mcp", controller.GetAdminMCPAuthorizationServerMetadata)
		mcpDiscovery.GET("/openid-configuration/admin-mcp", controller.GetAdminMCPAuthorizationServerMetadata)
	}
	router.GET("/admin-mcp/.well-known/oauth-authorization-server", middleware.RouteTag("api"), middleware.CORS(), controller.GetAdminMCPAuthorizationServerMetadata)
	// BoxAI Admin MCP (Streamable HTTP). Accepts only admin MCP grants, never
	// relay keys or the user MCP's credentials.
	adminMCPRouter := router.Group("/admin-mcp", middleware.RouteTag("mcp"))
	adminMCPRouter.Use(func(c *gin.Context) {
		if c.Request.Method == http.MethodGet && strings.Contains(c.GetHeader("Accept"), "text/html") {
			c.Redirect(http.StatusFound, "/admin/mcp")
			c.Abort()
		}
	})
	adminMCPRouter.Use(middleware.AdminMCPAuth(controller.AdminMCPResourceMetadataURL))
	adminMCPRouter.Any("", controller.HandleAdminMCP)
	defer controller.SetAdminMCPEngine(router)
	// SEO discovery endpoints (must be registered before the SPA static fallback).
	router.GET("/robots.txt", middleware.RouteTag("web"), controller.GetRobotsTxt)
	router.GET("/sitemap.xml", middleware.RouteTag("web"), controller.GetSitemapXML)
	SetApiRouter(router)
	SetDashboardRouter(router)
	SetRelayRouter(router)
	SetVideoRouter(router)
	frontendBaseUrl := os.Getenv("FRONTEND_BASE_URL")
	if common.IsMasterNode && frontendBaseUrl != "" {
		frontendBaseUrl = ""
		common.SysLog("FRONTEND_BASE_URL is ignored on master node")
	}
	if frontendBaseUrl == "" {
		SetWebRouter(router, assets)
	} else {
		frontendBaseUrl = strings.TrimSuffix(frontendBaseUrl, "/")
		router.NoRoute(func(c *gin.Context) {
			c.Set(middleware.RouteTagKey, "web")
			c.Redirect(http.StatusMovedPermanently, fmt.Sprintf("%s%s", frontendBaseUrl, c.Request.RequestURI))
		})
	}
}
