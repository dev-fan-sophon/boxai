package service

import (
	"fmt"
	"math"
	"sort"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
)

// Request insights summarize relay outcomes from the log table: consume logs
// are successful requests and error logs are failed ones. Request and failure
// totals are exact counts; everything read from row content (latency
// percentiles and the `other` JSON fields behind the error-code breakdown) is
// computed in Go over the newest rows of the window, capped below.
const (
	// RequestInsightLatencyRowCap bounds the consume + error rows read for
	// latency average and p95.
	RequestInsightLatencyRowCap = 5000
	// RequestInsightErrorRowCap bounds the error rows read for the
	// error-code breakdown.
	RequestInsightErrorRowCap = 5000
	// requestInsightGroupLimit bounds the model, channel and user tables.
	requestInsightGroupLimit = 20
	// requestInsightRecentFailures is the number of failures listed per user.
	requestInsightRecentFailures = 10
	// requestInsightMessageRunes truncates failure messages.
	requestInsightMessageRunes = 200
	// UserRequestSummaryMaxHours bounds the user summary window.
	UserRequestSummaryMaxHours = 168
)

// RequestErrorCode is one (status_code, error_code) failure group. Class is
// the relay monitor error class; excluded classes (client errors and
// cancellations) do not count against availability in the monitor.
type RequestErrorCode struct {
	StatusCode int     `json:"status_code"`
	ErrorCode  string  `json:"error_code"`
	Class      string  `json:"class"`
	Excluded   bool    `json:"excluded"`
	Count      int64   `json:"count"`
	Share      float64 `json:"share"`
}

// RequestFailure is one failed request of a user.
type RequestFailure struct {
	Id         int    `json:"id"`
	CreatedAt  int64  `json:"created_at"`
	ModelName  string `json:"model_name"`
	StatusCode int    `json:"status_code"`
	ErrorCode  string `json:"error_code"`
	Content    string `json:"content"`
	RequestId  string `json:"request_id"`
}

// UserRequestSummary is a user's request health over the last Hours hours.
type UserRequestSummary struct {
	Hours          int                `json:"hours"`
	From           int64              `json:"from"`
	Requests       int64              `json:"requests"`
	Successes      int64              `json:"successes"`
	Failures       int64              `json:"failures"`
	SuccessRate    *float64           `json:"success_rate"`
	AvgUseTimeMs   int64              `json:"avg_use_time_ms"`
	P95UseTimeMs   int64              `json:"p95_use_time_ms"`
	LatencySampled int                `json:"latency_sampled"`
	ErrorsScanned  int                `json:"errors_scanned"`
	Errors         []RequestErrorCode `json:"errors"`
	RecentFailures []RequestFailure   `json:"recent_failures"`
}

// MonitorErrorGroup is a failure count for a model, channel or user.
type MonitorErrorGroup struct {
	ModelName   string  `json:"model_name,omitempty"`
	ChannelId   int     `json:"channel_id,omitempty"`
	ChannelName string  `json:"channel_name,omitempty"`
	UserId      int     `json:"user_id,omitempty"`
	Username    string  `json:"username,omitempty"`
	Failures    int64   `json:"failures"`
	Share       float64 `json:"share"`
}

// MonitorErrorsReport breaks down the site's failed requests over a window.
type MonitorErrorsReport struct {
	Hours         int                 `json:"hours"`
	From          int64               `json:"from"`
	Requests      int64               `json:"requests"`
	Failures      int64               `json:"failures"`
	Excluded      int64               `json:"excluded"`
	ErrorsScanned int                 `json:"errors_scanned"`
	ErrorRowCap   int                 `json:"error_row_cap"`
	ErrorCodes    []RequestErrorCode  `json:"error_codes"`
	Models        []MonitorErrorGroup `json:"models"`
	Channels      []MonitorErrorGroup `json:"channels"`
	Users         []MonitorErrorGroup `json:"users"`
}

type errorLogOther struct {
	StatusCode int    `json:"status_code"`
	ErrorCode  string `json:"error_code"`
}

func parseErrorLogOther(other string) errorLogOther {
	parsed := errorLogOther{}
	if other == "" {
		return parsed
	}
	if err := common.UnmarshalJsonStr(other, &parsed); err != nil {
		return errorLogOther{}
	}
	return parsed
}

// breakdownErrorCodes groups error logs by (status_code, error_code), largest
// first; Share is the fraction of the given rows.
func breakdownErrorCodes(logs []*model.Log) []RequestErrorCode {
	type codeKey struct {
		status int
		code   string
	}
	counts := map[codeKey]int64{}
	for _, log := range logs {
		other := parseErrorLogOther(log.Other)
		counts[codeKey{other.StatusCode, other.ErrorCode}]++
	}
	codes := make([]RequestErrorCode, 0, len(counts))
	for key, count := range counts {
		class := classifyRelayError(key.status, key.code, "", false)
		codes = append(codes, RequestErrorCode{
			StatusCode: key.status,
			ErrorCode:  key.code,
			Class:      class,
			Excluded:   isExcludedErrorClass(class),
			Count:      count,
			Share:      float64(count) / float64(len(logs)),
		})
	}
	sort.Slice(codes, func(i, j int) bool {
		if codes[i].Count != codes[j].Count {
			return codes[i].Count > codes[j].Count
		}
		if codes[i].StatusCode != codes[j].StatusCode {
			return codes[i].StatusCode < codes[j].StatusCode
		}
		return codes[i].ErrorCode < codes[j].ErrorCode
	})
	return codes
}

// GetUserRequestSummary summarizes one user's requests over the last hours.
func GetUserRequestSummary(userId int, hours int, now time.Time) (*UserRequestSummary, error) {
	scope := model.LogInsightScope{Since: now.Unix() - int64(hours)*3600, UserId: userId}
	counts, err := model.CountRequestLogs(scope)
	if err != nil {
		return nil, fmt.Errorf("count request logs: %w", err)
	}
	summary := &UserRequestSummary{
		Hours:          hours,
		From:           scope.Since,
		Requests:       counts.Successes + counts.Failures,
		Successes:      counts.Successes,
		Failures:       counts.Failures,
		Errors:         []RequestErrorCode{},
		RecentFailures: []RequestFailure{},
	}
	if summary.Requests > 0 {
		rate := float64(counts.Successes) / float64(summary.Requests) * 100
		summary.SuccessRate = &rate
	}

	useTimes, err := model.RecentRequestUseTimes(scope, RequestInsightLatencyRowCap)
	if err != nil {
		return nil, fmt.Errorf("read request latency: %w", err)
	}
	summary.LatencySampled = len(useTimes)
	if len(useTimes) > 0 {
		sort.Ints(useTimes)
		total := int64(0)
		for _, useTime := range useTimes {
			total += int64(useTime)
		}
		summary.AvgUseTimeMs = total * 1000 / int64(len(useTimes))
		// Nearest-rank p95 of whole seconds.
		rank := int(math.Ceil(0.95*float64(len(useTimes)))) - 1
		summary.P95UseTimeMs = int64(useTimes[max(rank, 0)]) * 1000
	}

	errorLogs, err := model.RecentErrorLogs(scope, RequestInsightErrorRowCap)
	if err != nil {
		return nil, fmt.Errorf("read error logs: %w", err)
	}
	summary.ErrorsScanned = len(errorLogs)
	summary.Errors = breakdownErrorCodes(errorLogs)
	for _, log := range errorLogs[:min(len(errorLogs), requestInsightRecentFailures)] {
		other := parseErrorLogOther(log.Other)
		content := log.Content
		if runes := []rune(content); len(runes) > requestInsightMessageRunes {
			content = string(runes[:requestInsightMessageRunes]) + "…"
		}
		summary.RecentFailures = append(summary.RecentFailures, RequestFailure{
			Id:         log.Id,
			CreatedAt:  log.CreatedAt,
			ModelName:  log.ModelName,
			StatusCode: other.StatusCode,
			ErrorCode:  other.ErrorCode,
			Content:    content,
			RequestId:  log.RequestId,
		})
	}
	return summary, nil
}

func failureShare(failures, total int64) float64 {
	if total <= 0 {
		return 0
	}
	return float64(failures) / float64(total)
}

// GetMonitorErrors breaks down the site's failed requests over the last hours.
func GetMonitorErrors(hours int, now time.Time) (*MonitorErrorsReport, error) {
	scope := model.LogInsightScope{Since: now.Unix() - int64(hours)*3600}
	counts, err := model.CountRequestLogs(scope)
	if err != nil {
		return nil, fmt.Errorf("count request logs: %w", err)
	}
	report := &MonitorErrorsReport{
		Hours:       hours,
		From:        scope.Since,
		Requests:    counts.Successes + counts.Failures,
		Failures:    counts.Failures,
		ErrorRowCap: RequestInsightErrorRowCap,
		Models:      []MonitorErrorGroup{},
		Channels:    []MonitorErrorGroup{},
		Users:       []MonitorErrorGroup{},
	}

	errorLogs, err := model.RecentErrorLogs(scope, RequestInsightErrorRowCap)
	if err != nil {
		return nil, fmt.Errorf("read error logs: %w", err)
	}
	report.ErrorsScanned = len(errorLogs)
	report.ErrorCodes = breakdownErrorCodes(errorLogs)
	for _, code := range report.ErrorCodes {
		if code.Excluded {
			report.Excluded += code.Count
		}
	}

	models, err := model.GroupErrorLogs(scope, model.LogFailureGroupByModel, requestInsightGroupLimit)
	if err != nil {
		return nil, fmt.Errorf("group errors by model: %w", err)
	}
	for _, group := range models {
		report.Models = append(report.Models, MonitorErrorGroup{
			ModelName: group.ModelName, Failures: group.Failures, Share: failureShare(group.Failures, counts.Failures),
		})
	}

	channels, err := model.GroupErrorLogs(scope, model.LogFailureGroupByChannel, requestInsightGroupLimit)
	if err != nil {
		return nil, fmt.Errorf("group errors by channel: %w", err)
	}
	channelIds := make([]int, 0, len(channels))
	for _, group := range channels {
		channelIds = append(channelIds, group.ChannelId)
	}
	channelNames, err := model.ChannelNamesByIds(channelIds)
	if err != nil {
		return nil, fmt.Errorf("read channel names: %w", err)
	}
	for _, group := range channels {
		report.Channels = append(report.Channels, MonitorErrorGroup{
			ChannelId: group.ChannelId, ChannelName: channelNames[group.ChannelId],
			Failures: group.Failures, Share: failureShare(group.Failures, counts.Failures),
		})
	}

	users, err := model.GroupErrorLogs(scope, model.LogFailureGroupByUser, requestInsightGroupLimit)
	if err != nil {
		return nil, fmt.Errorf("group errors by user: %w", err)
	}
	for _, group := range users {
		report.Users = append(report.Users, MonitorErrorGroup{
			UserId: group.UserId, Username: group.Username,
			Failures: group.Failures, Share: failureShare(group.Failures, counts.Failures),
		})
	}
	return report, nil
}
