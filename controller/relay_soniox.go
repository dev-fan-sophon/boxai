package controller

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/relay/channel/soniox"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/relay/helper"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

func RelaySoniox(c *gin.Context) {
	info := relaycommon.GenRelayInfoWs(c, nil)
	info.InitChannelMeta(c)
	// Never forward credentials from a pinned, unrelated channel to Soniox.
	if info.ChannelType != constant.ChannelTypeCustom || strings.TrimRight(info.ChannelBaseUrl, "/") != "https://stt-rt.soniox.com" || info.ApiKey == "" {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "Soniox channel not configured"})
		return
	}
	ratio, ok := ratio_setting.GetConfiguredModelRatio(info.OriginModelName)
	if !ok || ratio < 0 || ratio_setting.GetAudioRatio(info.OriginModelName) <= 0 || !ratio_setting.ContainsAudioCompletionRatio(info.OriginModelName) || ratio_setting.GetAudioCompletionRatio(info.OriginModelName) <= 0 {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "Soniox pricing not configured"})
		return
	}
	info.PriceData.ModelRatio = ratio
	info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(c, info)
	info.IsStream = true
	info.ForcePreConsume = true
	// Reserve six seconds at a time instead of writing to the wallet per packet.
	const block = 50
	initial := &dto.Usage{PromptTokens: block, TotalTokens: block, PromptTokensDetails: dto.InputTokenDetails{AudioTokens: block}}
	quota, err := service.CalculateAudioQuotaForUsage(info, initial)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid Soniox price"})
		return
	}
	if ratio > 0 && info.PriceData.GroupRatioInfo.GroupRatio > 0 {
		quota = max(1, quota)
		if e := service.PreConsumeBilling(c, quota, info); e != nil {
			c.JSON(e.StatusCode, gin.H{"error": e.ToOpenAIError()})
			return
		}
	}
	session := soniox.NewSession(info.ApiKey)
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
	reservedIn, reservedOut := block, 0
	err = session.Stream(c.Request.Context(), ws, func(in, out int) error {
		if in > reservedIn || out > reservedOut {
			reservedIn = (in + block - 1) / block * block
			reservedOut = (out + block - 1) / block * block
			var next dto.RealtimeUsage
			next.InputTokenDetails.AudioTokens = reservedIn
			next.OutputTokenDetails.AudioTokens = reservedOut
			if err := service.ReserveRealtimeUsage(info, &next); err != nil {
				return errors.New("cannot reserve audio quota")
			}
		}
		return nil
	})
	code := websocket.CloseNormalClosure
	if err != nil {
		code = websocket.ClosePolicyViolation
		payload, _ := common.Marshal(gin.H{"error": err.Error()})
		ws.SetWriteDeadline(time.Now().Add(time.Second))
		_ = ws.WriteMessage(websocket.TextMessage, payload)
	}
	_ = ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, ""), time.Now().Add(time.Second))
}
