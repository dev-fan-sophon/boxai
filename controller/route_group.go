package controller

import (
	"errors"
	"net/http"
	"slices"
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
	modelName := ""
	if len(group.Models) > 0 {
		modelName = group.Models[0]
	}
	common.ApiSuccess(c, gin.H{
		"problems": model.ValidateRouteGroup(&group),
		"tiers":    service.PreviewRouteGroup(&group, modelName),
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
		candidates = append(candidates, routeCandidateOf(channel))
	}
	common.ApiSuccess(c, candidates)
}

type modelRoute struct {
	Model string            `json:"model"`
	Route *model.RouteGroup `json:"route"`
	// Channels are the enabled channels serving the model; Missing lists
	// those the route does not use.
	Channels []routeGroupCandidate `json:"channels"`
	Missing  []int                 `json:"missing_channel_ids"`
}

func routeCandidateOf(channel *model.Channel) routeGroupCandidate {
	return routeGroupCandidate{
		ID: channel.Id, Name: channel.Name, Type: channel.Type, Status: channel.Status,
		Priority: channel.GetPriority(), IsMultiKey: channel.ChannelInfo.IsMultiKey, MultiKeySize: channel.ChannelInfo.MultiKeySize,
	}
}

// GetModelRoutes lists every live model, and every model that has a route,
// with its route and the channels serving it.
func GetModelRoutes(c *gin.Context) {
	live, err := model.LiveModelChannels()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	groups, err := model.GetRouteGroups()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	routes := map[string]*model.RouteGroup{}
	for _, group := range groups {
		for _, name := range group.Models {
			if current := routes[name]; current == nil || !current.Enabled && group.Enabled {
				routes[name] = group
			}
		}
	}
	names := lo.Union(lo.Keys(live), lo.Keys(routes))
	slices.Sort(names)
	rows := make([]modelRoute, 0, len(names))
	for _, name := range names {
		row := modelRoute{Model: name, Route: routes[name], Channels: []routeGroupCandidate{}, Missing: []int{}}
		used := map[int]bool{}
		if row.Route != nil {
			for _, tier := range row.Route.Tiers {
				for _, member := range tier.Members {
					used[member.ChannelID] = true
				}
			}
		}
		for _, channel := range live[name] {
			row.Channels = append(row.Channels, routeCandidateOf(channel))
			if row.Route != nil && !used[channel.Id] {
				row.Missing = append(row.Missing, channel.Id)
			}
		}
		rows = append(rows, row)
	}
	common.ApiSuccess(c, rows)
}

// InitModelRoutes creates a route from the current channel priorities for
// each requested live model without one; no models means all of them.
func InitModelRoutes(c *gin.Context) {
	var request struct {
		Models []string `json:"models"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	live, err := model.LiveModelChannels()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	groups, err := model.GetRouteGroups()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	routed := map[string]bool{}
	for _, group := range groups {
		for _, name := range group.Models {
			routed[name] = true
		}
	}
	names := request.Models
	if len(names) == 0 {
		names = lo.Keys(live)
	}
	slices.Sort(names)
	created := []string{}
	failed := map[string]string{}
	for _, name := range names {
		if routed[name] || len(live[name]) == 0 {
			continue
		}
		if err := model.SaveRouteGroup(model.DefaultModelRoute(name, live[name]), c.GetInt("id")); err != nil {
			failed[name] = err.Error()
			continue
		}
		created = append(created, name)
	}
	common.ApiSuccess(c, gin.H{"created": created, "failed": failed})
}

// AddChannelToModelRoutes adds one channel to the routes of many models at
// once, at the given position (see model.AddChannelToModelRoutes).
func AddChannelToModelRoutes(c *gin.Context) {
	var request struct {
		ChannelID int      `json:"channel_id"`
		Models    []string `json:"models"`
		Position  string   `json:"position"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	if request.ChannelID <= 0 || len(request.Models) == 0 || request.Position == model.RoutePositionNone || !model.IsRoutePosition(request.Position) {
		common.ApiErrorMsg(c, "channel_id, models and a route position are required")
		return
	}
	changed, failed := model.AddChannelToModelRoutes(request.ChannelID, request.Models, request.Position, c.GetInt("id"))
	common.ApiSuccess(c, gin.H{"changed": changed, "failed": failed})
}
