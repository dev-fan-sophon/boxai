package controller

import (
	"errors"
	"strconv"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func workspaceIDParam(c *gin.Context) (int, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid workspace id")
		return 0, false
	}
	return id, true
}

func respondWorkspaceAdmin(c *gin.Context, data any, err error) {
	switch {
	case err == nil:
		common.ApiSuccess(c, data)
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorMsg(c, "workspace not found")
	case errors.Is(err, model.ErrWorkspaceInvalidPolicy), errors.Is(err, model.ErrWorkspaceInvalidLimits), errors.Is(err, model.ErrWorkspaceInvalidUser):
		common.ApiErrorMsg(c, err.Error())
	default:
		respondWorkspaceError(c, err)
	}
}

func AdminWorkspaceOverview(c *gin.Context) {
	overview, err := model.GetWorkspaceOverview(time.Now().UTC())
	respondWorkspaceAdmin(c, overview, err)
}

func AdminWorkspaceAlerts(c *gin.Context) {
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.PageSize < 1 {
		common.ApiErrorMsg(c, "invalid pagination")
		return
	}
	rows, total, err := model.ListWorkspaceAlerts(time.Now().UTC(), page.GetStartIdx(), page.GetPageSize())
	page.SetItems(rows)
	page.SetTotal(int(total))
	respondWorkspaceAdmin(c, page, err)
}

func AdminWorkspaceUsage(c *gin.Context) {
	id, ok := workspaceIDParam(c)
	if !ok {
		return
	}
	days, err := strconv.Atoi(c.DefaultQuery("days", "30"))
	if err != nil || days < 1 || days > 90 {
		common.ApiErrorMsg(c, "days must be between 1 and 90")
		return
	}
	now := time.Now().UTC()
	since := now.AddDate(0, 0, 1-days).Format(time.DateOnly)
	until := now.Format(time.DateOnly)
	rows, err := model.ListWorkspaceDailyUsage(id, since, until)
	respondWorkspaceAdmin(c, gin.H{"since": since, "until": until, "rows": rows}, err)
}

func AdminCreateWorkspace(c *gin.Context) {
	var body struct {
		OwnerUserID int    `json:"owner_user_id"`
		Name        string `json:"name"`
		ShortName   string `json:"short_name"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	workspace, err := model.AdminCreateWorkspace(c.GetInt("id"), body.OwnerUserID, body.Name, body.ShortName, c.ClientIP())
	respondWorkspaceAdmin(c, workspace, err)
}

func AdminWorkspacePolicy(c *gin.Context) {
	id, ok := workspaceIDParam(c)
	var policy model.WorkspacePolicyUpdate
	if !ok || !bindWorkspaceBody(c, &policy) {
		return
	}
	respondWorkspaceAdmin(c, nil, model.AdminSetWorkspacePolicy(c.GetInt("id"), id, policy, c.ClientIP()))
}

func AdminAddWorkspaceMember(c *gin.Context) {
	id, ok := workspaceIDParam(c)
	var body struct {
		UserID int    `json:"user_id"`
		Role   string `json:"role"`
	}
	if !ok || !bindWorkspaceBody(c, &body) {
		return
	}
	respondWorkspaceAdmin(c, nil, model.AdminAddWorkspaceMember(c.GetInt("id"), id, body.UserID, body.Role, c.ClientIP()))
}

func AdminRemoveWorkspaceMember(c *gin.Context) {
	id, ok := workspaceIDParam(c)
	if !ok {
		return
	}
	userID, ok := workspaceUserIdParam(c)
	if !ok {
		return
	}
	respondWorkspaceAdmin(c, nil, model.AdminRemoveWorkspaceMember(c.GetInt("id"), id, userID, c.ClientIP()))
}

func AdminWorkspaceMemberLimits(c *gin.Context) {
	id, ok := workspaceIDParam(c)
	var body struct {
		Limits []model.WorkspaceMemberLimit `json:"limits"`
	}
	if !ok || !bindWorkspaceBody(c, &body) {
		return
	}
	respondWorkspaceAdmin(c, nil, model.AdminSetWorkspaceMemberLimits(c.GetInt("id"), id, body.Limits, c.ClientIP()))
}
