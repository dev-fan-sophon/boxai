package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFormatWaffoPancakeAmount_UsesDisplayPriceString(t *testing.T) {
	testCases := []struct {
		name     string
		amount   float64
		expected string
	}{
		{name: "whole amount", amount: 29, expected: "29.00"},
		{name: "decimal amount", amount: 29.9, expected: "29.90"},
		{name: "round half up to cents", amount: 29.999, expected: "30.00"},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.expected, formatWaffoPancakeAmount(tc.amount))
		})
	}
}

func TestFormatWaffoPancakeAmountKeepsWholeDong(t *testing.T) {
	require.Equal(t, "50000.00", formatWaffoPancakeAmount(50000))
}

func TestListWaffoPancakeCatalog_IgnoresQuerySecretsAndReturnsSuccessFalse(t *testing.T) {
	gin.SetMode(gin.TestMode)
	origM, origK := setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey
	setting.WaffoPancakeMerchantID = ""
	setting.WaffoPancakePrivateKey = ""
	t.Cleanup(func() {
		setting.WaffoPancakeMerchantID = origM
		setting.WaffoPancakePrivateKey = origK
	})

	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	req := httptest.NewRequest(http.MethodPost, "/api/option/waffo-pancake/catalog?merchant_id=q_m&private_key=q_secret", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	c.Request = req

	ListWaffoPancakeCatalog(c)

	require.Equal(t, http.StatusOK, rec.Code)
	var body struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
		Data    string `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &body))
	assert.False(t, body.Success)
	assert.Equal(t, "error", body.Message)
	assert.NotEmpty(t, body.Data)
}
