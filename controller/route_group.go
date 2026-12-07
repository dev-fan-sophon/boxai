package controller

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

func routeGroupID(c *gin.Context) (int, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid route group id")
		return 0, false
	}
	return id, true
}

func routeGroupError(c *gin.Context, err error) {
	var validation *model.RouteGroupValidationError
	if errors.As(err, &validation) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": validation.Error(), "data": gin.H{"problems": validation.Problems}})
		return
	}
	common.ApiError(c, err)
}

func GetRouteGroups(c *gin.Context) {
	groups, err := model.GetRouteGroups()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, groups)
}

func GetRouteGroup(c *gin.Context) {
	id, ok := routeGroupID(c)
	if !ok {
		return
	}
	group, err := model.GetRouteGroup(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, group)
}

func CreateRouteGroup(c *gin.Context) {
	var group model.RouteGroup
	if err := common.DecodeJson(c.Request.Body, &group); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	group.Id = 0
	if err := model.SaveRouteGroup(&group, c.GetInt("id")); err != nil {
		routeGroupError(c, err)
		return
	}
	common.ApiSuccess(c, group)
}

func UpdateRouteGroup(c *gin.Context) {
	id, ok := routeGroupID(c)
	if !ok {
		return
	}
	var group model.RouteGroup
	if err := common.DecodeJson(c.Request.Body, &group); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	group.Id = id
	if err := model.SaveRouteGroup(&group, c.GetInt("id")); err != nil {
		routeGroupError(c, err)
		return
	}
	common.ApiSuccess(c, group)
}

func DeleteRouteGroup(c *gin.Context) {
	id, ok := routeGroupID(c)
	if !ok {
		return
	}
	if err := model.DeleteRouteGroup(id); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func GetRouteGroupRevisions(c *gin.Context) {
	id, ok := routeGroupID(c)
	if !ok {
		return
	}
	revisions, err := model.GetRouteGroupRevisions(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, revisions)
}

func RollbackRouteGroup(c *gin.Context) {
	id, ok := routeGroupID(c)
	if !ok {
		return
	}
	var request struct {
		Revision int `json:"revision"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil || request.Revision <= 0 {
		common.ApiErrorMsg(c, "revision is required")
		return
	}
	group, err := model.RollbackRouteGroup(id, request.Revision, c.GetInt("id"))
	if err != nil {
		routeGroupError(c, err)
		return
	}
	common.ApiSuccess(c, group)
}

// PreviewRouteGroup validates a draft route group without saving it and
// returns its resolved tiers with the current health of every member.
func PreviewRouteGroup(c *gin.Context) {
	var group model.RouteGroup
	if err := common.DecodeJson(c.Request.Body, &group); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	common.ApiSuccess(c, gin.H{
		"problems": model.ValidateRouteGroup(&group),
		"tiers":    service.PreviewRouteGroup(&group),
	})
}

type routeGroupCandidate struct {
	ID           int    `json:"id"`
	Name         string `json:"name"`
	Type         int    `json:"type"`
	Status       int    `json:"status"`
	Priority     int64  `json:"priority"`
	IsMultiKey   bool   `json:"is_multi_key"`
	MultiKeySize int    `json:"multi_key_size"`
}

// GetRouteGroupCandidates lists the channels that serve every model in the
// comma-separated models query, for the route group editor.
func GetRouteGroupCandidates(c *gin.Context) {
	var models []string
	for _, name := range strings.Split(c.Query("models"), ",") {
		if name = strings.TrimSpace(name); name != "" {
			models = append(models, name)
		}
	}
	var channels []*model.Channel
	if err := model.DB.Omit("key").Order("id ASC").Find(&channels).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	candidates := make([]routeGroupCandidate, 0)
	for _, channel := range channels {
		served := channel.GetModels()
		if !lo.Every(served, models) {
			continue
		}
		candidates = append(candidates, routeGroupCandidate{
			ID: channel.Id, Name: channel.Name, Type: channel.Type, Status: channel.Status,
			Priority: channel.GetPriority(), IsMultiKey: channel.ChannelInfo.IsMultiKey, MultiKeySize: channel.ChannelInfo.MultiKeySize,
		})
	}
	common.ApiSuccess(c, candidates)
}
