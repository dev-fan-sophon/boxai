package model

import (
	_ "embed"
	"fmt"
	"sort"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type canonicalSharedModelMetadata struct {
	ModelName   string `json:"model_name"`
	VendorName  string `json:"vendor_name"`
	Description string `json:"description"`
	Tags        string `json:"tags"`
	Icon        string `json:"icon"`
}

//go:embed testdata/origin-shared-catalog.json
var canonicalSharedModelMetadataFixture []byte

func resetPricingEndpointTestTables(t *testing.T) {
	t.Helper()
	originalMemoryCacheEnabled := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = true
	require.NoError(t, DB.AutoMigrate(&Channel{}, &Ability{}, &Model{}, &Vendor{}))
	for _, table := range []string{"abilities", "channels", "models", "vendors"} {
		require.NoError(t, DB.Exec("DELETE FROM "+table).Error)
	}
	InitChannelCache()
	InvalidatePricingCache()
	t.Cleanup(func() {
		for _, table := range []string{"abilities", "channels", "models", "vendors"} {
			require.NoError(t, DB.Exec("DELETE FROM "+table).Error)
		}
		InitChannelCache()
		InvalidatePricingCache()
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
	})
}

func insertPricingEndpointChannel(t *testing.T, channelID int, channelType int, settings dto.ChannelOtherSettings) {
	t.Helper()
	channel := &Channel{
		Id:     channelID,
		Type:   channelType,
		Key:    fmt.Sprintf("key-%d", channelID),
		Status: common.ChannelStatusEnabled,
		Name:   fmt.Sprintf("channel-%d", channelID),
	}
	if settings.AdvancedCustom != nil {
		channel.SetOtherSettings(settings)
	}
	require.NoError(t, DB.Create(channel).Error)
}

func insertPricingEndpointAbility(t *testing.T, channelID int, modelName string) {
	t.Helper()
	require.NoError(t, DB.Create(&Ability{
		Group:     "default",
		Model:     modelName,
		ChannelId: channelID,
		Enabled:   true,
	}).Error)
}

func pricingEndpointAdvancedCustomConfig(routes ...dto.AdvancedCustomRoute) dto.ChannelOtherSettings {
	return dto.ChannelOtherSettings{
		AdvancedCustom: &dto.AdvancedCustomConfig{
			Routes: routes,
		},
	}
}

func pricingEndpointTypesByModel(t *testing.T) map[string][]constant.EndpointType {
	t.Helper()
	InitChannelCache()
	return pricingEndpointTypesFromPricing(GetPricing())
}

func pricingEndpointTypesFromPricing(pricings []Pricing) map[string][]constant.EndpointType {
	byModel := make(map[string][]constant.EndpointType)
	for _, pricing := range pricings {
		byModel[pricing.ModelName] = pricing.SupportedEndpointTypes
	}
	return byModel
}

func TestGetModelSupportEndpointTypesWarmsPricingCache(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 100, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 100, "cold-cache-model")
	InitChannelCache()

	assert.Contains(t, GetModelSupportEndpointTypes("cold-cache-model"), constant.EndpointTypeOpenAI)
}

func TestPricingAdvancedCustomUsesConfiguredEndpointTypes(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 101, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/chat/completions",
			UpstreamPath: "/v1/chat/completions",
		},
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	insertPricingEndpointAbility(t, 101, "gemini-2.5-flash")
	insertPricingEndpointAbility(t, 101, "gpt-4o")

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, byModel["gemini-2.5-flash"])
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
	}, byModel["gpt-4o"])
}

func TestPricingModelMetadataEndpointsMergeWithAdvancedCustomInference(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 103, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	insertPricingEndpointAbility(t, 103, "gemini-2.5-flash")
	require.NoError(t, DB.Create(&Model{
		ModelName: "gemini-2.5-flash",
		Endpoints: `{
			"openai": "/v1/chat/completions"
		}`,
		Status:   1,
		NameRule: NameRuleExact,
	}).Error)

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAI,
	}, byModel["gemini-2.5-flash"])
}

func TestPricingModelMetadataEndpointsCanProvideEndpointWithoutChannelInference(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 104, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	insertPricingEndpointAbility(t, 104, "metadata-only-model")
	require.NoError(t, DB.Create(&Model{
		ModelName: "metadata-only-model",
		Endpoints: `{
			"openai": "/v1/chat/completions"
		}`,
		Status:   1,
		NameRule: NameRuleExact,
	}).Error)

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, byModel["metadata-only-model"])
}

func TestPricingAdvancedCustomMissingConfigFallsBackToChannelType(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 102, constant.ChannelTypeAdvancedCustom, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 102, "gpt-4o")

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, byModel["gpt-4o"])
}

func TestPricingNativeChatChannelsPublishResponsesCapability(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 201, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointChannel(t, 202, constant.ChannelTypeGemini, dto.ChannelOtherSettings{})
	insertPricingEndpointChannel(t, 203, constant.ChannelTypeAnthropic, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 201, "gpt-4o")
	insertPricingEndpointAbility(t, 202, "gemini-2.5-flash")
	insertPricingEndpointAbility(t, 203, "claude-3-5-sonnet")

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, byModel["gpt-4o"])
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeGemini,
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, byModel["gemini-2.5-flash"])
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeAnthropic,
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, byModel["claude-3-5-sonnet"])
}

func TestPricingElevenLabsPublishesFineGrainedAudioCapabilities(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 262, constant.ChannelTypeElevenLabs, dto.ChannelOtherSettings{})
	want := map[string]constant.EndpointType{
		"eleven_v4":                   constant.EndpointTypeAudioTTS,
		"eleven_v4_turbo":             constant.EndpointTypeAudioTTS,
		"eleven_v3":                   constant.EndpointTypeAudioTTS,
		"eleven_v3_conversational":    constant.EndpointTypeAudioTTS,
		"eleven_multilingual_v2":      constant.EndpointTypeAudioTTS,
		"eleven_flash_v2_5":           constant.EndpointTypeAudioTTS,
		"eleven_turbo_v2_5":           constant.EndpointTypeAudioTTS,
		"eleven_turbo_v2":             constant.EndpointTypeAudioTTS,
		"eleven_flash_v2":             constant.EndpointTypeAudioTTS,
		"scribe_v3":                   constant.EndpointTypeAudioSTT,
		"scribe_v2":                   constant.EndpointTypeAudioSTT,
		"scribe_v2_medical":           constant.EndpointTypeAudioSTT,
		"eleven_multilingual_sts_v2":  constant.EndpointTypeAudioSpeechToSpeech,
		"eleven_english_sts_v2":       constant.EndpointTypeAudioSpeechToSpeech,
		"eleven_text_to_sound_v3":     constant.EndpointTypeAudioSFX,
		"eleven_text_to_sound_v2":     constant.EndpointTypeAudioSFX,
		"music_v2_5":                  constant.EndpointTypeAudioMusic,
		"music_v2":                    constant.EndpointTypeAudioMusic,
		"elevenlabs-audio-isolation":  constant.EndpointTypeAudioIsolation,
		"elevenlabs-forced-alignment": constant.EndpointTypeAudioAlignment,
	}
	for modelName := range want {
		insertPricingEndpointAbility(t, 262, modelName)
	}
	byModel := pricingEndpointTypesByModel(t)
	for modelName, endpoint := range want {
		assert.Equal(t, []constant.EndpointType{endpoint}, byModel[modelName])
		assert.NotContains(t, byModel[modelName], constant.EndpointTypeOpenAI)
	}
	pricingByModel := make(map[string]Pricing)
	for _, pricing := range GetPricing() {
		pricingByModel[pricing.ModelName] = pricing
	}
	for modelName := range want {
		assert.Equal(t, "ElevenLabs.Avatar", pricingByModel[modelName].Icon)
		assert.NotEmpty(t, pricingByModel[modelName].Description)
	}
}

func TestPricingCanonicalCatalogMetadataAndVendorFacets(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 263, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})

	publicModels := []string{
		"MiniMax-H3", "ppio-kling-3.0", "doubao-seedream-5-0-flash-260915", "qwen-image-2.1-turbo", "speech-2.8-turbo",
		"MiniMax-M3", "claude-fable-5", "claude-haiku-4-5-20251001", "claude-opus-4-6",
		"claude-opus-4-7", "claude-opus-4-8", "claude-opus-5", "claude-sonnet-4-6", "claude-sonnet-5",
		"deepseek-v4-flash", "deepseek-v4-pro", "dreamina-seedance-2-5", "eleven_multilingual_sts_v2",
		"eleven_text_to_sound_v2", "eleven_v3", "elevenlabs-audio-isolation", "elevenlabs-forced-alignment",
		"gemini-3-pro-image", "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-3.1-pro-preview",
		"gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.7-flash-high", "glm-5.2", "glm-5.2-fast",
		"glm-5.3", "glm-5.3-flash", "gpt-5.3-codex-spark", "gpt-5.4", "gpt-5.4-mini", "gpt-5.5",
		"gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-image-2", "gpt-oss-120b", "grok-4.5",
		"grok-4.6", "grok-imagine-image-2.0", "grok-imagine-video-1.5", "inkling", "kimi-k2.6",
		"kimi-k2.7-code", "kimi-k3", "kimi-k3-fast", "music_v2", "qwen3.8-max", "scribe_v2",
		"seedance-2-0", "seedance-2-0-fast", "seedance-2-0-mini", "text-embedding-3-large", "text-embedding-3-small",
	}
	for _, modelName := range publicModels {
		insertPricingEndpointAbility(t, 263, modelName)
	}
	for _, vendorName := range []string{"智谱", "Zhipu AI Coding Plan", "Moonshot", "unused vendor"} {
		require.NoError(t, DB.Create(&Vendor{Name: vendorName, Status: 1}).Error)
	}

	pricing := GetPricing()
	require.Len(t, pricing, len(publicModels))
	vendorNames := make(map[int]string)
	for _, vendor := range GetVendors() {
		vendorNames[vendor.ID] = vendor.Name
	}
	for _, item := range pricing {
		assert.NotEmpty(t, item.Description, item.ModelName)
		assert.NotEmpty(t, item.Tags, item.ModelName)
		assert.NotEmpty(t, item.Icon, item.ModelName)
		assert.NotEmpty(t, item.InputModalities, item.ModelName)
		assert.NotEmpty(t, item.OutputModalities, item.ModelName)
		assert.NotEmpty(t, item.Capabilities, item.ModelName)
		assert.NotEmpty(t, vendorNames[item.VendorID], item.ModelName)
	}

	modelVendors := make(map[string]string, len(pricing))
	for _, item := range pricing {
		modelVendors[item.ModelName] = vendorNames[item.VendorID]
	}
	assert.Equal(t, "Thinking Machines Lab", modelVendors["inkling"])
	assert.Equal(t, "Zhipu AI", modelVendors["glm-5.2"])
	assert.Equal(t, "Zhipu AI", modelVendors["glm-5.3-flash"])
	assert.Equal(t, "Moonshot AI", modelVendors["kimi-k2.6"])
	assert.Equal(t, "Moonshot AI", modelVendors["kimi-k3-fast"])
	assert.Equal(t, "OpenAI", modelVendors["text-embedding-3-large"])

	gotVendors := make([]string, 0, len(vendorNames))
	for _, name := range vendorNames {
		gotVendors = append(gotVendors, name)
	}
	sort.Strings(gotVendors)
	assert.NotContains(t, gotVendors, "智谱")
	assert.NotContains(t, gotVendors, "Zhipu AI Coding Plan")
	assert.NotContains(t, gotVendors, "Moonshot")
	assert.NotContains(t, gotVendors, "unused vendor")
}

func TestPricingMatchesCanonicalSharedModelMetadataFixture(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 265, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})

	var fixture []canonicalSharedModelMetadata
	require.NoError(t, common.Unmarshal(canonicalSharedModelMetadataFixture, &fixture))
	require.Len(t, fixture, 54)

	staleVendor := &Vendor{Name: "stale vendor", Description: "old", Icon: "old", Status: 1}
	require.NoError(t, DB.Create(staleVendor).Error)
	for _, expected := range fixture {
		insertPricingEndpointAbility(t, 265, expected.ModelName)
		require.NoError(t, DB.Create(&Model{
			ModelName:   expected.ModelName,
			Description: "stale description",
			Tags:        "stale tags",
			Icon:        "stale icon",
			VendorID:    staleVendor.Id,
			Status:      1,
			NameRule:    NameRuleExact,
		}).Error)
	}

	pricing := GetPricing()
	require.Len(t, pricing, len(fixture))
	vendorNames := make(map[int]string)
	for _, vendor := range GetVendors() {
		vendorNames[vendor.ID] = vendor.Name
	}
	pricingByModel := make(map[string]Pricing, len(pricing))
	for _, item := range pricing {
		pricingByModel[item.ModelName] = item
	}

	for _, expected := range fixture {
		actual, ok := pricingByModel[expected.ModelName]
		require.True(t, ok, expected.ModelName)
		assert.Equal(t, expected.VendorName, vendorNames[actual.VendorID], expected.ModelName)
		assert.Equal(t, expected.Description, actual.Description, expected.ModelName)
		assert.Equal(t, expected.Tags, actual.Tags, expected.ModelName)
		assert.Equal(t, expected.Icon, actual.Icon, expected.ModelName)
	}
	assert.Equal(t, "Thinking Machines Lab", vendorNames[pricingByModel["inkling"].VendorID])
	assert.Equal(t, "ThinkingMachines", pricingByModel["inkling"].Icon)

	publicVendorNames := make([]string, 0, len(vendorNames))
	for _, vendor := range GetVendors() {
		publicVendorNames = append(publicVendorNames, vendor.Name)
	}
	assert.NotContains(t, publicVendorNames, staleVendor.Name)
}

func TestDefaultVendorInferenceDoesNotMatchInsideModelNames(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 264, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 264, "inkling-next")
	insertPricingEndpointAbility(t, 264, "kling-video-next")

	pricing := GetPricing()
	vendorNames := make(map[int]string)
	for _, vendor := range GetVendors() {
		vendorNames[vendor.ID] = vendor.Name
	}
	modelVendors := make(map[string]string)
	for _, item := range pricing {
		modelVendors[item.ModelName] = vendorNames[item.VendorID]
	}
	assert.NotEqual(t, "快手", modelVendors["inkling-next"])
	assert.Equal(t, "快手", modelVendors["kling-video-next"])
}

func TestIntegrationProfileRegistryContract(t *testing.T) {
	seen := make(map[string]struct{})
	profiles := GetIntegrationProfiles()
	require.GreaterOrEqual(t, len(profiles), 12)
	var videoProfile *IntegrationProfile
	for _, profile := range profiles {
		assert.NotEmpty(t, profile.ID)
		assert.NotEmpty(t, profile.GatewayPathTemplate)
		assert.NotEmpty(t, profile.DocsSlug)
		assert.NotEmpty(t, profile.SampleKind)
		assert.NotEmpty(t, profile.AuthScheme)
		_, duplicate := seen[profile.ID]
		assert.False(t, duplicate, profile.ID)
		seen[profile.ID] = struct{}{}
		if profile.ID == "openai.video.create" {
			profileCopy := profile
			videoProfile = &profileCopy
		}
	}
	require.NotNil(t, videoProfile)
	assert.Equal(t, "application/json", videoProfile.ContentType)
}

func TestEveryPublicEndpointCapabilityHasAnIntegrationProfile(t *testing.T) {
	profiles := make(map[string]IntegrationProfile)
	for _, profile := range GetIntegrationProfiles() {
		profiles[profile.ID] = profile
	}
	want := []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeAnthropic,
		constant.EndpointTypeGemini,
		constant.EndpointTypeGeminiEmbedding,
		constant.EndpointTypeEmbeddings,
		constant.EndpointTypeImageGeneration,
		constant.EndpointTypeOpenAIVideo,
		constant.EndpointTypeAudioTTS,
		constant.EndpointTypeAudioSTT,
		constant.EndpointTypeAudioSpeechToSpeech,
		constant.EndpointTypeAudioSFX,
		constant.EndpointTypeAudioMusic,
		constant.EndpointTypeAudioIsolation,
		constant.EndpointTypeAudioAlignment,
	}
	for _, endpointType := range want {
		profileID := endpointProfileIDs[endpointType]
		assert.NotEmpty(t, profileID, endpointType)
		profile, ok := profiles[profileID]
		if assert.True(t, ok, endpointType) {
			assert.Equal(t, string(endpointType), profile.EndpointType)
		}
	}
}

func TestNormalizeModelIntegrationsRejectsUnknownAndCanonicalizesAssignments(t *testing.T) {
	_, err := NormalizeModelIntegrations(`[{"profile_id":"unknown.operation","groups":["default"]}]`)
	assert.ErrorContains(t, err, "unknown integration profile_id")
	_, err = NormalizeModelIntegrations(`[{"profile_id":"openai.responses","groups":[]}]`)
	assert.ErrorContains(t, err, "at least one group")

	normalized, err := NormalizeModelIntegrations(`[
		{"profile_id":"openai.responses","groups":["premium","default","premium"]},
		{"profile_id":"openai.responses","groups":["default"]}
	]`)
	require.NoError(t, err)
	assert.JSONEq(t, `[{"profile_id":"openai.responses","groups":["default","premium"],"verified":true,"source":"explicit"}]`, normalized)
}

func TestPricingIntegrationsPreserveGroupsAndExplicitAssignmentsTakePrecedence(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 210, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointChannel(t, 211, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(dto.AdvancedCustomRoute{
		IncomingPath: "/v1beta/models/{model}:generateContent", UpstreamPath: "/v1beta/models/{model}:generateContent",
	}))
	require.NoError(t, DB.Create(&Ability{Group: "default", Model: "grouped-model", ChannelId: 210, Enabled: true}).Error)
	require.NoError(t, DB.Create(&Ability{Group: "premium", Model: "grouped-model", ChannelId: 211, Enabled: true}).Error)
	InitChannelCache()

	var pricing Pricing
	for _, item := range GetPricing() {
		if item.ModelName == "grouped-model" {
			pricing = item
		}
	}
	assert.Contains(t, pricing.Integrations, ModelIntegration{ProfileID: "openai.chat_completions", Groups: []string{"default"}, Source: "inferred"})
	assert.Contains(t, pricing.Integrations, ModelIntegration{ProfileID: "gemini.generate_content", Groups: []string{"premium"}, Source: "inferred"})

	stored, err := NormalizeModelIntegrations(`[{"profile_id":"openai.responses","groups":["default","stale"]}]`)
	require.NoError(t, err)
	require.NoError(t, DB.Create(&Model{ModelName: "grouped-model", Integrations: stored, Status: 1, NameRule: NameRuleExact}).Error)
	InvalidatePricingCache()
	for _, item := range GetPricing() {
		if item.ModelName == "grouped-model" {
			pricing = item
		}
	}
	assert.Equal(t, []ModelIntegration{{ProfileID: "openai.responses", Groups: []string{"default"}, Verified: true, Source: "explicit"}}, pricing.Integrations)
}

func TestPricingExplicitIntegrationSupportsGlobalModelGroup(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 212, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	require.NoError(t, DB.Create(&Ability{Group: "all", Model: "global-model", ChannelId: 212, Enabled: true}).Error)

	stored, err := NormalizeModelIntegrations(`[{"profile_id":"openai.chat_completions","groups":["all"]}]`)
	require.NoError(t, err)
	require.NoError(t, DB.Create(&Model{ModelName: "global-model", Integrations: stored, Status: 1, NameRule: NameRuleExact}).Error)
	InvalidatePricingCache()

	for _, item := range GetPricing() {
		if item.ModelName == "global-model" {
			assert.Equal(t, []ModelIntegration{{ProfileID: "openai.chat_completions", Groups: []string{"all"}, Verified: true, Source: "explicit"}}, item.Integrations)
			return
		}
	}
	t.Fatal("global-model pricing not found")
}

func TestPricingParsesRichModelMetadata(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 220, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 220, "documented-model")
	officialDiscount := 88.88
	require.NoError(t, DB.Create(&Model{ModelName: "documented-model", Status: 1, NameRule: NameRuleExact,
		DisplayName: "Documented Model", OfficialDiscount: &officialDiscount, ContextLength: 128000, MaxInputTokens: 272000, MaxOutputTokens: 8192,
		InputModalities: `["text","image"]`, OutputModalities: `["text"]`, Capabilities: `["tools"]`,
		SupportedReasoning: true, ReasoningEfforts: `["low","high"]`,
		ReasoningOptions: `[{"type":"effort","values":["low","high"]}]`, UsageNotes: "Use for analysis.",
	}).Error)

	var pricing Pricing
	for _, item := range GetPricing() {
		if item.ModelName == "documented-model" {
			pricing = item
		}
	}
	assert.Equal(t, "Documented Model", pricing.DisplayName)
	assert.Zero(t, pricing.OfficialDiscount, "retired metadata cannot create a badge")
	assert.Equal(t, 128000, pricing.ContextLength)
	assert.Equal(t, 8192, pricing.MaxOutputTokens)
	assert.Equal(t, []string{"text", "image"}, pricing.InputModalities)
	assert.Equal(t, []string{"tools"}, pricing.Capabilities)
	assert.Equal(t, []string{"low", "high"}, pricing.ReasoningEfforts)
	assert.True(t, pricing.SupportedReasoning)
	assert.Equal(t, 272000, pricing.MaxInputTokens)
	require.Len(t, pricing.ReasoningOptions, 1)
	assert.Equal(t, "effort", pricing.ReasoningOptions[0].Type)
}

func TestPricingCenterPercentageOverridesLegacyBadge(t *testing.T) {
	resetPricingEndpointTestTables(t)
	setupModelPricingTest(t)
	insertPricingEndpointChannel(t, 222, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 222, "discount-model")
	require.NoError(t, DB.Create(&Model{ModelName: "discount-model", Status: 1, OfficialDiscount: floatPointer(55)}).Error)
	var revision int64
	for _, tc := range []struct {
		percent *float64
		want    float64
	}{
		{nil, 0}, // Historical metadata must not be a fallback.
		{floatPointer(20), 80},
		{nil, 80}, // A subsequent ordinary save must preserve the applied discount.
		{floatPointer(34.75), 65.25},
		{floatPointer(100), 0}, // Must not fall back to the stale 55% badge.
	} {
		next, err := ReplaceModelPricing(revision, []ModelPricingUpdate{{ModelName: "discount-model", Pricing: ModelPricing{
			Mode: "per-token", ModelRatio: floatPointer(0.06666), OfficialPricePercent: tc.percent,
		}}})
		require.NoError(t, err)
		revision = next
		prices := GetPricing()
		require.Len(t, prices, 1)
		assert.Equal(t, tc.want, prices[0].OfficialDiscount)
		assert.Equal(t, 0.06666, prices[0].ModelRatio)
		_, rows, err := GetModelPricingRows()
		require.NoError(t, err)
		require.Len(t, rows, 1)
		if revision == 1 {
			assert.Nil(t, rows[0].Pricing.OfficialPricePercent)
		} else {
			require.NotNil(t, rows[0].Pricing.OfficialPricePercent)
			assert.Equal(t, 100-tc.want, *rows[0].Pricing.OfficialPricePercent)
		}
	}
	_, err := ReplaceModelPricing(0, []ModelPricingUpdate{{ModelName: "discount-model", Pricing: ModelPricing{
		Mode: "per-token", ModelRatio: floatPointer(9), OfficialPricePercent: floatPointer(10),
	}}})
	require.Error(t, err)
	InvalidatePricingCache()
	prices := GetPricing()
	require.Len(t, prices, 1)
	assert.Zero(t, prices[0].OfficialDiscount)
	assert.Equal(t, 0.06666, prices[0].ModelRatio, "revision conflict must preserve both price and badge")
	// Pricing works without a separate model-metadata record, too.
	require.NoError(t, DB.Where("model_name = ?", "discount-model").Delete(&Model{}).Error)
	revision, err = ReplaceModelPricing(revision, []ModelPricingUpdate{{ModelName: "discount-model", Pricing: ModelPricing{
		Mode: "per-token", ModelRatio: floatPointer(0.06666), OfficialPricePercent: floatPointer(1),
	}}})
	require.NoError(t, err)
	prices = GetPricing()
	require.Len(t, prices, 1)
	assert.Equal(t, float64(99), prices[0].OfficialDiscount)
	revision, err = ReplaceModelPricing(revision, []ModelPricingUpdate{{ModelName: "discount-model", Pricing: ModelPricing{Mode: "per-request", ModelPrice: floatPointer(0.1), OfficialPricePercent: floatPointer(45)}}})
	require.NoError(t, err)
	prices = GetPricing()
	require.Len(t, prices, 1)
	assert.Equal(t, float64(55), prices[0].OfficialDiscount)
	_, rows, err := GetModelPricingRows()
	require.NoError(t, err)
	require.Len(t, rows, 1)
	require.NotNil(t, rows[0].Pricing.OfficialPricePercent)
	assert.Equal(t, float64(45), *rows[0].Pricing.OfficialPricePercent)
	_, err = ReplaceModelPricing(revision, []ModelPricingUpdate{{ModelName: "discount-model", Pricing: ModelPricing{Mode: "unset"}}})
	require.NoError(t, err)
	_, rows, err = GetModelPricingRows()
	require.NoError(t, err)
	assert.Nil(t, rows[0].Pricing.OfficialPricePercent)
}

func TestModelMetadataCannotEditRetiredDiscount(t *testing.T) {
	resetPricingEndpointTestTables(t)
	officialDiscount := 88.88
	stored := Model{ModelName: "discounted-model", OfficialDiscount: &officialDiscount, Status: 1}
	require.NoError(t, stored.Insert())

	require.NoError(t, (&Model{Id: stored.Id, ModelName: stored.ModelName, Status: 1}).Update())
	require.NoError(t, DB.First(&stored, stored.Id).Error)
	require.NotNil(t, stored.OfficialDiscount)
	assert.Equal(t, 88.88, *stored.OfficialDiscount)

	cleared := 0.0
	require.NoError(t, (&Model{Id: stored.Id, ModelName: stored.ModelName, OfficialDiscount: &cleared, Status: 1}).Update())
	require.NoError(t, DB.First(&stored, stored.Id).Error)
	require.NotNil(t, stored.OfficialDiscount)
	assert.Equal(t, 88.88, *stored.OfficialDiscount)
}

func TestInitChannelCacheInvalidatesPricingCache(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 301, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/chat/completions",
			UpstreamPath: "/v1/chat/completions",
		},
	))
	insertPricingEndpointAbility(t, 301, "gemini-3.5-flash")
	InitChannelCache()

	initial := pricingEndpointTypesByModel(t)
	require.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, initial["gemini-3.5-flash"])

	var channel Channel
	require.NoError(t, DB.First(&channel, "id = ?", 301).Error)
	channel.SetOtherSettings(pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/chat/completions",
			UpstreamPath: "/v1/chat/completions",
		},
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	require.NoError(t, DB.Model(&Channel{}).Where("id = ?", 301).Update("settings", channel.OtherSettings).Error)
	InitChannelCache()

	updated := pricingEndpointTypesByModel(t)
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, updated["gemini-3.5-flash"])
}

func TestInitChannelCacheInvalidatesStartupPricingBuiltBeforeChannelCache(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 302, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	insertPricingEndpointAbility(t, 302, "gemini-3.5-flash")

	staleByModel := pricingEndpointTypesFromPricing(GetPricing())
	require.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, staleByModel["gemini-3.5-flash"])

	InitChannelCache()

	rebuiltByModel := pricingEndpointTypesFromPricing(GetPricing())
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAIResponse}, rebuiltByModel["gemini-3.5-flash"])
}

func TestCacheUpdateChannelSyncsAdvancedCustomConfig(t *testing.T) {
	resetPricingEndpointTestTables(t)

	channel := &Channel{
		Id:     401,
		Type:   constant.ChannelTypeAdvancedCustom,
		Key:    "key-401",
		Status: common.ChannelStatusEnabled,
		Name:   "channel-401",
	}
	channel.SetOtherSettings(pricingEndpointAdvancedCustomConfig(dto.AdvancedCustomRoute{
		IncomingPath: "/v1/responses",
		UpstreamPath: "/v1beta/models/{model}:generateContent",
		Converter:    "openai_responses_to_gemini_generate_content",
	}))
	CacheUpdateChannel(channel)

	require.NotNil(t, channel2advancedCustomConfig[401])
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAIResponse}, channel2advancedCustomConfig[401].SupportedEndpointTypesForModel("gemini-3.5-flash"))

	channel.SetOtherSettings(pricingEndpointAdvancedCustomConfig(dto.AdvancedCustomRoute{
		IncomingPath: "/v1/chat/completions",
		UpstreamPath: "/v1/chat/completions",
	}))
	CacheUpdateChannel(channel)

	require.NotNil(t, channel2advancedCustomConfig[401])
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, channel2advancedCustomConfig[401].SupportedEndpointTypesForModel("gemini-3.5-flash"))

	channel.Type = constant.ChannelTypeOpenAI
	CacheUpdateChannel(channel)

	assert.Nil(t, channel2advancedCustomConfig[401])
}

// A model whose price comes from the compiled defaults (absent from the
// configured ModelPrice option) is published with the same per-call price that
// relay billing charges, not as a ratio-priced model.
func TestPricingPublishesCompiledDefaultPriceThatRuntimeCharges(t *testing.T) {
	resetPricingEndpointTestTables(t)
	savedPrices := ratio_setting.ModelPrice2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(savedPrices))
		InvalidatePricingCache()
	})
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{}`))
	insertPricingEndpointChannel(t, 9301, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 9301, "sora-2")
	InitChannelCache()
	InvalidatePricingCache()

	charged, ok := ratio_setting.GetModelPrice("sora-2", false)
	require.True(t, ok)
	assert.Equal(t, 0.3, charged)
	for _, pricing := range GetPricing() {
		if pricing.ModelName != "sora-2" {
			continue
		}
		assert.Equal(t, 1, pricing.QuotaType)
		assert.Equal(t, charged, pricing.ModelPrice)
		return
	}
	t.Fatal("sora-2 missing from pricing")
}
