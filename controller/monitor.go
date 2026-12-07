package controller

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

func GetMonitorOverview(c *gin.Context) {
	overview, err := service.GetMonitorOverview(service.ParseMonitorWindow(c.Query("window")), time.Now())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, overview)
}

func GetMonitorModel(c *gin.Context) {
	// Model names may contain "/", so the route uses a wildcard.
	modelName := strings.TrimSpace(strings.TrimPrefix(c.Param("model"), "/"))
	if modelName == "" {
		common.ApiErrorMsg(c, "model is required")
		return
	}
	detail, err := service.GetMonitorModelDetail(modelName, service.ParseMonitorWindow(c.Query("window")), time.Now())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, detail)
}

func GetMonitorChannel(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid channel id")
		return
	}
	detail, err := service.GetMonitorChannelDetail(id, service.ParseMonitorWindow(c.Query("window")), time.Now())
	if errors.Is(err, service.ErrMonitorChannelNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": err.Error()})
		return
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, detail)
}

// GetMonitorChannelSummaries returns the 1-hour health of the channels listed
// in ids (comma-separated), or of every channel when ids is absent.
func GetMonitorChannelSummaries(c *gin.Context) {
	var ids []int
	if raw := strings.TrimSpace(c.Query("ids")); raw != "" {
		ids = []int{}
		for _, part := range strings.Split(raw, ",") {
			id, err := strconv.Atoi(strings.TrimSpace(part))
			if err != nil || id <= 0 {
				common.ApiErrorMsg(c, "invalid channel ids")
				return
			}
			ids = append(ids, id)
			if len(ids) > 500 {
				common.ApiErrorMsg(c, "too many channel ids")
				return
			}
		}
	}
	summaries, err := service.GetMonitorChannelSummaries(ids, time.Now())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, summaries)
}

func GetMonitorAttempts(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	channelId, _ := strconv.Atoi(c.Query("channel_id"))
	from, _ := strconv.ParseInt(c.Query("from"), 10, 64)
	to, _ := strconv.ParseInt(c.Query("to"), 10, 64)
	status := c.Query("status")
	switch status {
	case "", "success", "failed", "excluded":
	default:
		common.ApiErrorMsg(c, "invalid status")
		return
	}
	chains, total, err := service.ListMonitorAttemptChains(model.RelayAttemptQuery{
		RequestId: strings.TrimSpace(c.Query("request_id")),
		ModelName: strings.TrimSpace(c.Query("model")),
		ChannelId: channelId,
		Status:    status,
		From:      from,
		To:        to,
		Offset:    pageInfo.GetStartIdx(),
		Limit:     pageInfo.GetPageSize(),
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(chains)
	common.ApiSuccess(c, pageInfo)
}

// GetMonitorStream pushes incident opens/closes and model status transitions
// as server-sent events, checking every 15 seconds.
func GetMonitorStream(c *gin.Context) {
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	ctx := c.Request.Context()
	prev, err := service.GetMonitorLiveState(time.Now())
	if err != nil {
		prev = &service.MonitorLiveState{Models: map[string]string{}}
	}
	writeMonitorEvent(c, "snapshot", prev)
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			next, err := service.GetMonitorLiveState(now)
			if err != nil {
				fmt.Fprint(c.Writer, ": error\n\n")
				c.Writer.Flush()
				continue
			}
			events := service.DiffMonitorLiveState(prev, next)
			prev = next
			if len(events) == 0 {
				fmt.Fprintf(c.Writer, ": ping %d\n\n", now.Unix())
				c.Writer.Flush()
				continue
			}
			writeMonitorEvent(c, "changes", events)
		}
	}
}

func writeMonitorEvent(c *gin.Context, event string, payload any) {
	data, err := common.Marshal(payload)
	if err != nil {
		return
	}
	fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", event, data)
	c.Writer.Flush()
}

func GetMonitorSLAReport(c *gin.Context) {
	month := time.Now().UTC()
	if raw := c.Query("month"); raw != "" {
		parsed, err := time.Parse("2006-01", raw)
		if err != nil {
			common.ApiErrorMsg(c, "month must be YYYY-MM")
			return
		}
		month = parsed
	}
	report, err := service.GetSLAReport(month)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if c.Query("format") != "csv" {
		common.ApiSuccess(c, report)
		return
	}
	var buf bytes.Buffer
	writer := csv.NewWriter(&buf)
	_ = writer.Write([]string{"model", "availability_target", "availability", "met", "requests", "eligible", "successes", "latency_p95_ms", "ttft_p95_ms", "downtime_minutes", "incidents"})
	for _, row := range report.Rows {
		availability := ""
		if row.Availability != nil {
			availability = strconv.FormatFloat(*row.Availability, 'f', 3, 64)
		}
		_ = writer.Write([]string{
			row.ModelName, strconv.FormatFloat(row.AvailabilityTarget, 'f', -1, 64), availability, strconv.FormatBool(row.Met),
			strconv.FormatInt(row.Requests, 10), strconv.FormatInt(row.Eligible, 10), strconv.FormatInt(row.Successes, 10),
			strconv.FormatInt(row.LatencyP95Ms, 10), strconv.FormatInt(row.TtftP95Ms, 10), strconv.FormatInt(row.DowntimeMinutes, 10), strconv.Itoa(row.Incidents),
		})
	}
	writer.Flush()
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=sla-%s.csv", report.Month))
	c.Data(http.StatusOK, "text/csv; charset=utf-8", buf.Bytes())
}

// GetMonitorSLO returns the SLO targets: the global ones, per-model
// overrides and the incident sample minimum.
func GetMonitorSLO(c *gin.Context) {
	common.ApiSuccess(c, operation_setting.GetSLOSetting())
}

// UpdateMonitorSLO replaces the SLO targets and model overrides. Alert
// delivery settings are left as they are.
func UpdateMonitorSLO(c *gin.Context) {
	var setting operation_setting.SLOSetting
	if err := common.DecodeJson(c.Request.Body, &setting); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	if setting.ModelOverrides == nil {
		setting.ModelOverrides = map[string]operation_setting.SLOModelOverride{}
	}
	if err := operation_setting.ValidateSLOSetting(setting); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	overrides, err := common.Marshal(setting.ModelOverrides)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	err = model.UpdateOptionsBulk(map[string]string{
		"slo_setting.availability_target":   strconv.FormatFloat(setting.AvailabilityTarget, 'f', -1, 64),
		"slo_setting.degraded_threshold":    strconv.FormatFloat(setting.DegradedThreshold, 'f', -1, 64),
		"slo_setting.ttft_p95_target_ms":    strconv.FormatInt(setting.TTFTP95TargetMs, 10),
		"slo_setting.incident_min_requests": strconv.FormatInt(setting.IncidentMinRequests, 10),
		"slo_setting.model_overrides":       string(overrides),
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, operation_setting.GetSLOSetting())
}
