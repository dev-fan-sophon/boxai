package service

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
)

type RetryParam struct {
	Ctx         *gin.Context
	TokenGroup  string
	ModelName   string
	RequestPath string
	// ChannelFilter, when set, narrows selection to channels it accepts.
	// Rejected channels are skipped like attempted ones.
	ChannelFilter func(*model.Channel) bool
	// AllowReplay permits one extra selection pass over channels this request
	// already sent to, used only when no untried channel can serve the model.
	// Set it after a rejection the upstream itself answered (see
	// controller.shouldRetryTaskRelay): an ambiguous failure must never replay,
	// because the upstream may have accepted the work already.
	AllowReplay bool
}

// ErrModelRouteNotConfigured marks a selection for a model without an
// enabled route: routes are the only way a model is served.
var ErrModelRouteNotConfigured = errors.New("no route configured")

// CacheGetRandomSatisfiedChannel selects the channel of the next attempt from
// the model's route (see selectRouteGroupChannel); channels already attempted
// by this request (recorded as IDs in the "use_channel" context slice) are
// skipped. A model without an enabled route fails with an error wrapping
// ErrModelRouteNotConfigured.
func CacheGetRandomSatisfiedChannel(param *RetryParam) (*model.Channel, string, error) {
	routeGroup := model.RouteGroupForModel(param.ModelName)
	if routeGroup == nil {
		return nil, param.TokenGroup, fmt.Errorf("model %s has %w", param.ModelName, ErrModelRouteNotConfigured)
	}
	return selectRouteGroupChannel(param, routeGroup, attemptedChannelIds(param.Ctx))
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
