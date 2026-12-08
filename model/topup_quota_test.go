package model

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUSDToCents(t *testing.T) {
	cents, err := USDToCents(decimal.RequireFromString("1.90"))
	require.NoError(t, err)
	assert.Equal(t, int64(190), cents)

	_, err = USDToCents(decimal.RequireFromString("1.901"))
	require.Error(t, err)

	_, err = USDToCents(decimal.Zero)
	require.Error(t, err)
}

func TestTopUpQuotaCentsAndLegacy(t *testing.T) {
	original := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = original })

	quota, err := TopUpQuota(&TopUp{Amount: 190, AmountUnit: TopUpAmountUnitUSDCent})
	require.NoError(t, err)
	assert.Equal(t, 950000, quota)

	legacy, err := TopUpQuota(&TopUp{Amount: 2, PaymentProvider: PaymentProviderEpay, FaceCurrency: "USD"})
	require.NoError(t, err)
	assert.Equal(t, 1_000_000, legacy)

	stripe, err := TopUpQuota(&TopUp{
		Amount:          2,
		Money:           2,
		FaceCurrency:    "USD",
		PaymentProvider: PaymentProviderStripe,
	})
	require.NoError(t, err)
	assert.Equal(t, 1_000_000, stripe)
}

// A legacy order without an amount unit is credited as dollars only when it
// recorded USD: VND (the primary market currency) or no currency is rejected,
// while a Creem order's amount is its configured quota in any currency.
func TestTopUpQuotaNeverReadsVNDAsUSD(t *testing.T) {
	original := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = original })

	for _, order := range []TopUp{
		{Amount: 200000, Money: 200000, FaceCurrency: "VND", PaymentProvider: PaymentProviderStripe},
		{Amount: 200000, Money: 200000, FaceCurrency: "VND", PaymentProvider: PaymentProviderEpay},
		{Amount: 2, Money: 2, PaymentProvider: PaymentProviderWaffo},
	} {
		_, err := TopUpQuota(&order)
		assert.Error(t, err, "%s %q", order.PaymentProvider, order.FaceCurrency)
	}

	creem, err := TopUpQuota(&TopUp{Amount: 300, Money: 250000, FaceCurrency: "VND", PaymentProvider: PaymentProviderCreem})
	require.NoError(t, err)
	assert.Equal(t, 300, creem)
}
