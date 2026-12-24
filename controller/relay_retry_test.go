package controller

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
	relaychannel "github.com/dev-fan-sophon/boxai/relay/channel"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestRelayRetryUsesOriginalFailure(t *testing.T) {
	previous := operation_setting.AutomaticRetryStatusCodeRanges
	operation_setting.AutomaticRetryStatusCodeRanges = []operation_setting.StatusCodeRange{{Start: 400, End: 599}}
	t.Cleanup(func() { operation_setting.AutomaticRetryStatusCodeRanges = previous })
	for _, tc := range []struct {
		status int
		retry  bool
	}{
		{413, false}, {422, false}, {429, true},
		{401, true}, {502, true}, {504, false}, {524, false},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil)
		fault := types.NewOpenAIError(errors.New("private upstream detail"), types.ErrorCodeBadResponseStatusCode, tc.status)
		service.NormalizeRelayServiceFault(fault)
		assert.Equal(t, tc.retry, shouldRetry(c, fault, 3), "original HTTP %d", tc.status)
		assert.False(t, shouldRetry(c, fault, 0), "budget exhausted")
	}

	// An upstream 400 gets one other channel, never a replay across every tier.
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil)
	badRequest := types.NewOpenAIError(errors.New("private upstream detail"), types.ErrorCodeBadResponseStatusCode, 400)
	service.NormalizeRelayServiceFault(badRequest)
	assert.True(t, shouldRetry(c, badRequest, 3), "first upstream 400 tries another channel")
	assert.False(t, shouldRetry(c, badRequest, 3), "second upstream 400 stops")

	c, _ = gin.CreateTestContext(httptest.NewRecorder())
	ctx, cancel := context.WithCancel(context.Background())
	c.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil).WithContext(ctx)
	fault := types.NewError(errors.New("channel unavailable"), types.ErrorCodeChannelNoAvailableKey)
	assert.False(t, shouldRetry(c, fault, 0), "channel errors must obey budget too")
	cancel()
	assert.False(t, shouldRetry(c, fault, 3), "disconnect must not start new work")
	c.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil)
	c.Writer.WriteHeaderNow()
	assert.False(t, shouldRetry(c, fault, 3), "committed stream cannot be replayed")
}

func TestRelayHTTPFailureDoesNotReplayExhaustedChannels(t *testing.T) {
	oldDB, oldLogDB, oldCache, oldRetries := model.DB, model.LOG_DB, common.MemoryCacheEnabled, common.RetryTimes
	oldCount, oldLogs := constant.CountToken, constant.ErrorLogEnabled
	oldRatios := ratio_setting.ModelRatio2JSONString()
	oldFreePreconsume := operation_setting.GetQuotaSetting().EnableFreeModelPreConsume
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.RouteGroup{}, &model.RouteGroupRevision{}, &model.User{}, &model.Log{}))
	model.DB, model.LOG_DB, common.MemoryCacheEnabled, common.RetryTimes = db, db, true, 3
	constant.CountToken, constant.ErrorLogEnabled = false, false
	operation_setting.GetQuotaSetting().EnableFreeModelPreConsume = false
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"retry-fixture":0}`))
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.MemoryCacheEnabled, common.RetryTimes = oldDB, oldLogDB, oldCache, oldRetries
		constant.CountToken, constant.ErrorLogEnabled = oldCount, oldLogs
		operation_setting.GetQuotaSetting().EnableFreeModelPreConsume = oldFreePreconsume
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(oldRatios))
		if oldDB != nil && oldDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	t.Cleanup(func() {
		require.NoError(t, db.Exec("DELETE FROM route_groups").Error)
		require.NoError(t, model.InitRouteGroupCache())
	})
	service.InitHttpClient()
	for _, tc := range []struct{ status, calls int }{{400, 2}, {503, 2}, {429, 2}, {499, 1}} {
		ctx, cancel := context.WithCancel(context.Background())
		var calls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			if tc.status == 499 {
				_, _ = io.Copy(io.Discard, r.Body)
				cancel()
				<-r.Context().Done()
				return
			}
			w.Header().Set("X-CPA-Trace-Id", "cpa-http-fixture")
			w.Header().Set("Retry-After", "45")
			w.WriteHeader(tc.status)
			_, _ = w.Write([]byte(`{"error":{"message":"private provider failure","type":"upstream_error"}}`))
		}))
		require.NoError(t, db.Exec("DELETE FROM abilities").Error)
		require.NoError(t, db.Exec("DELETE FROM channels").Error)
		var first model.Channel
		for _, id := range []int{71, 72} {
			channel := model.Channel{Id: id, Name: "fixture", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Key: "fixture", BaseURL: common.GetPointer(server.URL), Group: "default", Models: "retry-fixture", AutoBan: common.GetPointer(0)}
			require.NoError(t, db.Create(&channel).Error)
			require.NoError(t, db.Create(&model.Ability{ChannelId: id, Group: "default", Model: "retry-fixture", Enabled: true, Priority: common.GetPointer(int64(0))}).Error)
			if id == 71 {
				first = channel
			}
		}
		model.InitChannelCache()
		require.NoError(t, db.Exec("DELETE FROM route_groups").Error)
		require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"retry-fixture"}, Enabled: true, Tiers: []model.RouteTier{
			{Members: []model.RouteMember{{ChannelID: 71, Weight: 1}, {ChannelID: 72, Weight: 1}}},
		}}, 1))
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"retry-fixture","messages":[{"role":"user","content":"hello"}]}`)).WithContext(ctx)
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set(common.RequestIdKey, "relay-http-fixture")
		common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
		require.Nil(t, middleware.SetupContextForSelectedChannel(c, &first, "retry-fixture"))
		Relay(c, types.RelayFormatOpenAI)
		common.CleanupBodyStorage(c)
		server.Close()
		cancel()
		assert.Equal(t, int32(tc.calls), calls.Load(), "HTTP %d: %s", tc.status, w.Body.String())
		assert.NotContains(t, w.Body.String(), "private provider")
		if tc.status == 499 {
			assert.Contains(t, w.Body.String(), "request_cancelled")
		}
		if tc.status == 400 || tc.status == 499 {
			assert.Empty(t, w.Header().Get("Retry-After"), "invalid requests must not encourage client retries")
		} else {
			assert.Equal(t, "45", w.Header().Get("Retry-After"))
		}
		if tc.status == 503 {
			assert.Equal(t, 502, w.Code)
		} else {
			assert.Equal(t, tc.status, w.Code)
		}
	}

	// The first channel has two keys and always fails; the backup answers.
	for _, tc := range []struct {
		name   string
		status int // 0 sends nothing until the first token timeout
		backup bool
		want   []string
	}{
		{"timeout leaves the channel", 0, true, []string{"main", "backup"}},
		{"400 leaves the channel", 400, true, []string{"main", "backup"}},
		{"503 tries the other key first", 503, true, []string{"main", "main", "backup"}},
		{"timeout without a backup tries the other key", 0, false, []string{"main", "main"}},
		{"400 without a backup tries the other key", 400, false, []string{"main", "main"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var mu sync.Mutex
			var served, keys []string
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = io.Copy(io.Discard, r.Body)
				key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
				name, _, _ := strings.Cut(key, "-")
				mu.Lock()
				served, keys = append(served, name), append(keys, key)
				mu.Unlock()
				switch {
				case name == "backup":
					w.Header().Set("Content-Type", "text/event-stream")
					_, _ = w.Write([]byte("data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"rescued\"}}]}\n\ndata: [DONE]\n\n"))
				case tc.status == 0:
					<-r.Context().Done()
				default:
					w.WriteHeader(tc.status)
					_, _ = w.Write([]byte(`{"error":{"message":"private provider failure","type":"upstream_error"}}`))
				}
			}))
			defer server.Close()
			require.NoError(t, db.Exec("DELETE FROM abilities").Error)
			require.NoError(t, db.Exec("DELETE FROM channels").Error)
			require.NoError(t, db.Exec("DELETE FROM route_groups").Error)
			// Failures of one case must not rest the keys of the next.
			previousTracker := keyhealth.Default
			keyhealth.Default = keyhealth.New(time.Now)
			defer func() { keyhealth.Default = previousTracker }()
			mainID, backupID := 7100, 7101
			first := model.Channel{Id: mainID, Key: "main-1\nmain-2", ChannelInfo: model.ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyMode: constant.MultiKeyModePolling}}
			channels, tiers := []*model.Channel{&first}, []model.RouteTier{{Members: []model.RouteMember{{ChannelID: mainID, Weight: 1}}}}
			if tc.backup {
				channels = append(channels, &model.Channel{Id: backupID, Key: "backup"})
				tiers = append(tiers, model.RouteTier{Members: []model.RouteMember{{ChannelID: backupID, Weight: 1}}})
			}
			for _, channel := range channels {
				channel.Name, channel.Type, channel.Status = "fixture", constant.ChannelTypeOpenAI, common.ChannelStatusEnabled
				channel.BaseURL, channel.Group, channel.Models, channel.AutoBan = common.GetPointer(server.URL), "default", "retry-fixture", common.GetPointer(0)
				require.NoError(t, db.Create(channel).Error)
				require.NoError(t, db.Create(&model.Ability{ChannelId: channel.Id, Group: "default", Model: "retry-fixture", Enabled: true, Priority: common.GetPointer(int64(0))}).Error)
			}
			model.InitChannelCache()
			require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"retry-fixture"}, Enabled: true, FirstTokenTimeoutSeconds: 1, Tiers: tiers}, 1))
			oldStreaming := constant.StreamingTimeout
			constant.StreamingTimeout = 30
			defer func() { constant.StreamingTimeout = oldStreaming }()

			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"retry-fixture","stream":true,"messages":[{"role":"user","content":"hello"}]}`))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Set(common.RequestIdKey, "relay-leave-channel")
			common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
			common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
			common.SetContextKey(c, constant.ContextKeyFirstTokenTimeoutSeconds, 1)
			require.Nil(t, middleware.SetupContextForSelectedChannel(c, &first, "retry-fixture"))
			Relay(c, types.RelayFormatOpenAI)
			common.CleanupBodyStorage(c)

			mu.Lock()
			defer mu.Unlock()
			assert.Equal(t, tc.want, served)
			assert.Len(t, lo.Uniq(keys), len(keys), "no key is tried twice")
			assert.Equal(t, tc.backup, strings.Contains(w.Body.String(), "rescued"), w.Body.String())
		})
	}
}

func TestTaskSubmissionRetriesUpstreamRejectionsOnly(t *testing.T) {
	for _, status := range []int{307, 400, 401, 408, 413, 429, 500, 502, 503, 504} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("POST", "/v1/videos", nil)
		fault := &dto.TaskError{StatusCode: status, Message: "private upstream detail"}
		// 429 is an explicit rate-limit rejection; 502/503 are gateway error
		// responses the upstream answered itself. 500 (transport failure) and
		// 504 may have been accepted upstream, so they stay single-attempt.
		wantRetry := status == http.StatusTooManyRequests || status == http.StatusBadGateway || status == http.StatusServiceUnavailable
		assert.Equal(t, wantRetry, shouldRetryTaskRelay(c, 7, fault, 3), "HTTP %d", status)
		fault.LocalError = true
		assert.False(t, shouldRetryTaskRelay(c, 7, fault, 3))
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/videos", nil)
	assert.False(t, shouldRetryTaskRelay(c, 7, &dto.TaskError{StatusCode: http.StatusBadGateway}, 0), "exhausted attempts")
	c.Set("specific_channel_id", 36)
	assert.False(t, shouldRetryTaskRelay(c, 7, &dto.TaskError{StatusCode: http.StatusBadGateway}, 3), "a pinned channel never fails over")
}

func TestTaskErrorResponseIsSanitizedAndPreservesRetryAfter(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set(relaychannel.UpstreamRetryAfterKey, 60)
	fault := &dto.TaskError{StatusCode: 429, Code: "private_code", Message: "private credential details", Data: "private account data"}
	respondTaskError(c, fault)
	assert.Equal(t, http.StatusTooManyRequests, w.Code)
	assert.Equal(t, "60", w.Header().Get("Retry-After"))
	assert.NotContains(t, w.Body.String(), "private")
	assert.Contains(t, w.Body.String(), "model_temporarily_busy")
	assert.Equal(t, "private credential details", fault.Message, "diagnostic source must not be mutated")
}

func TestTaskFundingErrorsRemainLocalAndActionable(t *testing.T) {
	for _, code := range []types.ErrorCode{
		types.ErrorCodeInsufficientUserQuota, types.ErrorCodeInsufficientSubscriptionQuota,
		types.ErrorCodeSubscriptionOverageDisabled, types.ErrorCodeSubscriptionOverageLimitExceeded,
		types.ErrorCodePreConsumeTokenQuotaFailed,
	} {
		t.Run(string(code), func(t *testing.T) {
			apiErr := types.NewFundingError(errors.New("private billing details"), code)
			fault := service.TaskErrorFromAPIError(apiErr)
			require.NotNil(t, fault)
			assert.True(t, fault.LocalError)
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest("POST", "/v1/videos", nil)
			assert.False(t, shouldRetryTaskRelay(c, 7, fault, 3))
			assert.False(t, shouldRetry(c, apiErr, 3))
			respondTaskError(c, fault)
			assert.Equal(t, 403, w.Code)
			var body dto.TaskError
			require.NoError(t, common.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, string(code), body.Code)
			assert.Equal(t, apiErr.ToOpenAIError().Message, body.Message)
			assert.Contains(t, body.Message, "BoxAI Web")
			assert.NotContains(t, w.Body.String(), "private")
			assert.Empty(t, w.Header().Get("Retry-After"))
		})
	}
	for _, tc := range []struct {
		status int
		code   string
	}{{402, "insufficient_user_quota"}, {403, "401008"}} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		upstream := types.NewOpenAIError(errors.New("private upstream balance"), types.ErrorCode(tc.code), tc.status)
		service.NormalizeRelayServiceFault(upstream)
		fault := service.TaskErrorFromAPIError(upstream)
		assert.False(t, fault.LocalError)
		assert.Equal(t, tc.status, fault.StatusCode)
		respondTaskError(c, fault)
		assert.Equal(t, 503, w.Code)
		assert.Contains(t, w.Body.String(), "model_temporarily_unavailable")
		assert.NotContains(t, w.Body.String(), "top up")
		assert.NotContains(t, w.Body.String(), "private")
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	respondTaskError(c, service.TaskErrorFromAPIError(types.NewError(errors.New("private database details"), types.ErrorCodeQueryDataError)))
	assert.Equal(t, 500, w.Code)
	assert.NotContains(t, w.Body.String(), "private")
}

func TestSubscriptionBalanceFailureHasFundingCode(t *testing.T) {
	confirmPaymentComplianceForTest(t)
	previousDB := model.DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	model.DB = db
	t.Cleanup(func() {
		model.DB = previousDB
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.SubscriptionPlan{}))
	user := model.User{Username: "funding-purchase", Quota: 1}
	require.NoError(t, db.Create(&user).Error)
	plan := model.SubscriptionPlan{Title: "funding-purchase", PriceAmount: 10, Enabled: true}
	require.NoError(t, db.Create(&plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { model.InvalidateSubscriptionPlanCache(plan.Id) })
	body, err := common.Marshal(SubscriptionBalancePayRequest{PlanId: plan.Id})
	require.NoError(t, err)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set("id", user.Id)
	c.Request = httptest.NewRequest("POST", "/api/subscription/balance/pay", strings.NewReader(string(body)))
	c.Request.Header.Set("Content-Type", "application/json")
	SubscriptionRequestBalancePay(c)
	assert.Equal(t, 200, w.Code)
	var response struct {
		Success bool   `json:"success"`
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
	assert.False(t, response.Success)
	assert.Equal(t, "insufficient_user_quota", response.Code)
	assert.Contains(t, response.Message, "top up")
	require.NoError(t, db.First(&user, user.Id).Error)
	assert.Equal(t, 1, user.Quota)
}

func TestRelayAttemptLogsProduceOneFinalError(t *testing.T) {
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousLogging, previousRedis := constant.ErrorLogEnabled, common.RedisEnabled
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.User{}))
	model.DB, model.LOG_DB = db, db
	constant.ErrorLogEnabled, common.RedisEnabled = true, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		constant.ErrorLogEnabled, common.RedisEnabled = previousLogging, previousRedis
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.Create(&model.User{Id: 98351, Username: "retry-log-fixture"}).Error)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/videos", nil)
	c.Set("id", 98351)
	c.Set("channel_id", 7)
	c.Set(common.RequestIdKey, "gateway-request")
	c.Set(common.UpstreamRequestIdKey, "cpa-attempt-1")
	c.Set("use_channel", []string{"7"})
	c.Set("image_request_metadata", map[string]any{"requested_count": 2})
	fault := types.NewOpenAIError(errors.New("private supplier details"), types.ErrorCodeBadResponseStatusCode, 503)
	service.NormalizeRelayServiceFault(fault)
	channel := types.NewChannelError(7, 1, "fixture", false, "", false)
	c.Set("relay_retry_attempt", true)
	processChannelError(c, *channel, fault)
	var count int64
	require.NoError(t, db.Model(&model.Log{}).Count(&count).Error)
	assert.Zero(t, count)
	c.Set("relay_retry_attempt", false)
	processChannelError(c, *channel, fault)
	var logs []model.Log
	require.NoError(t, db.Find(&logs).Error)
	require.Len(t, logs, 1)
	assert.Equal(t, "gateway-request", logs[0].RequestId)
	assert.Equal(t, "cpa-attempt-1", logs[0].UpstreamRequestId)
	assert.NotContains(t, logs[0].Content, "private")
	var other struct {
		AdminInfo struct {
			Attempts      []map[string]any `json:"attempts"`
			ImageMetadata map[string]any   `json:"image_request_metadata"`
		} `json:"admin_info"`
	}
	require.NoError(t, common.UnmarshalJsonStr(logs[0].Other, &other))
	require.Len(t, other.AdminInfo.Attempts, 1)
	assert.Equal(t, float64(503), other.AdminInfo.Attempts[0]["status_code"])
	assert.Equal(t, float64(2), other.AdminInfo.ImageMetadata["requested_count"])

	ctx, cancel := context.WithCancelCause(context.Background())
	cancel(errors.New("secret cancellation reason"))
	fault = service.ClassifyRelayRequestCancellation(ctx, types.NewError(errors.New("https://secret.example/?key=private"), types.ErrorCodeDoRequestFailed), time.Now())
	processChannelError(c, *channel, fault)
	require.NoError(t, db.Order("id").Find(&logs).Error)
	require.Len(t, logs, 2)
	assert.Contains(t, logs[1].Other, "request_cancelled")
	assert.Contains(t, logs[1].Other, "incoming_context_cancelled")
	assert.Contains(t, logs[1].Other, "elapsed_ms")
	assert.NotContains(t, logs[1].Other, "secret")
	assert.NotContains(t, logs[1].Content, "secret")
}

func TestRelayCancellationRequiresIncomingContextEvidence(t *testing.T) {
	oldDisable := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = oldDisable })
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	expired, cancelDeadline := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancelDeadline()
	for _, tc := range []struct {
		name   string
		ctx    context.Context
		code   types.ErrorCode
		want   types.ErrorCode
		status int
	}{
		{"upstream text only", context.Background(), types.ErrorCodeDoRequestFailed, types.ErrorCodeDoRequestFailed, 500},
		{"cancelled transport", cancelled, types.ErrorCodeDoRequestFailed, types.ErrorCodeRequestCancelled, 499},
		{"incoming deadline", expired, types.ErrorCodeReadResponseBodyFailed, types.ErrorCodeRequestTimeout, 408},
		{"real upstream response after cancel", cancelled, types.ErrorCodeBadResponseStatusCode, types.ErrorCodeBadResponseStatusCode, 500},
	} {
		t.Run(tc.name, func(t *testing.T) {
			original := types.NewError(errors.New("context canceled"), tc.code)
			fault := service.ClassifyRelayRequestCancellation(tc.ctx, original, time.Now().Add(-time.Second))
			require.NotNil(t, fault)
			assert.Equal(t, tc.want, fault.GetErrorCode())
			assert.Equal(t, tc.status, fault.StatusCode)
			if tc.want == tc.code {
				assert.Same(t, original, fault)
				return
			}
			service.NormalizeRelayServiceFault(fault)
			assert.Equal(t, tc.want, fault.ToOpenAIError().Code)
			assert.Equal(t, string(tc.want), fault.ToClaudeError().Type)
			assert.False(t, service.ShouldDisableChannel(fault))
			assert.True(t, types.IsRecordErrorLog(fault))
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil)
			assert.False(t, shouldRetry(c, fault, 3))
		})
	}
}
