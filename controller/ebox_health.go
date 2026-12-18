package controller

import (
	"errors"
	"strconv"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// GetEboxWorkspaceHealth belongs exclusively to the workspace-admin route group.
func GetEboxWorkspaceHealth(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 || id > 1<<53-1 {
		common.ApiErrorMsg(c, "invalid workspace id")
		return
	}
	ctx := c.Request.Context()
	err = model.DB.WithContext(ctx).Select("id").Where("id = ? AND status <> ?", id, model.WorkspaceStatusDeleted).Take(&model.Workspace{}).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		common.ApiErrorMsg(c, "workspace not found")
		return
	}
	if err != nil {
		common.ApiErrorMsg(c, "workspace lookup failed")
		return
	}
	metrics, ok := service.EboxWorkspaceHealth(ctx, id)
	if !ok {
		common.ApiErrorMsg(c, "Ebox workspace health unavailable")
		return
	}
	common.ApiSuccess(c, gin.H{"runtime_status": "ok", "metrics": metrics})
}
