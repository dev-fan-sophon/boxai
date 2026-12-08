package service

import (
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

// routeCandidate is one member of a model route resolved for a request.
type routeCandidate struct {
	// channel is nil when the member's channel no longer exists.
	channel *model.Channel
	// group is the first request group whose abilities let the request use
	// the channel; empty when the request may not use it.
	group     string
	member    model.RouteMember
	tier      int
	restUntil time.Time
	resting   bool
}

// resolveRouteTiers resolves every member of a model route for a request:
// whether the request may use its channel (enabled, serving the request path,
// accepted by filter and enabled for the model in one of groups; nil groups
// accept any group the channel belongs to) and whether it rests. Runtime
// selection, channel affinity, media capabilities and the admin preview all
// read routes through it.
func resolveRouteTiers(route *model.RouteGroup, modelName string, groups []string, requestPath string, filter func(*model.Channel) bool) [][]routeCandidate {
	tiers := make([][]routeCandidate, len(route.Tiers))
	for tierIndex, tier := range route.Tiers {
		for _, member := range tier.Members {
			candidate := routeCandidate{member: member, tier: tierIndex + 1}
			channel, err := model.CacheGetChannel(member.ChannelID)
			if err == nil {
				candidate.channel = channel
			}
			usable := err == nil && channel.Status == common.ChannelStatusEnabled &&
				model.ChannelSupportsRequestPath(channel, requestPath, modelName) && (filter == nil || filter(channel))
			memberGroups := groups
			if usable && memberGroups == nil {
				memberGroups = strings.Split(channel.Group, ",")
			}
			for _, group := range memberGroups {
				if usable && model.IsChannelEnabledForGroupModel(group, modelName, channel.Id) {
					candidate.group = group
					break
				}
			}
			if candidate.group != "" {
				candidate.restUntil, candidate.resting = model.ChannelRestUntil(channel, modelName, member.KeyIndexes)
			}
			tiers[tierIndex] = append(tiers[tierIndex], candidate)
		}
	}
	return tiers
}

// healthyRouteMembers returns the members of a tier the request may use that
// do not rest and were not attempted yet.
func healthyRouteMembers(tier []routeCandidate, excluded []int) []*routeCandidate {
	var healthy []*routeCandidate
	for i := range tier {
		candidate := &tier[i]
		if candidate.group != "" && !candidate.resting && !slices.Contains(excluded, candidate.channel.Id) {
			healthy = append(healthy, candidate)
		}
	}
	return healthy
}

// routingGroups returns the groups a request may route through: its token
// group, or the auto group chain.
func routingGroups(c *gin.Context, tokenGroup string) ([]string, error) {
	if tokenGroup != "auto" {
		return []string{tokenGroup}, nil
	}
	groups := GetRequestAutoGroups(c, common.GetContextKeyString(c, constant.ContextKeyUserGroup))
	if len(groups) == 0 {
		return nil, errors.New("auto groups is not enabled")
	}
	return groups, nil
}

// applyRouteContext records the route that serves the request: its key
// subsets per channel, its name and its first token timeout.
func applyRouteContext(c *gin.Context, route *model.RouteGroup) {
	if c == nil {
		return
	}
	keyIndexes := map[int][]int{}
	for _, tier := range route.Tiers {
		for _, member := range tier.Members {
			if len(member.KeyIndexes) > 0 {
				keyIndexes[member.ChannelID] = member.KeyIndexes
			}
		}
	}
	common.SetContextKey(c, constant.ContextKeyRouteGroupKeyIndexes, keyIndexes)
	common.SetContextKey(c, constant.ContextKeyRouteGroupName, route.Name)
	common.SetContextKey(c, constant.ContextKeyFirstTokenTimeoutSeconds, route.FirstTokenTimeoutSeconds)
}

// selectRouteGroupChannel picks a channel from the route group's tiers: the
// first tier with a healthy untried member wins, members are weighted within
// it, and when every eligible member rests the one recovering soonest is
// used. Members still need an ability for the request's group and model.
func selectRouteGroupChannel(param *RetryParam, routeGroup *model.RouteGroup, excluded []int) (*model.Channel, string, error) {
	groups, err := routingGroups(param.Ctx, param.TokenGroup)
	if err != nil {
		return nil, param.TokenGroup, err
	}
	tiers := resolveRouteTiers(routeGroup, param.ModelName, groups, param.RequestPath, param.ChannelFilter)
	applyRouteContext(param.Ctx, routeGroup)

	choice := pickRouteCandidate(param.Ctx, tiers, excluded)
	if choice == nil && param.AllowReplay && len(excluded) > 0 {
		choice = pickRouteCandidate(param.Ctx, tiers, nil)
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

func pickRouteCandidate(c *gin.Context, tiers [][]routeCandidate, excluded []int) *routeCandidate {
	var fallback *routeCandidate
	for _, tier := range tiers {
		if healthy := healthyRouteMembers(tier, excluded); len(healthy) > 0 {
			return healthy[model.PickWeighted(lo.Map(healthy, func(candidate *routeCandidate, _ int) int { return candidate.member.Weight }))]
		}
		for i := range tier {
			candidate := &tier[i]
			if candidate.group == "" || !candidate.resting || slices.Contains(excluded, candidate.channel.Id) {
				continue
			}
			recordRestingSkip(c, candidate.channel.Id, candidate.restUntil)
			if fallback == nil || candidate.restUntil.Before(fallback.restUntil) {
				fallback = candidate
			}
		}
	}
	if fallback != nil {
		recordRestingFallback(c, fallback.channel.Id)
	}
	return fallback
}

// routableChannels lists the channels routing tries first for publicModel in
// groups, ignoring momentary key rests: the first route tier with a member
// the request may use or, for a model without a route, the highest priority
// level of each group.
func routableChannels(groups []string, publicModel string) ([]*model.Channel, error) {
	if route := model.RouteGroupForModel(publicModel); route != nil {
		for _, tier := range resolveRouteTiers(route, publicModel, groups, "", nil) {
			var channels []*model.Channel
			for _, candidate := range tier {
				if candidate.group != "" {
					channels = append(channels, candidate.channel)
				}
			}
			if len(channels) > 0 {
				return channels, nil
			}
		}
		return nil, nil
	}
	var channels []*model.Channel
	for _, group := range groups {
		candidates, err := model.ChannelCandidates(group, publicModel, "")
		if err != nil {
			return nil, err
		}
		channels = append(channels, model.PrimaryChannels(candidates)...)
	}
	return channels, nil
}

// RouteMemberPreview is one member of a previewed route group tier.
type RouteMemberPreview struct {
	ChannelID   int    `json:"channel_id"`
	ChannelName string `json:"channel_name"`
	Weight      int    `json:"weight"`
	KeyIndexes  []int  `json:"key_indexes,omitempty"`
	Exists      bool   `json:"exists"`
	Enabled     bool   `json:"enabled"`
	// Routable reports whether routing may send the model's requests to the
	// member at all (enabled, with an ability for the model).
	Routable  bool  `json:"routable"`
	RestUntil int64 `json:"rest_until,omitempty"`
	// Share is the member's traffic share once its tier serves traffic.
	Share float64          `json:"share"`
	Keys  KeyHealthSummary `json:"keys"`
}

// RouteTierPreview lists the members of one tier in failover order. Active
// marks the tier that serves traffic now.
type RouteTierPreview struct {
	Tier    int                  `json:"tier"`
	Active  bool                 `json:"active"`
	Members []RouteMemberPreview `json:"members"`
}

// PreviewRouteGroup resolves a route group for modelName with the resolver
// runtime selection uses, for a request of any group, so an administrator
// sees what traffic would do: which tier serves, each member's share and its
// rest. The route editor preview and the monitor routing tree both show it.
func PreviewRouteGroup(group *model.RouteGroup, modelName string) []RouteTierPreview {
	activeFound := false
	previews := make([]RouteTierPreview, 0, len(group.Tiers))
	for index, tier := range resolveRouteTiers(group, modelName, nil, "", nil) {
		healthy := healthyRouteMembers(tier, nil)
		shares := model.WeightShares(lo.Map(healthy, func(candidate *routeCandidate, _ int) int { return candidate.member.Weight }))
		preview := RouteTierPreview{Tier: index + 1, Active: !activeFound && len(healthy) > 0, Members: []RouteMemberPreview{}}
		activeFound = activeFound || preview.Active
		for i := range tier {
			candidate := &tier[i]
			row := RouteMemberPreview{ChannelID: candidate.member.ChannelID, Weight: candidate.member.Weight, KeyIndexes: candidate.member.KeyIndexes, Routable: candidate.group != ""}
			if channel := candidate.channel; channel != nil {
				row.Exists, row.ChannelName = true, channel.Name
				row.Enabled = channel.Status == common.ChannelStatusEnabled
				row.Keys = ChannelKeyHealthSummary(channel)
			}
			if candidate.resting {
				row.RestUntil = candidate.restUntil.Unix()
			}
			if share := slices.Index(healthy, candidate); share >= 0 {
				row.Share = shares[share]
			}
			preview.Members = append(preview.Members, row)
		}
		previews = append(previews, preview)
	}
	return previews
}

// AffinityChannelGroup reports whether channel affinity may send this request
// to channel, and through which group. The channel must be enabled, serve the
// request path, pass filter and be enabled for the model in a request group.
// For a model with a route it must also be a healthy member of the tier
// selection would draw from now, so affinity never leaves the route.
func AffinityChannelGroup(c *gin.Context, channel *model.Channel, modelName string, tokenGroup string, requestPath string, filter func(*model.Channel) bool) (string, bool) {
	if channel == nil || channel.Status != common.ChannelStatusEnabled || !model.ChannelSupportsRequestPath(channel, requestPath, modelName) || filter != nil && !filter(channel) {
		return "", false
	}
	groups, err := routingGroups(c, tokenGroup)
	if err != nil {
		return "", false
	}
	if route := model.RouteGroupForModel(modelName); route != nil {
		for _, tier := range resolveRouteTiers(route, modelName, groups, requestPath, filter) {
			healthy := healthyRouteMembers(tier, nil)
			if len(healthy) == 0 {
				continue
			}
			for _, candidate := range healthy {
				if candidate.channel.Id == channel.Id {
					applyRouteContext(c, route)
					return candidate.group, true
				}
			}
			return "", false
		}
		return "", false
	}
	for _, group := range groups {
		if model.IsChannelEnabledForGroupModel(group, modelName, channel.Id) {
			return group, true
		}
	}
	return "", false
}
