package service

import (
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
)

const (
	relayMonitorQueueSize      = 4096
	relayMonitorFlushInterval  = 10 * time.Second
	relayMonitorFlushThreshold = 1000
	relayAttemptRetention      = 14 * 24 * time.Hour
	relayHealthRetention       = 90 * 24 * time.Hour
)

var (
	relayMonitorQueue   = make(chan []model.RelayAttempt, relayMonitorQueueSize)
	relayMonitorDropped atomic.Int64
	relayMonitorStart   sync.Once
)

// RelayMonitorDropped is the number of requests whose attempts were not
// recorded because the write queue was full.
func RelayMonitorDropped() int64 {
	return relayMonitorDropped.Load()
}

// RecordRelayAttempts converts the request's policy events into attempt rows
// and queues them for the background writer. It never blocks: when the queue
// is full the request is dropped and counted.
func RecordRelayAttempts(c *gin.Context, info *relaycommon.RelayInfo, finalErr *types.NewAPIError) {
	if c == nil || info == nil {
		return
	}
	defer func() {
		if r := recover(); r != nil {
			common.SysError(fmt.Sprintf("relay monitor: record attempts panic: %v", r))
		}
	}()
	ttftMs := int64(-1)
	if info.IsStream && info.HasSendResponse() {
		ttftMs = info.FirstResponseTime.Sub(info.StartTime).Milliseconds()
	}
	attempts := buildRelayAttempts(relayAttemptInput{
		RequestId:     c.GetString(common.RequestIdKey),
		ModelName:     info.OriginModelName,
		UpstreamModel: info.UpstreamModelName,
		UserGroup:     c.GetString("group"),
		IsStream:      info.IsStream,
		Events:        RequestPolicy(c).Events(),
		TtftMs:        ttftMs,
		FinalErr:      finalErr,
		ClientGone:    c.Request != nil && c.Request.Context().Err() != nil,
		Now:           time.Now().Unix(),
	})
	enqueueRelayAttempts(attempts)
}

func enqueueRelayAttempts(attempts []model.RelayAttempt) bool {
	if len(attempts) == 0 {
		return true
	}
	select {
	case relayMonitorQueue <- attempts:
		return true
	default:
		relayMonitorDropped.Add(1)
		return false
	}
}

type relayAttemptInput struct {
	RequestId     string
	ModelName     string
	UpstreamModel string
	UserGroup     string
	IsStream      bool
	Events        []PolicyEvent
	TtftMs        int64 // -1 when the response never streamed
	FinalErr      *types.NewAPIError
	ClientGone    bool
	Now           int64
}

// buildRelayAttempts turns the per-attempt decision events of one request
// into attempt rows. The last attempt is final and carries the request
// outcome; requests rejected before any attempt produce no rows.
func buildRelayAttempts(input relayAttemptInput) []model.RelayAttempt {
	if input.ModelName == "" {
		return nil
	}
	var attempts []model.RelayAttempt
	var starts []int64
	resolved := []bool{}
	current := -1
	// A model route records which route and tier picked the channel just
	// before the attempt on it starts.
	var routed *PolicyEvent
	for _, event := range input.Events {
		if event.Decision.Action == "route" && event.Decision.Source == "route_group" {
			routed = &event
			continue
		}
		if event.Attempt <= 0 {
			continue
		}
		if event.Decision.Action == "attempt" {
			attempt := model.RelayAttempt{
				CreatedAt: input.Now, RequestId: input.RequestId, ModelName: input.ModelName, UpstreamModel: input.UpstreamModel,
				UserGroup: input.UserGroup, ChannelId: event.ChannelID, Attempt: event.Attempt, IsStream: input.IsStream,
				ElapsedMs: event.ElapsedMS,
			}
			if routed != nil && routed.ChannelID == event.ChannelID {
				// The column holds 64 characters; long model names are cut.
				route, tier := strings.TrimPrefix(routed.Decision.Reason, "route_group:"), "T"+strconv.Itoa(routed.Tier)
				if len(route) > 64 {
					route = route[:64]
				}
				attempt.RouteGroup, attempt.Tier = &route, &tier
			}
			routed = nil
			attempts = append(attempts, attempt)
			starts = append(starts, event.ElapsedMS)
			resolved = append(resolved, false)
			current = len(attempts) - 1
			continue
		}
		if current < 0 || resolved[current] || event.Attempt != attempts[current].Attempt {
			continue
		}
		attempt := &attempts[current]
		switch {
		case event.Decision.Action == "failure":
			attempt.StatusCode, attempt.ErrorCode = event.Status, event.ErrorCode
			// A failover attempt happened while the client was still waiting;
			// only the final attempt can be cut short by a client disconnect.
			attempt.ErrorClass = classifyRelayError(event.Status, event.ErrorCode, event.ErrorSource, false)
		case event.Decision.Action == "success":
		case event.Decision.Action == "stop" && event.Decision.Reason == "stream_not_successful":
			attempt.ErrorClass = model.RelayErrorClassOther
			if input.ClientGone {
				attempt.ErrorClass = model.RelayErrorClassCancelled
			}
		default:
			continue
		}
		attempt.Success = attempt.ErrorClass == ""
		attempt.KeyIndex = event.KeyIndex
		attempt.ElapsedMs = event.ElapsedMS
		attempt.LatencyMs = max(event.ElapsedMS-starts[current], 0)
		resolved[current] = true
	}
	if len(attempts) == 0 {
		return nil
	}
	last := &attempts[len(attempts)-1]
	last.IsFinal = true
	if resolved[len(attempts)-1] && !last.Success && input.ClientGone && last.ErrorClass != model.RelayErrorClassTimeout {
		last.ErrorClass = model.RelayErrorClassCancelled
	}
	if !resolved[len(attempts)-1] {
		// The attempt ended without its own outcome event, e.g. a billing or
		// setup error after channel selection: the request outcome applies.
		last.Success = input.FinalErr == nil
		if input.FinalErr != nil {
			last.StatusCode, last.ErrorCode = input.FinalErr.StatusCode, string(input.FinalErr.GetErrorCode())
			source := ""
			if isLocalRelayError(input.FinalErr) {
				source = "local"
			}
			last.ErrorClass = classifyRelayError(last.StatusCode, last.ErrorCode, source, input.ClientGone)
		}
	}
	if last.Success && input.TtftMs >= 0 {
		last.TtftMs = input.TtftMs
	}
	return attempts
}

// classifyRelayError maps a failed attempt to its error class. Client
// errors (requests no channel can serve) and cancellations do not count
// against availability.
func classifyRelayError(status int, errorCode string, source string, clientGone bool) string {
	switch {
	case errorCode == string(types.ErrorCodeRequestCancelled) || status == 499:
		return model.RelayErrorClassCancelled
	case errorCode == string(types.ErrorCodeRequestTimeout) || status == 408 || status == 504:
		return model.RelayErrorClassTimeout
	case clientGone:
		return model.RelayErrorClassCancelled
	case status == 429:
		return model.RelayErrorClass429
	case status >= 500 && source == "local":
		return model.RelayErrorClassGateway
	case status >= 500:
		return model.RelayErrorClass5xx
	case status == 400 || status == 413 || status == 422:
		return model.RelayErrorClassClient
	case status >= 400 && source == "local":
		return model.RelayErrorClassClient
	}
	return model.RelayErrorClassOther
}

func isExcludedErrorClass(class string) bool {
	return class == model.RelayErrorClassClient || class == model.RelayErrorClassCancelled
}

type relayHealthKey struct {
	bucket    int64
	modelName string
	channelId int
	keyIndex  int
}

// aggregateRelayAttempts adds attempts to per-minute health counters.
// Attempt counters belong to every attempt's channel/key; request counters
// only to the final attempt, so summing a model gives request availability.
func aggregateRelayAttempts(health map[relayHealthKey]*model.RelayHealthCounters, attempts []model.RelayAttempt) {
	for _, attempt := range attempts {
		key := relayHealthKey{bucket: attempt.CreatedAt - attempt.CreatedAt%60, modelName: attempt.ModelName, channelId: attempt.ChannelId, keyIndex: attempt.KeyIndex}
		counters := health[key]
		if counters == nil {
			counters = &model.RelayHealthCounters{}
			health[key] = counters
		}
		counters.Attempts++
		if attempt.Success {
			counters.AttemptSuccesses++
		}
		if !attempt.IsFinal {
			counters.Failovers++
		}
		switch attempt.ErrorClass {
		case model.RelayErrorClassClient:
			counters.ErrClient++
		case model.RelayErrorClass429:
			counters.Err429++
		case model.RelayErrorClass5xx:
			counters.Err5xx++
		case model.RelayErrorClassTimeout:
			counters.ErrTimeout++
		case model.RelayErrorClassCancelled:
			counters.ErrCancelled++
		case model.RelayErrorClassOther, model.RelayErrorClassGateway:
			counters.ErrOther++
		}
		if !attempt.IsFinal {
			continue
		}
		counters.Requests++
		if attempt.Attempt > 1 {
			counters.RetriedRequests++
		}
		switch {
		case attempt.Success:
			counters.Successes++
			// A streamed response's total time follows its output length;
			// streams are measured by TTFT instead.
			if !attempt.IsStream {
				counters.ObserveLatency(attempt.ElapsedMs)
			}
			if attempt.IsStream && attempt.TtftMs > 0 {
				counters.ObserveTTFT(attempt.TtftMs)
			}
		case isExcludedErrorClass(attempt.ErrorClass):
			counters.Excluded++
		}
	}
}

// StartRelayMonitor starts the attempt writer on every node and the incident
// evaluator and retention cleanup on the master node.
func StartRelayMonitor() {
	relayMonitorStart.Do(func() {
		go runRelayMonitorWriter()
		if common.IsMasterNode {
			go runRelayMonitorEvaluator()
		}
	})
}

func runRelayMonitorWriter() {
	ticker := time.NewTicker(relayMonitorFlushInterval)
	defer ticker.Stop()
	pending := make([]model.RelayAttempt, 0, relayMonitorFlushThreshold)
	health := map[relayHealthKey]*model.RelayHealthCounters{}
	for {
		select {
		case attempts := <-relayMonitorQueue:
			pending = append(pending, attempts...)
			aggregateRelayAttempts(health, attempts)
			if len(pending) < relayMonitorFlushThreshold {
				continue
			}
		case <-ticker.C:
		}
		flushRelayMonitor(pending, health)
		pending = pending[:0]
		clear(health)
	}
}

// flushRelayMonitor writes one batch. A failed write is logged and dropped
// so a database outage cannot grow memory without bound.
func flushRelayMonitor(attempts []model.RelayAttempt, health map[relayHealthKey]*model.RelayHealthCounters) {
	defer func() {
		if r := recover(); r != nil {
			common.SysError(fmt.Sprintf("relay monitor flush panic: %v", r))
		}
	}()
	if err := model.InsertRelayAttempts(attempts); err != nil {
		common.SysError("relay monitor: insert attempts failed: " + err.Error())
	}
	for key, counters := range health {
		row := &model.RelayHealthMinute{BucketTs: key.bucket, ModelName: key.modelName, ChannelId: key.channelId, KeyIndex: key.keyIndex, RelayHealthCounters: *counters}
		if err := model.UpsertRelayHealthMinute(row); err != nil {
			common.SysError("relay monitor: upsert health failed: " + err.Error())
		}
	}
}

func runRelayMonitorEvaluator() {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	lastCleanup := time.Time{}
	for now := range ticker.C {
		if err := EvaluateMonitorIncidents(now); err != nil {
			common.SysError("relay monitor: evaluate incidents failed: " + err.Error())
		}
		if now.Sub(lastCleanup) < 24*time.Hour {
			continue
		}
		lastCleanup = now
		if err := CleanupRelayMonitorData(now); err != nil {
			common.SysError("relay monitor: cleanup failed: " + err.Error())
		}
	}
}

// CleanupRelayMonitorData applies the attempt (14 days) and health/incident
// (90 days) retention.
func CleanupRelayMonitorData(now time.Time) error {
	return model.DeleteRelayMonitorDataBefore(now.Add(-relayAttemptRetention).Unix(), now.Add(-relayHealthRetention).Unix())
}
