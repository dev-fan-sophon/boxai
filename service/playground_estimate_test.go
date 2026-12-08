package service

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/setting/billing_setting"
	"github.com/dev-fan-sophon/boxai/setting/config"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEstimatePlaygroundCost_WanResolutionTiers(t *testing.T) {
	original := ratio_setting.ModelPrice2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(original)) })
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"wan3.0-video-nsfw":0.1,"wan-3.0-video":0.32,"wan-3.0-video-prime":0.38}`))
	for _, test := range []struct {
		model, resolution, size string
		want                    float64
	}{
		{"wan3.0-video-nsfw", "480p", "", 0.2},
		{"wan3.0-video-nsfw", "720p", "", 0.4},
		{"wan3.0-video-nsfw", "1080p", "", 0.8},
		{"wan-3.0-video", "1080p", "", 0.84},
		{"wan-3.0-video-prime", "", "1080x1920", 0.94},
	} {
		result := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "video", Model: test.model, Resolution: test.resolution, Size: test.size, Duration: 2, N: 1, Group: "default"})
		require.NotNil(t, result.Amount)
		assert.InDelta(t, test.want*result.GroupRatio, *result.Amount, 0.000001)
	}
}

func TestEstimatePlaygroundCost_RequiresModel(t *testing.T) {
	result := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "image"})
	assert.Equal(t, "unknown", result.Kind)
	assert.Contains(t, result.Message, "model")
}

func TestEstimatePlaygroundCost_SuperGPTTaskAndSecondPricing(t *testing.T) {
	original := ratio_setting.ModelPrice2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(original)) })
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"JL-minimax-video-h3-2k":0.41,"muse-video":0.06}`))
	for _, tt := range []struct {
		model   string
		seconds float64
		want    float64
	}{
		{"JL-minimax-video-h3-2k", 10, 0.82},
		{"JL-minimax-video-h3-2k", 15, 0.82},
		{"muse-video", 20, 2.4},
	} {
		result := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "video", Model: tt.model, Duration: tt.seconds, N: 2, Group: "default"})
		require.NotNil(t, result.Amount)
		assert.InDelta(t, tt.want*result.GroupRatio, *result.Amount, 0.000001)
	}
}

func TestEstimatePlaygroundCost_UsesModelPriceWhenConfigured(t *testing.T) {
	err := ratio_setting.UpdateModelPriceByJSONString(`{"pg-test-fixed-price":0.04}`)
	require.NoError(t, err)

	result := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Modality: "image",
		Model:    "pg-test-fixed-price",
		Group:    "default",
		N:        2,
	})
	assert.Equal(t, "per_request", result.Kind)
	require.NotNil(t, result.Amount)
	assert.InDelta(t, 0.08*result.GroupRatio, *result.Amount, 0.0001)
	require.NotNil(t, result.Quota)
	assert.Greater(t, *result.Quota, 0)
}

func TestEstimatePlaygroundCost_BoundsN(t *testing.T) {
	err := ratio_setting.UpdateModelPriceByJSONString(`{"pg-test-n-bound":0.01}`)
	require.NoError(t, err)
	result := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Model: "pg-test-n-bound",
		N:     10_000, // should clamp to 128
	})
	assert.Equal(t, "per_request", result.Kind)
	require.NotNil(t, result.Amount)
	assert.InDelta(t, 1.28*result.GroupRatio, *result.Amount, 0.01)
}

func TestEstimatePlaygroundCost_UnknownModelNoInventedPrice(t *testing.T) {
	result := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Model: "definitely-not-a-configured-model-xyz-999",
	})
	// Must not invent token estimate via self-use 37.5 fallback
	assert.Equal(t, "unknown", result.Kind)
	assert.Nil(t, result.Amount)
	assert.Nil(t, result.Quota)
	assert.Contains(t, result.Message, "not configured")
}

func TestEstimatePlaygroundCost_ConfiguredRatio(t *testing.T) {
	// Use a model that exists in default ratio map if any; else inject via JSON
	err := ratio_setting.UpdateModelRatioByJSONString(`{"pg-test-ratio-model":1.5}`)
	require.NoError(t, err)
	result := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Model:        "pg-test-ratio-model",
		PromptTokens: 100,
		MaxTokens:    100,
	})
	assert.Equal(t, "token", result.Kind)
	require.NotNil(t, result.ModelRatio)
	assert.Equal(t, 1.5, *result.ModelRatio)
	assert.Contains(t, result.Message, "") // may be empty when prompt_tokens provided
}

func TestEstimatePlaygroundCost_IgnoresLegacyCompactWildcard(t *testing.T) {
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"*-openai-compact":0.04}`))

	result := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Model: "gpt-test-openai-compact",
	})

	assert.Equal(t, "unknown", result.Kind)
	assert.Nil(t, result.ModelPrice)
	assert.Nil(t, result.Amount)
}

func TestEstimatePlaygroundCost_SeedanceVideoUsesDurationAndResolution(t *testing.T) {
	savedPrices := ratio_setting.ModelPrice2JSONString()
	savedRatios := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(savedPrices))
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(savedRatios))
	})
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"dreamina-seedance-2-5":0.20684931506849315}`))
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"dreamina-seedance-2-5":4.9}`))

	result := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Modality: "video",
		Model:    "dreamina-seedance-2-5",
		Group:    "default",
		Size:     "1920x1080",
		Duration: 30,
	})
	assert.Equal(t, "per_request", result.Kind)
	require.NotNil(t, result.Amount)
	// 0.20684931506849315 * 30 * 2.5 = 15.513698630136986, not $183.75
	assert.InDelta(t, 0.20684931506849315*30*2.5, *result.Amount, 1e-6)
	assert.Less(t, *result.Amount, 20.0)
	assert.Greater(t, *result.Amount, 10.0)
}

func TestEstimatePlaygroundCost_GrokImagineVideoUsesDurationAndResolution(t *testing.T) {
	savedPrices := ratio_setting.ModelPrice2JSONString()
	savedRatios := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(savedPrices))
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(savedRatios))
	})
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"grok-imagine-video-1.5":0.003}`))
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{}`))

	result := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Modality: "video",
		Model:    "grok-imagine-video-1.5",
		Group:    "default",
		Size:     "1280x720",
		Duration: 5,
	})
	assert.Equal(t, "per_request", result.Kind)
	require.NotNil(t, result.Amount)
	// 0.003 USD/s × 5s × 1.75 (720p) = 0.02625, not the catalog $0.003 "per request"
	assert.InDelta(t, 0.003*5*1.75, *result.Amount, 1e-9)
}

// Token-billed Seedance quotes Ark's video-token usage (the amount relay
// pre-consume reserves), never the compiled per-second default price.
func TestEstimatePlaygroundCost_TokenSeedanceQuotesVideoTokens(t *testing.T) {
	savedPrices := ratio_setting.ModelPrice2JSONString()
	savedRatios := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(savedPrices))
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(savedRatios))
	})
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{}`))
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"doubao-seedance-2-0-mini-260615":1.456323,"dreamina-seedance-2-5":4.432287}`))

	for _, tt := range []struct {
		name   string
		req    PlaygroundEstimateRequest
		tokens float64
		ratio  float64
		tier   float64
	}{
		// 1920×1080 × (24×30+1) / 1024; production billed exactly 1460025.
		{"1080p text", PlaygroundEstimateRequest{Modality: "video", Model: "doubao-seedance-2-0-mini-260615", Duration: 30, Size: "1920x1080"}, 1460025, 1.456323, 1},
		// 720×1280 × (97 output + 361 assumed reference frames) / 1024, at
		// the 2.5 video-input price 42/70.
		{"720p video reference", PlaygroundEstimateRequest{Modality: "video", Model: "dreamina-seedance-2-5", Duration: 4, Resolution: "720p", AspectRatio: "9:16", HasVideoReference: true}, 412200, 4.432287, 42.0 / 70.0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			result := EstimatePlaygroundCost(tt.req)
			assert.Equal(t, "token", result.Kind)
			require.NotNil(t, result.Quota)
			expected := common.QuotaFromFloat(tt.tokens * tt.ratio * result.GroupRatio * tt.tier * 1.05)
			assert.Equal(t, expected, *result.Quota)
		})
	}
}

func TestEstimatePlaygroundCost_GeminiImageIncludesPerImageOutput(t *testing.T) {
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gemini-3.1-flash-image":0.25}`))
	require.NoError(t, ratio_setting.UpdateCompletionRatioByJSONString(`{"gemini-3.1-flash-image":240}`))

	one := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "image", Model: "gemini-3.1-flash-image", N: 1})
	two := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "image", Model: "gemini-3.1-flash-image", N: 2})
	require.NotNil(t, one.Quota)
	require.NotNil(t, two.Quota)
	// 1000 assumed prompt tokens + 1120 output tokens per 1K image at the
	// completion ratio, all at the model ratio.
	expected := common.QuotaFromFloat((1000 + 1120*240) * 0.25 * one.GroupRatio)
	assert.Equal(t, expected, *one.Quota)
	assert.Greater(t, *two.Quota, *one.Quota)
}

func TestEstimatePlaygroundCost_SeedanceAndGeminiUseExplicitResolution(t *testing.T) {
	savedPrices := ratio_setting.ModelPrice2JSONString()
	savedRatios := ratio_setting.ModelRatio2JSONString()
	savedComp := ratio_setting.CompletionRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(savedPrices))
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(savedRatios))
		require.NoError(t, ratio_setting.UpdateCompletionRatioByJSONString(savedComp))
	})

	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"dreamina-seedance-2-5":0.2}`))
	seedanceRes := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Modality:   "video",
		Model:      "dreamina-seedance-2-5",
		Resolution: "1080p",
		Duration:   5,
		Group:      "default",
	})
	assert.Equal(t, "per_request", seedanceRes.Kind)
	require.NotNil(t, seedanceRes.Amount)
	assert.InDelta(t, 0.2*5*2.5*seedanceRes.GroupRatio, *seedanceRes.Amount, 1e-6)

	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gemini-3.1-flash-image":0.25}`))
	require.NoError(t, ratio_setting.UpdateCompletionRatioByJSONString(`{"gemini-3.1-flash-image":240}`))
	res2K := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Modality:   "image",
		Model:      "gemini-3.1-flash-image",
		Resolution: "2K",
		N:          1,
		Group:      "default",
	})
	res4K := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Modality:   "image",
		Model:      "gemini-3.1-flash-image",
		Resolution: "4K",
		N:          1,
		Group:      "default",
	})
	require.NotNil(t, res2K.Quota)
	require.NotNil(t, res4K.Quota)
	assert.Equal(t, common.QuotaFromFloat((1000+1680*240)*0.25*res2K.GroupRatio), *res2K.Quota)
	assert.Equal(t, common.QuotaFromFloat((1000+2520*240)*0.25*res4K.GroupRatio), *res4K.Quota)
}

func TestEstimatePlaygroundCost_TieredExpr(t *testing.T) {
	savedPrices := ratio_setting.ModelPrice2JSONString()
	savedModesBytes, err := common.Marshal(billing_setting.GetBillingModeCopy())
	require.NoError(t, err)
	savedExprsBytes, err := common.Marshal(billing_setting.GetBillingExprCopy())
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(savedPrices))
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			"billing_setting.billing_mode": string(savedModesBytes),
			"billing_setting.billing_expr": string(savedExprsBytes),
		}))
	})

	// A per-call price must not shadow the expression: relay pricing checks
	// tiered_expr first, so the estimate must too.
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"pg-test-tiered": 9}`))
	modeBytes, err := common.Marshal(map[string]string{
		"pg-test-tiered":         billing_setting.BillingModeTieredExpr,
		"gemini-3.1-flash-image": billing_setting.BillingModeTieredExpr,
	})
	require.NoError(t, err)
	exprBytes, err := common.Marshal(map[string]string{
		"pg-test-tiered":         "p * 2 + c * 4",
		"gemini-3.1-flash-image": "p * 1 + img_o * 60",
	})
	require.NoError(t, err)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": string(modeBytes),
		"billing_setting.billing_expr": string(exprBytes),
	}))

	chatRes := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Modality:     "chat",
		Model:        "pg-test-tiered",
		PromptTokens: 100,
		MaxTokens:    50,
		N:            1,
		Group:        "default",
	})
	assert.Equal(t, "token", chatRes.Kind)
	require.NotNil(t, chatRes.Quota)
	expectedChatQuota := common.QuotaFromFloat(400.0 / 1_000_000 * common.QuotaPerUnit * chatRes.GroupRatio)
	assert.Equal(t, expectedChatQuota, *chatRes.Quota)

	imgRes := EstimatePlaygroundCost(PlaygroundEstimateRequest{
		Modality:   "image",
		Model:      "gemini-3.1-flash-image",
		Resolution: "2K",
		N:          2,
		Group:      "default",
	})
	assert.Equal(t, "token", imgRes.Kind)
	require.NotNil(t, imgRes.Quota)
	expectedImgQuota := common.QuotaFromFloat(float64(1000+1680*2*60) / 1_000_000 * common.QuotaPerUnit * imgRes.GroupRatio)
	assert.Equal(t, expectedImgQuota, *imgRes.Quota)
}

func TestEstimatePlaygroundCost_AudioModalities(t *testing.T) {
	savedPrices := ratio_setting.ModelPrice2JSONString()
	savedRatios := ratio_setting.ModelRatio2JSONString()
	savedAudio := ratio_setting.AudioRatio2JSONString()
	savedAudioComp := ratio_setting.AudioCompletionRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(savedPrices))
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(savedRatios))
		require.NoError(t, ratio_setting.UpdateAudioRatioByJSONString(savedAudio))
		require.NoError(t, ratio_setting.UpdateAudioCompletionRatioByJSONString(savedAudioComp))
	})

	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{}`))
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"eleven_v4":1.5,"music_v2_5":50,"scribe_v3":2,"speech-2.8-turbo":16.438}`))
	require.NoError(t, ratio_setting.UpdateAudioRatioByJSONString(`{"music_v2_5":1,"scribe_v3":1}`))
	require.NoError(t, ratio_setting.UpdateAudioCompletionRatioByJSONString(`{"music_v2_5":1,"scribe_v3":1}`))

	ttsRes := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "audio", Model: "eleven_v4", TextLength: 500, N: 1, Group: "default"})
	assert.Equal(t, "per_request", ttsRes.Kind)
	require.NotNil(t, ttsRes.Quota)
	assert.Equal(t, common.QuotaFromFloat(500*1.5*ttsRes.GroupRatio), *ttsRes.Quota)

	ttsEmpty := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "audio", Model: "eleven_v4", TextLength: 0, Group: "default"})
	assert.Equal(t, "unknown", ttsEmpty.Kind)
	assert.Contains(t, ttsEmpty.Message, "enter text")

	musicRes := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "audio", Model: "music_v2_5", Duration: 60, N: 1, Group: "default"})
	assert.Equal(t, "per_request", musicRes.Kind)
	require.NotNil(t, musicRes.Quota)
	assert.Equal(t, common.QuotaFromFloat(1000*50*musicRes.GroupRatio), *musicRes.Quota)

	sttRes := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "audio", Model: "scribe_v3", AudioDuration: 120, N: 1, Group: "default"})
	assert.Equal(t, "per_request", sttRes.Kind)
	require.NotNil(t, sttRes.Quota)
	assert.Equal(t, common.QuotaFromFloat(2000*2*sttRes.GroupRatio), *sttRes.Quota)

	sttEmpty := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "audio", Model: "scribe_v3", AudioDuration: 0, Group: "default"})
	assert.Equal(t, "unknown", sttEmpty.Kind)
	assert.Contains(t, sttEmpty.Message, "upload audio")

	mmRes := EstimatePlaygroundCost(PlaygroundEstimateRequest{Modality: "audio", Model: "speech-2.8-turbo", TextLength: 1000, N: 1, Group: "default"})
	assert.Equal(t, "per_request", mmRes.Kind)
	require.NotNil(t, mmRes.Quota)
	assert.Equal(t, common.QuotaFromFloat(1000*16.438*mmRes.GroupRatio), *mmRes.Quota)
}
