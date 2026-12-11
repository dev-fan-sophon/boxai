package service

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/glebarez/sqlite"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestResolveImageCapabilitiesFromRoutingCandidates(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = oldDB })

	codex := &model.Channel{Id: 1, Type: constant.ChannelTypeCodexProxy, Status: common.ChannelStatusEnabled, Key: "k"}
	codex.SetSetting(dto.ChannelSettings{ImageGenerationViaResponsesModel: "gpt-5.6-luna"})
	native := &model.Channel{Id: 2, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Key: "k"}
	grokMapping := `{"grok-image":"grok-imagine-image-2.0","gemini-alias":"gemini-3-pro-image"}`
	grok := &model.Channel{Id: 3, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Key: "k", ModelMapping: &grokMapping}
	gemini := &model.Channel{Id: 4, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Key: "k"}
	fixedSize := &model.Channel{Id: 5, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Key: "k"}
	fixedSize.SetSetting(dto.ChannelSettings{ImageIgnoresSizeOptions: true})
	primary := &model.Channel{Id: 6, Type: constant.ChannelTypeGemini, Status: common.ChannelStatusEnabled, Key: "k", Priority: lo.ToPtr(int64(10))}
	require.NoError(t, db.Create([]*model.Channel{codex, native, grok, gemini, fixedSize, primary}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: "gpt-image-2", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "gpt-image-2", ChannelId: 2, Enabled: true},
		{Group: "default", Model: "grok-image", ChannelId: 3, Enabled: true},
		{Group: "default", Model: "gemini-3.1-flash-lite-image", ChannelId: 4, Enabled: true},
		{Group: "default", Model: "gemini-alias", ChannelId: 3, Enabled: true},
		{Group: "default", Model: "gemini-alias", ChannelId: 4, Enabled: true},
		{Group: "default", Model: "dall-e-3", ChannelId: 2, Enabled: true},
		{Group: "default", Model: "gemini-3-pro-image", ChannelId: 5, Enabled: true},
		{Group: "default", Model: "gemini-3.1-flash-image", ChannelId: 5, Enabled: true},
		{Group: "default", Model: "gemini-3.1-flash-image", ChannelId: 6, Enabled: true},
	}).Error)

	routeAbilityModels(t, db)

	gpt, err := ResolveImageCapabilities([]string{"default"}, "gpt-image-2")
	require.NoError(t, err)
	require.NotNil(t, gpt)
	assert.Equal(t, "gpt-image", gpt.Family)
	assert.Equal(t, 1, gpt.MaxN, "the Responses-backed channel returns one image per call")
	assert.Equal(t, 16, gpt.MaxReferenceImages)
	assert.True(t, gpt.SupportsMask)

	xai, err := ResolveImageCapabilities([]string{"default"}, "grok-image")
	require.NoError(t, err)
	require.NotNil(t, xai)
	assert.Equal(t, "xai", xai.Family)
	assert.Equal(t, 5, xai.MaxReferenceImages)
	assert.Equal(t, []string{"1k", "2k"}, xai.Resolutions)

	lite, err := ResolveImageCapabilities([]string{"default"}, "gemini-3.1-flash-lite-image")
	require.NoError(t, err)
	require.NotNil(t, lite)
	assert.Equal(t, 14, lite.MaxReferenceImages)
	assert.Equal(t, []string{"1K"}, lite.Resolutions)

	// A fixed-size upstream keeps references but offers no size controls.
	fixed, err := ResolveImageCapabilities([]string{"default"}, "gemini-3-pro-image")
	require.NoError(t, err)
	require.NotNil(t, fixed)
	assert.Equal(t, 14, fixed.MaxReferenceImages)
	assert.Empty(t, fixed.AspectRatios)
	assert.Empty(t, fixed.Resolutions)
	assert.Empty(t, fixed.Defaults.AspectRatio)

	// The highest priority channel defines the contract: a lower-priority
	// fixed-size fallback must not strip the primary's 4K.
	preferred, err := ResolveImageCapabilities([]string{"default"}, "gemini-3.1-flash-image")
	require.NoError(t, err)
	require.NotNil(t, preferred)
	assert.Equal(t, []string{"1K", "2K", "4K"}, preferred.Resolutions)
	assert.Contains(t, preferred.AspectRatios, "1:1")
	assert.Equal(t, "1K", preferred.Defaults.Resolution)

	// Channel 4 serves the alias unmapped (an unmodeled id), so the merged
	// contract fails closed.
	mixed, err := ResolveImageCapabilities([]string{"default"}, "gemini-alias")
	require.NoError(t, err)
	assert.Nil(t, mixed)

	unmodeled, err := ResolveImageCapabilities([]string{"default"}, "dall-e-3")
	require.NoError(t, err)
	assert.Nil(t, unmodeled)

	missing, err := ResolveImageCapabilities([]string{"default"}, "nobody-serves-this")
	require.NoError(t, err)
	assert.Nil(t, missing)
}

func TestIntersectImageProfileRejectsFamilyMismatchAndRepairsDefaults(t *testing.T) {
	_, ok := intersectImageProfile(dto.ImageModelCapabilities{Family: "xai", SizeMode: "aspect"}, dto.ImageModelCapabilities{Family: "gemini", SizeMode: "aspect"})
	assert.False(t, ok)

	a := dto.ImageModelCapabilities{Family: "gemini", SizeMode: "aspect", Modes: []string{"generate", "edit"}, Resolutions: []string{"1K", "2K", "4K"}, MaxN: 1, MaxReferenceImages: 14, Defaults: dto.ImageModelDefaults{Resolution: "2K"}}
	b := a
	b.Resolutions = []string{"1K"}
	b.MaxReferenceImages = 6
	merged, ok := intersectImageProfile(a, b)
	require.True(t, ok)
	assert.Equal(t, []string{"1K"}, merged.Resolutions)
	assert.Equal(t, "1K", merged.Defaults.Resolution)
	assert.Equal(t, 6, merged.MaxReferenceImages)
}

func TestResolveExtensibleImageCapabilitiesFallback(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = oldDB })

	ch := &model.Channel{Id: 1, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Key: "k"}
	require.NoError(t, db.Create(ch).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: "flux-pro", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "imagen-3.0-generate-002", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "image-01", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "doubao-seedream-5-5-261028", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "qwen-image-3.0-pro", ChannelId: 1, Enabled: true},
	}).Error)

	routeAbilityModels(t, db)

	assert.Nil(t, relaycommon.DefaultImageCapabilities("flux-pro"), "relay gateway validator should leave flux-pro unmodeled")

	flux, err := ResolveImageCapabilities([]string{"default"}, "flux-pro")
	require.NoError(t, err)
	require.NotNil(t, flux)
	assert.Equal(t, "flux", flux.Family)
	assert.Equal(t, 4, flux.MaxN)
	assert.True(t, flux.SupportsSeed)
	assert.Equal(t, 1, flux.MaxReferenceImages)

	imagen, err := ResolveImageCapabilities([]string{"default"}, "imagen-3.0-generate-002")
	require.NoError(t, err)
	require.NotNil(t, imagen)
	assert.Equal(t, "imagen", imagen.Family)
	assert.Equal(t, []string{"1K", "2K"}, imagen.Resolutions)
	assert.Equal(t, 4, imagen.MaxN)

	mm, err := ResolveImageCapabilities([]string{"default"}, "image-01")
	require.NoError(t, err)
	require.NotNil(t, mm)
	assert.Equal(t, "minimax", mm.Family)
	assert.Equal(t, 9, mm.MaxN)

	for _, unmodeled := range []string{"doubao-seedream-5-5-261028", "qwen-image-3.0-pro"} {
		res, err := ResolveImageCapabilities([]string{"default"}, unmodeled)
		require.NoError(t, err)
		assert.Nil(t, res)
	}
}
