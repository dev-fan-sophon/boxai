package model

import (
	"sort"
	"strconv"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Error classes of a relay attempt. Client errors and cancellations are
// excluded from availability.
const (
	RelayErrorClassClient    = "client_4xx"
	RelayErrorClass429       = "429"
	RelayErrorClass5xx       = "5xx"
	RelayErrorClassTimeout   = "timeout"
	RelayErrorClassCancelled = "cancelled"
	RelayErrorClassOther     = "other"
	// RelayErrorClassGateway is a server error the gateway raised itself,
	// such as a request conversion failure; it is not an upstream 5xx.
	RelayErrorClassGateway = "gateway"
)

// RelayHistogramBoundsMs are the upper bounds of the latency and TTFT
// histogram buckets. The last bucket is unbounded.
var RelayHistogramBoundsMs = [RelayHistogramBuckets - 1]int64{250, 500, 1000, 2000, 3000, 5000, 8000, 12000, 20000, 30000, 60000}

const RelayHistogramBuckets = 12

// RelayAttempt is one upstream attempt of a relay request, kept 14 days.
type RelayAttempt struct {
	Id            int64   `json:"id" gorm:"primaryKey"`
	CreatedAt     int64   `json:"created_at" gorm:"bigint;index:idx_relay_attempt_created;index:idx_relay_attempt_model_created,priority:2"`
	RequestId     string  `json:"request_id" gorm:"size:64;index"`
	ModelName     string  `json:"model_name" gorm:"size:128;index:idx_relay_attempt_model_created,priority:1"`
	UpstreamModel string  `json:"upstream_model" gorm:"size:128"`
	UserGroup     string  `json:"user_group" gorm:"size:64"`
	ChannelId     int     `json:"channel_id" gorm:"index"`
	KeyIndex      int     `json:"key_index"`
	Attempt       int     `json:"attempt"`
	IsFinal       bool    `json:"is_final"`
	Success       bool    `json:"success"`
	StatusCode    int     `json:"status_code"`
	ErrorClass    string  `json:"error_class" gorm:"size:16"`
	ErrorCode     string  `json:"error_code" gorm:"size:64"`
	LatencyMs     int64   `json:"latency_ms" gorm:"bigint"`
	ElapsedMs     int64   `json:"elapsed_ms" gorm:"bigint"`
	TtftMs        int64   `json:"ttft_ms" gorm:"bigint"`
	IsStream      bool    `json:"is_stream"`
	RouteGroup    *string `json:"route_group" gorm:"size:64"`
	Tier          *string `json:"tier" gorm:"size:32"`
}

func (RelayAttempt) TableName() string { return "relay_attempts" }

// RelayHealthCounters are the additive counters of a health bucket. Attempt
// counters describe the channel/key; request counters (final attempts) give
// model availability.
type RelayHealthCounters struct {
	Attempts         int64 `json:"attempts" gorm:"bigint;default:0"`
	AttemptSuccesses int64 `json:"attempt_successes" gorm:"bigint;default:0"`
	Requests         int64 `json:"requests" gorm:"bigint;default:0"`
	Successes        int64 `json:"successes" gorm:"bigint;default:0"`
	Excluded         int64 `json:"excluded" gorm:"bigint;default:0"`
	RetriedRequests  int64 `json:"retried_requests" gorm:"bigint;default:0"`
	Failovers        int64 `json:"failovers" gorm:"bigint;default:0"`
	ErrClient        int64 `json:"err_client" gorm:"bigint;default:0"`
	Err429           int64 `json:"err_429" gorm:"column:err429;bigint;default:0"`
	Err5xx           int64 `json:"err_5xx" gorm:"column:err5xx;bigint;default:0"`
	ErrTimeout       int64 `json:"err_timeout" gorm:"bigint;default:0"`
	ErrCancelled     int64 `json:"err_cancelled" gorm:"bigint;default:0"`
	ErrOther         int64 `json:"err_other" gorm:"bigint;default:0"`
	LatencySumMs     int64 `json:"latency_sum_ms" gorm:"bigint;default:0"`
	TtftSumMs        int64 `json:"ttft_sum_ms" gorm:"bigint;default:0"`
	TtftCount        int64 `json:"ttft_count" gorm:"bigint;default:0"`
	Lat0             int64 `json:"-" gorm:"bigint;default:0"`
	Lat1             int64 `json:"-" gorm:"bigint;default:0"`
	Lat2             int64 `json:"-" gorm:"bigint;default:0"`
	Lat3             int64 `json:"-" gorm:"bigint;default:0"`
	Lat4             int64 `json:"-" gorm:"bigint;default:0"`
	Lat5             int64 `json:"-" gorm:"bigint;default:0"`
	Lat6             int64 `json:"-" gorm:"bigint;default:0"`
	Lat7             int64 `json:"-" gorm:"bigint;default:0"`
	Lat8             int64 `json:"-" gorm:"bigint;default:0"`
	Lat9             int64 `json:"-" gorm:"bigint;default:0"`
	Lat10            int64 `json:"-" gorm:"bigint;default:0"`
	Lat11            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft0            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft1            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft2            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft3            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft4            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft5            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft6            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft7            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft8            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft9            int64 `json:"-" gorm:"bigint;default:0"`
	Ttft10           int64 `json:"-" gorm:"bigint;default:0"`
	Ttft11           int64 `json:"-" gorm:"bigint;default:0"`
}

// relayHealthColumns lists every counter column in RelayHealthCounters order.
var relayHealthColumns = []string{
	"attempts", "attempt_successes", "requests", "successes", "excluded", "retried_requests", "failovers",
	"err_client", "err429", "err5xx", "err_timeout", "err_cancelled", "err_other",
	"latency_sum_ms", "ttft_sum_ms", "ttft_count",
	"lat0", "lat1", "lat2", "lat3", "lat4", "lat5", "lat6", "lat7", "lat8", "lat9", "lat10", "lat11",
	"ttft0", "ttft1", "ttft2", "ttft3", "ttft4", "ttft5", "ttft6", "ttft7", "ttft8", "ttft9", "ttft10", "ttft11",
}

func (c *RelayHealthCounters) fields() []*int64 {
	return []*int64{
		&c.Attempts, &c.AttemptSuccesses, &c.Requests, &c.Successes, &c.Excluded, &c.RetriedRequests, &c.Failovers,
		&c.ErrClient, &c.Err429, &c.Err5xx, &c.ErrTimeout, &c.ErrCancelled, &c.ErrOther,
		&c.LatencySumMs, &c.TtftSumMs, &c.TtftCount,
		&c.Lat0, &c.Lat1, &c.Lat2, &c.Lat3, &c.Lat4, &c.Lat5, &c.Lat6, &c.Lat7, &c.Lat8, &c.Lat9, &c.Lat10, &c.Lat11,
		&c.Ttft0, &c.Ttft1, &c.Ttft2, &c.Ttft3, &c.Ttft4, &c.Ttft5, &c.Ttft6, &c.Ttft7, &c.Ttft8, &c.Ttft9, &c.Ttft10, &c.Ttft11,
	}
}

// Add accumulates other into c.
func (c *RelayHealthCounters) Add(other RelayHealthCounters) {
	target, source := c.fields(), other.fields()
	for i := range target {
		*target[i] += *source[i]
	}
}

// LatencyHistogram returns the successful-attempt latency histogram.
func (c *RelayHealthCounters) LatencyHistogram() [RelayHistogramBuckets]int64 {
	return [RelayHistogramBuckets]int64{c.Lat0, c.Lat1, c.Lat2, c.Lat3, c.Lat4, c.Lat5, c.Lat6, c.Lat7, c.Lat8, c.Lat9, c.Lat10, c.Lat11}
}

// TTFTHistogram returns the time-to-first-token histogram of streams.
func (c *RelayHealthCounters) TTFTHistogram() [RelayHistogramBuckets]int64 {
	return [RelayHistogramBuckets]int64{c.Ttft0, c.Ttft1, c.Ttft2, c.Ttft3, c.Ttft4, c.Ttft5, c.Ttft6, c.Ttft7, c.Ttft8, c.Ttft9, c.Ttft10, c.Ttft11}
}

// ObserveLatency adds a successful-attempt latency sample.
func (c *RelayHealthCounters) ObserveLatency(ms int64) {
	c.LatencySumMs += ms
	*c.fields()[16+RelayHistogramBucket(ms)]++
}

// ObserveTTFT adds a time-to-first-token sample.
func (c *RelayHealthCounters) ObserveTTFT(ms int64) {
	c.TtftSumMs += ms
	c.TtftCount++
	*c.fields()[16+RelayHistogramBuckets+RelayHistogramBucket(ms)]++
}

// RelayHistogramBucket returns the bucket index a sample falls into.
func RelayHistogramBucket(ms int64) int {
	for i, bound := range RelayHistogramBoundsMs {
		if ms <= bound {
			return i
		}
	}
	return RelayHistogramBuckets - 1
}

// RelayHealthMinute aggregates attempts per minute, model, channel and key,
// kept 90 days.
type RelayHealthMinute struct {
	Id        int64  `json:"id" gorm:"primaryKey"`
	BucketTs  int64  `json:"bucket_ts" gorm:"bigint;uniqueIndex:idx_relay_health_key,priority:1;index:idx_relay_health_bucket"`
	ModelName string `json:"model_name" gorm:"size:128;uniqueIndex:idx_relay_health_key,priority:2"`
	ChannelId int    `json:"channel_id" gorm:"uniqueIndex:idx_relay_health_key,priority:3"`
	KeyIndex  int    `json:"key_index" gorm:"uniqueIndex:idx_relay_health_key,priority:4"`
	RelayHealthCounters
}

func (RelayHealthMinute) TableName() string { return "relay_health_minute" }

// MonitorIncident is an availability incident opened by the evaluator.
type MonitorIncident struct {
	Id         int64   `json:"id" gorm:"primaryKey"`
	ScopeKey   string  `json:"scope_key" gorm:"size:191;index"`
	Kind       string  `json:"kind" gorm:"size:32"`
	ModelName  string  `json:"model_name" gorm:"size:128;index"`
	ChannelId  int     `json:"channel_id" gorm:"index"`
	KeyIndex   int     `json:"key_index"`
	Severity   string  `json:"severity" gorm:"size:16"`
	Status     string  `json:"status" gorm:"size:16;index"`
	OpenedAt   int64   `json:"opened_at" gorm:"bigint;index"`
	ClosedAt   int64   `json:"closed_at" gorm:"bigint"`
	LastValue  float64 `json:"last_value"`
	Detail     string  `json:"detail" gorm:"type:text"`
	NotifiedAt int64   `json:"notified_at" gorm:"bigint"`
}

func (MonitorIncident) TableName() string { return "monitor_incidents" }

const (
	MonitorIncidentOpen   = "open"
	MonitorIncidentClosed = "closed"
)

func InsertRelayAttempts(attempts []RelayAttempt) error {
	if len(attempts) == 0 {
		return nil
	}
	return DB.CreateInBatches(attempts, 200).Error
}

// UpsertRelayHealthMinute adds the row's counters to the stored bucket,
// creating it when absent. Safe across nodes: every column is additive.
func UpsertRelayHealthMinute(row *RelayHealthMinute) error {
	return upsertRelayHealthMinute(DB, row)
}

func upsertRelayHealthMinute(db *gorm.DB, row *RelayHealthMinute) error {
	assignments := make(map[string]interface{}, len(relayHealthColumns))
	for i, value := range row.fields() {
		column := relayHealthColumns[i]
		assignments[column] = gorm.Expr("relay_health_minute."+column+" + ?", *value)
	}
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "bucket_ts"}, {Name: "model_name"}, {Name: "channel_id"}, {Name: "key_index"}},
		DoUpdates: clause.Assignments(assignments),
	}).Create(row).Error
}

// RelayRemovedKeyIndex holds the monitor history of keys deleted from their
// channel: it still counts toward the channel but belongs to no current key.
const RelayRemovedKeyIndex = -1

// RemapRelayKeyIndexes moves a channel's monitor history to new key indexes
// after keys were deleted. mapping gives each old index its new one, or
// RelayRemovedKeyIndex for a deleted key; minutes that land on the same
// index are merged.
func RemapRelayKeyIndexes(channelID int, mapping map[int]int) error {
	changed := make([]int, 0, len(mapping))
	for oldIndex, newIndex := range mapping {
		if oldIndex != newIndex {
			changed = append(changed, oldIndex)
		}
	}
	if len(changed) == 0 {
		return nil
	}
	// Kept keys only move to lower indexes, so ascending order never moves
	// a row onto one that still waits to move.
	sort.Ints(changed)
	return DB.Transaction(func(tx *gorm.DB) error {
		for _, oldIndex := range changed {
			if err := tx.Model(&RelayAttempt{}).Where("channel_id = ? AND key_index = ?", channelID, oldIndex).
				Update("key_index", mapping[oldIndex]).Error; err != nil {
				return err
			}
		}
		var rows []RelayHealthMinute
		if err := tx.Where("channel_id = ? AND key_index IN ?", channelID, changed).Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		if err := tx.Where("channel_id = ? AND key_index IN ?", channelID, changed).Delete(&RelayHealthMinute{}).Error; err != nil {
			return err
		}
		for i := range rows {
			rows[i].Id = 0
			rows[i].KeyIndex = mapping[rows[i].KeyIndex]
			if err := upsertRelayHealthMinute(tx, &rows[i]); err != nil {
				return err
			}
		}
		return nil
	})
}

// relayHealthSumSelect sums every counter column under its own name.
func relayHealthSumSelect() string {
	parts := make([]string, len(relayHealthColumns))
	for i, column := range relayHealthColumns {
		parts[i] = "SUM(" + column + ") AS " + column
	}
	return strings.Join(parts, ", ")
}

// RelayHealthFilter narrows health aggregation. Zero values do not filter.
type RelayHealthFilter struct {
	From      int64
	To        int64
	ModelName string
	ChannelId int
	Models    []string
}

func (f RelayHealthFilter) apply(query *gorm.DB) *gorm.DB {
	query = query.Where("bucket_ts >= ? AND bucket_ts < ?", f.From, f.To)
	if f.ModelName != "" {
		query = query.Where("model_name = ?", f.ModelName)
	}
	if f.ChannelId > 0 {
		query = query.Where("channel_id = ?", f.ChannelId)
	}
	if len(f.Models) > 0 {
		query = query.Where("model_name IN ?", f.Models)
	}
	return query
}

// RelayHealthGroup is one aggregated row. Only the dimensions selected by the
// grouping are populated; Bucket is the start of the series bucket.
type RelayHealthGroup struct {
	ModelName string `json:"model_name"`
	ChannelId int    `json:"channel_id"`
	KeyIndex  int    `json:"key_index"`
	Bucket    int64  `json:"bucket"`
	RelayHealthCounters
}

// AggregateRelayHealth sums the counters grouped by the given dimensions
// (any of "model_name", "channel_id", "key_index"). A positive bucketSeconds
// also groups by series bucket.
func AggregateRelayHealth(filter RelayHealthFilter, dimensions []string, bucketSeconds int64) ([]RelayHealthGroup, error) {
	selects := make([]string, 0, len(dimensions)+2)
	groups := make([]string, 0, len(dimensions)+1)
	for _, dimension := range dimensions {
		switch dimension {
		case "model_name", "channel_id", "key_index":
			selects = append(selects, dimension)
			groups = append(groups, dimension)
		}
	}
	if bucketSeconds > 0 {
		// Modulo on integers behaves identically on SQLite, MySQL and PostgreSQL.
		expr := "(bucket_ts - (bucket_ts % " + strconv.FormatInt(bucketSeconds, 10) + "))"
		selects = append(selects, expr+" AS bucket")
		groups = append(groups, expr)
	}
	selects = append(selects, relayHealthSumSelect())
	query := filter.apply(DB.Model(&RelayHealthMinute{})).Select(strings.Join(selects, ", "))
	if len(groups) > 0 {
		query = query.Group(strings.Join(groups, ", "))
	}
	var rows []RelayHealthGroup
	err := query.Scan(&rows).Error
	return rows, err
}

// RelayAttemptQuery filters the attempt chain listing.
type RelayAttemptQuery struct {
	RequestId string
	ModelName string
	ChannelId int
	Status    string // success, failed, excluded
	From      int64
	To        int64
	Offset    int
	Limit     int
}

var excludedErrorClasses = []string{RelayErrorClassClient, RelayErrorClassCancelled}

// ListRelayAttemptChains returns the request ids of the matching chains,
// newest first, with the total number of matching chains.
func ListRelayAttemptChains(q RelayAttemptQuery) ([]string, int64, error) {
	base := DB.Model(&RelayAttempt{})
	if q.RequestId != "" {
		base = base.Where("request_id = ?", q.RequestId)
	}
	if q.ModelName != "" {
		base = base.Where("model_name = ?", q.ModelName)
	}
	if q.ChannelId > 0 {
		base = base.Where("channel_id = ?", q.ChannelId)
	}
	if q.From > 0 {
		base = base.Where("created_at >= ?", q.From)
	}
	if q.To > 0 {
		base = base.Where("created_at <= ?", q.To)
	}
	if q.Status != "" {
		finals := DB.Model(&RelayAttempt{}).Select("request_id").Where("is_final = ?", true)
		switch q.Status {
		case "success":
			finals = finals.Where("success = ?", true)
		case "excluded":
			finals = finals.Where("success = ? AND error_class IN ?", false, excludedErrorClasses)
		default:
			finals = finals.Where("success = ? AND error_class NOT IN ?", false, excludedErrorClasses)
		}
		if q.From > 0 {
			finals = finals.Where("created_at >= ?", q.From)
		}
		base = base.Where("request_id IN (?)", finals)
	}
	var total int64
	if err := base.Session(&gorm.Session{}).Distinct("request_id").Count(&total).Error; err != nil {
		return nil, 0, err
	}
	type chainRow struct {
		RequestId string
		LastId    int64
	}
	var rows []chainRow
	err := base.Select("request_id, MAX(id) AS last_id").Group("request_id").Order("last_id DESC").Offset(q.Offset).Limit(q.Limit).Scan(&rows).Error
	if err != nil {
		return nil, 0, err
	}
	ids := make([]string, len(rows))
	for i, row := range rows {
		ids[i] = row.RequestId
	}
	return ids, total, nil
}

func GetRelayAttemptsByRequestIds(requestIds []string) ([]RelayAttempt, error) {
	var attempts []RelayAttempt
	if len(requestIds) == 0 {
		return attempts, nil
	}
	err := DB.Where("request_id IN ?", requestIds).Order("id ASC").Find(&attempts).Error
	return attempts, err
}

// GetRecentFailedAttempts returns the latest failed attempts of a channel.
func GetRecentFailedAttempts(channelId int, since int64, limit int) ([]RelayAttempt, error) {
	var attempts []RelayAttempt
	err := DB.Where("channel_id = ? AND success = ? AND created_at >= ?", channelId, false, since).
		Order("id DESC").Limit(limit).Find(&attempts).Error
	return attempts, err
}

// DeleteRelayMonitorDataBefore removes attempts and health buckets older than
// their retention cutoffs, plus closed incidents older than the health cutoff.
func DeleteRelayMonitorDataBefore(attemptCutoff int64, healthCutoff int64) error {
	if err := DB.Where("created_at < ?", attemptCutoff).Delete(&RelayAttempt{}).Error; err != nil {
		return err
	}
	if err := DB.Where("bucket_ts < ?", healthCutoff).Delete(&RelayHealthMinute{}).Error; err != nil {
		return err
	}
	return DB.Where("status = ? AND closed_at < ?", MonitorIncidentClosed, healthCutoff).Delete(&MonitorIncident{}).Error
}

func GetOpenMonitorIncidents() ([]MonitorIncident, error) {
	var incidents []MonitorIncident
	err := DB.Where("status = ?", MonitorIncidentOpen).Order("opened_at DESC").Find(&incidents).Error
	return incidents, err
}

// GetMonitorIncidents returns incidents that overlap [from, to).
func GetMonitorIncidents(from int64, to int64, modelName string, channelId int, limit int) ([]MonitorIncident, error) {
	var incidents []MonitorIncident
	query := DB.Where("opened_at < ? AND (status = ? OR closed_at >= ?)", to, MonitorIncidentOpen, from)
	if modelName != "" {
		query = query.Where("model_name = ?", modelName)
	}
	if channelId > 0 {
		query = query.Where("channel_id = ?", channelId)
	}
	if limit > 0 {
		query = query.Limit(limit)
	}
	err := query.Order("opened_at DESC").Find(&incidents).Error
	return incidents, err
}

// MonitorChannel is the channel information the monitor displays.
type MonitorChannel struct {
	Id       int    `json:"id"`
	Name     string `json:"name"`
	Type     int    `json:"type"`
	Status   int    `json:"status"`
	Priority *int64 `json:"priority"`
}

// GetMonitorChannels returns channels by id, or every channel when ids is nil.
func GetMonitorChannels(ids []int) ([]MonitorChannel, error) {
	var channels []MonitorChannel
	query := DB.Model(&Channel{}).Select("id, name, type, status, priority")
	if ids != nil {
		if len(ids) == 0 {
			return channels, nil
		}
		query = query.Where("id IN ?", ids)
	}
	err := query.Order("id ASC").Scan(&channels).Error
	return channels, err
}

// GetModelAbilities returns the abilities that route a model.
func GetModelAbilities(modelName string) ([]Ability, error) {
	var abilities []Ability
	err := DB.Where("model = ?", modelName).Find(&abilities).Error
	return abilities, err
}
