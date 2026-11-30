package service

import (
	"fmt"
	"math"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
)

// PlaygroundEstimateRequest is the estimate API body.
type PlaygroundEstimateRequest struct {
	Modality     string  `json:"modality"` // chat | image | video | audio
	Model        string  `json:"model"`
	Group        string  `json:"group"`
	N            int     `json:"n"`
	Size         string  `json:"size"`
	Duration     float64 `json:"duration"`
	HasReference bool    `json:"has_reference"`
	// Video output tier and shape; size alone cannot express adaptive ratio.
	Resolution        string `json:"resolution"`
	AspectRatio       string `json:"aspect_ratio"`
	HasVideoReference bool   `json:"has_video_reference"`
	MaxTokens         int    `json:"max_tokens"`
	PromptTokens      int    `json:"prompt_tokens"` // optional hint
}

// PlaygroundEstimateResult is a structured, non-invented price estimate.
type PlaygroundEstimateResult struct {
	Kind        string   `json:"kind"` // per_request | token | unknown
	Quota       *int     `json:"quota,omitempty"`
	Amount      *float64 `json:"amount,omitempty"` // USD-equivalent using QuotaPerUnit
	AmountLabel string   `json:"amount_label,omitempty"`
	GroupRatio  float64  `json:"group_ratio"`
	ModelPrice  *float64 `json:"model_price,omitempty"`
	ModelRatio  *float64 `json:"model_ratio,omitempty"`
	Message     string   `json:"message,omitempty"`
}

// EstimatePlaygroundCost reuses site model_price / model_ratio / group_ratio.
// It never invents prices when neither price nor ratio is configured.
// Unlike billing, it does NOT use the self-use 37.5 fallback for unknown models.
func EstimatePlaygroundCost(req PlaygroundEstimateRequest) PlaygroundEstimateResult {
	modelName := strings.TrimSpace(req.Model)
	group := strings.TrimSpace(req.Group)
	if group == "" {
		group = "default"
	}
	groupRatio := ratio_setting.GetGroupRatio(group)
	if groupRatio <= 0 || math.IsNaN(groupRatio) || math.IsInf(groupRatio, 0) {
		groupRatio = 1
	}

	result := PlaygroundEstimateResult{
		Kind:       "unknown",
		GroupRatio: groupRatio,
	}
	if modelName == "" {
		result.Message = "model is required"
		return result
	}

	n := req.N
	if n <= 0 {
		n = 1
	}
	if n > 128 {
		n = 128
	}

	duration := req.Duration
	if duration < 0 {
		duration = 0
	}
	if duration > float64(relaycommon.MaxTaskDurationSeconds) {
		duration = float64(relaycommon.MaxTaskDurationSeconds)
	}

	price, usePrice := ratio_setting.GetModelPrice(modelName, false)
	if !usePrice && relaycommon.IsSeedanceModel(modelName) {
		if ratio, ok := configuredModelRatio(modelName); ok {
			// Native Seedance settles on actual video tokens. Quote the same
			// usage estimate relay pre-consume reserves, so the studio price,
			// the pre-charge and the final charge line up.
			resolution := relaycommon.ResolveSeedanceResolution(req.Resolution, req.Size)
			aspect := strings.TrimSpace(req.AspectRatio)
			if aspect == "" {
				_, aspect = relaycommon.SeedanceOutputFromSize(req.Size)
			}
			seconds := int(math.Ceil(duration))
			if seconds <= 0 {
				seconds = relaycommon.SeedanceOmittedDurationSeconds
			}
			tokens := relaycommon.EstimateSeedanceVideoTokens(resolution, aspect, seconds, req.HasVideoReference)
			multiplier := 1.0
			if tierRatio, ok := relaycommon.SeedanceVideoInputRatio(relaycommon.SeedancePriceModel(modelName), resolution, req.HasVideoReference); ok {
				multiplier = tierRatio
			}
			quotaVal := common.QuotaFromFloat(float64(tokens) * ratio * groupRatio * multiplier * relaycommon.TaskUsagePreChargeMargin * float64(n))
			amount := float64(quotaVal) / common.QuotaPerUnit
			result.Kind = "token"
			result.ModelRatio = &ratio
			result.Quota = &quotaVal
			result.Amount = &amount
			result.AmountLabel = formatAmountLabel(amount)
			result.Message = "estimated video tokens; final charge settles on actual usage"
			return result
		}
	}
	if !usePrice {
		if fallback, ok := ratio_setting.GetDefaultSeedanceModelPrice(modelName); ok {
			price = fallback
			usePrice = true
		}
	}
	if usePrice && price >= 0 {
		amount := price * float64(n) * groupRatio
		if req.Modality == "video" && modelName != "JL-minimax-video-h3-2k" {
			seconds := duration
			if seconds <= 0 {
				if relaycommon.IsGrokImagineVideoModel(modelName) {
					seconds = float64(relaycommon.GrokImagineDefaultSeconds)
				} else {
					seconds = float64(relaycommon.SeedanceDefaultDurationSeconds)
				}
			}
			amount *= seconds
			resolution := req.Resolution
			if resolution == "" {
				resolution, _ = relaycommon.GrokImagineDimensionsFromSize(req.Size)
			}
			amount *= relaycommon.WanResolutionRatio(modelName, resolution)
			if relaycommon.IsSeedanceModel(modelName) {
				resolution := relaycommon.ResolveSeedanceResolution("", req.Size)
				amount *= relaycommon.SeedanceResolutionRatio(resolution)
			} else if relaycommon.IsGrokImagineVideoModel(modelName) {
				resolution := relaycommon.GrokImagineResolutionFromSize(req.Size)
				amount *= relaycommon.GrokImagineResolutionRatio(modelName, resolution)
			}
		}
		if amount < 0 {
			amount = 0
		}
		quotaVal, err := common.QuotaFromFloatStrict(amount * common.QuotaPerUnit)
		if err != nil {
			quotaVal = common.QuotaFromFloat(amount * common.QuotaPerUnit)
		}
		result.Kind = "per_request"
		result.ModelPrice = &price
		result.Amount = &amount
		result.Quota = &quotaVal
		result.AmountLabel = formatAmountLabel(amount)
		if req.HasReference {
			result.Message = "reference media may use edit/i2v routes; estimate uses base model price"
		}
		return result
	}

	if relaycommon.SeedanceRequiresPerSecondPrice(modelName) {
		result.Message = "model price/ratio not configured"
		return result
	}

	// Token ratio: only when model is explicitly in the ratio map (no self-use default)
	modelRatio, ok := configuredModelRatio(modelName)
	if !ok {
		result.Message = "model price/ratio not configured"
		return result
	}

	promptTokens := req.PromptTokens
	assumedPrompt := false
	if promptTokens <= 0 {
		promptTokens = 500
		if req.Modality == "image" || req.Modality == "video" || req.Modality == "audio" {
			promptTokens = 1000
		}
		assumedPrompt = true
	}
	maxTokens := req.MaxTokens
	if maxTokens < 0 {
		maxTokens = 0
	}
	if maxTokens > 128000 {
		maxTokens = 128000
	}

	tokens := float64(promptTokens + maxTokens)
	if req.Modality == "image" {
		// Gemini image output is billed per generated image (settlement
		// floors it at Google's published per-image token cost), so the
		// prompt alone would quote a small fraction of the real charge.
		if caps := relaycommon.DefaultImageCapabilities(modelName); caps != nil && caps.Family == "gemini" {
			perImage := relaycommon.GeminiImageOutputTokens(modelName, req.Size)
			tokens += float64(perImage*n) * ratio_setting.GetCompletionRatio(modelName)
			// The per-image output dominates, so this is a usable quote even
			// though the prompt size is assumed.
			assumedPrompt = false
		}
	}
	if req.Modality == "video" && duration > 0 {
		tokens = tokens * math.Max(1, duration/5)
	}
	quotaFloat := tokens * modelRatio * groupRatio
	quotaVal := common.QuotaFromFloat(quotaFloat)
	amount := float64(quotaVal) / common.QuotaPerUnit
	result.Kind = "token"
	result.ModelRatio = &modelRatio
	result.Quota = &quotaVal
	result.Amount = &amount
	result.AmountLabel = formatAmountLabel(amount)
	if assumedPrompt {
		result.Message = fmt.Sprintf("assumed ~%d prompt tokens for display; not a billable quote", promptTokens)
	}
	return result
}

// configuredModelRatio returns the ratio only if the model is present in the
// configured map. It never returns the self-use 37.5 default.
func configuredModelRatio(name string) (float64, bool) {
	name = ratio_setting.FormatMatchingModelName(name)
	copyMap := ratio_setting.GetModelRatioCopy()
	if r, ok := copyMap[name]; ok {
		return r, true
	}
	return 0, false
}

func formatAmountLabel(amount float64) string {
	if amount <= 0 {
		return "$0"
	}
	if amount >= 1 {
		return fmt.Sprintf("$%.4f", amount)
	}
	if amount >= 0.01 {
		return fmt.Sprintf("$%.4f", amount)
	}
	return fmt.Sprintf("$%.6f", amount)
}
