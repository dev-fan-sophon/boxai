package common

import "strings"

// ZImagePromptExtendMultiplier is the Ali z-image prompt_extend surcharge.
const ZImagePromptExtendMultiplier = 2

var (
	// OpenAIResponseOnlyModels is a list of models that are only available for OpenAI responses.
	OpenAIResponseOnlyModels = []string{
		"o3-pro",
		"o3-deep-research",
		"o4-mini-deep-research",
	}
	ImageGenerationModels = []string{
		"dall-e-3",
		"dall-e-2",
		"gpt-image-1",
		"gpt-image-2",
		"doubao-seedream-5-0-flash-260915",
		"qwen-image-2.1-turbo",
		"prefix:imagen-",
		"flux-",
		"flux.1-",
	}
	AudioModels = []string{
		"whisper-1",
		"tts-1",
		"tts-1-1106",
		"tts-1-hd",
		"tts-1-hd-1106",
		"gpt-4o-mini-tts",
		"gpt-4o-mini-tts-2025-03-20",
		"gpt-4o-mini-tts-2025-12-15",
		"speech-2.8-turbo",
		"eleven_v4",
		"eleven_v4_turbo",
		"eleven_v3",
		"eleven_v3_conversational",
		"eleven_flash_v2",
		"eleven_flash_v2_5",
		"eleven_turbo_v2",
		"eleven_turbo_v2_5",
		"eleven_multilingual_v1",
		"eleven_multilingual_v2",
		"scribe_v1",
		"scribe_v2",
		"scribe_v3",
		"scribe_v2_medical",
		"eleven_english_sts_v2",
		"eleven_multilingual_sts_v2",
		"eleven_text_to_sound_v2",
		"eleven_text_to_sound_v3",
		"music_v2",
		"music_v2_5",
		"elevenlabs-speech-to-speech",
		"elevenlabs-audio-isolation",
		"elevenlabs-forced-alignment",
		"elevenlabs-sound-generation",
		"elevenlabs-text-to-dialogue",
	}
	OpenAITextModels = []string{
		"gpt-",
		"o1",
		"o3",
		"o4",
		"chatgpt",
	}
)

func IsOpenAIResponseOnlyModel(modelName string) bool {
	for _, m := range OpenAIResponseOnlyModels {
		if strings.Contains(modelName, m) {
			return true
		}
	}
	return false
}

func IsImageGenerationModel(modelName string) bool {
	modelName = strings.ToLower(modelName)
	for _, m := range ImageGenerationModels {
		if strings.Contains(modelName, m) {
			return true
		}
		if strings.HasPrefix(m, "prefix:") && strings.HasPrefix(modelName, strings.TrimPrefix(m, "prefix:")) {
			return true
		}
	}
	return false
}

func IsAudioModel(modelName string) bool {
	modelName = strings.ToLower(modelName)
	for _, m := range AudioModels {
		if modelName == m || strings.HasPrefix(modelName, m+"-") {
			return true
		}
	}
	return false
}

func IsOpenAITextModel(modelName string) bool {
	modelName = strings.ToLower(modelName)
	for _, m := range OpenAITextModels {
		if strings.Contains(modelName, m) {
			return true
		}
	}
	return false
}
