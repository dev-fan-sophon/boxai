package controller

import (
	"errors"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
)

func diagnosticResponse(c *gin.Context, data any, err error) {
	switch {
	case err == nil:
		common.ApiSuccess(c, data)
	case errors.Is(err, service.ErrDiagnosticTask), errors.Is(err, service.ErrMonitorChannelNotFound):
		common.ApiErrorMsg(c, err.Error())
	default:
		common.ApiErrorMsg(c, "diagnostic evidence unavailable")
	}
}

type DiagnosticWindow struct {
	Window string `form:"window,default=24h" binding:"oneof=1h 24h 7d 30d"`
}

func (q DiagnosticWindow) bounds() (int64, int64) {
	to := time.Now().Unix() + 1
	return to - service.ParseMonitorWindow(q.Window).Seconds, to
}

type UserDiagnosticQuery struct {
	DiagnosticWindow
	UserID int `form:"user_id" binding:"gt=0"`
	Limit  int `form:"limit,default=20" binding:"min=1,max=100"`
}

func canDiagnoseUser(c *gin.Context, userID int) bool {
	target, err := model.GetUserById(userID, false)
	if err != nil || !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorMsg(c, "user unavailable for diagnostics")
		return false
	}
	return true
}

func DiagnoseUserRequests(c *gin.Context) {
	var q struct {
		UserDiagnosticQuery
		RequestID string `form:"request_id" binding:"max=64"`
	}
	if c.ShouldBindQuery(&q) != nil {
		common.ApiErrorMsg(c, "expected positive user_id, optional request_id, window and limit (1-100)")
		return
	}
	if !canDiagnoseUser(c, q.UserID) {
		return
	}
	from, to := q.bounds()
	data, err := service.DiagnoseUserRequests(c.Request.Context(), q.UserID, q.RequestID, from, to, q.Limit, false)
	diagnosticResponse(c, data, err)
}

func ReconcileFailedCharges(c *gin.Context) {
	var q UserDiagnosticQuery
	if c.ShouldBindQuery(&q) != nil {
		common.ApiErrorMsg(c, "expected positive user_id, optional window and limit (1-100)")
		return
	}
	if !canDiagnoseUser(c, q.UserID) {
		return
	}
	from, to := q.bounds()
	data, err := service.ReconcileFailedCharges(c.Request.Context(), q.UserID, from, to, q.Limit)
	diagnosticResponse(c, data, err)
}

func PreviewBillingCompensation(c *gin.Context) {
	var q struct {
		UserID int    `form:"user_id" binding:"gt=0"`
		TaskID string `form:"task_id" binding:"required,max=191"`
	}
	if c.ShouldBindQuery(&q) != nil || strings.TrimSpace(q.TaskID) == "" {
		common.ApiErrorMsg(c, "expected positive user_id and task_id")
		return
	}
	data, err := service.PreviewBillingCompensation(c.Request.Context(), q.UserID, q.TaskID)
	diagnosticResponse(c, data, err)
}

type modelDiagnosticQuery struct {
	DiagnosticWindow
	Model string `form:"model" binding:"required,max=128"`
}

func DiagnoseModelAvailability(c *gin.Context) {
	var q modelDiagnosticQuery
	if c.ShouldBindQuery(&q) != nil || strings.TrimSpace(q.Model) == "" {
		common.ApiErrorMsg(c, "expected model and optional window (1h, 24h, 7d, 30d)")
		return
	}
	data, err := service.DiagnoseModelAvailability(q.Model, service.ParseMonitorWindow(q.Window), time.Now())
	diagnosticResponse(c, data, err)
}

func GetChannelHealthReport(c *gin.Context) {
	var q struct {
		DiagnosticWindow
		ChannelID int `form:"channel_id" binding:"gt=0"`
	}
	if c.ShouldBindQuery(&q) != nil {
		common.ApiErrorMsg(c, "expected positive channel_id and optional window (1h, 24h, 7d, 30d)")
		return
	}
	data, err := service.GetChannelHealthReport(q.ChannelID, service.ParseMonitorWindow(q.Window), time.Now())
	diagnosticResponse(c, data, err)
}

func GetModelProfitability(c *gin.Context) {
	var q modelDiagnosticQuery
	if c.ShouldBindQuery(&q) != nil || strings.TrimSpace(q.Model) == "" {
		common.ApiErrorMsg(c, "expected model and optional window (1h, 24h, 7d, 30d)")
		return
	}
	from, to := q.bounds()
	data, err := service.GetModelProfitability(c.Request.Context(), q.Model, from, to)
	diagnosticResponse(c, data, err)
}
