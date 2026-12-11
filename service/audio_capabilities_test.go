package service

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDefaultAudioCapabilities(t *testing.T) {
	tests := []struct {
		name             string
		model            string
		channelType      int
		wantFamily       string
		wantTool         string
		wantBillingUnit  string
		wantMaxChars     int
		wantNativeEleven bool
		wantDialogue     bool
		wantTimestamps   bool
		wantCompPlan     bool
		wantInstructions bool
		wantEmotion      bool
		wantVoiceCount   int
	}{
		{
			name:             "eleven_v4",
			model:            "eleven_v4",
			channelType:      constant.ChannelTypeElevenLabs,
			wantFamily:       "elevenlabs",
			wantTool:         "speech",
			wantBillingUnit:  "characters",
			wantMaxChars:     100000,
			wantNativeEleven: true,
			wantDialogue:     true,
			wantTimestamps:   true,
		},
		{
			name:             "eleven_v3",
			model:            "eleven_v3",
			channelType:      constant.ChannelTypeElevenLabs,
			wantFamily:       "elevenlabs",
			wantTool:         "speech",
			wantBillingUnit:  "characters",
			wantMaxChars:     5000,
			wantNativeEleven: true,
			wantDialogue:     true,
			wantTimestamps:   true,
		},
		{
			name:             "eleven_text_to_sound_v3",
			model:            "eleven_text_to_sound_v3",
			channelType:      constant.ChannelTypeElevenLabs,
			wantFamily:       "elevenlabs",
			wantTool:         "sfx",
			wantBillingUnit:  "characters",
			wantMaxChars:     5000,
			wantNativeEleven: true,
		},
		{
			name:             "music_v2_5",
			model:            "music_v2_5",
			channelType:      constant.ChannelTypeElevenLabs,
			wantFamily:       "elevenlabs",
			wantTool:         "music",
			wantBillingUnit:  "music_seconds",
			wantNativeEleven: true,
			wantCompPlan:     true,
		},
		{
			name:             "scribe_v3",
			model:            "scribe_v3",
			channelType:      constant.ChannelTypeElevenLabs,
			wantFamily:       "elevenlabs",
			wantTool:         "transcribe",
			wantBillingUnit:  "audio_seconds",
			wantNativeEleven: true,
		},
		{
			name:             "eleven_multilingual_sts_v2",
			model:            "eleven_multilingual_sts_v2",
			channelType:      constant.ChannelTypeElevenLabs,
			wantFamily:       "elevenlabs",
			wantTool:         "voice-changer",
			wantBillingUnit:  "audio_seconds",
			wantNativeEleven: true,
		},
		{
			name:             "elevenlabs-audio-isolation",
			model:            "elevenlabs-audio-isolation",
			channelType:      constant.ChannelTypeElevenLabs,
			wantFamily:       "elevenlabs",
			wantTool:         "isolate",
			wantBillingUnit:  "audio_seconds",
			wantNativeEleven: true,
		},
		{
			name:             "elevenlabs-forced-alignment",
			model:            "elevenlabs-forced-alignment",
			channelType:      constant.ChannelTypeElevenLabs,
			wantFamily:       "elevenlabs",
			wantTool:         "align",
			wantBillingUnit:  "audio_seconds",
			wantNativeEleven: true,
		},
		{
			name:            "minimax speech-2.8-turbo",
			model:           "speech-2.8-turbo",
			channelType:     constant.ChannelTypeMiniMax,
			wantFamily:      "minimax",
			wantTool:        "speech",
			wantBillingUnit: "characters",
			wantMaxChars:    10000,
			wantEmotion:     true,
			wantVoiceCount:  13,
		},
		{
			name:             "openai gpt-4o-mini-tts",
			model:            "gpt-4o-mini-tts",
			channelType:      constant.ChannelTypeOpenAI,
			wantFamily:       "openai",
			wantTool:         "speech",
			wantBillingUnit:  "characters",
			wantMaxChars:     4096,
			wantInstructions: true,
			wantVoiceCount:   13,
		},
		{
			name:            "openai whisper-1",
			model:           "whisper-1",
			channelType:     constant.ChannelTypeOpenAI,
			wantFamily:      "openai",
			wantTool:        "transcribe",
			wantBillingUnit: "audio_seconds",
		},
		{
			name:            "gemini tts",
			model:           "gemini-2.5-flash-tts",
			channelType:     constant.ChannelTypeGemini,
			wantFamily:      "gemini",
			wantTool:        "speech",
			wantBillingUnit: "characters",
			wantMaxChars:    8192,
			wantVoiceCount:  13,
		},
		{
			name:            "volcengine tts",
			model:           "seed-tts-1.0",
			channelType:     constant.ChannelTypeVolcEngine,
			wantFamily:      "volcengine",
			wantTool:        "speech",
			wantBillingUnit: "characters",
			wantMaxChars:    4096,
			wantVoiceCount:  6,
		},
		{
			name:            "generic fallback",
			model:           "custom-tts-model",
			channelType:     0,
			wantFamily:      "generic",
			wantTool:        "speech",
			wantBillingUnit: "characters",
			wantMaxChars:    4096,
			wantVoiceCount:  13,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			caps := DefaultAudioCapabilities(tt.model, tt.channelType)
			require.NotNil(t, caps)
			assert.Equal(t, tt.wantFamily, caps.Family)
			assert.Equal(t, tt.wantTool, caps.Tool)
			assert.Equal(t, tt.wantBillingUnit, caps.BillingUnit)
			assert.Equal(t, tt.wantMaxChars, caps.MaxChars)
			assert.Equal(t, tt.wantNativeEleven, caps.NativeElevenLabs)
			assert.Equal(t, tt.wantDialogue, caps.SupportsDialogue)
			assert.Equal(t, tt.wantTimestamps, caps.SupportsTimestamps)
			assert.Equal(t, tt.wantCompPlan, caps.SupportsCompositionPlan)
			assert.Equal(t, tt.wantInstructions, caps.SupportsInstructions)
			assert.Equal(t, tt.wantEmotion, caps.SupportsEmotion)
			assert.Len(t, caps.Voices, tt.wantVoiceCount)
		})
	}

	mm := DefaultAudioCapabilities("speech-2.8-turbo", constant.ChannelTypeMiniMax)
	require.NotNil(t, mm)
	assert.True(t, mm.SupportsPitch)
	assert.True(t, mm.SupportsVolume)
	assert.True(t, mm.SupportsLanguageBoost)
	assert.Contains(t, mm.Languages, "Vietnamese")
	var hasVietnameseVoice bool
	for _, v := range mm.Voices {
		if v.Language == "vi" {
			hasVietnameseVoice = true
			break
		}
	}
	assert.True(t, hasVietnameseVoice, "MiniMax capabilities should advertise Vietnamese voices")
	assert.Nil(t, DefaultAudioCapabilities("   ", 0))
}

func TestResolveAudioCapabilitiesFromRoutingCandidates(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = oldDB })

	mmMapping := `{"vn-voice-alias":"speech-2.8-turbo"}`
	channels := []*model.Channel{
		{Id: 1, Type: constant.ChannelTypeElevenLabs, Status: common.ChannelStatusEnabled, Key: "k"},
		{Id: 2, Type: constant.ChannelTypeMiniMax, Status: common.ChannelStatusEnabled, Key: "k", ModelMapping: &mmMapping},
		{Id: 3, Type: constant.ChannelTypeElevenLabs, Status: common.ChannelStatusEnabled, Key: "k"},
	}
	v3Alias := `{"shared-eleven":"eleven_v3"}`
	v4Alias := `{"shared-eleven":"eleven_v4"}`
	channels[0].ModelMapping = &v4Alias
	channels[2].ModelMapping = &v3Alias
	require.NoError(t, db.Create(&channels).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: "eleven_v4", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "vn-voice-alias", ChannelId: 2, Enabled: true},
		{Group: "default", Model: "shared-eleven", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "shared-eleven", ChannelId: 3, Enabled: true},
	}).Error)

	routeAbilityModels(t, db)

	v4, err := ResolveAudioCapabilities([]string{"default"}, "eleven_v4")
	require.NoError(t, err)
	require.NotNil(t, v4)
	assert.Equal(t, "elevenlabs", v4.Family)
	assert.Equal(t, 100000, v4.MaxChars)

	mm, err := ResolveAudioCapabilities([]string{"default"}, "vn-voice-alias")
	require.NoError(t, err)
	require.NotNil(t, mm)
	assert.Equal(t, "minimax", mm.Family)
	assert.True(t, mm.SupportsEmotion)

	shared, err := ResolveAudioCapabilities([]string{"default"}, "shared-eleven")
	require.NoError(t, err)
	require.NotNil(t, shared)
	assert.Equal(t, 5000, shared.MaxChars, "intersection should take narrower MaxChars")
}
