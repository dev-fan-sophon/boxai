package router

import (
	"github.com/dev-fan-sophon/boxai/controller"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/service/authz"
	"github.com/gin-gonic/gin"
)

func registerAdminDiagnosticsRoutes(apiRouter *gin.RouterGroup) {
	diagnostics := apiRouter.Group("/admin/diagnostics")
	analytics := middleware.RequirePermission(authz.UserOperationsAnalytics)
	channels := middleware.RequirePermission(authz.ChannelRead)
	diagnostics.GET("/user-requests", middleware.AdminAuth(), analytics, controller.DiagnoseUserRequests)
	diagnostics.GET("/failed-charges", middleware.AdminAuth(), analytics, controller.ReconcileFailedCharges)
	diagnostics.GET("/billing-compensation-preview", middleware.RootAuth(), analytics, controller.PreviewBillingCompensation)
	diagnostics.GET("/model-availability", middleware.AdminAuth(), channels, controller.DiagnoseModelAvailability)
	diagnostics.GET("/channel-health", middleware.AdminAuth(), channels, controller.GetChannelHealthReport)
	diagnostics.GET("/model-profitability", middleware.RootAuth(), analytics, controller.GetModelProfitability)
}
