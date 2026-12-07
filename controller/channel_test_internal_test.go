package controller

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/billingexpr"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestValidateMultiprotocolChannelsRequireBaseURL(t *testing.T) {
	tests := []struct {
		name        string
		channelType int
		baseURL     *string
		wantErr     bool
	}{
		{name: "New API missing", channelType: constant.ChannelTypeNewAPI, wantErr: true},
		{name: "New API blank", channelType: constant.ChannelTypeNewAPI, baseURL: common.GetPointer("  "), wantErr: true},
		{name: "New API configured", channelType: constant.ChannelTypeNewAPI, baseURL: common.GetPointer("https://new-api.example")},
		{name: "Sub2API missing", channelType: constant.ChannelTypeSub2API, wantErr: true},
		{name: "Sub2API blank", channelType: constant.ChannelTypeSub2API, baseURL: common.GetPointer("  "), wantErr: true},
		{name: "Sub2API configured", channelType: constant.ChannelTypeSub2API, baseURL: common.GetPointer("https://sub2api.example")},
		{name: "Codex Proxy missing", channelType: constant.ChannelTypeCodexProxy, wantErr: true},
		{name: "Codex Proxy blank", channelType: constant.ChannelTypeCodexProxy, baseURL: common.GetPointer("  "), wantErr: true},
		{name: "Codex Proxy configured", channelType: constant.ChannelTypeCodexProxy, baseURL: common.GetPointer("https://codex-proxy.example")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateChannel(&model.Channel{Type: tt.channelType, BaseURL: tt.baseURL}, false)
			if tt.wantErr {
				require.ErrorContains(t, err, "channel base URL cannot be empty")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestUpdateChannelValidatesEffectiveMultiprotocolType(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	baseURL := "https://sub2api.example"
	channel := &model.Channel{
		Type:    constant.ChannelTypeSub2API,
		Name:    "Sub2API",
		Key:     "test-key",
		BaseURL: &baseURL,
	}
	require.NoError(t, db.Create(channel).Error)

	requestBody, err := common.Marshal(map[string]any{
		"id":       channel.Id,
		"base_url": "",
	})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPut, "/api/channel", bytes.NewReader(requestBody))
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Set("id", 1)
	ctx.Set("role", common.RoleRootUser)

	UpdateChannel(ctx)

	assert.Contains(t, recorder.Body.String(), "Sub2API channel base URL cannot be empty")
	var persisted model.Channel
	require.NoError(t, db.First(&persisted, channel.Id).Error)
	require.NotNil(t, persisted.BaseURL)
	assert.Equal(t, baseURL, *persisted.BaseURL)
}

func TestUpdateChannelAppendPreservesExistingKeys(t *testing.T) {
	for _, tc := range []struct {
		name     string
		keys     string
		info     model.ChannelInfo
		mode     string
		wantKeys string
		wantMode constant.MultiKeyMode
		wantSize int
	}{
		{
			name:     "single key becomes polling pool",
			keys:     "old-key",
			wantKeys: "old-key\nnew-key",
			wantMode: constant.MultiKeyModePolling,
			wantSize: 2,
		},
		{
			name:     "explicit random mode",
			keys:     "old-key",
			mode:     string(constant.MultiKeyModeRandom),
			wantKeys: "old-key\nnew-key",
			wantMode: constant.MultiKeyModeRandom,
			wantSize: 2,
		},
		{
			name:     "existing pool retains disabled key",
			keys:     "old-key\nsecond-key",
			info:     model.ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyMode: constant.MultiKeyModeRandom, MultiKeyStatusList: map[int]int{0: 2}},
			wantKeys: "old-key\nsecond-key\nnew-key",
			wantMode: constant.MultiKeyModeRandom,
			wantSize: 3,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupModelListControllerTestDB(t)
			channel := &model.Channel{
				Type: constant.ChannelTypeOllama, Name: "Ollama", Key: tc.keys,
				Models: "deepseek-v4.1-flash", Group: "default", Status: common.ChannelStatusEnabled,
				ChannelInfo: tc.info,
			}
			require.NoError(t, db.Create(channel).Error)
			payload := map[string]any{
				"id": channel.Id, "key_mode": "append", "key": " old-key \n new-key\nnew-key\n",
			}
			if tc.mode != "" {
				payload["multi_key_mode"] = tc.mode
			}
			body, err := common.Marshal(payload)
			require.NoError(t, err)
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPut, "/api/channel/", bytes.NewReader(body))
			ctx.Request.Header.Set("Content-Type", "application/json")
			ctx.Set("id", 1)
			ctx.Set("role", common.RoleRootUser)
			UpdateChannel(ctx)
			var response struct {
				Success bool `json:"success"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			require.True(t, response.Success, recorder.Body.String())
			var persisted model.Channel
			require.NoError(t, db.First(&persisted, channel.Id).Error)
			assert.Equal(t, tc.wantKeys, persisted.Key)
			assert.True(t, persisted.ChannelInfo.IsMultiKey)
			assert.Equal(t, tc.wantMode, persisted.ChannelInfo.MultiKeyMode)
			assert.Equal(t, tc.wantSize, persisted.ChannelInfo.MultiKeySize)
			assert.Equal(t, tc.info.MultiKeyStatusList, persisted.ChannelInfo.MultiKeyStatusList)
			assert.Equal(t, "deepseek-v4.1-flash", persisted.Models)
			assert.Equal(t, common.ChannelStatusEnabled, persisted.Status)
		})
	}
}

func TestCopyChannelRejectsMultiprotocolChannelWithoutBaseURL(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	channel := &model.Channel{
		Type: constant.ChannelTypeNewAPI,
		Name: "invalid New API",
		Key:  "test-key",
	}
	require.NoError(t, db.Create(channel).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", channel.Id)}}
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/copy", nil)

	CopyChannel(ctx)

	assert.Contains(t, recorder.Body.String(), "Failed to copy channel: invalid channel settings")
	var channelCount int64
	require.NoError(t, db.Model(&model.Channel{}).Count(&channelCount).Error)
	assert.Equal(t, int64(1), channelCount)
}

func TestMultiprotocolChannelRegistration(t *testing.T) {
	want := []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAIResponseCompact,
		constant.EndpointTypeAnthropic,
		constant.EndpointTypeGemini,
		constant.EndpointTypeOpenAIAlphaSearch,
	}
	for _, channelType := range []int{constant.ChannelTypeSub2API, constant.ChannelTypeNewAPI} {
		apiType, ok := common.ChannelType2APIType(channelType)
		require.True(t, ok)
		assert.Equal(t, want, common.GetEndpointTypesByChannelType(channelType, "gpt-test"))
		assert.True(t, common.SupportsResponsesCompact(channelType, apiType))
	}
	assert.Equal(t, constant.APITypeSub2API, mustAPIType(t, constant.ChannelTypeSub2API))
	assert.Equal(t, constant.APITypeNewAPI, mustAPIType(t, constant.ChannelTypeNewAPI))
	assert.Equal(t, "Sub2API", constant.GetChannelTypeName(constant.ChannelTypeSub2API))
	assert.Equal(t, "New API", constant.GetChannelTypeName(constant.ChannelTypeNewAPI))
}

func mustAPIType(t *testing.T, channelType int) int {
	t.Helper()
	apiType, ok := common.ChannelType2APIType(channelType)
	require.True(t, ok)
	return apiType
}

func TestCopyChannelRejectsInvalidLegacyProxySettings(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	settingBytes, err := common.Marshal(dto.ChannelSettings{Proxy: "socks5://proxy.example/legacy-path"})
	require.NoError(t, err)
	setting := string(settingBytes)
	origin := &model.Channel{
		Type:    constant.ChannelTypeOpenAI,
		Name:    "legacy proxy channel",
		Key:     "test-key",
		Models:  "gpt-test",
		Group:   "default",
		Setting: &setting,
	}
	require.NoError(t, db.Create(origin).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", origin.Id)}}
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/copy", nil)

	CopyChannel(ctx)

	assert.Contains(t, recorder.Body.String(), "invalid channel settings")
	var channelCount int64
	require.NoError(t, db.Model(&model.Channel{}).Count(&channelCount).Error)
	assert.Equal(t, int64(1), channelCount)
}

func TestDeleteChannelResetsProxyCacheWhenPreReadFails(t *testing.T) {
	setupModelListControllerTestDB(t)
	service.ResetProxyClientCache()
	t.Cleanup(service.ResetProxyClientCache)

	proxyURL := "http://proxy.example:8080"
	beforeDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: "999999"}}
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/999999", nil)

	DeleteChannel(ctx)

	assert.Contains(t, recorder.Body.String(), `"success":true`)
	afterDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)
	assert.NotSame(t, beforeDelete, afterDelete)
}

func TestDeleteChannelBatchReturnsActualDeletedCount(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	channel := &model.Channel{Name: "existing", Key: "test-key"}
	require.NoError(t, db.Create(channel).Error)

	requestBody, err := common.Marshal(ChannelBatch{Ids: []int{channel.Id, 999999}})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/batch", bytes.NewReader(requestBody))
	ctx.Request.Header.Set("Content-Type", "application/json")

	DeleteChannelBatch(ctx)

	var response struct {
		Success bool  `json:"success"`
		Data    int64 `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.True(t, response.Success)
	assert.Equal(t, int64(1), response.Data)
}

func TestNormalizeChannelTestEndpointDetectsOpenAIImageModels(t *testing.T) {
	for _, modelName := range []string{
		"gpt-image-1",
		"gpt-image-2",
		"chatgpt-image-latest",
		"grok-imagine",
		"grok-imagine-image",
		"grok-imagine-image-quality",
		"grok-imagine-edit",
	} {
		t.Run(modelName, func(t *testing.T) {
			require.Equal(
				t,
				string(constant.EndpointTypeImageGeneration),
				normalizeChannelTestEndpoint(&model.Channel{}, modelName, ""),
			)
		})
	}
}

func TestNormalizeChannelTestEndpointPreservesExplicitEndpoint(t *testing.T) {
	require.Equal(
		t,
		string(constant.EndpointTypeOpenAI),
		normalizeChannelTestEndpoint(&model.Channel{}, "gpt-image-2", string(constant.EndpointTypeOpenAI)),
	)
}

func TestBuildTestRequestUsesNativeProtocolDTOs(t *testing.T) {
	t.Run("Anthropic", func(t *testing.T) {
		request := buildTestRequest("claude-sonnet-4-5", string(constant.EndpointTypeAnthropic), &model.Channel{}, true)
		claudeRequest, ok := request.(*dto.ClaudeRequest)
		require.True(t, ok)
		assert.Equal(t, "claude-sonnet-4-5", claudeRequest.Model)
		require.NotNil(t, claudeRequest.Stream)
		assert.True(t, *claudeRequest.Stream)
		require.NotNil(t, claudeRequest.MaxTokens)
		assert.Equal(t, uint(16), *claudeRequest.MaxTokens)
		require.Len(t, claudeRequest.Messages, 1)
		assert.Equal(t, "hi", claudeRequest.Messages[0].GetStringContent())
	})

	t.Run("Gemini", func(t *testing.T) {
		request := buildTestRequest("gemini-2.5-flash", string(constant.EndpointTypeGemini), &model.Channel{}, true)
		geminiRequest, ok := request.(*dto.GeminiChatRequest)
		require.True(t, ok)
		require.Len(t, geminiRequest.Contents, 1)
		assert.Equal(t, "user", geminiRequest.Contents[0].Role)
		require.Len(t, geminiRequest.Contents[0].Parts, 1)
		assert.Equal(t, "hi", geminiRequest.Contents[0].Parts[0].Text)
		require.NotNil(t, geminiRequest.GenerationConfig.MaxOutputTokens)
		assert.Equal(t, uint(3000), *geminiRequest.GenerationConfig.MaxOutputTokens)

		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-2.5-flash:streamGenerateContent", nil)
		assert.True(t, geminiRequest.IsStream(ctx))
	})

	t.Run("OpenAI", func(t *testing.T) {
		request := buildTestRequest("gpt-5", string(constant.EndpointTypeOpenAI), &model.Channel{}, true)
		openAIRequest, ok := request.(*dto.GeneralOpenAIRequest)
		require.True(t, ok)
		assert.Equal(t, "gpt-5", openAIRequest.Model)
		require.NotNil(t, openAIRequest.Stream)
		assert.True(t, *openAIRequest.Stream)
		require.NotNil(t, openAIRequest.StreamOptions)
		assert.True(t, openAIRequest.StreamOptions.IncludeUsage)
	})
}

// An automatic test of an embedding model must send an embedding body to the
// embeddings path; "nomic-embed-text" used to get a chat body there and fail.
func TestBuildTestRequestDetectsEmbeddingModels(t *testing.T) {
	for _, tc := range []struct {
		model   string
		channel *model.Channel
		embed   bool
	}{
		{"nomic-embed-text", &model.Channel{}, true},
		{"text-embedding-3-small", &model.Channel{}, true},
		{"bge-m3", &model.Channel{}, true},
		{"any-model", &model.Channel{Type: constant.ChannelTypeMokaAI}, true},
		{"gpt-4o-mini", &model.Channel{}, false},
	} {
		t.Run(tc.model, func(t *testing.T) {
			_, isEmbedding := buildTestRequest(tc.model, "", tc.channel, false).(*dto.EmbeddingRequest)
			assert.Equal(t, tc.embed, isEmbedding)
		})
	}
}

func TestNormalizeChannelTestEndpointDetectsGrokVideoModels(t *testing.T) {
	for _, modelName := range []string{
		"grok-imagine-video",
		"grok-imagine-video-1.5",
		"  GROK-IMAGINE-VIDEO-1.5  ",
	} {
		t.Run(modelName, func(t *testing.T) {
			require.Equal(
				t,
				string(constant.EndpointTypeOpenAIVideo),
				normalizeChannelTestEndpoint(&model.Channel{}, modelName, ""),
			)
		})
	}
}

func TestChannelTestRejectsAsyncVideoWithoutSendingChatRequest(t *testing.T) {
	result := testChannel(
		context.Background(),
		&model.Channel{Type: constant.ChannelTypeOpenAI},
		1,
		"grok-imagine-video",
		"",
		false,
	)

	require.ErrorContains(t, result.localErr, "asynchronous video channel test is not supported")
}

func TestSettleTestQuotaUsesTieredBilling(t *testing.T) {
	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode:   "tiered_expr",
			ExprString:    `param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`,
			ExprHash:      billingexpr.ExprHashString(`param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`),
			GroupRatio:    1,
			EstimatedTier: "stream",
			QuotaPerUnit:  common.QuotaPerUnit,
			ExprVersion:   1,
		},
		BillingRequestInput: &billingexpr.RequestInput{
			Body: []byte(`{"stream":true}`),
		},
	}

	quota, result := settleTestQuota(info, types.PriceData{
		ModelRatio:      1,
		CompletionRatio: 2,
	}, &dto.Usage{
		PromptTokens: 1000,
	})

	require.Equal(t, 1500, quota)
	require.NotNil(t, result)
	require.Equal(t, "stream", result.MatchedTier)
}

func TestBuildTestLogOtherInjectsTieredInfo(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())

	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode:   "tiered_expr",
			ExprString:    `(tier("base", p * 2)) * (param("service_tier") == "fast" ? 2 : 1) * (has(header("x-priority"), "enabled") ? 3 : 1)`,
			GroupRatio:    1,
			EstimatedTier: "base",
			QuotaPerUnit:  1_000_000,
		},
		BillingRequestInput: &billingexpr.RequestInput{Body: []byte(`{"service_tier":"fast"}`)},
		ChannelMeta:         &relaycommon.ChannelMeta{},
	}
	info.TieredBillingSnapshot.ExprHash = billingexpr.ExprHashString(info.TieredBillingSnapshot.ExprString)
	priceData := types.PriceData{
		GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1},
	}
	usage := &dto.Usage{
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens: 12,
		},
	}

	result, err := billingexpr.ComputeTieredQuotaWithRequest(
		info.TieredBillingSnapshot,
		billingexpr.TokenParams{P: 10},
		*info.BillingRequestInput,
	)
	require.NoError(t, err)
	other := buildTestLogOther(ctx, info, priceData, usage, &result)

	require.Equal(t, "tiered_expr", other["billing_mode"])
	require.Equal(t, "base", other["matched_tier"])
	require.Equal(t, []billingexpr.RequestRuleTrace{
		{Cond: `param("service_tier") == "fast"`, Multiplier: 2, Matched: true},
		{Cond: `has(header("x-priority"), "enabled")`, Multiplier: 3, Matched: false},
	}, other["request_rules"])
	require.NotEmpty(t, other["expr_b64"])
}

func TestResolveChannelTestUserIDUsesRequestUser(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("id", 2)

	userID, err := resolveChannelTestUserID(ctx)

	require.NoError(t, err)
	require.Equal(t, 2, userID)
}

func TestSelectChannelsForAutomaticTestPassiveRecoveryOnlyUsesAutoDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModePassiveRecovery)

	require.Len(t, selected, 1)
	require.Equal(t, 2, selected[0].Id)
}

func TestSelectChannelsForAutomaticTestScheduledSkipsManualDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeScheduledAll)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 2, selected[1].Id)
}

func TestSelectChannelsForAutomaticTestAutoBanOnlyUsesEligibleChannels(t *testing.T) {
	autoBanEnabled := 1
	autoBanDisabled := 0
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled, AutoBan: &autoBanEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled, AutoBan: &autoBanDisabled},
		{Id: 3, Status: common.ChannelStatusAutoDisabled, AutoBan: &autoBanEnabled},
		{Id: 4, Status: common.ChannelStatusManuallyDisabled, AutoBan: &autoBanEnabled},
		{Id: 5, Status: common.ChannelStatusEnabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeAutoBanOnly)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 3, selected[1].Id)
}

func TestTestAllChannelsRejectsExistingActiveTask(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}, &model.SystemTaskLock{}))

	existing, err := model.CreateSystemTask(model.SystemTaskTypeChannelTest, nil, nil)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/test", nil)

	TestAllChannels(ctx)

	require.Equal(t, http.StatusConflict, recorder.Code)
	require.Contains(t, recorder.Body.String(), existing.TaskID)
	require.Contains(t, recorder.Body.String(), "已有通道测试任务正在运行或等待中")
}

func TestNormalizeChannelTestEndpointUsesElevenLabsAudioRoutes(t *testing.T) {
	channel := &model.Channel{Type: constant.ChannelTypeElevenLabs}
	tests := []struct {
		model string
		want  constant.EndpointType
	}{
		{"eleven_v4", constant.EndpointTypeAudioTTS},
		{"scribe_v3", constant.EndpointTypeAudioSTT},
		{"eleven_english_sts_v2", constant.EndpointTypeAudioSpeechToSpeech},
		{"eleven_text_to_sound_v3", constant.EndpointTypeAudioSFX},
		{"music_v2_5", constant.EndpointTypeAudioMusic},
		{"elevenlabs-audio-isolation", constant.EndpointTypeAudioIsolation},
		{"elevenlabs-forced-alignment", constant.EndpointTypeAudioAlignment},
	}
	for _, test := range tests {
		t.Run(test.model, func(t *testing.T) {
			assert.Equal(t, string(test.want), normalizeChannelTestEndpoint(channel, test.model, ""))
		})
	}
	assert.Equal(t, "openai", normalizeChannelTestEndpoint(channel, "eleven_v4", "openai"))
}
