package controller

import (
	"errors"
	"net/http"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting/system_setting"

	"github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ValidateInternalSession resolves a browser session cookie forwarded by a
// sibling service (boxai-chat) into the authenticated user. The service
// forwards the user's Cookie header verbatim; the global session middleware
// has already parsed it by the time this handler runs.
func ValidateInternalSession(c *gin.Context) {
	session := sessions.Default(c)
	id, ok := session.Get("id").(int)
	if !ok || id == 0 {
		common.ApiErrorMsg(c, "no authenticated session")
		return
	}
	user, err := model.GetUserById(id, false)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "session user not found")
			return
		}
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"success": false,
			"message": "session lookup unavailable",
		})
		return
	}
	if user.Status != common.UserStatusEnabled {
		common.ApiErrorMsg(c, "user is banned")
		return
	}
	workspace, member, err := model.GetUserWorkspace(user.Id)
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"success": false,
			"message": "session lookup unavailable",
		})
		return
	}
	var workspaceView gin.H
	activeMember := false
	if workspace != nil {
		activeMember = workspace.Status == model.WorkspaceStatusActive
		workspaceView = gin.H{
			"id":         workspace.Id,
			"name":       workspace.Name,
			"short_name": workspace.ShortName,
			"status":     workspace.Status,
			"role":       member.Role,
		}
	}
	common.ApiSuccess(c, gin.H{
		"id":       user.Id,
		"username": user.Username,
		"role":     user.Role,
		"group":    user.Group,
		// Sibling services decide their own access from this, so the admin
		// console's Ebox allowlist applies without a restart. Members of an
		// active workspace get in through their team's invite.
		"agent_allowed": system_setting.AgentAllowed(user.Id, user.Role) || activeMember,
		"workspace":     workspaceView,
	})
}
