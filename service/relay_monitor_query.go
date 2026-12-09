package service

import (
	"errors"
	"math"
	"slices"
	"sort"
	"strconv"
	"time"

	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
)

// Health statuses shown by the monitor.
const (
	MonitorStatusHealthy   = "healthy"
	MonitorStatusDegraded  = "degraded"
	MonitorStatusDown      = "down"
	MonitorStatusNoTraffic = "no_traffic"
	MonitorStatusResting   = "resting"
	MonitorStatusDisabled  = "disabled"
)

// MonitorWindow is a supported overview window and its series resolution.
type MonitorWindow struct {
	Name          string `json:"name"`
	Seconds       int64  `json:"seconds"`
	BucketSeconds int64  `json:"bucket_seconds"`
}

var monitorWindows = map[string]MonitorWindow{
	"1h":  {Name: "1h", Seconds: 3600, BucketSeconds: 120},
	"24h": {Name: "24h", Seconds: 86400, BucketSeconds: 1800},
	"7d":  {Name: "7d", Seconds: 7 * 86400, BucketSeconds: 4 * 3600},
	"30d": {Name: "30d", Seconds: 30 * 86400, BucketSeconds: 86400},
}

func ParseMonitorWindow(name string) MonitorWindow {
	if window, ok := monitorWindows[name]; ok {
		return window
	}
	return monitorWindows["24h"]
}

// HealthStats summarizes health counters against SLO targets.
type HealthStats struct {
	Requests             int64            `json:"requests"`
	Successes            int64            `json:"successes"`
	Excluded             int64            `json:"excluded"`
	Eligible             int64            `json:"eligible"`
	Attempts             int64            `json:"attempts"`
	AttemptSuccesses     int64            `json:"attempt_successes"`
	Availability         *float64         `json:"availability"`
	AttemptAvailability  *float64         `json:"attempt_availability"`
	LatencyP50Ms         int64            `json:"latency_p50_ms"`
	LatencyP95Ms         int64            `json:"latency_p95_ms"`
	TtftP95Ms            int64            `json:"ttft_p95_ms"`
	ErrorBudgetRemaining float64          `json:"error_budget_remaining"`
	FailoverRate         float64          `json:"failover_rate"`
	Errors               map[string]int64 `json:"errors"`
	Status               string           `json:"status"`
}

// Availability is final successes over requests, excluding client errors and
// cancellations. A request that failed over and then succeeded is a success.
// It returns nil when no eligible request was made.
func Availability(requests, successes, excluded int64) *float64 {
	eligible := requests - excluded
	if eligible <= 0 {
		return nil
	}
	value := float64(successes) / float64(eligible) * 100
	return &value
}

// ErrorBudgetRemaining is the fraction (1 = untouched, 0 = exhausted, below 0
// = overspent) of the failures the availability target allows.
func ErrorBudgetRemaining(eligible, successes int64, targetPercent float64) float64 {
	failures := eligible - successes
	if eligible <= 0 || failures <= 0 {
		return 1
	}
	allowed := (1 - targetPercent/100) * float64(eligible)
	if allowed <= 0 {
		return 0
	}
	return 1 - float64(failures)/allowed
}

// HistogramPercentile estimates the p-quantile (0-1) from bucket counts by
// linear interpolation inside the bucket that contains it. Samples in the
// unbounded last bucket report its lower bound.
func HistogramPercentile(histogram [model.RelayHistogramBuckets]int64, p float64) int64 {
	var total int64
	for _, count := range histogram {
		total += count
	}
	if total == 0 {
		return 0
	}
	rank := p * float64(total)
	var cumulative int64
	for i, count := range histogram {
		if count == 0 || float64(cumulative+count) < rank {
			cumulative += count
			continue
		}
		lower := int64(0)
		if i > 0 {
			lower = model.RelayHistogramBoundsMs[i-1]
		}
		if i == len(histogram)-1 {
			return lower
		}
		upper := model.RelayHistogramBoundsMs[i]
		fraction := (rank - float64(cumulative)) / float64(count)
		return lower + int64(math.Round(fraction*float64(upper-lower)))
	}
	return model.RelayHistogramBoundsMs[len(model.RelayHistogramBoundsMs)-1]
}

// SummarizeHealth computes request-level stats and the status of a model.
func SummarizeHealth(counters model.RelayHealthCounters, targets operation_setting.SLOTargets) HealthStats {
	stats := HealthStats{
		Requests: counters.Requests, Successes: counters.Successes, Excluded: counters.Excluded,
		Eligible: max(counters.Requests-counters.Excluded, 0), Attempts: counters.Attempts, AttemptSuccesses: counters.AttemptSuccesses,
		Availability:        Availability(counters.Requests, counters.Successes, counters.Excluded),
		AttemptAvailability: Availability(counters.Attempts, counters.AttemptSuccesses, counters.ErrClient+counters.ErrCancelled),
		LatencyP50Ms:        HistogramPercentile(counters.LatencyHistogram(), 0.5),
		LatencyP95Ms:        HistogramPercentile(counters.LatencyHistogram(), 0.95),
		TtftP95Ms:           HistogramPercentile(counters.TTFTHistogram(), 0.95),
		Errors: map[string]int64{
			model.RelayErrorClassClient: counters.ErrClient, model.RelayErrorClass429: counters.Err429,
			model.RelayErrorClass5xx: counters.Err5xx, model.RelayErrorClassTimeout: counters.ErrTimeout,
			model.RelayErrorClassCancelled: counters.ErrCancelled, model.RelayErrorClassOther: counters.ErrOther,
		},
	}
	stats.ErrorBudgetRemaining = ErrorBudgetRemaining(stats.Eligible, counters.Successes, targets.AvailabilityTarget)
	if counters.Requests > 0 {
		stats.FailoverRate = float64(counters.RetriedRequests) / float64(counters.Requests)
	}
	stats.Status = healthStatus(stats.Availability, stats.TtftP95Ms, targets)
	return stats
}

// summarizeAttemptHealth rates a channel or key by its own attempts.
func summarizeAttemptHealth(counters model.RelayHealthCounters, targets operation_setting.SLOTargets) HealthStats {
	stats := SummarizeHealth(counters, targets)
	stats.Status = healthStatus(stats.AttemptAvailability, stats.TtftP95Ms, targets)
	return stats
}

func healthStatus(availability *float64, ttftP95Ms int64, targets operation_setting.SLOTargets) string {
	switch {
	case availability == nil:
		return MonitorStatusNoTraffic
	case *availability < targets.DegradedThreshold:
		return MonitorStatusDown
	case *availability < targets.AvailabilityTarget || ttftP95Ms > targets.TTFTP95TargetMs:
		return MonitorStatusDegraded
	}
	return MonitorStatusHealthy
}

// MonitorSeriesPoint is one bucket of a health series.
type MonitorSeriesPoint struct {
	Ts           int64    `json:"ts"`
	Requests     int64    `json:"requests"`
	Availability *float64 `json:"availability"`
	LatencyP95Ms int64    `json:"latency_p95_ms"`
	Status       string   `json:"status"`
}

// buildMonitorSeries returns one point per bucket in [from, to), filling
// buckets without traffic. attemptLevel rates channels and keys by attempts.
func buildMonitorSeries(rows map[int64]model.RelayHealthCounters, from, to, bucketSeconds int64, targets operation_setting.SLOTargets, attemptLevel bool) []MonitorSeriesPoint {
	points := make([]MonitorSeriesPoint, 0, (to-from)/bucketSeconds+1)
	for ts := from - from%bucketSeconds; ts < to; ts += bucketSeconds {
		counters := rows[ts]
		stats := SummarizeHealth(counters, targets)
		if attemptLevel {
			stats = summarizeAttemptHealth(counters, targets)
		}
		availability := stats.Availability
		requests := counters.Requests
		if attemptLevel {
			availability, requests = stats.AttemptAvailability, counters.Attempts
		}
		points = append(points, MonitorSeriesPoint{Ts: ts, Requests: requests, Availability: availability, LatencyP95Ms: stats.LatencyP95Ms, Status: stats.Status})
	}
	return points
}

// MonitorModelSummary is the overview row of a model.
type MonitorModelSummary struct {
	ModelName string                       `json:"model_name"`
	Targets   operation_setting.SLOTargets `json:"targets"`
	Stats     HealthStats                  `json:"stats"`
	Series    []MonitorSeriesPoint         `json:"series"`
}

type MonitorOverview struct {
	Window    MonitorWindow                `json:"window"`
	From      int64                        `json:"from"`
	To        int64                        `json:"to"`
	Targets   operation_setting.SLOTargets `json:"targets"`
	Global    HealthStats                  `json:"global"`
	Series    []MonitorSeriesPoint         `json:"series"`
	Models    []MonitorModelSummary        `json:"models"`
	Incidents []model.MonitorIncident      `json:"incidents"`
	Dropped   int64                        `json:"dropped"`
}

func GetMonitorOverview(window MonitorWindow, now time.Time) (*MonitorOverview, error) {
	to := now.Unix() + 1
	from := to - window.Seconds
	rows, err := model.AggregateRelayHealth(model.RelayHealthFilter{From: from, To: to}, []string{"model_name"}, window.BucketSeconds)
	if err != nil {
		return nil, err
	}
	globalTargets := operation_setting.GetSLOTargets("")
	var global model.RelayHealthCounters
	globalBuckets := map[int64]model.RelayHealthCounters{}
	modelTotals := map[string]model.RelayHealthCounters{}
	modelBuckets := map[string]map[int64]model.RelayHealthCounters{}
	for _, row := range rows {
		global.Add(row.RelayHealthCounters)
		addBucket(globalBuckets, row.Bucket, row.RelayHealthCounters)
		total := modelTotals[row.ModelName]
		total.Add(row.RelayHealthCounters)
		modelTotals[row.ModelName] = total
		if modelBuckets[row.ModelName] == nil {
			modelBuckets[row.ModelName] = map[int64]model.RelayHealthCounters{}
		}
		addBucket(modelBuckets[row.ModelName], row.Bucket, row.RelayHealthCounters)
	}
	overview := &MonitorOverview{
		Window: window, From: from, To: to, Targets: globalTargets,
		Global:  SummarizeHealth(global, globalTargets),
		Series:  buildMonitorSeries(globalBuckets, from, to, window.BucketSeconds, globalTargets, false),
		Models:  make([]MonitorModelSummary, 0, len(modelTotals)),
		Dropped: RelayMonitorDropped(),
	}
	for name, total := range modelTotals {
		targets := operation_setting.GetSLOTargets(name)
		overview.Models = append(overview.Models, MonitorModelSummary{
			ModelName: name, Targets: targets, Stats: SummarizeHealth(total, targets),
			Series: buildMonitorSeries(modelBuckets[name], from, to, window.BucketSeconds, targets, false),
		})
	}
	sort.Slice(overview.Models, func(i, j int) bool {
		if overview.Models[i].Stats.Requests != overview.Models[j].Stats.Requests {
			return overview.Models[i].Stats.Requests > overview.Models[j].Stats.Requests
		}
		return overview.Models[i].ModelName < overview.Models[j].ModelName
	})
	overview.Incidents, err = model.GetMonitorIncidents(from, to, "", 0, 100)
	return overview, err
}

func addBucket(buckets map[int64]model.RelayHealthCounters, ts int64, counters model.RelayHealthCounters) {
	current := buckets[ts]
	current.Add(counters)
	buckets[ts] = current
}

// MonitorKeyNode is one key of a channel.
type MonitorKeyNode struct {
	Index        int                  `json:"index"`
	Status       string               `json:"status"`
	KeyHealth    string               `json:"key_health"`
	RestingUntil int64                `json:"resting_until,omitempty"`
	Reason       string               `json:"reason,omitempty"`
	TrafficShare float64              `json:"traffic_share"`
	Stats        HealthStats          `json:"stats"`
	Series       []MonitorSeriesPoint `json:"series,omitempty"`
}

// MonitorChannelNode is one channel serving a model.
type MonitorChannelNode struct {
	ChannelId    int                  `json:"channel_id"`
	Name         string               `json:"name"`
	Type         int                  `json:"type"`
	Status       string               `json:"status"`
	Groups       []string             `json:"groups"`
	TrafficShare float64              `json:"traffic_share"`
	Stats        HealthStats          `json:"stats"`
	Series       []MonitorSeriesPoint `json:"series"`
	Keys         []MonitorKeyNode     `json:"keys"`
	// Route is the channel's resolved route member (weight, routable, share,
	// rest), the same PreviewRouteGroup shows; nil outside a model route.
	Route *RouteMemberPreview `json:"route,omitempty"`
}

// MonitorTierUnrouted holds channels that serve a routed model but are not in
// its route, so they receive none of its traffic.
const MonitorTierUnrouted = "unrouted"

// MonitorTierNode groups channels by resolved model route tier ("T1", "T2",
// ..., then MonitorTierUnrouted) or, for a model without a route, by channel
// priority ("P<priority>"), in the order routing tries them. Active marks the
// route tier that serves traffic now.
type MonitorTierNode struct {
	Tier         string               `json:"tier"`
	Priority     int64                `json:"priority"`
	Active       bool                 `json:"active"`
	TrafficShare float64              `json:"traffic_share"`
	Channels     []MonitorChannelNode `json:"channels"`
}

type MonitorModelDetail struct {
	ModelName string                       `json:"model_name"`
	Window    MonitorWindow                `json:"window"`
	Targets   operation_setting.SLOTargets `json:"targets"`
	Stats     HealthStats                  `json:"stats"`
	Series    []MonitorSeriesPoint         `json:"series"`
	Tiers     []MonitorTierNode            `json:"tiers"`
	// Routed reports whether the model has an enabled model route.
	Routed    bool                    `json:"routed"`
	Incidents []model.MonitorIncident `json:"incidents"`
}

// channelHealthData holds a channel's per-key totals and bucket series.
type channelHealthData struct {
	total   model.RelayHealthCounters
	keys    map[int]model.RelayHealthCounters
	buckets map[int64]model.RelayHealthCounters
}

func loadChannelHealth(filter model.RelayHealthFilter, bucketSeconds int64) (map[int]*channelHealthData, error) {
	keyRows, err := model.AggregateRelayHealth(filter, []string{"channel_id", "key_index"}, 0)
	if err != nil {
		return nil, err
	}
	bucketRows, err := model.AggregateRelayHealth(filter, []string{"channel_id"}, bucketSeconds)
	if err != nil {
		return nil, err
	}
	channels := map[int]*channelHealthData{}
	get := func(id int) *channelHealthData {
		if channels[id] == nil {
			channels[id] = &channelHealthData{keys: map[int]model.RelayHealthCounters{}, buckets: map[int64]model.RelayHealthCounters{}}
		}
		return channels[id]
	}
	for _, row := range keyRows {
		data := get(row.ChannelId)
		data.total.Add(row.RelayHealthCounters)
		key := data.keys[row.KeyIndex]
		key.Add(row.RelayHealthCounters)
		data.keys[row.KeyIndex] = key
	}
	for _, row := range bucketRows {
		addBucket(get(row.ChannelId).buckets, row.Bucket, row.RelayHealthCounters)
	}
	return channels, nil
}

// buildChannelNode merges a channel's traffic with its key routing state.
func buildChannelNode(channel model.MonitorChannel, data *channelHealthData, from, to, bucketSeconds int64, targets operation_setting.SLOTargets, totalAttempts int64, now int64) MonitorChannelNode {
	if data == nil {
		data = &channelHealthData{keys: map[int]model.RelayHealthCounters{}, buckets: map[int64]model.RelayHealthCounters{}}
	}
	node := MonitorChannelNode{
		ChannelId: channel.Id, Name: channel.Name, Type: channel.Type,
		Stats:  summarizeAttemptHealth(data.total, targets),
		Series: buildMonitorSeries(data.buckets, from, to, bucketSeconds, targets, true),
	}
	node.TrafficShare = share(data.total.Attempts, totalAttempts)
	health := KeyHealthSnapshot(channel.Id)
	alive := 0
	// Keys are the channel's current keys; history of deleted keys stays in
	// the channel total under RelayRemovedKeyIndex.
	for _, key := range health {
		keyNode := buildKeyNode(key, data.keys[key.Index], data.total.Attempts, targets, now)
		if keyNode.Status != MonitorStatusDisabled {
			alive++
		}
		node.Keys = append(node.Keys, keyNode)
	}
	sort.Slice(node.Keys, func(i, j int) bool { return node.Keys[i].Index < node.Keys[j].Index })
	node.Status = node.Stats.Status
	if channel.Status != 1 || (len(health) > 0 && alive == 0) {
		node.Status = MonitorStatusDisabled
	}
	return node
}

func buildKeyNode(key KeyHealth, counters model.RelayHealthCounters, channelAttempts int64, targets operation_setting.SLOTargets, now int64) MonitorKeyNode {
	node := MonitorKeyNode{Index: key.Index, KeyHealth: key.Status, Reason: key.Reason, Stats: summarizeAttemptHealth(counters, targets)}
	node.TrafficShare = share(counters.Attempts, channelAttempts)
	node.Status = node.Stats.Status
	switch key.Status {
	case KeyHealthAutoDisabled, KeyHealthManuallyDisabled:
		node.Status = MonitorStatusDisabled
	case KeyHealthResting:
		if key.RestingUntil == 0 || key.RestingUntil > now {
			node.Status, node.RestingUntil = MonitorStatusResting, key.RestingUntil
		}
	}
	return node
}

func share(part, total int64) float64 {
	if total <= 0 {
		return 0
	}
	return float64(part) / float64(total)
}

func GetMonitorModelDetail(modelName string, window MonitorWindow, now time.Time) (*MonitorModelDetail, error) {
	to := now.Unix() + 1
	from := to - window.Seconds
	targets := operation_setting.GetSLOTargets(modelName)
	filter := model.RelayHealthFilter{From: from, To: to, ModelName: modelName}
	modelRows, err := model.AggregateRelayHealth(filter, nil, window.BucketSeconds)
	if err != nil {
		return nil, err
	}
	var total model.RelayHealthCounters
	buckets := map[int64]model.RelayHealthCounters{}
	for _, row := range modelRows {
		total.Add(row.RelayHealthCounters)
		addBucket(buckets, row.Bucket, row.RelayHealthCounters)
	}
	channelHealth, err := loadChannelHealth(filter, window.BucketSeconds)
	if err != nil {
		return nil, err
	}
	abilities, err := model.GetModelAbilities(modelName)
	if err != nil {
		return nil, err
	}
	priorities := map[int]int64{}
	groups := map[int][]string{}
	ids := []int{}
	for _, ability := range abilities {
		if _, ok := priorities[ability.ChannelId]; !ok {
			ids = append(ids, ability.ChannelId)
		}
		if ability.Priority != nil {
			priorities[ability.ChannelId] = max(priorities[ability.ChannelId], *ability.Priority)
		} else if _, ok := priorities[ability.ChannelId]; !ok {
			priorities[ability.ChannelId] = 0
		}
		groups[ability.ChannelId] = append(groups[ability.ChannelId], ability.Group)
	}
	route := model.RouteGroupForModel(modelName)
	var routeTiers []RouteTierPreview
	if route != nil {
		routeTiers = PreviewRouteGroup(route, modelName)
		for _, tier := range routeTiers {
			for _, member := range tier.Members {
				if _, ok := priorities[member.ChannelID]; !ok && !slices.Contains(ids, member.ChannelID) {
					ids = append(ids, member.ChannelID)
				}
			}
		}
	}
	for id := range channelHealth {
		if _, ok := priorities[id]; !ok && id > 0 && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	channels, err := model.GetMonitorChannels(ids)
	if err != nil {
		return nil, err
	}
	nodes := map[int]MonitorChannelNode{}
	for _, channel := range channels {
		node := buildChannelNode(channel, channelHealth[channel.Id], from, to, window.BucketSeconds, targets, total.Attempts, now.Unix())
		node.Groups = groups[channel.Id]
		nodes[channel.Id] = node
	}
	detail := &MonitorModelDetail{
		ModelName: modelName, Window: window, Targets: targets, Stats: SummarizeHealth(total, targets),
		Series: buildMonitorSeries(buckets, from, to, window.BucketSeconds, targets, false), Routed: route != nil,
	}
	// A routed model shows its resolved route tiers in member order, then the
	// serving channels the route leaves out; any other model is grouped by
	// channel priority.
	placed := map[int]bool{}
	for _, tier := range routeTiers {
		tierNode := MonitorTierNode{Tier: "T" + strconv.Itoa(tier.Tier), Active: tier.Active, Channels: []MonitorChannelNode{}}
		for _, member := range tier.Members {
			node, ok := nodes[member.ChannelID]
			if !ok {
				continue
			}
			placed[member.ChannelID] = true
			node.Route = &member
			tierNode.TrafficShare += node.TrafficShare
			tierNode.Channels = append(tierNode.Channels, node)
		}
		detail.Tiers = append(detail.Tiers, tierNode)
	}
	tiers := map[string]*MonitorTierNode{}
	var others []*MonitorTierNode
	for _, channel := range channels {
		if placed[channel.Id] {
			continue
		}
		name, priority := MonitorTierUnrouted, int64(-1)
		if route == nil {
			var ok bool
			if priority, ok = priorities[channel.Id]; !ok && channel.Priority != nil {
				priority = *channel.Priority
			}
			name = "P" + strconv.FormatInt(priority, 10)
		}
		tier := tiers[name]
		if tier == nil {
			tier = &MonitorTierNode{Tier: name, Priority: priority}
			tiers[name] = tier
			others = append(others, tier)
		}
		node := nodes[channel.Id]
		tier.TrafficShare += node.TrafficShare
		tier.Channels = append(tier.Channels, node)
	}
	sort.SliceStable(others, func(i, j int) bool { return others[i].Priority > others[j].Priority })
	for _, tier := range others {
		sort.SliceStable(tier.Channels, func(i, j int) bool { return tier.Channels[i].TrafficShare > tier.Channels[j].TrafficShare })
		detail.Tiers = append(detail.Tiers, *tier)
	}
	detail.Incidents, err = model.GetMonitorIncidents(from, to, modelName, 0, 50)
	return detail, err
}

type MonitorChannelDetail struct {
	Window       MonitorWindow           `json:"window"`
	Channel      MonitorChannelNode      `json:"channel"`
	Models       []MonitorModelSummary   `json:"models"`
	RecentErrors []model.RelayAttempt    `json:"recent_errors"`
	Incidents    []model.MonitorIncident `json:"incidents"`
	// RouteModels are the models whose enabled route lists the channel.
	RouteModels []string `json:"route_models"`
}

var ErrMonitorChannelNotFound = errors.New("channel not found")

func GetMonitorChannelDetail(channelId int, window MonitorWindow, now time.Time) (*MonitorChannelDetail, error) {
	channels, err := model.GetMonitorChannels([]int{channelId})
	if err != nil {
		return nil, err
	}
	if len(channels) == 0 {
		return nil, ErrMonitorChannelNotFound
	}
	to := now.Unix() + 1
	from := to - window.Seconds
	targets := operation_setting.GetSLOTargets("")
	filter := model.RelayHealthFilter{From: from, To: to, ChannelId: channelId}
	health, err := loadChannelHealth(filter, window.BucketSeconds)
	if err != nil {
		return nil, err
	}
	data := health[channelId]
	attempts := int64(0)
	if data != nil {
		attempts = data.total.Attempts
	}
	detail := &MonitorChannelDetail{Window: window, Channel: buildChannelNode(channels[0], data, from, to, window.BucketSeconds, targets, attempts, now.Unix())}
	modelRows, err := model.AggregateRelayHealth(filter, []string{"model_name"}, 0)
	if err != nil {
		return nil, err
	}
	for _, row := range modelRows {
		modelTargets := operation_setting.GetSLOTargets(row.ModelName)
		detail.Models = append(detail.Models, MonitorModelSummary{ModelName: row.ModelName, Targets: modelTargets, Stats: summarizeAttemptHealth(row.RelayHealthCounters, modelTargets)})
	}
	sort.Slice(detail.Models, func(i, j int) bool { return detail.Models[i].Stats.Attempts > detail.Models[j].Stats.Attempts })
	if detail.RecentErrors, err = model.GetRecentFailedAttempts(channelId, from, 20); err != nil {
		return nil, err
	}
	if detail.Incidents, err = model.GetMonitorIncidents(from, to, "", channelId, 50); err != nil {
		return nil, err
	}
	groups, err := model.GetRouteGroups()
	if err != nil {
		return nil, err
	}
	detail.RouteModels = []string{}
	for _, group := range groups {
		if !group.Enabled {
			continue
		}
		for _, tier := range group.Tiers {
			if slices.ContainsFunc(tier.Members, func(member model.RouteMember) bool { return member.ChannelID == channelId }) {
				detail.RouteModels = append(detail.RouteModels, group.Models...)
				break
			}
		}
	}
	slices.Sort(detail.RouteModels)
	return detail, nil
}

// MonitorChannelSummary is the 1-hour health of a channel for the channel list.
type MonitorChannelSummary struct {
	ChannelId    int       `json:"channel_id"`
	Name         string    `json:"name"`
	Type         int       `json:"type"`
	Availability *float64  `json:"availability"`
	LatencyP95Ms int64     `json:"latency_p95_ms"`
	Attempts     int64     `json:"attempts"`
	Status       string    `json:"status"`
	KeysAlive    int       `json:"keys_alive"`
	KeysTotal    int       `json:"keys_total"`
	Sparkline    []float64 `json:"sparkline"` // availability per 5 minutes, -1 = no traffic
	// Quota is the lowest remaining upstream quota meter of the channel's keys.
	Quota *KeyQuotaSummary `json:"quota,omitempty"`
}

// GetMonitorChannelSummaries returns the last hour of the given channels, or
// of every channel when ids is nil.
func GetMonitorChannelSummaries(ids []int, now time.Time) ([]MonitorChannelSummary, error) {
	const bucketSeconds = 300
	to := now.Unix() + 1
	from := to - 3600
	health, err := loadChannelHealth(model.RelayHealthFilter{From: from, To: to}, bucketSeconds)
	if err != nil {
		return nil, err
	}
	channels, err := model.GetMonitorChannels(ids)
	if err != nil {
		return nil, err
	}
	targets := operation_setting.GetSLOTargets("")
	summaries := make([]MonitorChannelSummary, 0, len(channels))
	for _, channel := range channels {
		node := buildChannelNode(channel, health[channel.Id], from, to, bucketSeconds, targets, 0, now.Unix())
		summary := MonitorChannelSummary{
			ChannelId: channel.Id, Name: node.Name, Type: node.Type, Availability: node.Stats.AttemptAvailability, LatencyP95Ms: node.Stats.LatencyP95Ms,
			Attempts: node.Stats.Attempts, Status: node.Status, KeysTotal: len(node.Keys),
			Quota: CachedKeyQuotaSummary(channel.Id),
		}
		for _, key := range node.Keys {
			if key.Status != MonitorStatusDisabled && key.Status != MonitorStatusResting {
				summary.KeysAlive++
			}
		}
		for _, point := range node.Series {
			value := -1.0
			if point.Availability != nil {
				value = math.Round(*point.Availability*100) / 100
			}
			summary.Sparkline = append(summary.Sparkline, value)
		}
		summaries = append(summaries, summary)
	}
	return summaries, nil
}

// MonitorAttemptChain is one request with its attempts in order.
type MonitorAttemptChain struct {
	RequestId  string               `json:"request_id"`
	ModelName  string               `json:"model_name"`
	CreatedAt  int64                `json:"created_at"`
	Success    bool                 `json:"success"`
	ErrorClass string               `json:"error_class"`
	StatusCode int                  `json:"status_code"`
	LatencyMs  int64                `json:"latency_ms"`
	TtftMs     int64                `json:"ttft_ms"`
	Attempts   []model.RelayAttempt `json:"attempts"`
}

func ListMonitorAttemptChains(query model.RelayAttemptQuery) ([]MonitorAttemptChain, int64, error) {
	ids, total, err := model.ListRelayAttemptChains(query)
	if err != nil {
		return nil, 0, err
	}
	attempts, err := model.GetRelayAttemptsByRequestIds(ids)
	if err != nil {
		return nil, 0, err
	}
	byId := map[string]*MonitorAttemptChain{}
	for _, attempt := range attempts {
		chain := byId[attempt.RequestId]
		if chain == nil {
			chain = &MonitorAttemptChain{RequestId: attempt.RequestId, ModelName: attempt.ModelName, CreatedAt: attempt.CreatedAt}
			byId[attempt.RequestId] = chain
		}
		chain.Attempts = append(chain.Attempts, attempt)
		if attempt.IsFinal {
			chain.Success, chain.ErrorClass, chain.StatusCode = attempt.Success, attempt.ErrorClass, attempt.StatusCode
			chain.LatencyMs, chain.TtftMs = attempt.ElapsedMs, attempt.TtftMs
		}
	}
	chains := make([]MonitorAttemptChain, 0, len(ids))
	for _, id := range ids {
		if chain := byId[id]; chain != nil {
			chains = append(chains, *chain)
		}
	}
	return chains, total, nil
}

// SLAReportRow is the monthly SLA result of one model.
// SLAMinEligibleRequests is the fewest eligible requests in a month for its
// availability to be judged against the target.
const SLAMinEligibleRequests = 100

type SLAReportRow struct {
	ModelName          string   `json:"model_name"`
	AvailabilityTarget float64  `json:"availability_target"`
	Availability       *float64 `json:"availability"`
	Met                bool     `json:"met"`
	// InsufficientData marks a month with too few eligible requests for
	// its availability to mean anything; the report shows it instead of Met.
	InsufficientData bool  `json:"insufficient_data"`
	Requests         int64 `json:"requests"`
	Eligible         int64 `json:"eligible"`
	Successes        int64 `json:"successes"`
	LatencyP95Ms     int64 `json:"latency_p95_ms"`
	TtftP95Ms        int64 `json:"ttft_p95_ms"`
	DowntimeMinutes  int64 `json:"downtime_minutes"`
	Incidents        int   `json:"incidents"`
}

type SLAReport struct {
	Month string         `json:"month"`
	From  int64          `json:"from"`
	To    int64          `json:"to"`
	Rows  []SLAReportRow `json:"rows"`
}

// GetSLAReport computes per-model availability for a calendar month (UTC).
// Downtime minutes are minutes whose availability fell below the degraded
// threshold.
func GetSLAReport(month time.Time) (*SLAReport, error) {
	start := time.Date(month.Year(), month.Month(), 1, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 1, 0)
	filter := model.RelayHealthFilter{From: start.Unix(), To: end.Unix()}
	minutes, err := model.AggregateRelayHealth(filter, []string{"model_name"}, 60)
	if err != nil {
		return nil, err
	}
	totals := map[string]*SLAReportRow{}
	counters := map[string]model.RelayHealthCounters{}
	for _, row := range minutes {
		targets := operation_setting.GetSLOTargets(row.ModelName)
		total := counters[row.ModelName]
		total.Add(row.RelayHealthCounters)
		counters[row.ModelName] = total
		if totals[row.ModelName] == nil {
			totals[row.ModelName] = &SLAReportRow{ModelName: row.ModelName, AvailabilityTarget: targets.AvailabilityTarget}
		}
		if availability := Availability(row.Requests, row.Successes, row.Excluded); availability != nil && *availability < targets.DegradedThreshold {
			totals[row.ModelName].DowntimeMinutes++
		}
	}
	incidents, err := model.GetMonitorIncidents(start.Unix(), end.Unix(), "", 0, 0)
	if err != nil {
		return nil, err
	}
	report := &SLAReport{Month: start.Format("2006-01"), From: start.Unix(), To: end.Unix(), Rows: []SLAReportRow{}}
	for name, row := range totals {
		total := counters[name]
		stats := SummarizeHealth(total, operation_setting.GetSLOTargets(name))
		row.Availability, row.Requests, row.Eligible, row.Successes = stats.Availability, stats.Requests, stats.Eligible, stats.Successes
		row.LatencyP95Ms, row.TtftP95Ms = stats.LatencyP95Ms, stats.TtftP95Ms
		row.InsufficientData = row.Eligible < SLAMinEligibleRequests
		row.Met = row.Availability == nil || *row.Availability >= row.AvailabilityTarget
		for _, incident := range incidents {
			if incident.Kind == IncidentModelAvailability && incident.ModelName == name {
				row.Incidents++
			}
		}
		report.Rows = append(report.Rows, *row)
	}
	sort.Slice(report.Rows, func(i, j int) bool { return report.Rows[i].ModelName < report.Rows[j].ModelName })
	return report, nil
}

// ModelHealth is the public view of a model's monitor health: the request
// availability, latency and status the monitor shows, without channels.
type ModelHealth struct {
	ModelName    string               `json:"model_name"`
	Requests     int64                `json:"requests"`
	Availability *float64             `json:"availability"`
	LatencyP50Ms int64                `json:"latency_p50_ms"`
	LatencyP95Ms int64                `json:"latency_p95_ms"`
	TtftP95Ms    int64                `json:"ttft_p95_ms"`
	Status       string               `json:"status"`
	Series       []MonitorSeriesPoint `json:"series"`
}

func newModelHealth(name string, stats HealthStats, series []MonitorSeriesPoint) ModelHealth {
	return ModelHealth{
		ModelName: name, Requests: stats.Requests, Availability: stats.Availability,
		LatencyP50Ms: stats.LatencyP50Ms, LatencyP95Ms: stats.LatencyP95Ms, TtftP95Ms: stats.TtftP95Ms,
		Status: stats.Status, Series: series,
	}
}

// ModelHealthSummary is the monitor health of a set of models over a window.
// Global covers exactly the listed models.
type ModelHealthSummary struct {
	Window MonitorWindow `json:"window"`
	Global ModelHealth   `json:"global"`
	Models []ModelHealth `json:"models"`
}

// GetModelHealthSummary reports the monitor health of the given models, or of
// every model with traffic when models is nil, busiest first. Models without
// traffic in the window are omitted. The numbers are the ones the monitor
// overview shows for the same window.
func GetModelHealthSummary(models []string, window MonitorWindow, now time.Time) (*ModelHealthSummary, error) {
	to := now.Unix() + 1
	from := to - window.Seconds
	globalTargets := operation_setting.GetSLOTargets("")
	summary := &ModelHealthSummary{Window: window, Models: []ModelHealth{}}
	if models != nil && len(models) == 0 {
		summary.Global = newModelHealth("", SummarizeHealth(model.RelayHealthCounters{}, globalTargets), buildMonitorSeries(nil, from, to, window.BucketSeconds, globalTargets, false))
		return summary, nil
	}
	rows, err := model.AggregateRelayHealth(model.RelayHealthFilter{From: from, To: to, Models: models}, []string{"model_name"}, window.BucketSeconds)
	if err != nil {
		return nil, err
	}
	var global model.RelayHealthCounters
	globalBuckets := map[int64]model.RelayHealthCounters{}
	totals := map[string]model.RelayHealthCounters{}
	buckets := map[string]map[int64]model.RelayHealthCounters{}
	for _, row := range rows {
		global.Add(row.RelayHealthCounters)
		addBucket(globalBuckets, row.Bucket, row.RelayHealthCounters)
		total := totals[row.ModelName]
		total.Add(row.RelayHealthCounters)
		totals[row.ModelName] = total
		if buckets[row.ModelName] == nil {
			buckets[row.ModelName] = map[int64]model.RelayHealthCounters{}
		}
		addBucket(buckets[row.ModelName], row.Bucket, row.RelayHealthCounters)
	}
	summary.Global = newModelHealth("", SummarizeHealth(global, globalTargets), buildMonitorSeries(globalBuckets, from, to, window.BucketSeconds, globalTargets, false))
	for name, total := range totals {
		if total.Requests == 0 {
			continue
		}
		targets := operation_setting.GetSLOTargets(name)
		summary.Models = append(summary.Models, newModelHealth(name, SummarizeHealth(total, targets), buildMonitorSeries(buckets[name], from, to, window.BucketSeconds, targets, false)))
	}
	sort.Slice(summary.Models, func(i, j int) bool {
		if summary.Models[i].Requests != summary.Models[j].Requests {
			return summary.Models[i].Requests > summary.Models[j].Requests
		}
		return summary.Models[i].ModelName < summary.Models[j].ModelName
	})
	return summary, nil
}

// GroupModelHealth is the monitor health of the models a user group can
// call. The monitor does not split traffic by group, so a model shared by
// several groups reports the same numbers in each.
type GroupModelHealth struct {
	Group    string        `json:"group"`
	Status   string        `json:"status"`
	Requests int64         `json:"requests"`
	Models   []ModelHealth `json:"models"`
}

// monitorStatusSeverity orders statuses worst first.
var monitorStatusSeverity = map[string]int{
	MonitorStatusDown: 0, MonitorStatusDegraded: 1, MonitorStatusHealthy: 2, MonitorStatusNoTraffic: 3,
}

// GetGroupModelHealth reports, per group, the monitor health of the group's
// enabled models that had traffic in the window, worst status first.
func GetGroupModelHealth(groups []string, window MonitorWindow, now time.Time) ([]GroupModelHealth, error) {
	groupModels := make(map[string][]string, len(groups))
	all := []string{}
	for _, group := range groups {
		groupModels[group] = model.GetGroupEnabledModels(group)
		all = append(all, groupModels[group]...)
	}
	slices.Sort(all)
	summary, err := GetModelHealthSummary(slices.Compact(all), window, now)
	if err != nil {
		return nil, err
	}
	byName := make(map[string]ModelHealth, len(summary.Models))
	for _, health := range summary.Models {
		byName[health.ModelName] = health
	}
	result := make([]GroupModelHealth, 0, len(groups))
	for _, group := range groups {
		entry := GroupModelHealth{Group: group, Status: MonitorStatusNoTraffic, Models: []ModelHealth{}}
		for _, name := range groupModels[group] {
			health, ok := byName[name]
			if !ok {
				continue
			}
			entry.Models = append(entry.Models, health)
			entry.Requests += health.Requests
			if monitorStatusSeverity[health.Status] < monitorStatusSeverity[entry.Status] {
				entry.Status = health.Status
			}
		}
		sort.Slice(entry.Models, func(i, j int) bool {
			a, b := entry.Models[i], entry.Models[j]
			if monitorStatusSeverity[a.Status] != monitorStatusSeverity[b.Status] {
				return monitorStatusSeverity[a.Status] < monitorStatusSeverity[b.Status]
			}
			if a.Requests != b.Requests {
				return a.Requests > b.Requests
			}
			return a.ModelName < b.ModelName
		})
		result = append(result, entry)
	}
	sort.SliceStable(result, func(i, j int) bool {
		if monitorStatusSeverity[result[i].Status] != monitorStatusSeverity[result[j].Status] {
			return monitorStatusSeverity[result[i].Status] < monitorStatusSeverity[result[j].Status]
		}
		return result[i].Group < result[j].Group
	})
	return result, nil
}
