package dto

type AudioVoiceOption struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Language string `json:"language,omitempty"`
	Gender   string `json:"gender,omitempty"`
	Style    string `json:"style,omitempty"`
}

type AudioRange struct {
	Min     float64 `json:"min"`
	Max     float64 `json:"max"`
	Step    float64 `json:"step"`
	Default float64 `json:"default"`
}

// AudioModelCapabilities describes the per-model studio controls and billing unit
// for text-to-speech, music, SFX, transcription, voice conversion, isolation, and alignment.
type AudioModelCapabilities struct {
	Family                  string             `json:"family"`
	Tool                    string             `json:"tool"`
	NativeElevenLabs        bool               `json:"nativeElevenLabs,omitempty"`
	SupportsVoicePicker     bool               `json:"supportsVoicePicker,omitempty"`
	Voices                  []AudioVoiceOption `json:"voices"`
	DefaultVoice            string             `json:"defaultVoice,omitempty"`
	SupportsDialogue        bool               `json:"supportsDialogue,omitempty"`
	SupportsTimestamps      bool               `json:"supportsTimestamps,omitempty"`
	SupportsCompositionPlan bool               `json:"supportsCompositionPlan,omitempty"`
	SupportsInstructions    bool               `json:"supportsInstructions,omitempty"`
	SupportsEmotion         bool               `json:"supportsEmotion,omitempty"`
	Emotions                []string           `json:"emotions"`
	SupportsPitch           bool               `json:"supportsPitch,omitempty"`
	SupportsVolume          bool               `json:"supportsVolume,omitempty"`
	SupportsLanguageBoost   bool               `json:"supportsLanguageBoost,omitempty"`
	Languages               []string           `json:"languages"`
	SpeedRange              *AudioRange        `json:"speedRange,omitempty"`
	DurationRange           *AudioRange        `json:"durationRange,omitempty"`
	Formats                 []string           `json:"formats"`
	DefaultFormat           string             `json:"defaultFormat,omitempty"`
	MaxChars                int                `json:"maxChars,omitempty"`
	BillingUnit             string             `json:"billingUnit"`
}
