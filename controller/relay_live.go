package controller

import (
	"errors"
	"net/http"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/relay/channel/openai"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/relay/helper"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

// RelayLive serves a GPT-Live conversation (/v1/live/sessions?model=...),
// billed by duration in 120 ms audio units like Soniox.
func RelayLive(c *gin.Context) {
	info := relaycommon.GenRelayInfoWs(c, nil)
	info.InitChannelMeta(c)
	if err := helper.ModelMappedHelper(c, info, nil); err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "invalid model mapping"})
		return
	}
	if info.ChannelType != constant.ChannelTypeOpenAI || info.ApiKey == "" {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "live voice channel not configured"})
		return
	}
	ratio, ok := ratio_setting.GetConfiguredModelRatio(info.OriginModelName)
	if !ok || ratio < 0 || ratio_setting.GetAudioRatio(info.OriginModelName) <= 0 {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "live voice pricing not configured"})
		return
	}
	info.PriceData.ModelRatio = ratio
	info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(c, info)
	info.IsStream = true
	info.ForcePreConsume = true
	// Reserve six seconds at a time instead of writing to the wallet every second.
	const block = 6000 / openai.LiveUnitMs
	quota, err := service.CalculateAudioQuotaForUsage(info, &dto.Usage{PromptTokens: block, TotalTokens: block, PromptTokensDetails: dto.InputTokenDetails{AudioTokens: block}})
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid live voice price"})
		return
	}
	if ratio > 0 && info.PriceData.GroupRatioInfo.GroupRatio > 0 {
		if e := service.PreConsumeBilling(c, max(1, quota), info); e != nil {
			c.JSON(e.StatusCode, gin.H{"error": e.ToOpenAIError()})
			return
		}
	}
	session := &openai.LiveSession{URL: openai.LiveURL(info.ChannelBaseUrl), Key: info.ApiKey, Model: info.UpstreamModelName}
	defer func() {
		if session.Usage.TotalTokens > 0 {
			service.PostWssConsumeQuota(c, info, &session.Usage)
		} else if info.Billing != nil {
			info.Billing.Refund(c)
		}
	}()
	ws, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	info.ClientWs = ws
	reserved := block
	err = session.Stream(c.Request.Context(), ws, func(units int) error {
		if units <= reserved {
			return nil
		}
		reserved = (units + block - 1) / block * block
		var next dto.RealtimeUsage
		next.InputTokenDetails.AudioTokens = reserved
		if service.ReserveRealtimeUsage(info, &next) != nil {
			return errors.New("cannot reserve audio quota")
		}
		return nil
	})
	code := websocket.CloseNormalClosure
	if err != nil {
		code = websocket.ClosePolicyViolation
		payload, _ := common.Marshal(gin.H{"error": err.Error()})
		_ = ws.SetWriteDeadline(time.Now().Add(time.Second))
		_ = ws.WriteMessage(websocket.TextMessage, payload)
	}
	_ = ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, ""), time.Now().Add(time.Second))
}
