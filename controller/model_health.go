package controller

import (
	"slices"
	"sort"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

// GetModelHealth returns the relay monitor's health of the catalog models, or
// of the one named by ?model=, for the model square and dashboard. Only
// models listed in the pricing catalog are reported.
func GetModelHealth(c *gin.Context) {
	catalog := []string{}
	for _, item := range model.GetPricing() {
		catalog = append(catalog, item.ModelName)
	}
	if name := c.Query("model"); name != "" {
		if !slices.Contains(catalog, name) {
			catalog = []string{}
		} else {
			catalog = []string{name}
		}
	}
	summary, err := service.GetModelHealthSummary(catalog, service.ParseMonitorWindow(c.Query("window")), time.Now())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, summary)
}

// GetUserGroupStatus returns the relay monitor's 24-hour health of the models
// in each group the authenticated user can use.
func GetUserGroupStatus(c *gin.Context) {
	userGroup, _ := model.GetUserGroup(c.GetInt("id"), false)
	userUsableGroups := service.GetUserUsableGroups(userGroup)

	groupNames := make([]string, 0)
	for groupName := range ratio_setting.GetGroupRatioCopy() {
		if groupName == "" || groupName == "auto" {
			continue
		}
		if _, ok := userUsableGroups[groupName]; ok {
			groupNames = append(groupNames, groupName)
		}
	}
	if len(groupNames) == 0 {
		if userGroup != "" && userGroup != "auto" {
			groupNames = []string{userGroup}
		} else {
			groupNames = []string{"default"}
		}
	}
	sort.Strings(groupNames)

	data, err := service.GetGroupModelHealth(groupNames, service.ParseMonitorWindow("24h"), time.Now())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, data)
}
