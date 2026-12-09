package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRequestInsightsTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Channel{}, &model.Log{}))

	oldDB := model.DB
	oldLogDB := model.LOG_DB
	model.DB = db
	model.LOG_DB = db
	t.Cleanup(func() {
		model.DB = oldDB
		model.LOG_DB = oldLogDB
		sqlDB, _ := db.DB()
		_ = sqlDB.Close()
	})
	gin.SetMode(gin.TestMode)
	return db
}

type requestInsightLog struct {
	userId    int
	username  string
	logType   int
	ageSecs   int64
	useTime   int
	model     string
	channel   int
	status    int
	errorCode string
	content   string
	requestId string
}

func seedRequestInsightLogs(t *testing.T, db *gorm.DB, now int64, rows []requestInsightLog) {
	t.Helper()
	for _, row := range rows {
		other := ""
		if row.logType == model.LogTypeError {
			raw, err := common.Marshal(map[string]any{
				"status_code": row.status, "error_code": row.errorCode, "error_class": row.errorCode,
			})
			require.NoError(t, err)
			other = string(raw)
		}
		require.NoError(t, db.Create(&model.Log{
			UserId: row.userId, Username: row.username, Type: row.logType, CreatedAt: now - row.ageSecs,
			UseTime: row.useTime, ModelName: row.model, ChannelId: row.channel, Content: row.content,
			RequestId: row.requestId, Other: other,
		}).Error)
	}
}

func callRequestInsight(handler gin.HandlerFunc, path string, params gin.Params, role int) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, path, nil)
	c.Params = params
	c.Set("id", 2)
	c.Set("role", role)
	handler(c)
	return rec
}

func TestGetAdminUserRequestSummary(t *testing.T) {
	db := setupRequestInsightsTestDB(t)
	for _, u := range []*model.User{
		{Id: 1, Username: "root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, AffCode: "r1"},
		{Id: 3, Username: "admin2", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AffCode: "a2"},
		{Id: 4, Username: "alice", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "m1"},
	} {
		require.NoError(t, db.Create(u).Error)
	}
	now := time.Now().Unix()
	longMessage := ""
	for range 300 {
		longMessage += "é"
	}
	seedRequestInsightLogs(t, db, now, []requestInsightLog{
		{userId: 4, username: "alice", logType: model.LogTypeConsume, ageSecs: 600, useTime: 1},
		{userId: 4, username: "alice", logType: model.LogTypeConsume, ageSecs: 500, useTime: 2},
		{userId: 4, username: "alice", logType: model.LogTypeConsume, ageSecs: 400, useTime: 3},
		{userId: 4, username: "alice", logType: model.LogTypeConsume, ageSecs: 300, useTime: 4},
		{userId: 4, username: "alice", logType: model.LogTypeError, ageSecs: 250, useTime: 5, model: "gpt-a", status: 429, errorCode: "rate_limit", content: "slow down", requestId: "req-1"},
		{userId: 4, username: "alice", logType: model.LogTypeError, ageSecs: 200, useTime: 5, model: "gpt-a", status: 429, errorCode: "rate_limit", content: "slow down", requestId: "req-2"},
		{userId: 4, username: "alice", logType: model.LogTypeError, ageSecs: 100, useTime: 10, model: "gpt-b", status: 500, errorCode: "upstream_error", content: longMessage, requestId: "req-3"},
		// Outside the 24h window and other users' requests are not counted.
		{userId: 4, username: "alice", logType: model.LogTypeError, ageSecs: 25 * 3600, useTime: 99, status: 500, errorCode: "old"},
		{userId: 3, username: "admin2", logType: model.LogTypeConsume, ageSecs: 100, useTime: 50},
		// Non-request log types are ignored.
		{userId: 4, username: "alice", logType: model.LogTypeLogin, ageSecs: 100, useTime: 70},
	})

	t.Run("summarizes counts, latency and errors exactly", func(t *testing.T) {
		rec := callRequestInsight(GetAdminUserRequestSummary, "/api/admin/users/4/requests/summary?hours=24",
			gin.Params{{Key: "id", Value: "4"}}, common.RoleAdminUser)
		require.Equal(t, http.StatusOK, rec.Code)
		var resp struct {
			Success bool                       `json:"success"`
			Data    service.UserRequestSummary `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)
		summary := resp.Data
		assert.Equal(t, 24, summary.Hours)
		assert.Equal(t, int64(7), summary.Requests)
		assert.Equal(t, int64(4), summary.Successes)
		assert.Equal(t, int64(3), summary.Failures)
		require.NotNil(t, summary.SuccessRate)
		assert.InDelta(t, 400.0/7, *summary.SuccessRate, 1e-9)
		// use_time seconds 1,2,3,4,5,5,10: avg 30/7 s, nearest-rank p95 = 10 s.
		assert.Equal(t, int64(4285), summary.AvgUseTimeMs)
		assert.Equal(t, int64(10000), summary.P95UseTimeMs)
		assert.Equal(t, 7, summary.LatencySampled)
		assert.Equal(t, 3, summary.ErrorsScanned)
		require.Len(t, summary.Errors, 2)
		assert.Equal(t, service.RequestErrorCode{StatusCode: 429, ErrorCode: "rate_limit", Class: model.RelayErrorClass429, Count: 2, Share: 2.0 / 3}, summary.Errors[0])
		assert.Equal(t, service.RequestErrorCode{StatusCode: 500, ErrorCode: "upstream_error", Class: model.RelayErrorClass5xx, Count: 1, Share: 1.0 / 3}, summary.Errors[1])
		require.Len(t, summary.RecentFailures, 3)
		assert.Equal(t, []string{"req-3", "req-2", "req-1"}, []string{
			summary.RecentFailures[0].RequestId, summary.RecentFailures[1].RequestId, summary.RecentFailures[2].RequestId,
		})
		latest := summary.RecentFailures[0]
		assert.Equal(t, "gpt-b", latest.ModelName)
		assert.Equal(t, 500, latest.StatusCode)
		assert.Equal(t, "upstream_error", latest.ErrorCode)
		assert.Equal(t, now-100, latest.CreatedAt)
		assert.Len(t, []rune(latest.Content), 201)
	})

	t.Run("admin cannot read a peer admin or root", func(t *testing.T) {
		for _, id := range []string{"3", "1"} {
			rec := callRequestInsight(GetAdminUserRequestSummary, "/api/admin/users/"+id+"/requests/summary",
				gin.Params{{Key: "id", Value: id}}, common.RoleAdminUser)
			var resp struct {
				Success bool `json:"success"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
			assert.False(t, resp.Success, "target %s", id)
		}
	})

	t.Run("root can read an admin", func(t *testing.T) {
		rec := callRequestInsight(GetAdminUserRequestSummary, "/api/admin/users/3/requests/summary",
			gin.Params{{Key: "id", Value: "3"}}, common.RoleRootUser)
		var resp struct {
			Success bool                       `json:"success"`
			Data    service.UserRequestSummary `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)
		assert.Equal(t, int64(1), resp.Data.Requests)
		assert.Empty(t, resp.Data.RecentFailures)
	})

	t.Run("rejects an out-of-range window", func(t *testing.T) {
		rec := callRequestInsight(GetAdminUserRequestSummary, "/api/admin/users/4/requests/summary?hours=1000",
			gin.Params{{Key: "id", Value: "4"}}, common.RoleRootUser)
		var resp struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		assert.False(t, resp.Success)
	})
}

func TestGetMonitorErrors(t *testing.T) {
	db := setupRequestInsightsTestDB(t)
	require.NoError(t, db.Create(&model.Channel{Id: 1, Name: "openai-main", Key: "k1"}).Error)
	require.NoError(t, db.Create(&model.Channel{Id: 2, Name: "claude-backup", Key: "k2"}).Error)
	now := time.Now().Unix()
	seedRequestInsightLogs(t, db, now, []requestInsightLog{
		{userId: 4, username: "alice", logType: model.LogTypeConsume, ageSecs: 60, model: "gpt-a", channel: 1},
		{userId: 5, username: "bob", logType: model.LogTypeConsume, ageSecs: 60, model: "gpt-a", channel: 1},
		{userId: 4, username: "alice", logType: model.LogTypeError, ageSecs: 120, model: "gpt-a", channel: 1, status: 500, errorCode: "upstream_error"},
		{userId: 4, username: "alice", logType: model.LogTypeError, ageSecs: 130, model: "gpt-a", channel: 1, status: 500, errorCode: "upstream_error"},
		{userId: 4, username: "alice", logType: model.LogTypeError, ageSecs: 140, model: "claude-x", channel: 2, status: 429, errorCode: "rate_limit"},
		{userId: 5, username: "bob", logType: model.LogTypeError, ageSecs: 150, model: "claude-x", channel: 2, status: 499, errorCode: "request_cancelled"},
		// Two hours old: outside the 1h window, inside 6h.
		{userId: 5, username: "bob", logType: model.LogTypeError, ageSecs: 7200, model: "claude-x", channel: 2, status: 429, errorCode: "rate_limit"},
	})

	rec := callRequestInsight(GetMonitorErrors, "/api/monitor/errors?hours=1", nil, common.RoleAdminUser)
	var resp struct {
		Success bool                        `json:"success"`
		Data    service.MonitorErrorsReport `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
	require.True(t, resp.Success)
	report := resp.Data
	assert.Equal(t, 1, report.Hours)
	assert.Equal(t, int64(6), report.Requests)
	assert.Equal(t, int64(4), report.Failures)
	assert.Equal(t, int64(1), report.Excluded)
	assert.Equal(t, 4, report.ErrorsScanned)
	assert.Equal(t, service.RequestInsightErrorRowCap, report.ErrorRowCap)
	assert.Equal(t, []service.RequestErrorCode{
		{StatusCode: 500, ErrorCode: "upstream_error", Class: model.RelayErrorClass5xx, Count: 2, Share: 0.5},
		{StatusCode: 429, ErrorCode: "rate_limit", Class: model.RelayErrorClass429, Count: 1, Share: 0.25},
		{StatusCode: 499, ErrorCode: "request_cancelled", Class: model.RelayErrorClassCancelled, Excluded: true, Count: 1, Share: 0.25},
	}, report.ErrorCodes)
	assert.Equal(t, []service.MonitorErrorGroup{
		{ModelName: "claude-x", Failures: 2, Share: 0.5},
		{ModelName: "gpt-a", Failures: 2, Share: 0.5},
	}, report.Models)
	assert.Equal(t, []service.MonitorErrorGroup{
		{ChannelId: 1, ChannelName: "openai-main", Failures: 2, Share: 0.5},
		{ChannelId: 2, ChannelName: "claude-backup", Failures: 2, Share: 0.5},
	}, report.Channels)
	assert.Equal(t, []service.MonitorErrorGroup{
		{UserId: 4, Username: "alice", Failures: 3, Share: 0.75},
		{UserId: 5, Username: "bob", Failures: 1, Share: 0.25},
	}, report.Users)

	wide := callRequestInsight(GetMonitorErrors, "/api/monitor/errors?hours=6", nil, common.RoleAdminUser)
	require.NoError(t, common.Unmarshal(wide.Body.Bytes(), &resp))
	assert.Equal(t, int64(5), resp.Data.Failures)

	invalid := callRequestInsight(GetMonitorErrors, "/api/monitor/errors?hours=7", nil, common.RoleAdminUser)
	var invalidResp struct {
		Success bool `json:"success"`
	}
	require.NoError(t, common.Unmarshal(invalid.Body.Bytes(), &invalidResp))
	assert.False(t, invalidResp.Success)
}
