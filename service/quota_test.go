package service

import (
	"math"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/stretchr/testify/assert"
)

func TestCalcOpenRouterCacheCreateTokensGuards(t *testing.T) {
	quotaPrice := 15.0 / common.QuotaPerUnit
	basePriceData := types.PriceData{
		ModelRatio:         15.0,
		CompletionRatio:    5.0,
		CacheRatio:         0.1,
		CacheCreationRatio: 1.25,
	}
	baseUsage := dto.Usage{
		PromptTokens:     1000,
		CompletionTokens: 100,
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens: 200,
		},
		Cost: 1420.0 * quotaPrice, // corresponds to 400 cache creation tokens
	}

	tests := []struct {
		name      string
		usage     dto.Usage
		priceData types.PriceData
		want      int
	}{
		{
			name:  "zero model ratio",
			usage: baseUsage,
			priceData: types.PriceData{
				ModelRatio:         0,
				CacheCreationRatio: 1.25,
			},
			want: 0,
		},
		{
			name:  "negative model ratio",
			usage: baseUsage,
			priceData: types.PriceData{
				ModelRatio:         -2.0,
				CacheCreationRatio: 1.25,
			},
			want: 0,
		},
		{
			name:  "cache creation ratio equals one",
			usage: baseUsage,
			priceData: types.PriceData{
				ModelRatio:         15.0,
				CacheCreationRatio: 1.0,
			},
			want: 0,
		},
		{
			name: "NaN cost",
			usage: dto.Usage{
				PromptTokens: 100,
				Cost:         math.NaN(),
			},
			priceData: basePriceData,
			want:      0,
		},
		{
			name: "Inf cost",
			usage: dto.Usage{
				PromptTokens: 100,
				Cost:         math.Inf(1),
			},
			priceData: basePriceData,
			want:      0,
		},
		{
			name: "negative estimate returns zero",
			usage: dto.Usage{
				PromptTokens: 1000,
				Cost:         0.0,
			},
			priceData: basePriceData,
			want:      0,
		},
		{
			name: "huge cost saturates to MaxQuota",
			usage: dto.Usage{
				PromptTokens: 100,
				Cost:         1e30,
			},
			priceData: basePriceData,
			want:      common.MaxQuota,
		},
		{
			name:      "valid positive cache creation estimate",
			usage:     baseUsage,
			priceData: basePriceData,
			want:      400,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := CalcOpenRouterCacheCreateTokens(tt.usage, tt.priceData)
			assert.Equal(t, tt.want, got)
			assert.GreaterOrEqual(t, got, 0)
		})
	}
}
