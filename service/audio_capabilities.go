package service

import (
	"slices"
	"strings"

	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
)

var (
	elevenOutputFormats = []string{
		"mp3_44100_128",
		"mp3_44100_192",
		"mp3_44100_64",
		"mp3_22050_32",
		"opus_48000_128",
		"opus_48000_64",
		"wav_44100",
		"wav_22050",
	}

	openAIAudioVoices = []dto.AudioVoiceOption{
		{ID: "alloy", Name: "Alloy", Style: "neutral"},
		{ID: "ash", Name: "Ash", Style: "warm"},
		{ID: "ballad", Name: "Ballad", Style: "expressive"},
		{ID: "coral", Name: "Coral", Style: "bright"},
		{ID: "echo", Name: "Echo", Style: "deep"},
		{ID: "fable", Name: "Fable", Style: "storytelling"},
		{ID: "onyx", Name: "Onyx", Style: "authoritative"},
		{ID: "nova", Name: "Nova", Style: "energetic"},
		{ID: "sage", Name: "Sage", Style: "calm"},
		{ID: "shimmer", Name: "Shimmer", Style: "gentle"},
		{ID: "verse", Name: "Verse", Style: "versatile"},
		{ID: "marin", Name: "Marin", Style: "natural"},
		{ID: "cedar", Name: "Cedar", Style: "crisp"},
	}

	minimaxAudioVoices = []dto.AudioVoiceOption{
		{ID: "English_expressive_narrator", Name: "Expressive Narrator", Language: "en", Style: "expressive"},
		{ID: "English_CalmWoman", Name: "Calm Woman", Language: "en", Gender: "female", Style: "calm"},
		{ID: "English_Gentle-voiced_man", Name: "Gentle Man", Language: "en", Gender: "male", Style: "gentle"},
		{ID: "Vietnamese_kindhearted_girl", Name: "Vietnamese Kindhearted Girl", Language: "vi", Gender: "female", Style: "warm"},
		{ID: "Vietnamese_gentle_man", Name: "Vietnamese Gentle Man", Language: "vi", Gender: "male", Style: "gentle"},
		{ID: "female-shaonv", Name: "Youthful Female", Language: "zh", Gender: "female"},
		{ID: "male-qn-qingse", Name: "Fresh Male", Language: "zh", Gender: "male"},
		{ID: "female-yujie", Name: "Mature Female", Language: "zh", Gender: "female"},
		{ID: "male-qn-jingying", Name: "Executive Male", Language: "zh", Gender: "male"},
		{ID: "presenter_male", Name: "Male Presenter", Language: "zh", Gender: "male", Style: "broadcast"},
		{ID: "presenter_female", Name: "Female Presenter", Language: "zh", Gender: "female", Style: "broadcast"},
		{ID: "audiobook_male_1", Name: "Male Audiobooks", Language: "zh", Gender: "male", Style: "storytelling"},
		{ID: "audiobook_female_1", Name: "Female Audiobooks", Language: "zh", Gender: "female", Style: "storytelling"},
	}

	minimaxEmotions = []string{
		"neutral",
		"happy",
		"sad",
		"angry",
		"fearful",
		"disgusted",
		"surprised",
		"calm",
		"fluent",
		"whisper",
	}

	minimaxLanguages = []string{
		"auto",
		"Vietnamese",
		"English",
		"Chinese",
		"Japanese",
		"Korean",
		"French",
		"Russian",
		"Thai",
		"Indonesian",
		"Spanish",
		"German",
	}

	standardAudioLanguages = []string{
		"vi", "en", "zh", "ja", "ko", "th", "id", "fr", "de", "es", "pt", "it", "ru", "hi",
	}

	openAIAudioFormats = []string{"mp3", "opus", "aac", "flac", "wav"}
	minimaxAudioFormats = []string{"mp3", "wav", "flac", "aac", "pcm"}
)

// ResolveAudioCapabilities returns the studio capability profile of publicModel across
// enabled routing candidates. Falls back to DefaultAudioCapabilities for known unmapped
// audio models when channels match, ensuring immediate compatibility for new models.
func ResolveAudioCapabilities(groups []string, publicModel string) (*dto.AudioModelCapabilities, error) {
	var candidates []model.Channel
	for _, group := range groups {
		channels, err := model.GetEnabledChannelsForGroupModel(group, publicModel)
		if err != nil {
			return nil, err
		}
		candidates = append(candidates, model.PrimaryChannels(channels)...)
	}

	var result *dto.AudioModelCapabilities
	seenChannels := map[int]bool{}
	for _, channel := range candidates {
		if seenChannels[channel.Id] {
			continue
		}
		seenChannels[channel.Id] = true
		mapped, err := mappedVideoModel(channel.GetModelMapping(), publicModel)
		if err != nil {
			return nil, nil
		}
		profile := DefaultAudioCapabilities(mapped, channel.Type)
		if profile == nil {
			continue
		}
		if result == nil {
			result = profile
			continue
		}
		merged := intersectAudioProfile(*result, *profile)
		result = &merged
	}
	if result == nil {
		return DefaultAudioCapabilities(publicModel, 0), nil
	}
	return result, nil
}

// DefaultAudioCapabilities infers extensible audio capabilities from the upstream
// model ID and optional channel type (0 when unknown).
func DefaultAudioCapabilities(modelName string, channelType int) *dto.AudioModelCapabilities {
	trimmed := strings.TrimSpace(modelName)
	lower := strings.ToLower(trimmed)
	if idx := strings.LastIndex(lower, "/"); idx >= 0 {
		lower = lower[idx+1:]
	}
	if lower == "" {
		return nil
	}

	if channelType == constant.ChannelTypeElevenLabs || isElevenLabsModelID(lower) {
		return elevenLabsAudioCapabilities(lower)
	}
	if channelType == constant.ChannelTypeMiniMax || strings.HasPrefix(lower, "speech-") {
		return &dto.AudioModelCapabilities{
			Family:                "minimax",
			Tool:                  "speech",
			Voices:                slices.Clone(minimaxAudioVoices),
			DefaultVoice:          "English_expressive_narrator",
			SupportsEmotion:       true,
			Emotions:              slices.Clone(minimaxEmotions),
			SupportsPitch:         true,
			SupportsVolume:        true,
			SupportsLanguageBoost: true,
			Languages:             slices.Clone(minimaxLanguages),
			SpeedRange:            &dto.AudioRange{Min: 0.5, Max: 2.0, Step: 0.05, Default: 1.0},
			Formats:               slices.Clone(minimaxAudioFormats),
			DefaultFormat:         "mp3",
			MaxChars:              10000,
			BillingUnit:           "characters",
		}
	}
	if channelType == constant.ChannelTypeVolcEngine || strings.Contains(lower, "volc") || strings.Contains(lower, "seed-tts") {
		return &dto.AudioModelCapabilities{
			Family:        "volcengine",
			Tool:          "speech",
			Voices:        slices.Clone(openAIAudioVoices[:6]),
			DefaultVoice:  "alloy",
			Emotions:      []string{},
			Languages:     slices.Clone(standardAudioLanguages),
			SpeedRange:    &dto.AudioRange{Min: 0.5, Max: 2.0, Step: 0.05, Default: 1.0},
			Formats:       slices.Clone(openAIAudioFormats),
			DefaultFormat: "mp3",
			MaxChars:      4096,
			BillingUnit:   "characters",
		}
	}
	if channelType == constant.ChannelTypeGemini || (strings.Contains(lower, "gemini") && strings.Contains(lower, "tts")) {
		return &dto.AudioModelCapabilities{
			Family:        "gemini",
			Tool:          "speech",
			Voices:        slices.Clone(openAIAudioVoices),
			DefaultVoice:  "alloy",
			Emotions:      []string{},
			Languages:     slices.Clone(standardAudioLanguages),
			Formats:       slices.Clone(openAIAudioFormats),
			DefaultFormat: "mp3",
			MaxChars:      8192,
			BillingUnit:   "characters",
		}
	}
	if strings.Contains(lower, "whisper") || strings.Contains(lower, "transcribe") {
		return &dto.AudioModelCapabilities{
			Family:      "openai",
			Tool:        "transcribe",
			Voices:      []dto.AudioVoiceOption{},
			Emotions:    []string{},
			Languages:   slices.Clone(standardAudioLanguages),
			Formats:     []string{"json", "text", "srt", "vtt"},
			BillingUnit: "audio_seconds",
		}
	}
	if strings.HasPrefix(lower, "gpt-") || strings.HasPrefix(lower, "tts-") || channelType == constant.ChannelTypeOpenAI {
		supportsInstructions := strings.Contains(lower, "gpt-4o") || strings.Contains(lower, "-tts")
		return &dto.AudioModelCapabilities{
			Family:               "openai",
			Tool:                 "speech",
			Voices:               slices.Clone(openAIAudioVoices),
			DefaultVoice:         "alloy",
			SupportsInstructions: supportsInstructions,
			Emotions:             []string{},
			Languages:            slices.Clone(standardAudioLanguages),
			SpeedRange:           &dto.AudioRange{Min: 0.25, Max: 4.0, Step: 0.05, Default: 1.0},
			Formats:              slices.Clone(openAIAudioFormats),
			DefaultFormat:        "mp3",
			MaxChars:             4096,
			BillingUnit:          "characters",
		}
	}
	return &dto.AudioModelCapabilities{
		Family:        "generic",
		Tool:          "speech",
		Voices:        slices.Clone(openAIAudioVoices),
		DefaultVoice:  "alloy",
		Emotions:      []string{},
		Languages:     slices.Clone(standardAudioLanguages),
		SpeedRange:    &dto.AudioRange{Min: 0.5, Max: 2.0, Step: 0.05, Default: 1.0},
		Formats:       slices.Clone(openAIAudioFormats),
		DefaultFormat: "mp3",
		MaxChars:      4096,
		BillingUnit:   "characters",
	}
}

func isElevenLabsModelID(lower string) bool {
	return strings.HasPrefix(lower, "eleven_") ||
		strings.HasPrefix(lower, "elevenlabs-") ||
		strings.HasPrefix(lower, "scribe_") ||
		strings.HasPrefix(lower, "music_v")
}

func elevenLabsAudioCapabilities(lower string) *dto.AudioModelCapabilities {
	base := &dto.AudioModelCapabilities{
		Family:           "elevenlabs",
		NativeElevenLabs: true,
		Voices:           []dto.AudioVoiceOption{},
		Emotions:         []string{},
		Languages:        slices.Clone(standardAudioLanguages),
		Formats:          slices.Clone(elevenOutputFormats),
		DefaultFormat:    "mp3_44100_128",
	}
	switch {
	case strings.HasPrefix(lower, "eleven_text_to_sound"):
		base.Tool = "sfx"
		base.DurationRange = &dto.AudioRange{Min: 0.5, Max: 30, Step: 0.5, Default: 5}
		base.MaxChars = 5000
		base.BillingUnit = "characters"
		return base
	case strings.HasPrefix(lower, "music_v"):
		base.Tool = "music"
		base.SupportsCompositionPlan = true
		base.DurationRange = &dto.AudioRange{Min: 3, Max: 600, Step: 1, Default: 30}
		base.Formats = []string{"mp3_44100_128", "mp3_44100_192", "mp3_44100_64", "mp3_22050_32"}
		base.BillingUnit = "music_seconds"
		return base
	case strings.HasPrefix(lower, "scribe_"):
		base.Tool = "transcribe"
		base.Formats = []string{"json"}
		base.DefaultFormat = "json"
		base.BillingUnit = "audio_seconds"
		return base
	case strings.Contains(lower, "_sts_"):
		base.Tool = "voice-changer"
		base.SupportsVoicePicker = true
		base.DefaultVoice = "JBFqnCBsd6RMkjVDRZzb"
		base.BillingUnit = "audio_seconds"
		return base
	case lower == "elevenlabs-audio-isolation":
		base.Tool = "isolate"
		base.Formats = []string{}
		base.DefaultFormat = ""
		base.BillingUnit = "audio_seconds"
		return base
	case lower == "elevenlabs-forced-alignment":
		base.Tool = "align"
		base.Formats = []string{"json"}
		base.DefaultFormat = "json"
		base.BillingUnit = "audio_seconds"
		return base
	default:
		base.Tool = "speech"
		base.SupportsVoicePicker = true
		base.DefaultVoice = "JBFqnCBsd6RMkjVDRZzb"
		base.SupportsDialogue = true
		base.SupportsTimestamps = true
		base.SpeedRange = &dto.AudioRange{Min: 0.7, Max: 1.2, Step: 0.05, Default: 1.0}
		base.MaxChars = elevenMaxChars(lower)
		base.BillingUnit = "characters"
		return base
	}
}

func elevenMaxChars(lower string) int {
	switch lower {
	case "eleven_v4", "eleven_v4_turbo":
		return 100000
	case "eleven_v3", "eleven_v3_conversational":
		return 5000
	case "eleven_multilingual_v2", "eleven_multilingual_v1", "eleven_monolingual_v1":
		return 10000
	case "eleven_turbo_v2", "eleven_flash_v2":
		return 30000
	default:
		return 40000
	}
}

func intersectAudioProfile(a, b dto.AudioModelCapabilities) dto.AudioModelCapabilities {
	if a.Family != b.Family || a.Tool != b.Tool {
		return a
	}
	a.SupportsVoicePicker = a.SupportsVoicePicker && b.SupportsVoicePicker
	a.SupportsDialogue = a.SupportsDialogue && b.SupportsDialogue
	a.SupportsTimestamps = a.SupportsTimestamps && b.SupportsTimestamps
	a.SupportsCompositionPlan = a.SupportsCompositionPlan && b.SupportsCompositionPlan
	a.SupportsInstructions = a.SupportsInstructions && b.SupportsInstructions
	a.SupportsEmotion = a.SupportsEmotion && b.SupportsEmotion
	a.SupportsPitch = a.SupportsPitch && b.SupportsPitch
	a.SupportsVolume = a.SupportsVolume && b.SupportsVolume
	a.SupportsLanguageBoost = a.SupportsLanguageBoost && b.SupportsLanguageBoost
	if b.MaxChars > 0 && (a.MaxChars == 0 || b.MaxChars < a.MaxChars) {
		a.MaxChars = b.MaxChars
	}
	if len(b.Formats) > 0 && len(a.Formats) > 0 {
		a.Formats = intersectStrings(a.Formats, b.Formats)
		a.DefaultFormat = defaultInList(a.DefaultFormat, a.Formats)
	}
	return a
}
