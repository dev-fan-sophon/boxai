package model

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/setting/billing_setting"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"gorm.io/gorm"
)

const (
	BillingModePerToken   = "per_token"
	BillingModePerRequest = "per_request"
	BillingModeTiered     = "tiered"

	// maxModelPriceUSD bounds every stored price so a typo cannot produce a
	// charge near the quota saturation limits.
	maxModelPriceUSD = 1_000_000
)

// ModelPrice is what a model sells for, in USD. It is the only place model
// prices are stored; billing reads it through ratio_setting after
// LoadModelPricing converts it.
type ModelPrice struct {
	// BillingMode is empty when the model has no price and cannot be sold.
	BillingMode string `json:"billing_mode" gorm:"type:varchar(16);not null;default:''"`
	// Token prices are USD per 1M tokens.
	InputPrice       *float64 `json:"input_price"`
	OutputPrice      *float64 `json:"output_price"`
	CacheReadPrice   *float64 `json:"cache_read_price"`
	CacheWritePrice  *float64 `json:"cache_write_price"`
	ImageInputPrice  *float64 `json:"image_input_price"`
	AudioInputPrice  *float64 `json:"audio_input_price"`
	AudioOutputPrice *float64 `json:"audio_output_price"`
	// RequestPrice is USD per call, or per second for video generation.
	RequestPrice *float64 `json:"request_price"`
	BillingExpr  string   `json:"billing_expr" gorm:"type:text"`
}

var modelPriceColumns = []string{"billing_mode", "input_price", "output_price", "cache_read_price", "cache_write_price", "image_input_price", "audio_input_price", "audio_output_price", "request_price", "billing_expr"}

// normalizePrice keeps 15 significant digits, so a price derived from a ratio
// and the ratio derived back from it do not drift by a rounding error.
func normalizePrice(value float64) float64 {
	normalized, err := strconv.ParseFloat(strconv.FormatFloat(value, 'g', 15, 64), 64)
	if err != nil {
		return value
	}
	return normalized
}

func pricePointer(value float64) *float64 {
	normalized := normalizePrice(value)
	return &normalized
}

// Normalize clears the prices that the billing mode does not use and
// validates the rest.
func (p *ModelPrice) Normalize() error {
	p.BillingExpr = strings.TrimSpace(p.BillingExpr)
	for _, value := range []*float64{p.InputPrice, p.OutputPrice, p.CacheReadPrice, p.CacheWritePrice, p.ImageInputPrice, p.AudioInputPrice, p.AudioOutputPrice, p.RequestPrice} {
		if value == nil {
			continue
		}
		if math.IsNaN(*value) || math.IsInf(*value, 0) || *value < 0 || *value > maxModelPriceUSD {
			return fmt.Errorf("prices must be between 0 and %d USD", maxModelPriceUSD)
		}
		*value = normalizePrice(*value)
	}
	switch p.BillingMode {
	case "":
		*p = ModelPrice{}
	case BillingModePerRequest:
		if p.RequestPrice == nil {
			return errors.New("per-request pricing requires request_price")
		}
		*p = ModelPrice{BillingMode: BillingModePerRequest, RequestPrice: p.RequestPrice}
	case BillingModeTiered:
		if p.BillingExpr == "" {
			return errors.New("tiered pricing requires billing_expr")
		}
		if err := billing_setting.SmokeTestExpr(p.BillingExpr); err != nil {
			return fmt.Errorf("invalid billing_expr: %w", err)
		}
		*p = ModelPrice{BillingMode: BillingModeTiered, BillingExpr: p.BillingExpr}
	case BillingModePerToken:
		if p.InputPrice == nil || p.OutputPrice == nil {
			return errors.New("per-token pricing requires input_price and output_price")
		}
		if *p.InputPrice == 0 {
			// Every other price is a multiple of the input price.
			for _, value := range []*float64{p.OutputPrice, p.CacheReadPrice, p.CacheWritePrice, p.ImageInputPrice, p.AudioInputPrice, p.AudioOutputPrice} {
				if value != nil && *value != 0 {
					return errors.New("a model with a zero input price must be free")
				}
			}
		}
		p.RequestPrice = nil
		p.BillingExpr = ""
	default:
		return fmt.Errorf("invalid billing_mode %q", p.BillingMode)
	}
	return nil
}

// ratios converts USD prices into the ratios billing multiplies tokens by.
// A ratio of 1 is $2 per 1M input tokens.
func (p ModelPrice) ratios() ratio_setting.ModelRatios {
	if p.BillingMode == BillingModePerRequest {
		return ratio_setting.ModelRatios{Price: p.RequestPrice}
	}
	if p.BillingMode != BillingModePerToken || p.InputPrice == nil {
		return ratio_setting.ModelRatios{}
	}
	input := *p.InputPrice
	relative := func(value *float64, base float64) *float64 {
		if value == nil {
			return nil
		}
		if base == 0 {
			zero := 0.0
			return &zero
		}
		return pricePointer(*value / base)
	}
	ratios := ratio_setting.ModelRatios{
		Ratio:       pricePointer(input / 2),
		Completion:  relative(p.OutputPrice, input),
		Cache:       relative(p.CacheReadPrice, input),
		CreateCache: relative(p.CacheWritePrice, input),
		Image:       relative(p.ImageInputPrice, input),
		Audio:       relative(p.AudioInputPrice, input),
	}
	if p.AudioOutputPrice != nil {
		audioInput := input
		if p.AudioInputPrice != nil {
			audioInput = *p.AudioInputPrice
		}
		ratios.AudioCompletion = relative(p.AudioOutputPrice, audioInput)
	}
	return ratios
}

// InitModelPricing moves legacy option prices onto models once, then loads them.
func InitModelPricing() error {
	if err := migrateModelPricesFromOptions(); err != nil {
		return err
	}
	return LoadModelPricing()
}

// LoadModelPricing makes the prices stored on models the ones billing uses.
func LoadModelPricing() error {
	var models []Model
	if err := DB.Select(append([]string{"model_name"}, modelPriceColumns...)).
		Where("billing_mode <> ?", "").Find(&models).Error; err != nil {
		return err
	}
	ratios := make(map[string]ratio_setting.ModelRatios, len(models))
	exprs := make(map[string]string)
	for _, m := range models {
		if m.BillingMode == BillingModeTiered {
			exprs[m.ModelName] = m.BillingExpr
			continue
		}
		ratios[m.ModelName] = m.ModelPrice.ratios()
	}
	ratio_setting.ReplaceModelRatios(ratios)
	billing_setting.ReplaceTieredExprs(exprs)
	InvalidatePricingCache()
	return nil
}

// UpdateModelPrice replaces a model's price and official price override.
func UpdateModelPrice(id int, price ModelPrice, officialPricing string) error {
	if err := price.Normalize(); err != nil {
		return err
	}
	officialPricing = strings.TrimSpace(officialPricing)
	if officialPricing != "" {
		var reference OfficialModelPricingReference
		if err := common.UnmarshalJsonStr(officialPricing, &reference); err != nil {
			return fmt.Errorf("invalid official_pricing: %w", err)
		}
	}
	result := DB.Model(&Model{}).Where("id = ?", id).
		Select(append(modelPriceColumns, "official_pricing", "updated_time")).
		Updates(&Model{ModelPrice: price, OfficialPricing: officialPricing, UpdatedTime: common.GetTimestamp()})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return LoadModelPricing()
}

// IsConcretePricingModel reports a model name that can be sold and priced.
func IsConcretePricingModel(name string) bool {
	name = strings.TrimSpace(name)
	return name != "" && !strings.Contains(name, "*") && !strings.HasSuffix(name, "-all")
}
