package service

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func realtimeRelayInfo(userID, tokenID int, tokenKey string) *relaycommon.RelayInfo {
	return &relaycommon.RelayInfo{
		UserId:          userID,
		TokenId:         tokenID,
		TokenKey:        tokenKey,
		RequestId:       tokenKey,
		OriginModelName: "realtime-billing-test",
		StartTime:       time.Now(),
		ChannelMeta:     &relaycommon.ChannelMeta{},
		PriceData: types.PriceData{
			ModelRatio:     1,
			GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1},
		},
	}
}

func walletAndTokenQuota(t *testing.T, userID, tokenID int) (int, int) {
	t.Helper()
	var user model.User
	require.NoError(t, model.DB.First(&user, userID).Error)
	var token model.Token
	require.NoError(t, model.DB.First(&token, tokenID).Error)
	return user.Quota, token.RemainQuota
}

// A realtime session reserves while it runs and settles once at the end; the
// wallet and token are charged the session price exactly once.
func TestRealtimeSessionChargesOnce(t *testing.T) {
	truncate(t)
	const userID, tokenID, start = 8101, 8102, 1_000_000
	seedUser(t, userID, start)
	seedToken(t, tokenID, userID, "realtime-once", start)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := realtimeRelayInfo(userID, tokenID, "realtime-once")
	require.Nil(t, PreConsumeBilling(ctx, 500, info))

	total := &dto.RealtimeUsage{}
	for _, turn := range []int{1000, 2000} {
		total.InputTokens += turn
		total.TotalTokens += turn
		total.InputTokenDetails.TextTokens += turn
		require.NoError(t, ReserveRealtimeUsage(info, total))
	}
	PostWssConsumeQuota(ctx, info, total)

	wallet, token := walletAndTokenQuota(t, userID, tokenID)
	assert.Equal(t, start-3000, wallet)
	assert.Equal(t, start-3000, token)
	var logged model.Log
	require.NoError(t, model.LOG_DB.Where("user_id = ? AND type = ?", userID, model.LogTypeConsume).First(&logged).Error)
	assert.Equal(t, 3000, logged.Quota)
}

// Realtime settlement prices tiered_expr models with the same token
// normalization as other formats: separately priced cache reads leave p.
func TestRealtimeSettlementUsesTieredExpr(t *testing.T) {
	truncate(t)
	const userID, tokenID, start = 8111, 8112, 1_000_000
	seedUser(t, userID, start)
	seedToken(t, tokenID, userID, "realtime-tiered", start)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := realtimeRelayInfo(userID, tokenID, "realtime-tiered")
	info.TieredBillingSnapshot = makeSnapshot(`tier("base", p * 2 + c * 10 + cr * 1)`, 1, 0, 0)
	require.Nil(t, PreConsumeBilling(ctx, 500, info))

	PostWssConsumeQuota(ctx, info, &dto.RealtimeUsage{
		TotalTokens:  1100,
		InputTokens:  1000,
		OutputTokens: 100,
		InputTokenDetails: dto.InputTokenDetails{
			CachedTokens: 400,
			TextTokens:   1000,
		},
		OutputTokenDetails: dto.OutputTokenDetails{TextTokens: 100},
	})

	// (600 * 2 + 100 * 10 + 400 * 1) $/1M * 500_000 quota/$ = 1300.
	wallet, _ := walletAndTokenQuota(t, userID, tokenID)
	assert.Equal(t, start-1300, wallet)
}
