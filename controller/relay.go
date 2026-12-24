package controller

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/common/limiter"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/logger"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/relay"
	relaychannel "github.com/dev-fan-sophon/boxai/relay/channel"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	relayconstant "github.com/dev-fan-sophon/boxai/relay/constant"
	"github.com/dev-fan-sophon/boxai/relay/helper"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/service/relayconvert"
	"github.com/dev-fan-sophon/boxai/setting"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/samber/lo"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/shopspring/decimal"
)

func relayHandler(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	var err *types.NewAPIError
	switch info.RelayMode {
	case relayconstant.RelayModeImagesGenerations, relayconstant.RelayModeImagesEdits:
		err = relay.ImageHelper(c, info)
	case relayconstant.RelayModeAudioSpeech:
		fallthrough
	case relayconstant.RelayModeAudioTranslation:
		fallthrough
	case relayconstant.RelayModeAudioTranscription:
		err = relay.AudioHelper(c, info)
	case relayconstant.RelayModeRerank:
		err = relay.RerankHelper(c, info)
	case relayconstant.RelayModeEmbeddings:
		err = relay.EmbeddingHelper(c, info)
	case relayconstant.RelayModeResponses, relayconstant.RelayModeResponsesCompact:
		err = relay.ResponsesHelper(c, info)
	case relayconstant.RelayModeAlphaSearch:
		err = relay.AlphaSearchHelper(c, info)
	case relayconstant.RelayModeToolsSearch, relayconstant.RelayModeToolsFetch:
		err = relay.DeepSeekToolsHelper(c, info)
	default:
		err = relay.TextHelper(c, info)
	}
	return err
}

func geminiRelayHandler(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	var err *types.NewAPIError
	if strings.Contains(c.Request.URL.Path, "embed") {
		err = relay.GeminiEmbeddingHandler(c, info)
	} else {
		err = relay.GeminiHelper(c, info)
	}
	return err
}

func Relay(c *gin.Context, relayFormat types.RelayFormat) {

	requestId := c.GetString(common.RequestIdKey)
	//group := common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
	//originalModel := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)

	var (
		newAPIError *types.NewAPIError
		ws          *websocket.Conn
		outcomeInfo *relaycommon.RelayInfo
	)
	defer func() {
		success := newAPIError == nil && outcomeInfo != nil && c.Request.Context().Err() == nil
		if outcomeInfo != nil {
			status := outcomeInfo.StreamStatus
			if status != nil {
				success = success && status.IsNormalEnd() && status.EndError == nil && !status.HasErrors()
			} else if outcomeInfo.IsStream {
				// A streaming adaptor without a protocol outcome is not proven successful.
				success = false
			}
		}
		c.Set(limiter.RelayOutcomeKey, success)
	}()

	if relayFormat == types.RelayFormatOpenAIRealtime {
		var err error
		ws, err = upgrader.Upgrade(c.Writer, c.Request, nil)
		if err != nil {
			helper.WssError(c, ws, types.NewError(err, types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry()).ToOpenAIError())
			return
		}
		defer ws.Close()
	}

	defer func() {
		if newAPIError != nil {
			logger.LogError(c, fmt.Sprintf("relay error: %s", common.LocalLogPreview(newAPIError.Error())))
			if retryAfter := c.GetInt(relaychannel.UpstreamRetryAfterKey); retryAfter > 0 && !types.IsSkipRetryError(newAPIError) {
				c.Header("Retry-After", strconv.Itoa(retryAfter))
			}
			newAPIError.SetMessage(common.MessageWithRequestId(newAPIError.Error(), requestId))
			upstreamURLs := service.UpstreamAddresses(c)
			if relayFormat != types.RelayFormatOpenAIRealtime && helper.StreamResponseCommitted(c) &&
				strings.HasPrefix(c.Writer.Header().Get("Content-Type"), "text/event-stream") {
				helper.StreamErrorData(c, relayFormat, newAPIError)
				return
			}
			if relayFormat != types.RelayFormatOpenAIRealtime {
				// A stream that failed before any byte was sent still answers with JSON.
				c.Header("Content-Type", "application/json; charset=utf-8")
			}
			switch relayFormat {
			case types.RelayFormatOpenAIRealtime:
				helper.WssError(c, ws, newAPIError.ToOpenAIError(upstreamURLs...))
			case types.RelayFormatClaude:
				c.JSON(newAPIError.StatusCode, gin.H{
					"type":  "error",
					"error": newAPIError.ToClaudeError(upstreamURLs...),
				})
			default:
				c.JSON(newAPIError.StatusCode, gin.H{
					"error": newAPIError.ToOpenAIError(upstreamURLs...),
				})
			}
		}
	}()

	request, err := helper.GetAndValidateRequest(c, relayFormat)
	if err != nil {
		// Map "request body too large" to 413 so clients can handle it correctly
		if common.IsRequestBodyTooLargeError(err) || errors.Is(err, common.ErrRequestBodyTooLarge) {
			newAPIError = types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
		} else {
			newAPIError = types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
		}
		return
	}

	if err := relayconvert.ApplyModelModifiers(c, request); err != nil {
		newAPIError = types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
		return
	}

	relayInfo, err := relaycommon.GenRelayInfo(c, relayFormat, request, ws)
	outcomeInfo = relayInfo
	if err != nil {
		newAPIError = types.NewError(err, types.ErrorCodeGenRelayInfoFailed)
		return
	}
	// Queues the attempt chain for availability monitoring; never blocks.
	defer func() {
		service.RecordRelayAttempts(c, relayInfo, newAPIError)
	}()

	// Claude clients time out a stream that stays silent; keep it alive while
	// media is fetched, billing is prepared and channels are retried.
	generalSettings := operation_setting.GetGeneralSetting()
	if relayFormat == types.RelayFormatClaude && relayInfo.IsStream && generalSettings.PingIntervalEnabled {
		stopKeepAlive := helper.StartStreamKeepAlive(c, time.Duration(generalSettings.PingIntervalSeconds)*time.Second)
		defer stopKeepAlive()
	}

	needSensitiveCheck := setting.ShouldCheckPromptSensitive()
	needCountToken := constant.CountToken
	// Avoid building huge CombineText (strings.Join) when token counting and sensitive check are both disabled.
	var meta *types.TokenCountMeta
	if needSensitiveCheck || needCountToken {
		meta = request.GetTokenCountMeta()
	} else {
		meta = fastTokenCountMetaForPricing(request)
	}

	if needSensitiveCheck && meta != nil {
		contains, words := service.CheckSensitiveText(meta.CombineText)
		if contains {
			service.RequestPolicy(c).AddEvent(service.PolicyEvent{ErrorCode: string(types.ErrorCodeSensitiveWordsDetected), ErrorSource: "local", Decision: service.PolicyDecision{Action: "stop", Reason: "local_rejection", Source: "global"}, Health: "unchanged"})
			logger.LogWarn(c, fmt.Sprintf("user sensitive words detected: %s", strings.Join(words, ", ")))
			newAPIError = types.NewError(err, types.ErrorCodeSensitiveWordsDetected)
			return
		}
	}

	tokens, err := service.EstimateRequestToken(c, meta, relayInfo)
	if err != nil {
		if errors.Is(err, common.ErrInvalidAudioInput) {
			newAPIError = types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		} else {
			newAPIError = types.NewError(err, types.ErrorCodeCountTokenFailed)
		}
		return
	}

	relayInfo.SetEstimatePromptTokens(tokens)

	priceData, err := helper.ModelPriceHelper(c, relayInfo, tokens, meta)
	if err != nil {
		newAPIError = types.NewError(err, types.ErrorCodeModelPriceError, types.ErrOptionWithStatusCode(http.StatusBadRequest))
		return
	}
	if c.GetBool("playground_managed_search") {
		reserve, clamp := service.ManagedXAISearchReservationQuota(relayInfo.OriginModelName, playgroundSearchReservedToolCalls, priceData.GroupRatioInfo.GroupRatio)
		combined, combinedClamp := common.QuotaFromDecimalChecked(decimal.NewFromInt(int64(priceData.QuotaToPreConsume)).Add(decimal.NewFromInt(int64(reserve))))
		priceData.QuotaToPreConsume = combined
		relayInfo.ForcePreConsume = true
		if clamp != nil {
			relayInfo.QuotaClamp = clamp
		} else if combinedClamp != nil {
			relayInfo.QuotaClamp = combinedClamp
		}
	}

	// common.SetContextKey(c, constant.ContextKeyTokenCountMeta, meta)

	if priceData.FreeModel && !c.GetBool("playground_managed_search") {
		logger.LogInfo(c, fmt.Sprintf("模型 %s 免费，跳过预扣费", relayInfo.OriginModelName))
	} else {
		newAPIError = service.PreConsumeBilling(c, priceData.QuotaToPreConsume, relayInfo)
		if newAPIError != nil {
			// Refused before any channel attempt, such as for an empty
			// wallet: write the error log the request would otherwise lack,
			// so support sees why the user's call failed.
			service.RecordRequestPolicyTermination(c, newAPIError)
			processChannelError(c, *types.NewChannelError(c.GetInt("channel_id"), c.GetInt("channel_type"), c.GetString("channel_name"), common.GetContextKeyBool(c, constant.ContextKeyChannelIsMultiKey), common.GetContextKeyString(c, constant.ContextKeyChannelKey), c.GetBool("auto_ban")), newAPIError)
			return
		}
	}

	defer func() {
		// Only return quota if downstream failed and quota was actually pre-consumed
		if newAPIError != nil {
			newAPIError = service.NormalizeViolationFeeError(newAPIError)
			if relayInfo.Billing != nil {
				relayInfo.Billing.Refund(c)
			}
			service.ChargeViolationFeeIfNeeded(c, relayInfo, newAPIError)
		}
	}()

	retryParam := &service.RetryParam{
		Ctx:         c,
		TokenGroup:  relayInfo.TokenGroup,
		ModelName:   relayInfo.OriginModelName,
		RequestPath: c.Request.URL.Path,
	}
	relayInfo.RetryIndex = 0
	relayInfo.LastError = nil

	// sameChannel is set when the next attempt should use another key of the
	// channel that just failed before moving to another channel. leaveChannel
	// reverses that order: another channel first, the same one only without it.
	var sameChannel *model.Channel
	var leaveChannel bool
	for attempt := 0; attempt <= common.RetryTimes; attempt++ {
		relayInfo.RetryIndex = attempt
		channel, channelErr := getChannel(c, relayInfo, retryParam, sameChannel, leaveChannel)
		sameChannel = nil
		if channelErr != nil {
			logger.LogError(c, channelErr.Error())
			if newAPIError == nil {
				newAPIError = channelErr
			}
			break
		}

		addUsedChannel(c, channel.Id)
		if billingErr := service.PrepareTieredBillingForSelectedGroup(c, relayInfo); billingErr != nil {
			newAPIError = billingErr
			break
		}

		bodyStorage, bodyErr := common.GetBodyStorage(c)
		if bodyErr != nil {
			// Ensure consistent 413 for oversized bodies even when error occurs later (e.g., retry path)
			if common.IsRequestBodyTooLargeError(bodyErr) || errors.Is(bodyErr, common.ErrRequestBodyTooLarge) {
				newAPIError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
			} else {
				newAPIError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
			}
			break
		}
		c.Request.Body = io.NopCloser(bodyStorage)

		switch relayFormat {
		case types.RelayFormatOpenAIRealtime:
			newAPIError = relay.WssHelper(c, relayInfo)
		case types.RelayFormatClaude:
			newAPIError = relay.ClaudeHelper(c, relayInfo)
		case types.RelayFormatGemini:
			newAPIError = geminiRelayHandler(c, relayInfo)
		default:
			newAPIError = relayHandler(c, relayInfo)
		}

		if newAPIError == nil {
			service.MarkRequestPolicySuccess(c, relayInfo.StreamStatus)
			service.RecordKeySuccess(c)
			relayInfo.LastError = nil
			return
		}

		newAPIError = service.NormalizeViolationFeeError(newAPIError)
		newAPIError = service.ClassifyRelayRequestCancellation(c.Request.Context(), newAPIError, common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime))
		relayInfo.LastError = newAPIError
		service.NormalizeRelayServiceFault(newAPIError)

		decision := decideRelayRetry(c, newAPIError, common.RetryTimes-attempt)
		service.RecordPolicyFailure(c, channel.Id, newAPIError, decision)
		c.Set("relay_retry_attempt", true)
		service.RecordKeyFailure(c, channel, newAPIError)
		processChannelError(c, *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, common.GetContextKeyString(c, constant.ContextKeyChannelKey), channel.GetAutoBan()), newAPIError)

		if decision.Action != "retry" {
			break
		}
		if cached, err := model.CacheGetChannel(channel.Id); err == nil && cached.Status == common.ChannelStatusEnabled && service.NextKeyOnSameChannel(c, cached) {
			sameChannel = cached
			leaveChannel = decision.Reason == retryReasonFirstTokenTimeout || decision.Reason == retryReasonUpstream400
		}
	}

	useChannel := c.GetStringSlice("use_channel")
	if len(useChannel) > 1 {
		retryLogStr := fmt.Sprintf("重试：%s", strings.Trim(strings.Join(strings.Fields(fmt.Sprint(useChannel)), "->"), "[]"))
		logger.LogInfo(c, retryLogStr)
	}
	if newAPIError != nil {
		newAPIError = service.ClassifyRelayRequestCancellation(c.Request.Context(), newAPIError, common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime))
		service.RecordRequestPolicyTermination(c, newAPIError)
		c.Set("relay_retry_attempt", false)
		processChannelError(c, *types.NewChannelError(c.GetInt("channel_id"), c.GetInt("channel_type"), c.GetString("channel_name"), common.GetContextKeyBool(c, constant.ContextKeyChannelIsMultiKey), common.GetContextKeyString(c, constant.ContextKeyChannelKey), c.GetBool("auto_ban")), newAPIError)
	}
}

var upgrader = websocket.Upgrader{
	Subprotocols: []string{"realtime"}, // WS 握手支持的协议，如果有使用 Sec-WebSocket-Protocol，则必须在此声明对应的 Protocol TODO add other protocol
	CheckOrigin: func(r *http.Request) bool {
		return true // 允许跨域
	},
}

func addUsedChannel(c *gin.Context, channelId int) {
	useChannel := c.GetStringSlice("use_channel")
	useChannel = append(useChannel, fmt.Sprintf("%d", channelId))
	c.Set("use_channel", useChannel)
}

func fastTokenCountMetaForPricing(request dto.Request) *types.TokenCountMeta {
	if request == nil {
		return &types.TokenCountMeta{}
	}
	meta := &types.TokenCountMeta{
		TokenType: types.TokenTypeTokenizer,
	}
	switch r := request.(type) {
	case *dto.GeneralOpenAIRequest:
		maxCompletionTokens := lo.FromPtrOr(r.MaxCompletionTokens, uint(0))
		maxTokens := lo.FromPtrOr(r.MaxTokens, uint(0))
		if maxCompletionTokens > maxTokens {
			meta.MaxTokens = int(maxCompletionTokens)
		} else {
			meta.MaxTokens = int(maxTokens)
		}
	case *dto.OpenAIResponsesRequest:
		meta.MaxTokens = int(lo.FromPtrOr(r.MaxOutputTokens, uint(0)))
	case *dto.ClaudeRequest:
		meta.MaxTokens = int(lo.FromPtr(r.MaxTokens))
	case *dto.ImageRequest:
		// Pricing for image requests depends on ImagePriceRatio; safe to compute even when CountToken is disabled.
		return r.GetTokenCountMeta()
	default:
		// Best-effort: leave CombineText empty to avoid large allocations.
	}
	return meta
}

// getChannel selects the channel of the next attempt. A non-nil sameChannel
// keeps the request on that channel so another of its keys is tried; with
// leaveChannel that happens only when no other channel can take the request.
func getChannel(c *gin.Context, info *relaycommon.RelayInfo, retryParam *service.RetryParam, sameChannel *model.Channel, leaveChannel bool) (*model.Channel, *types.NewAPIError) {
	var channel *model.Channel
	var selectGroup string
	var err error
	if sameChannel != nil && leaveChannel {
		channel, selectGroup, err = service.CacheGetRandomSatisfiedChannel(retryParam)
	}
	if sameChannel != nil && channel == nil {
		previousKey := service.KeySelectionFor(c, sameChannel.Id).Attempted
		service.RequestPolicy(c).BeginAttempt(sameChannel, info.UsingGroup)
		if newAPIError := middleware.SetupContextForSelectedChannel(c, sameChannel, info.OriginModelName); newAPIError != nil {
			return nil, newAPIError
		}
		service.RequestPolicy(c).AddEvent(service.PolicyEvent{ChannelID: sameChannel.Id, Decision: service.PolicyDecision{
			Action: "key_switch",
			Reason: fmt.Sprintf("tried_keys_%v_next_key_%d", previousKey, common.GetContextKeyInt(c, constant.ContextKeyChannelMultiKeyIndex)),
			Source: "key_health",
		}})
		return sameChannel, nil
	}
	if info.ChannelMeta == nil {
		autoBan := c.GetBool("auto_ban")
		autoBanInt := 1
		if !autoBan {
			autoBanInt = 0
		}
		channel := &model.Channel{
			Id:      c.GetInt("channel_id"),
			Type:    c.GetInt("channel_type"),
			Name:    c.GetString("channel_name"),
			AutoBan: &autoBanInt,
		}
		service.RequestPolicy(c).BeginAttempt(channel, info.UsingGroup)
		return channel, nil
	}
	if channel == nil {
		channel, selectGroup, err = service.CacheGetRandomSatisfiedChannel(retryParam)
	}
	if errors.Is(err, service.ErrModelRouteNotConfigured) {
		return nil, types.NewErrorWithStatusCode(err, types.ErrorCodeGetChannelFailed, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
	}
	if err != nil {
		return nil, types.NewError(fmt.Errorf("获取分组 %s 下模型 %s 的可用渠道失败（retry）: %s", selectGroup, info.OriginModelName, err.Error()), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
	}
	if channel == nil {
		return nil, types.NewError(fmt.Errorf("分组 %s 下模型 %s 的可用渠道不存在（retry）", selectGroup, info.OriginModelName), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
	}

	info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(c, info)

	service.RequestPolicy(c).BeginAttempt(channel, selectGroup)
	newAPIError := middleware.SetupContextForSelectedChannel(c, channel, info.OriginModelName)
	if newAPIError != nil {
		return nil, newAPIError
	}
	return channel, nil
}

const relayUpstream400RetriedKey = "relay_upstream_400_retried"

// Failures that belong to the whole channel rather than to one of its keys:
// the retry leaves the channel. Two 30-second timeouts on keys of one slow
// upstream would otherwise spend the failover time before a backup is tried.
const (
	retryReasonFirstTokenTimeout = "first_token_timeout"
	retryReasonUpstream400       = "upstream_400_second_channel"
)

func shouldRetry(c *gin.Context, openaiErr *types.NewAPIError, retryTimes int) bool {
	return decideRelayRetry(c, openaiErr, retryTimes).Action == "retry"
}

// decideRelayRetry is the single retry decision for relay attempts. Its reason
// is recorded in the request policy decision events of the log details.
func decideRelayRetry(c *gin.Context, openaiErr *types.NewAPIError, retryTimes int) service.PolicyDecision {
	stop := func(reason, source string) service.PolicyDecision {
		return service.PolicyDecision{Action: "stop", Reason: reason, Source: source}
	}
	retry := func(reason, source string) service.PolicyDecision {
		return service.PolicyDecision{Action: "retry", Reason: reason, Source: source}
	}
	switch {
	case openaiErr == nil:
		return stop("request_completed", "system")
	case retryTimes <= 0:
		return stop("attempt_budget_exhausted", "global")
	case failoverTimeExceeded(c):
		return stop("failover_time_exceeded", "global")
	case c.Request != nil && c.Request.Context().Err() != nil:
		return stop("client_gone", "system")
	case c.Writer != nil && c.Writer.Written():
		return stop("response_started", "system")
	case c.GetBool("playground_managed_search"):
		return stop("managed_search", "system")
	case service.ShouldSkipRetryAfterChannelAffinityFailure(c):
		source := service.RequestPolicy(c).SessionModeSource
		if source == "" {
			source = "session_rule"
		}
		return stop("strict_session", source)
	case types.IsSkipRetryError(openaiErr):
		// An upstream 400 is usually a bad payload, but a misconfigured channel
		// rejects every request with 400 too. One other channel tells them
		// apart without replaying a truly bad request across every tier.
		_, pinned := c.Get("specific_channel_id")
		if !pinned && openaiErr.Diagnostic() != nil && openaiErr.OriginalStatusCode() == http.StatusBadRequest &&
			openaiErr.PublicCode() == "invalid_request_error" && !c.GetBool(relayUpstream400RetriedKey) {
			c.Set(relayUpstream400RetriedKey, true)
			return retry(retryReasonUpstream400, "system")
		}
		return stop("non_retryable_error", "system")
	}
	if _, ok := c.Get("specific_channel_id"); ok {
		return stop("pinned_channel", "channel_constraint")
	}
	if types.IsChannelError(openaiErr) {
		return retry("channel_error", "system")
	}
	if openaiErr.GetErrorCode() == types.ErrorCodeFirstTokenTimeout {
		// Nothing reached the client, so another channel can still answer.
		return retry(retryReasonFirstTokenTimeout, "system")
	}
	code := openaiErr.OriginalStatusCode()
	// A bad payload, policy rejection or oversized body cannot be repaired by
	// retrying it. Admin status ranges must not override that contract.
	if code == 400 || code == 413 || code == 422 {
		return stop("status_not_retryable", "system")
	}
	if code >= 200 && code < 300 {
		return stop("system_retry_exclusion", "system")
	}
	if code < 100 || code > 599 {
		return retry("unrecognized_status", "system")
	}
	if operation_setting.IsAlwaysSkipRetryCode(openaiErr.GetErrorCode()) {
		return stop("system_retry_exclusion", "system")
	}
	if operation_setting.ShouldRetryByStatusCode(code) {
		return retry("retry_status_matched", "global")
	}
	return stop("status_not_retryable", "global")
}

// failoverTimeExceeded reports whether the request already spent the
// configured failover wall time, counted from the request start.
func failoverTimeExceeded(c *gin.Context) bool {
	if common.RelayFailoverMaxSeconds <= 0 {
		return false
	}
	started := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	return !started.IsZero() && time.Since(started) > time.Duration(common.RelayFailoverMaxSeconds)*time.Second
}

func processChannelError(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError) {
	if service.IsRelayRequestCancellation(err) {
		logger.LogInfo(c, fmt.Sprintf("relay request ended (channel #%d, code: %s)", channelError.ChannelId, err.PublicCode()))
	} else {
		logger.LogError(c, fmt.Sprintf("channel error (channel #%d, status code: %d): %s", channelError.ChannelId, err.StatusCode, common.LocalLogPreview(err.Error())))
	}
	if c.GetBool("relay_retry_attempt") {
		attempts, _ := c.Get("relay_attempt_errors")
		records, _ := attempts.([]map[string]any)
		records = append(records, map[string]any{
			"channel_id": channelError.ChannelId, "status_code": err.OriginalStatusCode(),
			"error_code": err.GetErrorCode(), "upstream_request_id": c.GetString(common.UpstreamRequestIdKey),
			"retry_after": c.GetInt(relaychannel.UpstreamRetryAfterKey),
		})
		c.Set("relay_attempt_errors", records)
	}
	// 不要使用context获取渠道信息，异步处理时可能会出现渠道信息不一致的情况
	// do not use context to get channel info, there may be inconsistent channel info when processing asynchronously
	if service.ShouldDisableChannel(err) && channelError.AutoBan {
		gopool.Go(func() {
			service.DisableChannel(channelError, err.ErrorWithStatusCode())
		})
	}

	if constant.ErrorLogEnabled && types.IsRecordErrorLog(err) && !c.GetBool("relay_retry_attempt") {
		// 保存错误日志到mysql中
		userId := c.GetInt("id")
		tokenName := c.GetString("token_name")
		modelName := c.GetString("original_model")
		tokenId := c.GetInt("token_id")
		userGroup := c.GetString("group")
		channelId := c.GetInt("channel_id")
		other := make(map[string]interface{})
		if c.Request != nil && c.Request.URL != nil {
			other["request_path"] = c.Request.URL.Path
		}
		other["error_type"] = err.GetErrorType()
		other["error_code"] = err.PublicCode()
		other["error_class"] = err.PublicCode()
		other["status_code"] = err.StatusCode
		other["channel_id"] = channelId
		other["channel_name"] = c.GetString("channel_name")
		other["channel_type"] = c.GetInt("channel_type")
		adminInfo := make(map[string]interface{})
		if metadata, exists := c.Get("image_request_metadata"); exists {
			if details, ok := metadata.(map[string]any); ok {
				adminInfo["image_request_metadata"] = details
			}
		}
		if diagnostic := err.Diagnostic(); diagnostic != nil {
			diagnostic["attempted_channel_ids"] = c.GetStringSlice("use_channel")
			adminInfo["diagnostic_error"] = diagnostic
		}
		adminInfo["use_channel"] = c.GetStringSlice("use_channel")
		if attempts, exists := c.Get("relay_attempt_errors"); exists {
			adminInfo["attempts"] = attempts
		}
		isMultiKey := common.GetContextKeyBool(c, constant.ContextKeyChannelIsMultiKey)
		if isMultiKey {
			adminInfo["is_multi_key"] = true
			adminInfo["multi_key_index"] = common.GetContextKeyInt(c, constant.ContextKeyChannelMultiKeyIndex)
		}
		service.AppendChannelAffinityAdminInfo(c, adminInfo)
		service.AppendRequestPolicyAdminInfo(c, adminInfo)
		other["admin_info"] = adminInfo
		startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
		if startTime.IsZero() {
			startTime = time.Now()
		}
		useTimeSeconds := int(time.Since(startTime).Seconds())
		model.RecordErrorLog(c, userId, channelId, modelName, tokenName, err.MaskSensitiveErrorWithStatusCode(service.UpstreamAddresses(c)...), tokenId, useTimeSeconds, common.GetContextKeyBool(c, constant.ContextKeyIsStream), userGroup, other)
	}

}

func RelayNotImplemented(c *gin.Context) {
	err := types.OpenAIError{
		Message: "API not implemented",
		Type:    "new_api_error",
		Param:   "",
		Code:    "api_not_implemented",
	}
	c.JSON(http.StatusNotImplemented, gin.H{
		"error": err,
	})
}

func RelayNotFound(c *gin.Context) {
	err := types.OpenAIError{
		Message: fmt.Sprintf("Invalid URL (%s %s)", c.Request.Method, c.Request.URL.Path),
		Type:    "invalid_request_error",
		Param:   "",
		Code:    "",
	}
	c.JSON(http.StatusNotFound, gin.H{
		"error": err,
	})
}

func RelayTaskFetch(c *gin.Context) {
	relayInfo, err := relaycommon.GenRelayInfo(c, types.RelayFormatTask, nil, nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, &dto.TaskError{
			Code:       "gen_relay_info_failed",
			Message:    err.Error(),
			StatusCode: http.StatusInternalServerError,
		})
		return
	}
	if taskErr := relay.RelayTaskFetch(c, relayInfo.RelayMode); taskErr != nil {
		respondTaskError(c, taskErr)
	}
}

// maxTaskRequestBodyBytes mirrors Ark's create-task body limit (64 MB). Media
// must travel as URLs or file ids, never inlined: the upstream answers a larger
// body with 413, and a reseller may report that as a retryable gateway error.
const maxTaskRequestBodyBytes = 64 << 20

func RelayTask(c *gin.Context) {
	relayInfo, err := relaycommon.GenRelayInfo(c, types.RelayFormatTask, nil, nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, &dto.TaskError{
			Code:       "gen_relay_info_failed",
			Message:    err.Error(),
			StatusCode: http.StatusInternalServerError,
		})
		return
	}

	if taskErr := relay.ResolveOriginTask(c, relayInfo); taskErr != nil {
		respondTaskError(c, taskErr)
		return
	}

	var result *relay.TaskSubmitResult
	var taskErr *dto.TaskError
	var lastUpstreamError *types.NewAPIError
	defer func() {
		if taskErr != nil && relayInfo.Billing != nil {
			relayInfo.Billing.Refund(c)
		}
	}()
	defer func() {
		var finalErr *types.NewAPIError
		if taskErr != nil {
			finalErr = taskPolicyError(taskErr)
		}
		service.RecordRelayAttempts(c, relayInfo, finalErr)
	}()

	retryParam := &service.RetryParam{
		Ctx:         c,
		TokenGroup:  relayInfo.TokenGroup,
		ModelName:   relayInfo.OriginModelName,
		RequestPath: c.Request.URL.Path,
	}

	for attempt := 0; attempt <= common.RetryTimes; attempt++ {
		var channel *model.Channel

		if lockedCh, ok := relayInfo.LockedChannel.(*model.Channel); ok && lockedCh != nil {
			channel = lockedCh
			if attempt == 0 {
				service.RequestPolicy(c).BeginAttempt(channel, relayInfo.UsingGroup)
			}
			if attempt > 0 {
				// A continuation belongs to its original channel. Never submit
				// it again merely because no alternative channel is possible.
				break
			}
		} else {
			var channelErr *types.NewAPIError
			channel, channelErr = getChannel(c, relayInfo, retryParam, nil, false)
			if channelErr != nil {
				logger.LogError(c, channelErr.Error())
				if taskErr == nil {
					taskErr = service.TaskErrorWrapperLocal(channelErr.Err, "get_channel_failed", channelErr.StatusCode)
				}
				break
			}
		}

		addUsedChannel(c, channel.Id)
		bodyStorage, bodyErr := common.GetBodyStorage(c)
		if bodyErr != nil {
			if common.IsRequestBodyTooLargeError(bodyErr) || errors.Is(bodyErr, common.ErrRequestBodyTooLarge) {
				taskErr = service.TaskErrorWrapperLocal(bodyErr, "read_request_body_failed", http.StatusRequestEntityTooLarge)
			} else {
				taskErr = service.TaskErrorWrapperLocal(bodyErr, "read_request_body_failed", http.StatusBadRequest)
			}
			break
		}
		// Ark rejects a create-task body over 64 MB with 413, which its resellers
		// may surface as a retryable gateway error. Fail here instead: the size is
		// a property of the request, so every attempt would fail the same way.
		if size := bodyStorage.Size(); size > maxTaskRequestBodyBytes {
			taskErr = service.TaskErrorWrapperLocal(
				fmt.Errorf("request body is %d bytes; media references must be URLs or file ids (limit %d bytes)", size, maxTaskRequestBodyBytes),
				"request_too_large",
				http.StatusRequestEntityTooLarge,
			)
			break
		}
		c.Request.Body = io.NopCloser(bodyStorage)

		result, taskErr = relay.RelayTaskSubmit(c, relayInfo)
		if taskErr == nil {
			break
		}

		if !taskErr.LocalError {
			lastUpstreamError = types.NewOpenAIError(errors.New(taskErr.Message), types.ErrorCode(taskErr.Code), taskErr.StatusCode)
			service.NormalizeRelayServiceFault(lastUpstreamError)
			c.Set("relay_retry_attempt", true)
			processChannelError(c,
				*types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey,
					common.GetContextKeyString(c, constant.ContextKeyChannelKey), channel.GetAutoBan()),
				lastUpstreamError)
		}

		willRetry := shouldRetryTaskRelay(c, channel.Id, taskErr, common.RetryTimes-attempt)
		decision := service.PolicyDecision{Action: "stop", Reason: "task_not_retryable", Source: "system"}
		if willRetry {
			decision = service.PolicyDecision{Action: "retry", Reason: "task_rejected_before_creation", Source: "system"}
		}
		service.RecordPolicyFailure(c, channel.Id, taskPolicyError(taskErr), decision)
		if !willRetry {
			break
		}
		// The upstream answered this submission with a rejection, so it did not
		// create a task: the next attempt may replay this channel when no
		// untried channel can serve the model.
		retryParam.AllowReplay = true
	}

	useChannel := c.GetStringSlice("use_channel")
	if len(useChannel) > 1 {
		retryLogStr := fmt.Sprintf("重试：%s", strings.Trim(strings.Join(strings.Fields(fmt.Sprint(useChannel)), "->"), "[]"))
		logger.LogInfo(c, retryLogStr)
	}

	// ── 成功：先持久化已被上游接受的任务，再结算和记录日志。任务行是
	// 终态计费恢复的 durable anchor，不能晚于提交结算。
	if taskErr == nil {
		task := model.InitTask(result.Platform, relayInfo)
		task.PrivateData.UpstreamTaskID = result.UpstreamTaskID
		task.PrivateData.BillingSource = relayInfo.BillingSource
		task.PrivateData.BillingOperationKey = relayInfo.BillingOperationKey
		task.PrivateData.SubscriptionId = relayInfo.SubscriptionId
		task.PrivateData.SubscriptionUsageGeneration = relayInfo.SubscriptionUsageGeneration
		task.PrivateData.TokenId = relayInfo.TokenId
		task.PrivateData.NodeName = common.NodeName
		task.PrivateData.BillingContext = &model.TaskBillingContext{
			ModelPrice:      relayInfo.PriceData.ModelPrice,
			GroupRatio:      relayInfo.PriceData.GroupRatioInfo.GroupRatio,
			ModelRatio:      relayInfo.PriceData.ModelRatio,
			OtherRatios:     relayInfo.PriceData.OtherRatios(),
			OriginModelName: relayInfo.OriginModelName,
			PerCallBilling:  common.StringsContains(constant.TaskPricePatches, relayInfo.OriginModelName) || relayInfo.PriceData.UsePrice,
			QuotaPerSecond:  result.QuotaPerSecond,
		}
		task.Quota = result.Quota
		task.PreConsumedQuota = result.Quota
		task.Data = result.TaskData
		task.Action = relayInfo.Action
		if insertErr := task.Insert(); insertErr != nil {
			common.SysError("insert task error: " + insertErr.Error())
			taskErr = service.TaskErrorWrapperLocal(insertErr, "persist_accepted_task_failed", http.StatusInternalServerError)
		} else {
			if settleErr := service.SettleBilling(c, relayInfo, result.Quota); settleErr != nil {
				common.SysError("settle task billing error: " + settleErr.Error())
			}
			service.MarkRequestPolicySuccess(c, nil)
			service.LogTaskConsumption(c, relayInfo)
		}
	}

	if taskErr != nil {
		service.RecordRequestPolicyTermination(c, taskPolicyError(taskErr))
		if lastUpstreamError != nil && !taskErr.LocalError {
			c.Set("relay_retry_attempt", false)
			processChannelError(c, *types.NewChannelError(c.GetInt("channel_id"), c.GetInt("channel_type"), c.GetString("channel_name"), common.GetContextKeyBool(c, constant.ContextKeyChannelIsMultiKey), common.GetContextKeyString(c, constant.ContextKeyChannelKey), c.GetBool("auto_ban")), lastUpstreamError)
		}
		respondTaskError(c, taskErr)
	}
}

// taskPolicyError adapts a task error for the request policy decision record.
func taskPolicyError(taskErr *dto.TaskError) *types.NewAPIError {
	if taskErr.LocalError {
		return types.NewErrorWithStatusCode(errors.New(taskErr.Message), types.ErrorCode(taskErr.Code), taskErr.StatusCode, types.ErrOptionWithSkipRetry())
	}
	return types.NewOpenAIError(errors.New(taskErr.Message), types.ErrorCode(taskErr.Code), taskErr.StatusCode)
}

// Task errors use the same safe public contract as synchronous relay errors.
func respondTaskError(c *gin.Context, taskErr *dto.TaskError) {
	response := *taskErr
	if !taskErr.LocalError {
		fault := types.NewOpenAIError(errors.New(taskErr.Message), types.ErrorCode(taskErr.Code), taskErr.StatusCode)
		service.NormalizeRelayServiceFault(fault)
		response.Code, response.Message, response.StatusCode = string(fault.PublicCode()), fault.PublicMessage(service.UpstreamAddresses(c)...), fault.StatusCode
		response.Data = nil
	}
	if retryAfter := c.GetInt(relaychannel.UpstreamRetryAfterKey); retryAfter > 0 && response.StatusCode == http.StatusTooManyRequests {
		c.Header("Retry-After", strconv.Itoa(retryAfter))
	}
	c.JSON(response.StatusCode, response)
}

func shouldRetryTaskRelay(c *gin.Context, channelId int, taskErr *dto.TaskError, retryTimes int) bool {
	if taskErr == nil || taskErr.LocalError || c.Request != nil && c.Request.Context().Err() != nil || c.Writer != nil && c.Writer.Written() {
		return false
	}
	if service.ShouldSkipRetryAfterChannelAffinityFailure(c) {
		return false
	}
	if retryTimes <= 0 {
		return false
	}
	if _, ok := c.Get("specific_channel_id"); ok {
		return false
	}
	// Submission is not idempotent. A transport failure or a timeout can happen
	// after acceptance; replaying one could create and charge a second task.
	// Only rejections the upstream itself answered may be replayed: an explicit
	// rate limit, or a gateway error response (502/503) that means the upstream
	// refused the submission before it created a task. A 500 (transport
	// failure, including our own timeout) and a 504 stay single-attempt.
	switch taskErr.StatusCode {
	case http.StatusTooManyRequests, http.StatusBadGateway, http.StatusServiceUnavailable:
		return true
	}
	return false
}
