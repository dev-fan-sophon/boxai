package service

import (
	"errors"
	"math/rand"
	"slices"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
)

// routeCandidate is a route group member that may serve this request.
type routeCandidate struct {
	channel *model.Channel
	group   string
	member  model.RouteMember
	tier    int
}

// routeGroupMemberGroup returns the first of groups in which the member
// channel is enabled for the model, honoring the token group restriction.
// An empty result means the request may not use the channel.
func routeGroupMemberGroup(channel *model.Channel, groups []string, modelName string, requestPath string) string {
	if channel == nil || channel.Status != common.ChannelStatusEnabled {
		return ""
	}
	if requestPath != "" && channel.Type == constant.ChannelTypeAdvancedCustom {
		config := channel.GetOtherSettings().AdvancedCustom
		if config == nil || !config.SupportsPathForModel(requestPath, modelName) {
			return ""
		}
	}
	for _, group := range groups {
		if model.IsChannelEnabledForGroupModel(group, modelName, channel.Id) {
			return group
		}
	}
	return ""
}

// selectRouteGroupChannel picks a channel from the route group's tiers: the
// first tier with a healthy untried member wins, members are weighted within
// it, and when every eligible member rests the one recovering soonest is
// used. Members still need an ability for the request's group and model.
func selectRouteGroupChannel(param *RetryParam, routeGroup *model.RouteGroup, userGroup string, excluded []int) (*model.Channel, string, error) {
	groups := []string{param.TokenGroup}
	if param.TokenGroup == "auto" {
		groups = GetRequestAutoGroups(param.Ctx, userGroup)
		if len(groups) == 0 {
			return nil, param.TokenGroup, errors.New("auto groups is not enabled")
		}
	}
	keyIndexes := map[int][]int{}
	tiers := make([][]routeCandidate, len(routeGroup.Tiers))
	for tierIndex, tier := range routeGroup.Tiers {
		for _, member := range tier.Members {
			if len(member.KeyIndexes) > 0 {
				keyIndexes[member.ChannelID] = member.KeyIndexes
			}
			channel, err := model.CacheGetChannel(member.ChannelID)
			if err != nil {
				continue
			}
			group := routeGroupMemberGroup(channel, groups, param.ModelName, param.RequestPath)
			if group == "" || param.ChannelFilter != nil && !param.ChannelFilter(channel) {
				continue
			}
			tiers[tierIndex] = append(tiers[tierIndex], routeCandidate{channel: channel, group: group, member: member, tier: tierIndex + 1})
		}
	}
	if param.Ctx != nil {
		common.SetContextKey(param.Ctx, constant.ContextKeyRouteGroupKeyIndexes, keyIndexes)
		common.SetContextKey(param.Ctx, constant.ContextKeyRouteGroupName, routeGroup.Name)
		common.SetContextKey(param.Ctx, constant.ContextKeyFirstTokenTimeoutSeconds, routeGroup.FirstTokenTimeoutSeconds)
	}

	choice := pickRouteCandidate(param.Ctx, tiers, param.ModelName, excluded)
	if choice == nil && param.AllowReplay && len(excluded) > 0 {
		choice = pickRouteCandidate(param.Ctx, tiers, param.ModelName, nil)
	}
	if choice == nil {
		return nil, param.TokenGroup, nil
	}
	if param.TokenGroup == "auto" && param.Ctx != nil {
		common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroup, choice.group)
	}
	if param.Ctx != nil {
		RequestPolicy(param.Ctx).AddEvent(PolicyEvent{ChannelID: choice.channel.Id, Group: choice.group, Tier: choice.tier, Decision: PolicyDecision{Action: "route", Reason: "route_group:" + routeGroup.Name, Source: "route_group"}})
	}
	return choice.channel, choice.group, nil
}

func pickRouteCandidate(c *gin.Context, tiers [][]routeCandidate, modelName string, excluded []int) *routeCandidate {
	var fallback *routeCandidate
	var fallbackUntil time.Time
	for _, tier := range tiers {
		var healthy []routeCandidate
		for _, candidate := range tier {
			if slices.Contains(excluded, candidate.channel.Id) {
				continue
			}
			until, resting := model.ChannelRestUntil(candidate.channel, modelName, candidate.member.KeyIndexes)
			if !resting {
				healthy = append(healthy, candidate)
				continue
			}
			recordRestingSkip(c, candidate.channel.Id, until)
			if fallback == nil || until.Before(fallbackUntil) {
				fallback, fallbackUntil = &candidate, until
			}
		}
		if len(healthy) > 0 {
			return weightedRouteCandidate(healthy)
		}
	}
	if fallback != nil {
		recordRestingFallback(c, fallback.channel.Id)
	}
	return fallback
}

// weightedRouteCandidate draws a member by weight; when every weight is zero
// the members share traffic equally.
func weightedRouteCandidate(candidates []routeCandidate) *routeCandidate {
	total := 0
	for _, candidate := range candidates {
		total += max(candidate.member.Weight, 0)
	}
	if total == 0 {
		return &candidates[rand.Intn(len(candidates))]
	}
	draw := rand.Intn(total)
	for i := range candidates {
		draw -= max(candidates[i].member.Weight, 0)
		if draw < 0 {
			return &candidates[i]
		}
	}
	return &candidates[len(candidates)-1]
}

// RouteMemberPreview is one member of a previewed route group tier.
type RouteMemberPreview struct {
	ChannelID   int              `json:"channel_id"`
	ChannelName string           `json:"channel_name"`
	Weight      int              `json:"weight"`
	KeyIndexes  []int            `json:"key_indexes,omitempty"`
	Exists      bool             `json:"exists"`
	Enabled     bool             `json:"enabled"`
	RestUntil   int64            `json:"rest_until,omitempty"`
	Keys        KeyHealthSummary `json:"keys"`
}

// RouteTierPreview lists the members of one tier in failover order.
type RouteTierPreview struct {
	Tier    int                  `json:"tier"`
	Members []RouteMemberPreview `json:"members"`
}

// PreviewRouteGroup resolves a route group's tiers with the current health
// of each member, so an administrator can see what traffic would do.
func PreviewRouteGroup(group *model.RouteGroup) []RouteTierPreview {
	modelName := ""
	if len(group.Models) > 0 {
		modelName = group.Models[0]
	}
	previews := make([]RouteTierPreview, 0, len(group.Tiers))
	for index, tier := range group.Tiers {
		preview := RouteTierPreview{Tier: index + 1, Members: []RouteMemberPreview{}}
		for _, member := range tier.Members {
			row := RouteMemberPreview{ChannelID: member.ChannelID, Weight: member.Weight, KeyIndexes: member.KeyIndexes}
			channel, err := model.GetChannelById(member.ChannelID, true)
			if err == nil && channel != nil {
				row.Exists, row.ChannelName = true, channel.Name
				row.Enabled = channel.Status == common.ChannelStatusEnabled
				row.Keys = ChannelKeyHealthSummary(channel)
				if until, resting := model.ChannelRestUntil(channel, modelName, member.KeyIndexes); resting {
					row.RestUntil = until.Unix()
				}
			}
			preview.Members = append(preview.Members, row)
		}
		previews = append(previews, preview)
	}
	return previews
}
