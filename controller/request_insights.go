package controller

import (
	"strconv"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/i18n"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"

	"github.com/gin-gonic/gin"
)

// GetAdminUserRequestSummary reports a user's request health over the last
// `hours` hours (default 24, at most service.UserRequestSummaryMaxHours).
func GetAdminUserRequestSummary(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	hours := 24
	if raw := c.Query("hours"); raw != "" {
		hours, err = strconv.Atoi(raw)
		if err != nil || hours <= 0 || hours > service.UserRequestSummaryMaxHours {
			common.ApiErrorI18n(c, i18n.MsgInvalidParams)
			return
		}
	}
	target, err := model.GetUserById(id, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorI18n(c, i18n.MsgUserNoPermissionHigherLevel)
		return
	}
	summary, err := service.GetUserRequestSummary(id, hours, time.Now())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, summary)
}

// GetMonitorErrors breaks down the site's failed requests over the last 1, 6
// or 24 hours.
func GetMonitorErrors(c *gin.Context) {
	hours := 1
	switch c.DefaultQuery("hours", "1") {
	case "1":
	case "6":
		hours = 6
	case "24":
		hours = 24
	default:
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	report, err := service.GetMonitorErrors(hours, time.Now())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}
