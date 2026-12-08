package service

import (
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting/config"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRelayMonitorDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.RelayAttempt{}, &model.RelayHealthMinute{}, &model.MonitorIncident{}))
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = oldDB })
	return db
}

func policyAttempt(attempt, channel int, elapsed int64) PolicyEvent {
	return PolicyEvent{Attempt: attempt, ChannelID: channel, ElapsedMS: elapsed, Decision: PolicyDecision{Action: "attempt"}}
}

func TestBuildRelayAttemptsFailoverThenSuccessCountsAsSuccess(t *testing.T) {
	attempts := buildRelayAttempts(relayAttemptInput{
		RequestId: "req", ModelName: "gpt", IsStream: true, TtftMs: 900, Now: 120,
		// The client often disconnects right after a complete response, before
		// the attempts are recorded; earlier failovers must keep their class.
		ClientGone: true,
		Events: []PolicyEvent{
			policyAttempt(1, 10, 0),
			{Attempt: 1, ChannelID: 10, Status: 503, ElapsedMS: 400, Decision: PolicyDecision{Action: "failure"}},
			{Attempt: 1, ChannelID: 10, Status: 503, ElapsedMS: 400, Decision: PolicyDecision{Action: "retry"}},
			// A model route picks the second channel from its second tier.
			{Attempt: 1, ChannelID: 11, Tier: 2, ElapsedMS: 405, Decision: PolicyDecision{Action: "route", Reason: "route_group:gpt", Source: "route_group"}},
			policyAttempt(2, 11, 410),
			{Attempt: 2, ChannelID: 11, KeyIndex: 2, ElapsedMS: 2000, Decision: PolicyDecision{Action: "success"}},
		},
	})
	require.Len(t, attempts, 2)
	assert.Nil(t, attempts[0].Tier, "the first channel was not picked by a route")
	require.NotNil(t, attempts[1].Tier)
	assert.Equal(t, "T2", *attempts[1].Tier)
	assert.Equal(t, "gpt", *attempts[1].RouteGroup)
	assert.False(t, attempts[0].IsFinal)
	assert.False(t, attempts[0].Success)
	assert.Equal(t, model.RelayErrorClass5xx, attempts[0].ErrorClass)
	assert.Equal(t, int64(400), attempts[0].LatencyMs)
	assert.True(t, attempts[1].IsFinal)
	assert.True(t, attempts[1].Success)
	assert.Equal(t, 2, attempts[1].KeyIndex)
	assert.Equal(t, int64(1590), attempts[1].LatencyMs)
	assert.Equal(t, int64(900), attempts[1].TtftMs)

	health := map[relayHealthKey]*model.RelayHealthCounters{}
	aggregateRelayAttempts(health, attempts)
	var total model.RelayHealthCounters
	for _, counters := range health {
		total.Add(*counters)
	}
	assert.Equal(t, int64(1), total.Requests)
	assert.Equal(t, int64(1), total.Successes)
	assert.Equal(t, int64(2), total.Attempts)
	assert.Equal(t, int64(1), total.Failovers)
	assert.Equal(t, int64(1), total.RetriedRequests)
	assert.Equal(t, int64(1), total.Err5xx)
	stats := SummarizeHealth(total, operation_setting.SLOTargets{AvailabilityTarget: 99.5, DegradedThreshold: 95, TTFTP95TargetMs: 8000})
	require.NotNil(t, stats.Availability)
	assert.InDelta(t, 100, *stats.Availability, 1e-9)
	assert.InDelta(t, 50, *stats.AttemptAvailability, 1e-9)
}

func TestClassifyRelayErrorExcludesClientErrorsAndCancellations(t *testing.T) {
	cases := []struct {
		status     int
		code       string
		source     string
		clientGone bool
		want       string
	}{
		{400, "", "upstream", false, model.RelayErrorClassClient},
		{413, "", "upstream", false, model.RelayErrorClassClient},
		{403, "", "local", false, model.RelayErrorClassClient},
		{499, string(types.ErrorCodeRequestCancelled), "", false, model.RelayErrorClassCancelled},
		{502, "", "upstream", true, model.RelayErrorClassCancelled},
		{408, string(types.ErrorCodeRequestTimeout), "", false, model.RelayErrorClassTimeout},
		{504, "", "upstream", false, model.RelayErrorClassTimeout},
		{429, "", "upstream", false, model.RelayErrorClass429},
		{500, "", "upstream", false, model.RelayErrorClass5xx},
		{500, string(types.ErrorCodeConvertRequestFailed), "local", false, model.RelayErrorClassGateway},
		{401, "", "upstream", false, model.RelayErrorClassOther},
	}
	for _, tc := range cases {
		assert.Equal(t, tc.want, classifyRelayError(tc.status, tc.code, tc.source, tc.clientGone), "status %d", tc.status)
	}
}

func TestAvailabilityExcludesClientErrors(t *testing.T) {
	assert.Nil(t, Availability(3, 0, 3))
	value := Availability(110, 99, 10)
	require.NotNil(t, value)
	assert.InDelta(t, 99.0, *value, 1e-9)

	health := map[relayHealthKey]*model.RelayHealthCounters{}
	aggregateRelayAttempts(health, []model.RelayAttempt{
		{CreatedAt: 60, ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, Success: true, LatencyMs: 100},
		{CreatedAt: 60, ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, ErrorClass: model.RelayErrorClassClient},
		{CreatedAt: 60, ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, ErrorClass: model.RelayErrorClassCancelled},
		{CreatedAt: 60, ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, ErrorClass: model.RelayErrorClass5xx},
	})
	counters := health[relayHealthKey{bucket: 60, modelName: "m", channelId: 1}]
	require.NotNil(t, counters)
	assert.Equal(t, int64(4), counters.Requests)
	assert.Equal(t, int64(2), counters.Excluded)
	assert.InDelta(t, 50.0, *Availability(counters.Requests, counters.Successes, counters.Excluded), 1e-9)
}

func TestErrorBudgetRemaining(t *testing.T) {
	assert.Equal(t, 1.0, ErrorBudgetRemaining(0, 0, 99.5))
	assert.Equal(t, 1.0, ErrorBudgetRemaining(1000, 1000, 99.5))
	// 99.5% of 1000 allows 5 failures; 2 failures leave 60%.
	assert.InDelta(t, 0.6, ErrorBudgetRemaining(1000, 998, 99.5), 1e-9)
	assert.InDelta(t, -1.0, ErrorBudgetRemaining(1000, 990, 99.5), 1e-9)
	assert.Equal(t, 0.0, ErrorBudgetRemaining(10, 9, 100))
}

func TestHistogramPercentile(t *testing.T) {
	var empty [model.RelayHistogramBuckets]int64
	assert.Equal(t, int64(0), HistogramPercentile(empty, 0.95))

	var histogram [model.RelayHistogramBuckets]int64
	histogram[model.RelayHistogramBucket(100)] = 50  // (0, 250]
	histogram[model.RelayHistogramBucket(1500)] = 50 // (1000, 2000]
	assert.Equal(t, int64(250), HistogramPercentile(histogram, 0.5))
	assert.Equal(t, int64(1900), HistogramPercentile(histogram, 0.95))

	var slow [model.RelayHistogramBuckets]int64
	slow[model.RelayHistogramBucket(120000)] = 10
	assert.Equal(t, int64(60000), HistogramPercentile(slow, 0.95))
}

func TestEnqueueRelayAttemptsDropsWithoutBlockingWhenFull(t *testing.T) {
	drain := func() {
		for {
			select {
			case <-relayMonitorQueue:
			default:
				return
			}
		}
	}
	drain()
	t.Cleanup(drain)
	before := RelayMonitorDropped()
	batch := []model.RelayAttempt{{ModelName: "m"}}
	for i := 0; i < cap(relayMonitorQueue); i++ {
		require.True(t, enqueueRelayAttempts(batch))
	}
	done := make(chan bool)
	go func() { done <- enqueueRelayAttempts(batch) }()
	select {
	case accepted := <-done:
		assert.False(t, accepted)
	case <-time.After(time.Second):
		t.Fatal("enqueue blocked on a full queue")
	}
	assert.Equal(t, before+1, RelayMonitorDropped())
}

func TestFlushRelayMonitorAccumulatesBucketsAndCleanupAppliesRetention(t *testing.T) {
	db := setupRelayMonitorDB(t)
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	old := now.Add(-15 * 24 * time.Hour).Unix()
	recent := now.Add(-time.Hour).Unix()
	for _, createdAt := range []int64{old, recent, recent} {
		attempts := []model.RelayAttempt{{CreatedAt: createdAt, RequestId: "r", ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, Success: true}}
		health := map[relayHealthKey]*model.RelayHealthCounters{}
		aggregateRelayAttempts(health, attempts)
		flushRelayMonitor(attempts, health)
	}
	var recentBucket model.RelayHealthMinute
	require.NoError(t, db.Where("bucket_ts = ?", recent-recent%60).First(&recentBucket).Error)
	assert.Equal(t, int64(2), recentBucket.Requests)

	require.NoError(t, db.Create(&model.RelayHealthMinute{BucketTs: now.Add(-91 * 24 * time.Hour).Unix(), ModelName: "m", ChannelId: 1}).Error)
	require.NoError(t, db.Create(&model.MonitorIncident{ScopeKey: "model:m", Status: model.MonitorIncidentClosed, ClosedAt: now.Add(-91 * 24 * time.Hour).Unix()}).Error)
	require.NoError(t, db.Create(&model.MonitorIncident{ScopeKey: "model:n", Status: model.MonitorIncidentOpen, OpenedAt: now.Add(-100 * 24 * time.Hour).Unix()}).Error)

	require.NoError(t, CleanupRelayMonitorData(now))
	var attempts, buckets, incidents int64
	db.Model(&model.RelayAttempt{}).Count(&attempts)
	db.Model(&model.RelayHealthMinute{}).Count(&buckets)
	db.Model(&model.MonitorIncident{}).Count(&incidents)
	assert.Equal(t, int64(2), attempts)
	assert.Equal(t, int64(2), buckets, "15-day-old bucket stays, 91-day-old bucket is removed")
	assert.Equal(t, int64(1), incidents, "open incidents are never removed")
}

func TestIncidentOpensAndClosesFromHealth(t *testing.T) {
	setupRelayMonitorDB(t)
	var notified []string
	oldNotify := monitorAlertNotify
	monitorAlertNotify = func(_ string, subject string, _ string) { notified = append(notified, subject) }
	t.Cleanup(func() { monitorAlertNotify = oldNotify })
	setting := operation_setting.SLOSetting{IncidentMinRequests: 5}

	failing := []model.RelayHealthGroup{{ModelName: "m", RelayHealthCounters: model.RelayHealthCounters{Requests: 20, Successes: 10, Excluded: 0}}}
	channelDown := []model.RelayHealthGroup{{ChannelId: 3, RelayHealthCounters: model.RelayHealthCounters{Attempts: 6, ErrClient: 0}}}
	keys := map[int][]KeyHealth{4: {{Index: 0, Status: KeyHealthEnabled}, {Index: 1, Status: KeyHealthAutoDisabled}}}
	now := time.Unix(1_000_000, 0)

	changes, err := reconcileMonitorIncidents(now, computeIncidentCandidates(failing, channelDown, keys, setting))
	require.NoError(t, err)
	require.Len(t, changes, 3)
	open, err := model.GetOpenMonitorIncidents()
	require.NoError(t, err)
	scopes := map[string]string{}
	for _, incident := range open {
		scopes[incident.ScopeKey] = incident.Severity
	}
	assert.Equal(t, map[string]string{"model:m": incidentSeverityMajor, "channel_down:3": incidentSeverityMajor, "key:4:1": incidentSeverityMinor}, scopes)

	// Too few requests never opens an incident; unchanged health keeps it open.
	small := []model.RelayHealthGroup{{ModelName: "small", RelayHealthCounters: model.RelayHealthCounters{Requests: 4}}}
	changes, err = reconcileMonitorIncidents(now.Add(time.Minute), computeIncidentCandidates(append(failing, small...), channelDown, keys, setting))
	require.NoError(t, err)
	assert.Empty(t, changes)

	healthy := []model.RelayHealthGroup{{ModelName: "m", RelayHealthCounters: model.RelayHealthCounters{Requests: 20, Successes: 20}}}
	changes, err = reconcileMonitorIncidents(now.Add(2*time.Minute), computeIncidentCandidates(healthy, nil, nil, setting))
	require.NoError(t, err)
	require.Len(t, changes, 3)
	for _, change := range changes {
		assert.Equal(t, "closed", change.Event)
	}
	open, err = model.GetOpenMonitorIncidents()
	require.NoError(t, err)
	assert.Empty(t, open)
	assert.Empty(t, notified, "alerts stay off unless enabled")
}

func TestIncidentAlertDedupesWithinThirtyMinutes(t *testing.T) {
	setupRelayMonitorDB(t)
	require.NoError(t, config.GlobalConfig.UpdateRegistered("slo_setting", map[string]string{"alert_email_enabled": "true"}))
	t.Cleanup(func() {
		_ = config.GlobalConfig.UpdateRegistered("slo_setting", map[string]string{"alert_email_enabled": "false"})
	})
	monitorAlertMu.Lock()
	clear(monitorAlertSent)
	monitorAlertMu.Unlock()
	oldNotify := monitorAlertNotify
	monitorAlertNotify = func(string, string, string) {}
	t.Cleanup(func() { monitorAlertNotify = oldNotify })

	change := MonitorIncidentChange{Event: "opened", Incident: model.MonitorIncident{ScopeKey: "model:m"}}
	now := time.Unix(2_000_000, 0)
	assert.True(t, alertMonitorIncident(change, now))
	assert.False(t, alertMonitorIncident(change, now.Add(29*time.Minute)))
	assert.True(t, alertMonitorIncident(MonitorIncidentChange{Event: "closed", Incident: change.Incident}, now.Add(time.Minute)))
	assert.True(t, alertMonitorIncident(change, now.Add(31*time.Minute)))
}

func TestMonitorQueriesAggregateStoredHealth(t *testing.T) {
	db := setupRelayMonitorDB(t)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	now := time.Now()
	created := now.Add(-10 * time.Minute).Unix()
	failover := []model.RelayAttempt{
		{CreatedAt: created, RequestId: "a", ModelName: "m", ChannelId: 1, Attempt: 1, ErrorClass: model.RelayErrorClass5xx, StatusCode: 502},
		{CreatedAt: created, RequestId: "a", ModelName: "m", ChannelId: 2, Attempt: 2, IsFinal: true, Success: true, ElapsedMs: 800},
	}
	rejected := []model.RelayAttempt{{CreatedAt: created, RequestId: "b", ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, ErrorClass: model.RelayErrorClassClient, StatusCode: 400}}
	failed := []model.RelayAttempt{{CreatedAt: created, RequestId: "c", ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, ErrorClass: model.RelayErrorClass429, StatusCode: 429}}
	for _, attempts := range [][]model.RelayAttempt{failover, rejected, failed} {
		health := map[relayHealthKey]*model.RelayHealthCounters{}
		aggregateRelayAttempts(health, attempts)
		flushRelayMonitor(attempts, health)
	}

	overview, err := GetMonitorOverview(ParseMonitorWindow("1h"), now)
	require.NoError(t, err)
	assert.Equal(t, int64(3), overview.Global.Requests)
	assert.Equal(t, int64(2), overview.Global.Eligible)
	require.NotNil(t, overview.Global.Availability)
	assert.InDelta(t, 50, *overview.Global.Availability, 1e-9)
	assert.InDelta(t, 1.0/3, overview.Global.FailoverRate, 1e-9)
	require.Len(t, overview.Models, 1)
	var seriesRequests int64
	for _, point := range overview.Models[0].Series {
		seriesRequests += point.Requests
	}
	assert.Equal(t, int64(3), seriesRequests)

	chains, total, err := ListMonitorAttemptChains(model.RelayAttemptQuery{Status: "failed", Limit: 10})
	require.NoError(t, err)
	assert.Equal(t, int64(1), total)
	require.Len(t, chains, 1)
	assert.Equal(t, "c", chains[0].RequestId)

	chains, total, err = ListMonitorAttemptChains(model.RelayAttemptQuery{ChannelId: 1, Status: "success", Limit: 10})
	require.NoError(t, err)
	assert.Equal(t, int64(1), total)
	require.Len(t, chains, 1)
	assert.Len(t, chains[0].Attempts, 2, "a chain includes attempts on other channels")
	assert.True(t, chains[0].Success)

	report, err := GetSLAReport(now)
	require.NoError(t, err)
	require.Len(t, report.Rows, 1)
	assert.Equal(t, int64(1), report.Rows[0].DowntimeMinutes)
	assert.False(t, report.Rows[0].Met)
	assert.True(t, report.Rows[0].InsufficientData, "2 eligible requests are too few to judge a month")
}

// The model square, dashboard, home page and group status read model health
// from the relay monitor, so they must report exactly the monitor's numbers:
// client 4xx errors do not count as failures.
func TestModelHealthReportsMonitorNumbers(t *testing.T) {
	setupRelayMonitorDB(t)
	now := time.Now()
	created := now.Add(-10 * time.Minute).Unix()
	requests := [][]model.RelayAttempt{
		{{CreatedAt: created, RequestId: "ok", ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, Success: true, ElapsedMs: 800}},
		{{CreatedAt: created, RequestId: "bad-request", ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, ErrorClass: model.RelayErrorClassClient, StatusCode: 400}},
		{{CreatedAt: created, RequestId: "upstream", ModelName: "m", ChannelId: 1, Attempt: 1, IsFinal: true, ErrorClass: model.RelayErrorClass5xx, StatusCode: 502}},
		{{CreatedAt: created, RequestId: "other", ModelName: "n", ChannelId: 1, Attempt: 1, IsFinal: true, Success: true, ElapsedMs: 300}},
	}
	for _, attempts := range requests {
		health := map[relayHealthKey]*model.RelayHealthCounters{}
		aggregateRelayAttempts(health, attempts)
		flushRelayMonitor(attempts, health)
	}

	window := ParseMonitorWindow("24h")
	overview, err := GetMonitorOverview(window, now)
	require.NoError(t, err)
	summary, err := GetModelHealthSummary(nil, window, now)
	require.NoError(t, err)

	assert.Equal(t, overview.Global.Requests, summary.Global.Requests)
	assert.Equal(t, overview.Global.Availability, summary.Global.Availability)
	assert.Equal(t, overview.Global.LatencyP95Ms, summary.Global.LatencyP95Ms)
	assert.Equal(t, overview.Series, summary.Global.Series)

	only, err := GetModelHealthSummary([]string{"m"}, window, now)
	require.NoError(t, err)
	require.Len(t, only.Models, 1)
	health := only.Models[0]
	assert.Equal(t, int64(3), health.Requests)
	require.NotNil(t, health.Availability)
	assert.InDelta(t, 50, *health.Availability, 1e-9, "one success and one upstream failure; the 400 is excluded")
	assert.Equal(t, overview.Models[0].Stats.Availability, health.Availability)
	assert.Equal(t, health.Requests, only.Global.Requests, "the global row covers only the listed models")
	assert.Equal(t, health.Availability, only.Global.Availability)
}
