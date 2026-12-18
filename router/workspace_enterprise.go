package router

import (
	"github.com/dev-fan-sophon/boxai/controller"
	"github.com/gin-gonic/gin"
)

func registerWorkspaceEnterpriseRoutes(group *gin.RouterGroup) {
	group.GET("/overview", controller.AdminWorkspaceOverview)
	group.GET("/alerts", controller.AdminWorkspaceAlerts)
	group.POST("/workspaces", controller.AdminCreateWorkspace)                // owner_user_id, name, short_name
	group.PUT("/workspaces/:id/policy", controller.AdminWorkspacePolicy)      // plan, expires_at, monthly_budget, low_balance_threshold, allowed_models
	group.GET("/workspaces/:id/usage", controller.AdminWorkspaceUsage)        // days=30
	group.POST("/workspaces/:id/members", controller.AdminAddWorkspaceMember) // user_id, role
	group.DELETE("/workspaces/:id/members/:user_id", controller.AdminRemoveWorkspaceMember)
	group.PUT("/workspaces/:id/member-limits", controller.AdminWorkspaceMemberLimits) // limits: [{user_id, monthly_limit}]
}
