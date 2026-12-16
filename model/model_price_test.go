package model

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/setting/billing_setting"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func usd(value float64) *float64 { return &value }

func resetModelPriceTables(t *testing.T) {
	t.Helper()
	require.NoError(t, DB.AutoMigrate(&Model{}, &Ability{}, &Vendor{}, &Option{}))
	for _, table := range []string{"models", "abilities", "vendors"} {
		require.NoError(t, DB.Exec("DELETE FROM "+table).Error)
	}
	require.NoError(t, DB.Where(commonKeyCol+" = ?", modelPriceStorageKey).Delete(&Option{}).Error)
	t.Cleanup(func() {
		for _, table := range []string{"models", "abilities", "vendors"} {
			require.NoError(t, DB.Exec("DELETE FROM "+table).Error)
		}
		require.NoError(t, LoadModelPricing())
	})
}

func TestModelPriceBillsTheSameRatiosItsDollarsDescribe(t *testing.T) {
	resetModelPriceTables(t)
	row := Model{ModelName: "gpt-6.2-sol", Status: 1}
	require.NoError(t, row.Insert())
	require.NoError(t, UpdateModelPrice(row.Id, ModelPrice{
		BillingMode: BillingModePerToken,
		InputPrice:  usd(0.6), OutputPrice: usd(2.25), CacheReadPrice: usd(0.03), CacheWritePrice: usd(0.75),
		// Ignored: per-token pricing has no per-call price.
		RequestPrice: usd(9),
	}, ""))

	ratio, ok, _ := ratio_setting.GetModelRatio("gpt-6.2-sol")
	require.True(t, ok)
	assert.Equal(t, 0.3, ratio)
	assert.Equal(t, 3.75, ratio_setting.GetCompletionRatio("gpt-6.2-sol"))
	cache, ok := ratio_setting.GetCacheRatio("gpt-6.2-sol")
	require.True(t, ok)
	assert.Equal(t, 0.05, cache)
	createCache, ok := ratio_setting.GetCreateCacheRatio("gpt-6.2-sol")
	require.True(t, ok)
	assert.Equal(t, 1.25, createCache)
	_, ok = ratio_setting.GetModelPrice("gpt-6.2-sol", false)
	assert.False(t, ok, "a per-token model must not also bill per call")

	require.NoError(t, UpdateModelPrice(row.Id, ModelPrice{BillingMode: BillingModeTiered, BillingExpr: `tier("base", p * 2 + c * 8)`}, ""))
	assert.Equal(t, billing_setting.BillingModeTieredExpr, billing_setting.GetBillingMode("gpt-6.2-sol"))
	_, ok, _ = ratio_setting.GetModelRatio("gpt-6.2-sol")
	assert.False(t, ok, "switching to tiers drops the token ratios")

	require.NoError(t, UpdateModelPrice(row.Id, ModelPrice{}, ""))
	assert.Equal(t, billing_setting.BillingModeRatio, billing_setting.GetBillingMode("gpt-6.2-sol"))
	_, ok = ratio_setting.GetModelPrice("gpt-6.2-sol", false)
	assert.False(t, ok, "an unpriced model cannot be billed")
}

func TestModelPriceRejectsPricesBillingCannotExpress(t *testing.T) {
	for name, price := range map[string]ModelPrice{
		"missing output":          {BillingMode: BillingModePerToken, InputPrice: usd(1)},
		"free input, paid output": {BillingMode: BillingModePerToken, InputPrice: usd(0), OutputPrice: usd(1)},
		"negative":                {BillingMode: BillingModePerRequest, RequestPrice: usd(-0.01)},
		"absurd":                  {BillingMode: BillingModePerRequest, RequestPrice: usd(2_000_000)},
		"empty expression":        {BillingMode: BillingModeTiered, BillingExpr: "  "},
		"unknown mode":            {BillingMode: "per-token", InputPrice: usd(1), OutputPrice: usd(1)},
	} {
		assert.Error(t, price.Normalize(), name)
	}
}

func TestOfficialSavingsComparesWhatTheModelSellsFor(t *testing.T) {
	official := summarizeOfficialPrice(&OfficialModelPricingReference{Rates: []OfficialPriceRate{
		{Category: "text_input", Unit: "million_tokens", Price: 2},
		{Category: "text_output", Unit: "million_tokens", Price: 10},
		// Long-context rows are not the base price.
		{Category: "text_input", Unit: "million_tokens", Price: 4, ContextMinExclusive: new(int)},
	}})
	savings := officialSavingsPercent(ModelPrice{BillingMode: BillingModePerToken, InputPrice: usd(0.6), OutputPrice: usd(2.25)}, official)
	require.NotNil(t, savings)
	// (3×0.6 + 2.25) / (3×2 + 10) = 25.3% of the official price.
	assert.Equal(t, 75, *savings)

	video := summarizeOfficialPrice(&OfficialModelPricingReference{Rates: []OfficialPriceRate{{Category: "video_output", Unit: "second", Price: 0.5}}})
	savings = officialSavingsPercent(ModelPrice{BillingMode: BillingModePerRequest, RequestPrice: usd(0.2)}, video)
	require.NotNil(t, savings)
	assert.Equal(t, 60, *savings)

	assert.Nil(t, officialSavingsPercent(ModelPrice{BillingMode: BillingModeTiered, BillingExpr: "p"}, official))
}

func TestMigrationKeepsEveryModelBilledAtTodaysPrice(t *testing.T) {
	resetModelPriceTables(t)
	saved := map[string]string{}
	for _, key := range append(append([]string{}, legacyPricingOptionKeys...), legacyBillingModeKey, legacyBillingExprKey) {
		var option Option
		require.NoError(t, DB.Where(commonKeyCol+" = ?", key).Limit(1).Find(&option).Error)
		if option.Key != "" {
			saved[key] = option.Value
		}
	}
	t.Cleanup(func() {
		for key, value := range saved {
			require.NoError(t, DB.Save(&Option{Key: key, Value: value}).Error)
		}
	})
	for key, value := range map[string]string{
		"ModelRatio":         `{"gpt-5.6-sol":0.31,"claude-sonnet-4-5":1.5,"eleven_v3":50,"dreamina-seedance-2-5":4.9,"seedance-2-0-fast":2.3,"seedance-2-0-mini":0}`,
		"CompletionRatio":    `{"gpt-5.6-sol":8.048387096774,"claude-sonnet-4-5":3}`,
		"CacheRatio":         `{"gpt-5.6-sol":0.1}`,
		"AudioRatio":         `{"eleven_v3":2}`,
		"ModelPrice":         `{"seedance-2-0-fast":0}`,
		legacyBillingModeKey: `{"gemini-4-neon":"tiered_expr"}`,
		legacyBillingExprKey: `{"gemini-4-neon":"tier(\"base\", p * 2 + c * 12)"}`,
	} {
		require.NoError(t, DB.Save(&Option{Key: key, Value: value}).Error)
	}
	for _, name := range []string{"gpt-5.6-sol", "claude-sonnet-4-5", "eleven_v3", "gemini-4-neon", "doubao-seedance-2-0-260128", "dreamina-seedance-2-5", "seedance-2-0-fast", "seedance-2-0-mini", "unpriced-model"} {
		require.NoError(t, DB.Create(&Ability{Group: "default", Model: name, ChannelId: 1, Enabled: true}).Error)
	}

	require.NoError(t, InitModelPricing())

	var rows []Model
	require.NoError(t, DB.Find(&rows).Error)
	byName := map[string]Model{}
	for _, row := range rows {
		byName[row.ModelName] = row
	}
	gpt := byName["gpt-5.6-sol"]
	assert.Equal(t, BillingModePerToken, gpt.BillingMode)
	assert.Equal(t, 0.62, *gpt.InputPrice)
	assert.Equal(t, 0.062, *gpt.CacheReadPrice)
	// Claude 4 output was locked at 5× input by a compiled rule, not the stored 3×.
	assert.Equal(t, 15.0, *byName["claude-sonnet-4-5"].OutputPrice)
	assert.Equal(t, 200.0, *byName["eleven_v3"].AudioInputPrice)
	assert.Equal(t, BillingModeTiered, byName["gemini-4-neon"].BillingMode)
	// A channel alias billed through a compiled default keeps that price.
	alias := byName["doubao-seedance-2-0-260128"]
	require.Equal(t, BillingModePerRequest, alias.BillingMode)
	assert.InDelta(t, 0.99/7.3, *alias.RequestPrice, 1e-12)
	// Native Seedance token prices beat compiled USD/s defaults, but not an explicit free price.
	assert.Equal(t, BillingModePerToken, byName["dreamina-seedance-2-5"].BillingMode)
	assert.Equal(t, usd(9.8), byName["dreamina-seedance-2-5"].InputPrice)
	assert.Equal(t, usd(0), byName["seedance-2-0-mini"].InputPrice)
	assert.Equal(t, usd(0), byName["seedance-2-0-fast"].RequestPrice)
	assert.Empty(t, byName["unpriced-model"].BillingMode)

	// Billing reads exactly the ratios it read before the move.
	ratio, ok, _ := ratio_setting.GetModelRatio("gpt-5.6-sol")
	require.True(t, ok)
	assert.Equal(t, 0.31, ratio)
	assert.Equal(t, 8.048387096774, ratio_setting.GetCompletionRatio("gpt-5.6-sol"))
	assert.Equal(t, 2.0, ratio_setting.GetAudioRatio("eleven_v3"))
	expr, ok := billing_setting.GetBillingExpr("gemini-4-neon")
	require.True(t, ok)
	assert.Equal(t, `tier("base", p * 2 + c * 12)`, expr)

	// The move runs once: a later price edit is not overwritten on restart.
	require.NoError(t, UpdateModelPrice(gpt.Id, ModelPrice{BillingMode: BillingModePerToken, InputPrice: usd(1), OutputPrice: usd(4)}, ""))
	require.NoError(t, InitModelPricing())
	ratio, _, _ = ratio_setting.GetModelRatio("gpt-5.6-sol")
	assert.Equal(t, 0.5, ratio)
}
