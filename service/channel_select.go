package service

import (
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/logger"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
)

type RetryParam struct {
	Ctx         *gin.Context
	TokenGroup  string
	ModelName   string
	RequestPath string
	// ChannelFilter, when set, narrows selection to channels it accepts.
	// Rejected channels are skipped like attempted ones, so selection moves to
	// the remaining channels of the same group before changing groups.
	ChannelFilter func(*model.Channel) bool
	// AllowReplay permits one extra selection pass over channels this request
	// already sent to, used only when no untried channel can serve the model.
	// Set it after a rejection the upstream itself answered (see
	// controller.shouldRetryTaskRelay): an ambiguous failure must never replay,
	// because the upstream may have accepted the work already.
	AllowReplay bool
}

// CacheGetRandomSatisfiedChannel selects the channel of the next attempt.
//
// A model with a route is served by its route (see selectRouteGroupChannel).
// Otherwise channels already attempted by this request (recorded as IDs in
// the "use_channel" context slice) are skipped, and the highest priority level
// with an untried channel of the request group is used.
//
// For the "auto" token group the groups of the auto chain are scanned in
// order, starting from the group that already served the request. A group
// that has no untried channel left hands over to the next group only with
// cross-group retry enabled; otherwise selection returns a nil channel.
// 本次请求已尝试过的渠道不会被再次选择；auto 分组仅在开启跨分组重试时切换到下一个分组。
func CacheGetRandomSatisfiedChannel(param *RetryParam) (*model.Channel, string, error) {
	excludedChannelIds := attemptedChannelIds(param.Ctx)
	if routeGroup := model.RouteGroupForModel(param.ModelName); routeGroup != nil {
		return selectRouteGroupChannel(param, routeGroup, excludedChannelIds)
	}
	if param.TokenGroup != "auto" {
		channel, _, err := getFilteredRandomSatisfiedChannel(param, param.TokenGroup, excludedChannelIds)
		if err != nil {
			return nil, param.TokenGroup, err
		}
		return channel, param.TokenGroup, nil
	}

	autoGroups, err := routingGroups(param.Ctx, param.TokenGroup)
	if err != nil {
		return nil, param.TokenGroup, err
	}
	crossGroupRetry := common.GetContextKeyBool(param.Ctx, constant.ContextKeyTokenCrossGroupRetry)
	// groupSelected reports whether a group already served this request
	// (normal selection or channel affinity). Without cross-group retry the
	// request must then stay in that group.
	startGroupIndex, groupSelected := 0, false
	if index, ok := common.GetContextKeyType[int](param.Ctx, constant.ContextKeyAutoGroupIndex); ok {
		startGroupIndex, groupSelected = index, true
	} else if index := slices.Index(autoGroups, common.GetContextKeyString(param.Ctx, constant.ContextKeyAutoGroup)); index >= 0 {
		startGroupIndex, groupSelected = index, true
	}
	// A later group can still serve the model after an earlier lookup fails.
	var lookupErr error
	for i := startGroupIndex; i < len(autoGroups); i++ {
		autoGroup := autoGroups[i]
		var channel *model.Channel
		var groupErr error
		channel, excludedChannelIds, groupErr = getFilteredRandomSatisfiedChannel(param, autoGroup, excludedChannelIds)
		if groupErr != nil {
			lookupErr, channel = groupErr, nil
		}
		if channel != nil {
			common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroup, autoGroup)
			common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i)
			logger.LogDebug(param.Ctx, "Auto selected group: %s", autoGroup)
			return channel, autoGroup, nil
		}
		if groupSelected && !crossGroupRetry {
			logger.LogDebug(param.Ctx, "No untried channel left in group %s for model %s and cross-group retry is disabled", autoGroup, param.ModelName)
			break
		}
		logger.LogDebug(param.Ctx, "No available channel in group %s for model %s, trying next group", autoGroup, param.ModelName)
	}
	return nil, param.TokenGroup, lookupErr
}

// maxFilteredChannelSkips bounds how many filter-rejected channels one
// selection may skip, so a misconfigured filter cannot spin indefinitely.
const maxFilteredChannelSkips = 256

// getFilteredRandomSatisfiedChannel selects from group while skipping channels
// rejected by param.ChannelFilter and channels whose keys all rest. It returns
// the exclusions it accumulated so an auto-group scan keeps skipping them in
// later groups. Untried channels win; when every candidate was already
// attempted, param.AllowReplay adds one pass over those channels, which is
// what lets a rejected task submission replay. When only resting channels
// remain, the one whose rest ends soonest is used as a last resort.
func getFilteredRandomSatisfiedChannel(param *RetryParam, group string, excludedChannelIds []int) (*model.Channel, []int, error) {
	exclusions := excludedChannelIds
	var resting *model.Channel
	var restingUntil time.Time
	for pass := range 2 {
		skips := exclusions
		if pass == 1 {
			if resting != nil || !param.AllowReplay || len(excludedChannelIds) == 0 {
				break
			}
			// Replay pass: channels this request already sent to may be picked
			// again, but the channel filter still applies to them.
			skips = nil
		}
		for range maxFilteredChannelSkips {
			channel, err := model.GetRandomSatisfiedChannel(group, param.ModelName, param.RequestPath, skips...)
			if err != nil {
				return nil, exclusions, err
			}
			if channel == nil {
				break
			}
			if param.ChannelFilter == nil || param.ChannelFilter(channel) {
				until, isResting := model.ChannelRestUntil(channel, param.ModelName, nil)
				if !isResting {
					return channel, exclusions, nil
				}
				recordRestingSkip(param.Ctx, channel.Id, until)
				if resting == nil || until.Before(restingUntil) {
					resting, restingUntil = channel, until
				}
			}
			skips = append(slices.Clone(skips), channel.Id)
			exclusions = append(slices.Clone(exclusions), channel.Id)
		}
	}
	if resting != nil {
		recordRestingFallback(param.Ctx, resting.Id)
		return resting, exclusions, nil
	}
	return nil, exclusions, nil
}

func recordRestingSkip(c *gin.Context, channelID int, until time.Time) {
	if c == nil {
		return
	}
	RequestPolicy(c).AddEvent(PolicyEvent{ChannelID: channelID, Decision: PolicyDecision{Action: "skip", Reason: "resting_until_" + until.UTC().Format(time.RFC3339), Source: "key_health"}, Health: "resting"})
}

func recordRestingFallback(c *gin.Context, channelID int) {
	if c == nil {
		return
	}
	RequestPolicy(c).AddEvent(PolicyEvent{ChannelID: channelID, Decision: PolicyDecision{Action: "fallback", Reason: "all_candidates_resting", Source: "key_health"}, Health: "resting"})
}

// attemptedChannelIds returns the channel IDs this request has already been sent to.
func attemptedChannelIds(c *gin.Context) []int {
	if c == nil {
		return nil
	}
	var ids []int
	for _, raw := range c.GetStringSlice("use_channel") {
		id, err := strconv.Atoi(strings.TrimSpace(raw))
		if err != nil || id <= 0 {
			continue
		}
		ids = append(ids, id)
	}
	return ids
}
