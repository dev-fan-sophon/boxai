package service

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestH3VerifiedVideoCapabilities(t *testing.T) {
	for _, tt := range []struct {
		name        string
		channelType int
		model       string
		available   bool
	}{
		{"native and PPIO use same type", constant.ChannelTypeMiniMax, "MiniMax-H3", true},
		{"no speculative Max", constant.ChannelTypeMiniMax, "MiniMax-H3-Max", false},
		{"no speculative Highspeed", constant.ChannelTypeMiniMax, "MiniMax-H3-Highspeed", false},
		{"exact case", constant.ChannelTypeMiniMax, "minimax-h3", false},
		{"no prefix matching", constant.ChannelTypeMiniMax, "MiniMax-H3-other", false},
		{"no cross transport exposure", constant.ChannelTypeSora, "MiniMax-H3", false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			profiles := profilesForChannel(&model.Channel{Type: tt.channelType}, tt.model)
			if !tt.available {
				assert.Empty(t, profiles)
				return
			}
			require.Len(t, profiles, 1)
			profile, ok := VideoProfileForSelectedChannel(tt.channelType, dto.ChannelSettings{}, tt.model, "text", "")
			require.True(t, ok)
			assert.Equal(t, []string{"768p"}, profile.Resolutions)
			assert.Equal(t, []string{"16:9"}, profile.AspectRatios)
			assert.Equal(t, dto.VideoDurationRange{Min: 4, Max: 4}, profile.DurationRange)
			assert.Equal(t, []int{4}, profile.Durations)
			assert.True(t, profile.DiscreteDurations)
			assert.Equal(t, dto.VideoDefaults{AspectRatio: "16:9", Resolution: "768p", Duration: 4}, profile.Defaults)
			assert.False(t, profile.SupportsAudioToggle)
			assert.False(t, profile.SupportsLastFrame)
			assert.Zero(t, profile.MaxReferenceImages)
			assert.Zero(t, profile.MaxReferenceVideos)
			assert.Zero(t, profile.MaxReferenceAudios)
			for _, mode := range []string{"frames", "references"} {
				_, ok = VideoProfileForSelectedChannel(tt.channelType, dto.ChannelSettings{}, tt.model, mode, "")
				assert.False(t, ok)
			}
			settings := dto.ChannelSettings{VideoCapabilities: map[string]map[string]dto.VideoModelCapabilities{tt.model: profiles}}
			require.NoError(t, settings.ValidateVideoCapabilities())
		})
	}
}

func TestPPIOKlingVerifiedVideoCapabilities(t *testing.T) {
	for _, tt := range []struct {
		name      string
		channel   int
		model     string
		baseURL   string
		available bool
	}{
		{"verified transport", constant.ChannelTypeKling, "kling-3.0", "https://api.ppio.com/v3/kling", true},
		{"trailing slash", constant.ChannelTypeKling, "kling-3.0", "https://api.ppio.com/v3/kling/", true},
		{"no other model", constant.ChannelTypeKling, "kling-v3", "https://api.ppio.com/v3/kling", false},
		{"no other transport", constant.ChannelTypeSora, "kling-3.0", "https://api.ppio.com/v3/kling", false},
		{"no legacy Kling transport", constant.ChannelTypeKling, "kling-3.0", "https://api.klingai.com", false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			profiles := profilesForChannel(&model.Channel{Type: tt.channel, BaseURL: &tt.baseURL}, tt.model)
			profile, ok := VideoProfileForSelectedChannel(tt.channel, dto.ChannelSettings{}, tt.model, "text", tt.baseURL)
			assert.Equal(t, tt.available, ok)
			if !tt.available {
				assert.Empty(t, profiles)
				return
			}
			require.Len(t, profiles, 1)
			assert.Equal(t, "generic", profile.Family)
			assert.Equal(t, []string{"720p"}, profile.Resolutions)
			assert.Equal(t, []string{"16:9"}, profile.AspectRatios)
			assert.Equal(t, []int{5}, profile.Durations)
			assert.True(t, profile.DiscreteDurations)
			assert.Equal(t, dto.VideoDurationRange{Min: 5, Max: 5}, profile.DurationRange)
			assert.Equal(t, dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 5}, profile.Defaults)
			assert.False(t, profile.SupportsAudioToggle)
			assert.False(t, profile.SupportsLastFrame)
			assert.Zero(t, profile.MaxReferenceImages)
			settings := dto.ChannelSettings{VideoCapabilities: map[string]map[string]dto.VideoModelCapabilities{tt.model: profiles}}
			require.NoError(t, settings.ValidateVideoCapabilities())
		})
	}
}

func TestWanVideoProfilesAndDurationIntersection(t *testing.T) {
	channel := &model.Channel{Type: constant.ChannelTypeSora}
	fixed := profilesForChannel(channel, "wan3.0-video-prime-720p")
	require.Len(t, fixed, 1)
	a := fixed["text"]
	assert.Equal(t, "wan", a.Family)
	assert.Equal(t, []string{"720p"}, a.Resolutions)
	assert.True(t, a.DiscreteDurations)
	assert.Equal(t, []int{15, 30}, a.Durations)
	assert.Zero(t, a.MaxReferenceImages)
	b := profilesForChannel(channel, "wan-3.0-video")["text"]
	b.DurationRange.Min, b.DurationRange.Max = 16, 30
	b.Durations = []int{20}
	for _, pair := range [][2]dto.VideoModelCapabilities{{a, b}, {b, a}} {
		got, ok := intersectVideoProfile(pair[0], pair[1])
		require.True(t, ok)
		assert.True(t, got.DiscreteDurations)
		assert.Equal(t, []int{30}, got.Durations)
		assert.Equal(t, 30, got.Defaults.Duration)
	}
	b.DurationRange.Max = 29
	_, ok := intersectVideoProfile(a, b)
	assert.False(t, ok)
	b = a
	b.Durations = []int{30}
	got, ok := intersectVideoProfile(a, b)
	require.True(t, ok)
	assert.Equal(t, []int{30}, got.Durations)
	assert.Equal(t, 30, got.Defaults.Duration)
	nsfw := profilesForChannel(channel, "wan3.0-video-nsfw")["text"]
	assert.Equal(t, []string{"480p", "720p", "1080p"}, nsfw.Resolutions)
	assert.Equal(t, []string{"16:9"}, nsfw.AspectRatios)
	assert.Equal(t, 2, nsfw.DurationRange.Min)
	assert.False(t, nsfw.DiscreteDurations)
}

func TestMappedVideoModelChainsAndCycles(t *testing.T) {
	mapped, err := mappedVideoModel(`{"public":"alias","alias":"seedance-2-5"}`, "public")
	require.NoError(t, err)
	assert.Equal(t, "seedance-2-5", mapped)
	_, err = mappedVideoModel(`{"a":"b","b":"a"}`, "a")
	require.Error(t, err)
}

func TestSeedanceModeProfiles(t *testing.T) {
	profiles := profilesForChannel(&model.Channel{Type: constant.ChannelTypeSora}, "seedance-2-5")
	require.Contains(t, profiles, "frames")
	assert.Equal(t, []string{"adaptive"}, profiles["frames"].AspectRatios)
	assert.Contains(t, profiles["references"].AspectRatios, "16:9")
	assert.Equal(t, 30, profiles["references"].MaxReferenceImages)
	assert.Equal(t, 30, profiles["text"].DurationRange.Max)

	mini := profilesForChannel(&model.Channel{Type: constant.ChannelTypeSora}, "seedance-2-0-mini")
	assert.Equal(t, []string{"720p"}, mini["text"].Resolutions, "BoxAI serves Seedance without 480p")
	assert.Equal(t, 15, mini["text"].DurationRange.Max)
}

func TestConfiguredVideoProfileOverridesNative(t *testing.T) {
	profile := dto.VideoModelCapabilities{Family: "generic", AspectRatios: []string{"1:1"}, ImageOnlyResolutions: []string{}}
	channel := &model.Channel{Type: constant.ChannelTypeXai}
	channel.SetSetting(dto.ChannelSettings{VideoCapabilities: map[string]map[string]dto.VideoModelCapabilities{"grok-imagine-video": {"text": profile}}})
	profiles := profilesForChannel(channel, "grok-imagine-video")
	assert.Equal(t, profile, profiles["text"])
	assert.NotContains(t, profiles, "frames")
}

func TestIntersectVideoProfileFailsClosedOnIncompatibleFamily(t *testing.T) {
	a := dto.VideoModelCapabilities{Family: "xai"}
	b := dto.VideoModelCapabilities{Family: "seedance-2"}
	_, ok := intersectVideoProfile(a, b)
	assert.False(t, ok)
}

func TestXaiVideoProfilesFollowModelVersion(t *testing.T) {
	channel := &model.Channel{Type: constant.ChannelTypeXai}
	allRatios := []string{"16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"}

	legacy := profilesForChannel(channel, "grok-imagine-video")
	require.Contains(t, legacy, "text")
	assert.NotContains(t, legacy, "references")
	assert.Equal(t, []string{"480p", "720p"}, legacy["frames"].Resolutions)
	assert.Equal(t, allRatios, legacy["text"].AspectRatios)
	assert.False(t, legacy["frames"].SupportsLastFrame)
	assert.False(t, legacy["text"].SupportsAudioToggle)

	current := profilesForChannel(channel, "grok-imagine-video-1.5")
	require.Contains(t, current, "references")
	for _, mode := range []string{"text", "frames"} {
		assert.Equal(t, []string{"480p", "720p", "1080p"}, current[mode].Resolutions, mode)
		assert.Equal(t, allRatios, current[mode].AspectRatios, mode)
		assert.True(t, current[mode].SupportsAudioToggle, mode)
		assert.False(t, current[mode].RequiresImage, mode)
	}
	assert.True(t, current["frames"].SupportsLastFrame)
	references := current["references"]
	assert.Equal(t, 7, references.MaxReferenceImages)
	assert.Equal(t, []string{"480p", "720p"}, references.Resolutions, "reference-to-video is capped at 720p")
	assert.Zero(t, references.MaxReferenceVideos)
	assert.Zero(t, references.MaxReferenceAudios)
	assert.False(t, references.SupportsSeed)

	settings := dto.ChannelSettings{VideoCapabilities: map[string]map[string]dto.VideoModelCapabilities{"grok-imagine-video-1.5": current}}
	require.NoError(t, settings.ValidateVideoCapabilities(), "built-in xAI profiles must pass admin validation")
}

func TestSeedanceReferenceMediaProfiles(t *testing.T) {
	tests := []struct {
		model                       string
		images, videos, audios, max int
		audioNeedsVisual            bool
		resolutions                 []string
	}{
		{"seedance-2-0", 9, 3, 3, 15, true, []string{"720p", "1080p"}},
		{"seedance-2-0-fast", 9, 3, 3, 15, true, []string{"720p"}},
		{"seedance-2-0-mini", 9, 3, 3, 15, true, []string{"720p"}},
		{"dreamina-seedance-2-5", 30, 10, 10, 30, false, []string{"720p", "1080p"}},
	}
	for _, tt := range tests {
		t.Run(tt.model, func(t *testing.T) {
			for _, channelType := range []int{constant.ChannelTypeSora, constant.ChannelTypeDoubaoVideo} {
				profiles := profilesForChannel(&model.Channel{Type: channelType}, tt.model)
				references := profiles["references"]
				assert.Equal(t, tt.images, references.MaxReferenceImages)
				assert.Equal(t, tt.videos, references.MaxReferenceVideos)
				assert.Equal(t, tt.audios, references.MaxReferenceAudios)
				assert.Equal(t, tt.audioNeedsVisual, references.AudioReferenceRequiresVisual)
				for _, mode := range []string{"text", "frames"} {
					assert.Zero(t, profiles[mode].MaxReferenceVideos, mode)
					assert.Zero(t, profiles[mode].MaxReferenceAudios, mode)
				}
				for _, mode := range []string{"text", "frames", "references"} {
					p := profiles[mode]
					assert.Equal(t, dto.VideoDurationRange{Min: 4, Max: tt.max}, p.DurationRange, mode)
					assert.Equal(t, tt.resolutions, p.Resolutions, mode)
					assert.True(t, p.SupportsSeed && p.SupportsWatermark, mode)
					assert.False(t, p.ReturnsLastFrame, "relays may reject return_last_frame; channels opt in")
				}
				settings := dto.ChannelSettings{VideoCapabilities: map[string]map[string]dto.VideoModelCapabilities{tt.model: profiles}}
				require.NoError(t, settings.ValidateVideoCapabilities())
			}
		})
	}
}

func TestIntersectVideoProfileKeepsStricterReferenceMediaLimits(t *testing.T) {
	a := seedanceVideoProfiles("seedance-2-5")["references"]
	b := seedanceVideoProfiles("seedance-2-0")["references"]
	b.Family = a.Family
	b.SupportsSeed = false
	a.ReturnsLastFrame, b.ReturnsLastFrame = true, true
	merged, ok := intersectVideoProfile(a, b)
	require.True(t, ok)
	assert.Equal(t, 9, merged.MaxReferenceImages)
	assert.Equal(t, 3, merged.MaxReferenceVideos)
	assert.Equal(t, 3, merged.MaxReferenceAudios)
	assert.True(t, merged.AudioReferenceRequiresVisual)
	assert.False(t, merged.SupportsSeed)
	assert.True(t, merged.ReturnsLastFrame)
}

func TestResolveVideoCapabilitiesFromSQLiteRoutingCandidates(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = oldDB })
	mapping := `{"public-video":"doubao-seedance-2-5-260628"}`
	channels := []model.Channel{
		{Id: 1, Type: constant.ChannelTypeDoubaoVideo, Status: common.ChannelStatusEnabled, Key: "must-not-be-read", ModelMapping: &mapping},
		{Id: 2, Type: constant.ChannelTypeSora, Status: common.ChannelStatusEnabled, Key: "must-not-be-read", ModelMapping: &mapping},
		{Id: 3, Type: constant.ChannelTypeDoubaoVideo, Status: common.ChannelStatusManuallyDisabled, Key: "disabled", ModelMapping: &mapping},
	}
	require.NoError(t, db.Create(&channels).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "a", Model: "public-video", ChannelId: 1, Enabled: true},
		{Group: "b", Model: "public-video", ChannelId: 1, Enabled: true}, // same source through two groups
		{Group: "a", Model: "public-video", ChannelId: 2, Enabled: true},
		{Group: "a", Model: "public-video", ChannelId: 3, Enabled: true},
	}).Error)

	routeAbilityModels(t, db)

	profiles, err := ResolveVideoCapabilities([]string{"b", "a"}, "public-video")
	require.NoError(t, err)
	require.Contains(t, profiles, "frames")
	assert.Equal(t, []string{"adaptive"}, profiles["frames"].AspectRatios)
	assert.NotNil(t, profiles["frames"].ImageOnlyResolutions)

	unknown := "unknown-upstream-version"
	require.NoError(t, db.Create(&model.Channel{Id: 4, Type: constant.ChannelTypeDoubaoVideo, Status: common.ChannelStatusEnabled, Key: "unknown", Models: "unknown-upstream-version", ModelMapping: &unknown}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "a", Model: "unknown-upstream-version", ChannelId: 4, Enabled: true}).Error)
	saveSingleModelRoute(t, "unknown-upstream-version", []int{4})
	empty, err := ResolveVideoCapabilities([]string{"a"}, "unknown-upstream-version")
	require.NoError(t, err)
	assert.Empty(t, empty)
}

func TestIntersectVideoProfileUnionsRestrictionsAndFiltersDurations(t *testing.T) {
	a := dto.VideoModelCapabilities{Family: "same", AspectRatios: []string{"16:9"}, Resolutions: []string{"720p", "1080p"}, ImageOnlyResolutions: []string{"1080p"}, Durations: []int{3, 5, 10}, DurationRange: dto.VideoDurationRange{Min: 1, Max: 10}, Defaults: dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 5}}
	b := a
	b.ImageOnlyResolutions = []string{"720p"}
	b.DurationRange = dto.VideoDurationRange{Min: 4, Max: 8}
	merged, ok := intersectVideoProfile(a, b)
	require.True(t, ok)
	assert.ElementsMatch(t, []string{"720p", "1080p"}, merged.ImageOnlyResolutions)
	assert.Equal(t, []int{5}, merged.Durations)
}

func TestExtensibleVideoCapabilitiesAndVerifiedGuards(t *testing.T) {
	sora, ok := VideoProfileForSelectedChannel(constant.ChannelTypeSora, dto.ChannelSettings{}, "sora-2-pro", "text", "")
	require.True(t, ok)
	assert.Equal(t, "sora", sora.Family)
	assert.Equal(t, []string{"720p", "1080p"}, sora.Resolutions)
	assert.Equal(t, []int{4, 8, 12}, sora.Durations)

	veo, ok := VideoProfileForSelectedChannel(constant.ChannelTypeGemini, dto.ChannelSettings{}, "veo-3.0-generate-001", "text", "")
	require.True(t, ok)
	assert.Equal(t, "veo", veo.Family)
	assert.True(t, veo.SupportsAudioToggle)
	assert.True(t, veo.SupportsNegativePrompt)
	assert.True(t, veo.SupportsSeed)

	kling, ok := VideoProfileForSelectedChannel(constant.ChannelTypeKling, dto.ChannelSettings{}, "kling-v2-master", "frames", "https://api.klingai.com")
	require.True(t, ok)
	assert.Equal(t, "kling", kling.Family)
	assert.True(t, kling.SupportsNegativePrompt)
	assert.True(t, kling.SupportsCameraControl)
	assert.True(t, kling.SupportsLastFrame)

	_, ppioKlingV3 := VideoProfileForSelectedChannel(constant.ChannelTypeKling, dto.ChannelSettings{}, "kling-v3", "text", "https://api.ppio.com/v3/kling")
	assert.False(t, ppioKlingV3, "PPIO kling transport should stay limited to kling-3.0")

	hailuo, ok := VideoProfileForSelectedChannel(constant.ChannelTypeMiniMax, dto.ChannelSettings{}, "MiniMax-Hailuo-02", "frames", "")
	require.True(t, ok)
	assert.Equal(t, "hailuo", hailuo.Family)
	assert.Equal(t, []string{"768p", "1080p"}, hailuo.Resolutions)
	assert.True(t, hailuo.SupportsLastFrame)

	h3, ok := VideoProfileForSelectedChannel(constant.ChannelTypeMiniMax, dto.ChannelSettings{}, "MiniMax-H3", "text", "")
	require.True(t, ok)
	assert.Equal(t, "generic", h3.Family)
	assert.False(t, h3.SupportsAudioToggle)

	vidu, ok := VideoProfileForSelectedChannel(constant.ChannelTypeVidu, dto.ChannelSettings{}, "viduq2", "references", "")
	require.True(t, ok)
	assert.Equal(t, "vidu", vidu.Family)
	assert.True(t, vidu.SupportsSeed)
	assert.Equal(t, 7, vidu.MaxReferenceImages)

	wan26, ok := VideoProfileForSelectedChannel(constant.ChannelTypeAli, dto.ChannelSettings{}, "wan2.6-t2v", "text", "")
	require.True(t, ok)
	assert.Equal(t, "wan", wan26.Family)
	assert.True(t, wan26.SupportsAudioToggle)
	assert.True(t, wan26.SupportsNegativePrompt)
	assert.True(t, wan26.SupportsSeed)

	wan25, ok := VideoProfileForSelectedChannel(constant.ChannelTypeAli, dto.ChannelSettings{}, "wan2.5-t2v", "text", "")
	require.True(t, ok)
	assert.False(t, wan25.SupportsAudioToggle)
}
