package relay

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/relay/channel"
	"github.com/dev-fan-sophon/boxai/relay/channel/task/taskcommon"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	relayconstant "github.com/dev-fan-sophon/boxai/relay/constant"
	"github.com/dev-fan-sophon/boxai/relay/helper"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
)

type TaskSubmitResult struct {
	UpstreamTaskID string
	TaskData       []byte
	Platform       constant.TaskPlatform
	Quota          int
	QuotaPerSecond int
}

// ResolveOriginTask 处理基于已有任务的提交（remix / continuation）：
// 查找原始任务、从中提取模型名称、将渠道锁定到原始任务的渠道
// （通过 info.LockedChannel，重试时复用同一渠道并轮换 key），
// 以及提取 OtherRatios（时长、分辨率）。
// 该函数在控制器的重试循环之前调用一次，其结果通过 info 字段和上下文持久化。
func ResolveOriginTask(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	// 检测 remix action
	path := c.Request.URL.Path
	if (strings.Contains(path, "/v1/videos/") || strings.Contains(path, "/pg/videos/")) && strings.HasSuffix(path, "/remix") {
		info.Action = constant.TaskActionRemix
	}

	// 提取 remix 任务的 video_id
	if info.Action == constant.TaskActionRemix {
		videoID := c.Param("video_id")
		if strings.TrimSpace(videoID) == "" {
			return service.TaskErrorWrapperLocal(fmt.Errorf("video_id is required"), "invalid_request", http.StatusBadRequest)
		}
		info.OriginTaskID = videoID
	}

	if info.OriginTaskID == "" {
		return nil
	}

	// 查找原始任务
	originTask, exist, err := model.GetByTaskId(info.UserId, info.OriginTaskID)
	if err != nil {
		return service.TaskErrorWrapper(err, "get_origin_task_failed", http.StatusInternalServerError)
	}
	if !exist {
		return service.TaskErrorWrapperLocal(errors.New("task_origin_not_exist"), "task_not_exist", http.StatusBadRequest)
	}

	// 从原始任务推导模型名称
	if info.OriginModelName == "" {
		if originTask.Properties.OriginModelName != "" {
			info.OriginModelName = originTask.Properties.OriginModelName
		} else if originTask.Properties.UpstreamModelName != "" {
			info.OriginModelName = originTask.Properties.UpstreamModelName
		} else {
			var taskData map[string]interface{}
			_ = common.Unmarshal(originTask.Data, &taskData)
			if m, ok := taskData["model"].(string); ok && m != "" {
				info.OriginModelName = m
			}
		}
	}

	// 锁定到原始任务的渠道（重试时复用同一渠道，轮换 key）
	ch, err := model.GetChannelById(originTask.ChannelId, true)
	if err != nil {
		return service.TaskErrorWrapperLocal(err, "channel_not_found", http.StatusBadRequest)
	}
	if ch.Status != common.ChannelStatusEnabled {
		return service.TaskErrorWrapperLocal(errors.New("the channel of the origin task is disabled"), "task_channel_disable", http.StatusBadRequest)
	}
	info.LockedChannel = ch

	if originTask.ChannelId != info.ChannelId {
		key, _, newAPIError := ch.GetNextEnabledKey()
		if newAPIError != nil {
			return service.TaskErrorWrapper(newAPIError, "channel_no_available_key", newAPIError.StatusCode)
		}
		common.SetContextKey(c, constant.ContextKeyChannelKey, key)
		common.SetContextKey(c, constant.ContextKeyChannelType, ch.Type)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, ch.GetBaseURL())
		common.SetContextKey(c, constant.ContextKeyChannelId, originTask.ChannelId)

		info.ChannelBaseUrl = ch.GetBaseURL()
		info.ChannelId = originTask.ChannelId
		info.ChannelType = ch.Type
		info.ApiKey = key
	}

	// 提取 remix 参数（时长、分辨率 → OtherRatios）
	if info.Action == constant.TaskActionRemix {
		if originTask.PrivateData.BillingContext != nil {
			// 新的 remix 逻辑：直接从原始任务的 BillingContext 中提取 OtherRatios（如果存在）
			for s, f := range originTask.PrivateData.BillingContext.OtherRatios {
				info.PriceData.AddOtherRatio(s, f)
			}
		} else {
			// 旧的 remix 逻辑：直接从 task data 解析 seconds 和 size（如果存在）
			var taskData map[string]interface{}
			_ = common.Unmarshal(originTask.Data, &taskData)
			secondsStr, _ := taskData["seconds"].(string)
			seconds, _ := strconv.Atoi(secondsStr)
			if seconds <= 0 {
				seconds = 4
			}
			// 历史任务数据可能包含未经校验的时长，作为计费乘数前必须钳制
			if seconds > relaycommon.MaxTaskDurationSeconds {
				seconds = relaycommon.MaxTaskDurationSeconds
			}
			sizeStr, _ := taskData["size"].(string)
			info.PriceData.AddOtherRatio("seconds", float64(seconds))
			info.PriceData.AddOtherRatio("size", 1)
			if sizeStr == "1792x1024" || sizeStr == "1024x1792" {
				info.PriceData.AddOtherRatio("size", 1.666667)
			}
		}
	}

	return nil
}

// RelayTaskSubmit 完成 task 提交的全部流程（每次尝试调用一次）：
// 刷新渠道元数据 → 确定 platform/adaptor → 验证请求 →
// 估算计费(EstimateBilling) → 计算价格 → 预扣费（仅首次）→
// 构建/发送/解析上游请求 → 提交后计费调整(AdjustBillingOnSubmit)。
// 控制器负责 defer Refund 和成功后 Settle。
func RelayTaskSubmit(c *gin.Context, info *relaycommon.RelayInfo) (*TaskSubmitResult, *dto.TaskError) {
	info.InitChannelMeta(c)

	if taskErr := resolveTaskFileReferences(c); taskErr != nil {
		return nil, taskErr
	}

	// 1. 确定 platform → 创建适配器 → 验证请求
	platform := constant.TaskPlatform(c.GetString("platform"))
	if platform == "" {
		platform = GetTaskPlatform(c)
	}
	platform = taskPlatformForModel(platform, info.OriginModelName)
	adaptor := GetTaskAdaptor(platform)
	if adaptor == nil {
		return nil, service.TaskErrorWrapperLocal(fmt.Errorf("invalid api platform: %s", platform), "invalid_api_platform", http.StatusBadRequest)
	}
	adaptor.Init(info)
	if taskErr := adaptor.ValidateRequestAndSetAction(c, info); taskErr != nil {
		return nil, taskErr
	}

	// 2. 确定模型名称
	modelName := info.OriginModelName
	if modelName == "" {
		modelName = service.CoverTaskActionToModelName(platform, info.Action)
	}

	// 2.5 应用渠道的模型映射（与同步任务对齐）
	info.OriginModelName = modelName
	info.UpstreamModelName = modelName
	if err := helper.ModelMappedHelper(c, info, nil); err != nil {
		return nil, service.TaskErrorWrapperLocal(err, "model_mapping_failed", http.StatusBadRequest)
	}
	mappedPlatform := taskPlatformForModel(platform, info.UpstreamModelName)
	if mappedPlatform != platform {
		platform = mappedPlatform
		adaptor = GetTaskAdaptor(platform)
		if adaptor == nil {
			return nil, service.TaskErrorWrapperLocal(fmt.Errorf("invalid api platform: %s", platform), "invalid_api_platform", http.StatusBadRequest)
		}
		adaptor.Init(info)
	}
	if validator, ok := adaptor.(channel.MappedTaskRequestValidator); ok {
		if taskErr := validator.ValidateMappedRequest(c, info); taskErr != nil {
			return nil, taskErr
		}
	}
	if strings.HasPrefix(c.Request.URL.Path, "/pg/video/") || service.SuperGPTVideoProfiles(info.UpstreamModelName) != nil {
		if taskErr := validatePlaygroundVideoCapability(c, info); taskErr != nil {
			return nil, taskErr
		}
	} else if taskErr := validateSeedanceResolution(c, info); taskErr != nil {
		return nil, taskErr
	}

	// 3. 预生成公开 task ID（仅首次）
	if info.PublicTaskID == "" {
		info.PublicTaskID = model.GenerateTaskID()
	}

	// 4. 价格计算：基础模型价格
	info.OriginModelName = modelName
	priceData, err := helper.ModelPriceHelperPerCall(c, info)
	if err != nil {
		return nil, service.TaskErrorWrapper(err, "model_price_error", http.StatusBadRequest)
	}
	info.PriceData = priceData

	// 5. 计费估算：让适配器根据用户请求提供 OtherRatios（时长、分辨率等）
	//    必须在 ModelPriceHelperPerCall 之后调用（它会重建 PriceData）。
	//    ResolveOriginTask 可能已在 remix 路径中预设了 OtherRatios，此处合并。
	if estimatedRatios := adaptor.EstimateBilling(c, info); len(estimatedRatios) > 0 {
		for k, v := range estimatedRatios {
			info.PriceData.AddOtherRatio(k, v)
		}
	}

	// 5.5 按 token 结算的任务：用预计用量替换"模型倍率/2"的固定预扣额，
	//     与完成后 RecalculateTaskQuotaByTokens 使用相同的倍率，差额只剩估算误差。
	if estimator, ok := adaptor.(channel.TaskUsageEstimator); ok && !info.PriceData.UsePrice && !info.PriceData.FreeModel {
		if tokens, ok := estimator.EstimateUsageTokens(c, info); ok && tokens > 0 {
			quota, clamp := common.QuotaFromFloatChecked(float64(tokens) * info.PriceData.ModelRatio *
				info.PriceData.GroupRatioInfo.GroupRatio * relaycommon.TaskUsagePreChargeMargin)
			info.PriceData.Quota = quota
			noteTaskQuotaClamp(info, clamp)
		}
	}

	// 6. 将 OtherRatios 应用到基础额度（饱和转换，防止溢出成负数）
	var quotaPerSecond int
	if !common.StringsContains(constant.TaskPricePatches, modelName) {
		if info.PriceData.UsePrice && relaycommon.IsSeedanceModel(info.UpstreamModelName) && info.PriceData.HasOtherRatio("seconds") {
			quotaPerSecond = info.PriceData.Quota
		}
		quotaWithRatios := info.PriceData.ApplyOtherRatiosToFloat(float64(info.PriceData.Quota))
		quota, clamp := common.QuotaFromFloatChecked(quotaWithRatios)
		info.PriceData.Quota = quota
		noteTaskQuotaClamp(info, clamp)
	}

	// 7. 预扣费：首次尝试创建计费会话；重试时会话已存在，换到更贵的渠道要在
	//    发起上游请求前补足预扣，余额不足就不发请求。
	if taskErr := reserveTaskAttemptBilling(c, info); taskErr != nil {
		return nil, taskErr
	}

	// 8. 构建请求体
	requestBody, err := adaptor.BuildRequestBody(c, info)
	if err != nil {
		return nil, service.TaskErrorWrapper(err, "build_request_failed", http.StatusInternalServerError)
	}

	// 9. 发送请求
	resp, err := adaptor.DoRequest(c, info, requestBody)
	if err != nil {
		return nil, service.TaskErrorWrapper(err, "do_request_failed", http.StatusInternalServerError)
	}
	// Any 2xx is a successful submission: task APIs commonly answer 201 Created
	// or 202 Accepted, and DoResponse parses the body regardless of the code.
	if resp != nil && resp.StatusCode/100 != 2 {
		fault := service.RelayErrorHandler(c, resp, false)
		return nil, &dto.TaskError{Code: string(fault.GetErrorCode()), Message: fault.Error(), StatusCode: fault.StatusCode, Error: fault}
	}

	// 10. 返回 OtherRatios 给下游（header 必须在 DoResponse 写 body 之前设置）
	otherRatios := info.PriceData.OtherRatios()
	if otherRatios == nil {
		otherRatios = map[string]float64{}
	}
	ratiosJSON, _ := common.Marshal(otherRatios)
	c.Header("X-New-Api-Other-Ratios", string(ratiosJSON))

	// 11. 解析响应
	upstreamTaskID, taskData, taskErr := adaptor.DoResponse(c, resp, info)
	if taskErr != nil {
		return nil, taskErr
	}

	// 11. 提交后计费调整：让适配器根据上游实际返回调整 OtherRatios
	finalQuota := info.PriceData.Quota
	if adjustedRatios := adaptor.AdjustBillingOnSubmit(info, taskData); len(adjustedRatios) > 0 {
		if adjustedQuota, ok := recalcQuotaFromRatios(info, adjustedRatios); ok {
			// 基于调整后的 ratios 重新计算 quota
			finalQuota = adjustedQuota
			info.PriceData.ReplaceOtherRatios(adjustedRatios)
			info.PriceData.Quota = finalQuota
		}
	}

	return &TaskSubmitResult{
		UpstreamTaskID: upstreamTaskID,
		TaskData:       taskData,
		Platform:       platform,
		Quota:          finalQuota,
		QuotaPerSecond: quotaPerSecond,
	}, nil
}

// resolveTaskFileReferences swaps `file-<id>` handles uploaded through
// POST /v1/files for URLs the upstream provider can fetch. It runs before the
// adaptor validates or serialises the request, so every video platform accepts
// handles exactly where it accepts a media URL.
func resolveTaskFileReferences(c *gin.Context) *dto.TaskError {
	req, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		// The request is parsed again later, with its own error.
		return nil
	}
	userID := c.GetInt("id")
	lists := []*[]string{&req.Images, &req.ReferenceImages, &req.ReferenceVideos, &req.ReferenceAudios}
	for _, list := range lists {
		resolved, resolveErr := service.ResolveFileReferences(userID, *list)
		if resolveErr != nil {
			return service.TaskErrorWrapperLocal(resolveErr, "invalid_request", http.StatusBadRequest)
		}
		*list = resolved
	}
	for _, field := range []*string{&req.FirstFrame, &req.LastFrame, &req.InputReference} {
		resolved, resolveErr := service.ResolveFileReference(userID, *field)
		if resolveErr != nil {
			return service.TaskErrorWrapperLocal(resolveErr, "invalid_request", http.StatusBadRequest)
		}
		*field = resolved
	}
	c.Set("task_request", req)
	return nil
}

// playgroundFrameMetadataKeys are injected by first_frame / last_frame
// normalization; their values must agree with the explicit frames.
var playgroundFrameMetadataKeys = []string{"first_frame", "first_frame_url", "last_frame", "last_frame_url"}

// playgroundVolcengineMetadataKeys travel through transport metadata.
var playgroundVolcengineMetadataKeys = map[string]bool{
	"resolution":        true,
	"ratio":             true,
	"generate_audio":    true,
	"return_last_frame": true,
	"seed":              true,
	"watermark":         true,
	"negative_prompt":   true,
	"camera_control":    true,
}

// maxVideoSeed is the Ark seed upper bound ([-1, 2^32-1]).
const maxVideoSeed = 4294967295

// videoRequestMode classifies a video task request as text-to-video, frame
// guided, or reference guided, the keys of a capability profile.
func videoRequestMode(req relaycommon.TaskSubmitReq) string {
	referenceMedia := len(req.ReferenceImages) + len(req.ReferenceVideos) + len(req.ReferenceAudios)
	switch {
	case strings.TrimSpace(req.FirstFrame) != "" || strings.TrimSpace(req.LastFrame) != "" || req.InputReference != "":
		return "frames"
	case len(req.Images) > 0 || referenceMedia > 0:
		return "references"
	default:
		return "text"
	}
}

// validateSeedanceResolution rejects Seedance output tiers the selected
// channel does not serve. The playground runs the full capability check; API
// callers get this part so an unsupported tier (480p on BoxAI) fails with a
// clear 400 before quota is reserved, instead of the relay's misleading 503.
func validateSeedanceResolution(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	if !relaycommon.IsSeedanceModel(info.UpstreamModelName) {
		return nil
	}
	req, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		return nil
	}
	resolution := ""
	if value, ok := req.Metadata["resolution"].(string); ok {
		resolution = strings.ToLower(strings.TrimSpace(value))
	}
	if resolution == "" {
		resolution, _ = relaycommon.SeedanceOutputFromSize(req.Size)
	}
	if resolution == "" {
		// The adaptors fill in 720p, which every Seedance profile serves.
		return nil
	}
	settingValue, _ := common.GetContextKey(c, constant.ContextKeyChannelSetting)
	setting, _ := settingValue.(dto.ChannelSettings)
	profile, ok := service.VideoProfileForSelectedChannel(info.ChannelType, setting, info.UpstreamModelName, videoRequestMode(req), info.ChannelBaseUrl)
	if !ok || slices.Contains(profile.Resolutions, resolution) {
		return nil
	}
	return service.TaskErrorWrapperLocal(
		fmt.Errorf("%s supports %s output; %s is unavailable", info.OriginModelName, strings.Join(profile.Resolutions, " and "), resolution),
		"unsupported_video_capability",
		http.StatusBadRequest,
	)
}

func validatePlaygroundVideoCapability(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	req, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		return service.TaskErrorWrapperLocal(err, "invalid_request", http.StatusBadRequest)
	}
	invalid := func(message string) *dto.TaskError {
		return service.TaskErrorWrapperLocal(errors.New(message), "invalid_request", http.StatusBadRequest)
	}
	unsupported := func(message string) *dto.TaskError {
		return service.TaskErrorWrapperLocal(errors.New(message), "unsupported_video_capability", http.StatusBadRequest)
	}
	referenceMedia := len(req.ReferenceImages) + len(req.ReferenceVideos) + len(req.ReferenceAudios)
	mode := videoRequestMode(req)
	if mode == "frames" && referenceMedia > 0 {
		return invalid("reference media cannot be combined with frames")
	}
	settingValue, ok := common.GetContextKey(c, constant.ContextKeyChannelSetting)
	setting, valid := settingValue.(dto.ChannelSettings)
	if !ok || !valid {
		return unsupported("video capabilities unavailable for selected channel")
	}
	profile, ok := service.VideoProfileForSelectedChannel(info.ChannelType, setting, info.UpstreamModelName, mode, info.ChannelBaseUrl)
	if !ok {
		return unsupported(fmt.Sprintf("video mode %s is unavailable", mode))
	}
	isH3 := info.ChannelType == constant.ChannelTypeMiniMax && info.UpstreamModelName == "MiniMax-H3"
	isPPIOKling := info.ChannelType == constant.ChannelTypeKling && info.UpstreamModelName == "kling-3.0" && strings.HasSuffix(strings.TrimRight(info.ChannelBaseUrl, "/"), "/v3/kling")
	seconds := req.Duration
	if seconds == 0 && req.Seconds != "" {
		seconds, _ = strconv.Atoi(req.Seconds)
	}
	if seconds < profile.DurationRange.Min || seconds > profile.DurationRange.Max || (profile.DiscreteDurations && !slices.Contains(profile.Durations, seconds)) {
		return unsupported("duration is unavailable")
	}
	resolution, ratio := "", ""
	audioPresent := false
	for key, value := range req.Metadata {
		if videoStringAllowed(key, playgroundFrameMetadataKeys) {
			continue
		}
		if !playgroundVolcengineMetadataKeys[key] {
			return invalid(fmt.Sprintf("metadata field %q is unavailable", key))
		}
		// Allow options only on transports that consume them.
		allowsField := profile.UsesVolcengineMetadata ||
			(key == "generate_audio" && profile.SupportsAudioToggle) ||
			(key == "seed" && profile.SupportsSeed) ||
			(key == "negative_prompt" && profile.SupportsNegativePrompt) ||
			(key == "camera_control" && profile.SupportsCameraControl) ||
			((profile.Family == "wan" || isH3 || isPPIOKling) && (key == "resolution" || key == "ratio"))
		if !allowsField {
			return unsupported(fmt.Sprintf("metadata field %q is unavailable for this video transport", key))
		}
		switch key {
		case "resolution", "ratio":
			text, isString := value.(string)
			if !isString {
				return invalid(key + " must be a string")
			}
			if key == "resolution" {
				resolution = text
				if isH3 {
					resolution = strings.ToLower(text)
				}
			} else {
				ratio = text
			}
		case "generate_audio", "return_last_frame", "watermark":
			if _, isBool := value.(bool); !isBool {
				return invalid(key + " must be boolean")
			}
		case "seed":
			number, isNumber := value.(float64)
			if !isNumber || number != math.Trunc(number) || number < -1 || number > maxVideoSeed {
				return invalid(fmt.Sprintf("seed must be an integer between -1 and %d", maxVideoSeed))
			}
		case "negative_prompt":
			text, isString := value.(string)
			if !isString || utf8.RuneCountInString(text) > 2000 {
				return invalid("negative_prompt must be a string up to 2000 characters")
			}
		case "camera_control":
			if _, isMap := value.(map[string]any); !isMap {
				return invalid("camera_control must be an object")
			}
		}
		switch {
		case key == "generate_audio":
			audioPresent = true
		case key == "seed" && !profile.SupportsSeed:
			return unsupported("seed is unavailable")
		case key == "watermark" && !profile.SupportsWatermark:
			return unsupported("watermark is unavailable")
		case key == "return_last_frame" && !profile.ReturnsLastFrame:
			return unsupported("last frame output is unavailable")
		case key == "negative_prompt" && !profile.SupportsNegativePrompt:
			return unsupported("negative_prompt is unavailable")
		case key == "camera_control" && !profile.SupportsCameraControl:
			return unsupported("camera_control is unavailable")
		}
	}
	if req.Duration > 0 && req.Seconds != "" {
		parsed, err := strconv.Atoi(req.Seconds)
		if err != nil || parsed != req.Duration {
			return invalid("conflicting duration aliases")
		}
	}
	if req.FirstFrame != "" && ((req.Image != "" && req.Image != req.FirstFrame) || (req.InputReference != "" && req.InputReference != req.FirstFrame)) {
		return invalid("conflicting frame aliases")
	}
	if mode == "frames" {
		first := req.FirstFrame
		if first == "" {
			first = req.InputReference
		}
		if first == "" {
			return invalid("last frame requires a first frame")
		}
		for _, image := range req.Images {
			if image != first && (req.LastFrame == "" || image != req.LastFrame) {
				return invalid("reference images cannot be combined with frames")
			}
		}
		for _, key := range playgroundFrameMetadataKeys {
			if value, exists := req.Metadata[key]; exists {
				expected := first
				if strings.HasPrefix(key, "last") {
					expected = req.LastFrame
				}
				if value != expected {
					return invalid("conflicting frame metadata")
				}
			}
		}
	} else {
		for _, key := range playgroundFrameMetadataKeys {
			if _, exists := req.Metadata[key]; exists {
				return invalid("frame metadata requires explicit frames")
			}
		}
	}
	if req.LastFrame != "" && !profile.SupportsLastFrame {
		return unsupported("last frame is unavailable")
	}
	if profile.RequiresImage && mode == "text" {
		return unsupported("an image is required")
	}
	if req.Size != "" {
		sizeResolution, sizeRatio := relaycommon.SeedanceOutputFromSize(req.Size)
		if profile.Family == "xai" {
			sizeResolution, sizeRatio = relaycommon.GrokImagineDimensionsFromSize(req.Size)
		}
		if isH3 {
			sizeResolution, sizeRatio = "", ""
			if req.Size == "1344x768" || strings.EqualFold(req.Size, "768p") {
				sizeResolution, sizeRatio = "768p", "16:9"
			}
		}
		if profile.Family == "supergpt" {
			switch req.Size {
			case "1344x768":
				sizeResolution, sizeRatio = "768p", "7:4"
			case "768x1344":
				sizeResolution, sizeRatio = "768p", "4:7"
			case "2560x1440":
				sizeResolution, sizeRatio = "1440p", "16:9"
			case "1440x2560":
				sizeResolution, sizeRatio = "1440p", "9:16"
			}
		}
		if sizeResolution == "" || (resolution != "" && resolution != sizeResolution) || (ratio != "" && ratio != "adaptive" && ratio != sizeRatio) {
			return invalid("size conflicts with video options")
		}
		if resolution == "" {
			resolution = sizeResolution
		}
		if ratio == "" {
			ratio = sizeRatio
		}
	}
	if isH3 || isPPIOKling {
		if resolution == "" {
			resolution = profile.Defaults.Resolution
		}
		if ratio == "" {
			ratio = profile.Defaults.AspectRatio
		}
	}
	if resolution != "" && !videoStringAllowed(resolution, profile.Resolutions) {
		return unsupported("resolution is unavailable")
	}
	if ratio != "" && !videoStringAllowed(ratio, profile.AspectRatios) {
		return unsupported("aspect ratio is unavailable")
	}
	if permitted, limited := profile.ResolutionAspectRatios[resolution]; limited && !videoStringAllowed(ratio, permitted) {
		return unsupported("resolution is unavailable for this aspect ratio")
	}
	if strings.Contains(strings.ToLower(info.UpstreamModelName), "2-5") || strings.Contains(strings.ToLower(info.UpstreamModelName), "2.5") {
		if mode == "frames" && ratio != "" && ratio != "adaptive" {
			return unsupported("Seedance 2.5 frames require adaptive ratio")
		}
	}
	if mode == "text" && videoStringAllowed(resolution, profile.ImageOnlyResolutions) {
		return unsupported("resolution requires an image")
	}
	if audioPresent && !profile.SupportsAudioToggle {
		return unsupported("audio toggle is unavailable")
	}
	if mode != "references" {
		return nil
	}
	referenceImages := len(req.Images) + len(req.ReferenceImages)
	if referenceImages > profile.MaxReferenceImages {
		return unsupported("too many reference images")
	}
	if len(req.ReferenceVideos) > profile.MaxReferenceVideos {
		return unsupported("too many reference videos")
	}
	if len(req.ReferenceAudios) > profile.MaxReferenceAudios {
		return unsupported("too many reference audios")
	}
	if profile.AudioReferenceRequiresVisual && len(req.ReferenceAudios) > 0 && referenceImages+len(req.ReferenceVideos) == 0 {
		return unsupported("reference audio needs a reference image or video")
	}
	return nil
}

func videoStringAllowed(value string, allowed []string) bool {
	for _, candidate := range allowed {
		if candidate == value {
			return true
		}
	}
	return false
}

func taskPlatformForModel(platform constant.TaskPlatform, modelName string) constant.TaskPlatform {
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(modelName)), "grok-imagine-video") {
		return constant.TaskPlatform(strconv.Itoa(constant.ChannelTypeXai))
	}
	return platform
}

// recalcQuotaFromRatios 根据 adjustedRatios 重新计算 quota。
// 公式: baseQuota × ∏(ratio) — 其中 baseQuota 是不含 OtherRatios 的基础额度。
func recalcQuotaFromRatios(info *relaycommon.RelayInfo, ratios map[string]float64) (int, bool) {
	// 从 PriceData 获取不含 OtherRatios 的基础价格
	baseQuota := info.PriceData.RemoveOtherRatiosFromFloat(float64(info.PriceData.Quota))
	priceData := info.PriceData
	if !priceData.ReplaceOtherRatios(ratios) {
		return 0, false
	}
	// 应用新的 ratios
	result := priceData.ApplyOtherRatiosToFloat(baseQuota)
	quota, clamp := common.QuotaFromFloatChecked(result)
	noteTaskQuotaClamp(info, clamp)
	return quota, true
}

// noteTaskQuotaClamp records the first quota saturation event onto the task's
// RelayInfo so LogTaskConsumption can surface it on the submit log's
// admin_info. First non-nil clamp wins.
// reserveTaskAttemptBilling holds this attempt's price before the upstream
// sees the request. The first attempt creates the billing session. A retry may
// land on a channel that prices the task higher; its reservation is raised
// first, with the same balance check as the first pre-consume, so a channel
// the balance cannot cover is never called. A cheaper retry keeps the existing
// reservation and settlement refunds the difference.
func reserveTaskAttemptBilling(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	if info.Billing == nil {
		if info.PriceData.FreeModel {
			return nil
		}
		info.ForcePreConsume = true
		if apiErr := service.PreConsumeBilling(c, info.PriceData.Quota, info); apiErr != nil {
			return service.TaskErrorFromAPIError(apiErr)
		}
		return nil
	}
	if info.QuotaClamp != nil {
		return service.TaskErrorFromAPIError(types.NewErrorWithStatusCode(
			info.QuotaClamp, types.ErrorCodeModelPriceError, http.StatusBadRequest, types.ErrOptionWithSkipRetry()))
	}
	if err := info.Billing.Reserve(info.PriceData.Quota); err != nil {
		var apiErr *types.NewAPIError
		if !errors.As(err, &apiErr) {
			apiErr = types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
		return service.TaskErrorFromAPIError(apiErr)
	}
	return nil
}

func noteTaskQuotaClamp(info *relaycommon.RelayInfo, clamp *common.QuotaClamp) {
	if clamp == nil || info == nil {
		return
	}
	if info.QuotaClamp == nil {
		info.QuotaClamp = clamp
	}
}

var fetchRespBuilders = map[int]func(c *gin.Context) (respBody []byte, taskResp *dto.TaskError){
	relayconstant.RelayModeSunoFetchByID:  sunoFetchByIDRespBodyBuilder,
	relayconstant.RelayModeSunoFetch:      sunoFetchRespBodyBuilder,
	relayconstant.RelayModeVideoFetchByID: videoFetchByIDRespBodyBuilder,
}

func RelayTaskFetch(c *gin.Context, relayMode int) (taskResp *dto.TaskError) {
	respBuilder, ok := fetchRespBuilders[relayMode]
	if !ok {
		taskResp = service.TaskErrorWrapperLocal(errors.New("invalid_relay_mode"), "invalid_relay_mode", http.StatusBadRequest)
	}

	respBody, taskErr := respBuilder(c)
	if taskErr != nil {
		return taskErr
	}
	if len(respBody) == 0 {
		respBody = []byte("{\"code\":\"success\",\"data\":null}")
	}

	c.Writer.Header().Set("Content-Type", "application/json")
	_, err := io.Copy(c.Writer, bytes.NewBuffer(respBody))
	if err != nil {
		taskResp = service.TaskErrorWrapper(err, "copy_response_body_failed", http.StatusInternalServerError)
		return
	}
	return
}

func sunoFetchRespBodyBuilder(c *gin.Context) (respBody []byte, taskResp *dto.TaskError) {
	userId := c.GetInt("id")
	var condition = struct {
		IDs    []any  `json:"ids"`
		Action string `json:"action"`
	}{}
	err := c.BindJSON(&condition)
	if err != nil {
		taskResp = service.TaskErrorWrapper(err, "invalid_request", http.StatusBadRequest)
		return
	}
	var tasks []any
	if len(condition.IDs) > 0 {
		taskModels, err := model.GetByTaskIds(userId, condition.IDs)
		if err != nil {
			taskResp = service.TaskErrorWrapper(err, "get_tasks_failed", http.StatusInternalServerError)
			return
		}
		for _, task := range taskModels {
			tasks = append(tasks, TaskModel2Dto(task))
		}
	} else {
		tasks = make([]any, 0)
	}
	respBody, err = common.Marshal(dto.TaskResponse[[]any]{
		Code: "success",
		Data: tasks,
	})
	return
}

func sunoFetchByIDRespBodyBuilder(c *gin.Context) (respBody []byte, taskResp *dto.TaskError) {
	taskId := c.Param("id")
	userId := c.GetInt("id")

	originTask, exist, err := model.GetByTaskId(userId, taskId)
	if err != nil {
		taskResp = service.TaskErrorWrapper(err, "get_task_failed", http.StatusInternalServerError)
		return
	}
	if !exist {
		taskResp = service.TaskErrorWrapperLocal(errors.New("task_not_exist"), "task_not_exist", http.StatusBadRequest)
		return
	}

	respBody, err = common.Marshal(dto.TaskResponse[any]{
		Code: "success",
		Data: TaskModel2Dto(originTask),
	})
	return
}

func videoFetchByIDRespBodyBuilder(c *gin.Context) (respBody []byte, taskResp *dto.TaskError) {
	taskId := c.Param("task_id")
	if taskId == "" {
		taskId = c.GetString("task_id")
	}
	userId := c.GetInt("id")

	originTask, exist, err := model.GetByTaskId(userId, taskId)
	if err != nil {
		taskResp = service.TaskErrorWrapper(err, "get_task_failed", http.StatusInternalServerError)
		return
	}
	if !exist {
		taskResp = service.TaskErrorWrapperLocal(errors.New("task_not_exist"), "task_not_exist", http.StatusBadRequest)
		return
	}

	isOpenAIVideoAPI := strings.HasPrefix(c.Request.RequestURI, "/v1/videos/")

	// Gemini/Vertex 支持实时查询：用户 fetch 时直接从上游拉取最新状态
	if realtimeResp := tryRealtimeFetch(originTask, isOpenAIVideoAPI); len(realtimeResp) > 0 {
		respBody = realtimeResp
		return
	}

	// OpenAI Video API 格式: 走各 adaptor 的 ConvertToOpenAIVideo
	if isOpenAIVideoAPI {
		adaptor := GetTaskAdaptor(originTask.Platform)
		if adaptor == nil {
			taskResp = service.TaskErrorWrapperLocal(fmt.Errorf("invalid channel id: %d", originTask.ChannelId), "invalid_channel_id", http.StatusBadRequest)
			return
		}
		if converter, ok := adaptor.(channel.OpenAIVideoConverter); ok {
			openAIVideoData, err := converter.ConvertToOpenAIVideo(originTask)
			if err != nil {
				taskResp = service.TaskErrorWrapper(err, "convert_to_openai_video_failed", http.StatusInternalServerError)
				return
			}
			respBody = openAIVideoData
			return
		}
		taskResp = service.TaskErrorWrapperLocal(fmt.Errorf("not_implemented:%s", originTask.Platform), "not_implemented", http.StatusNotImplemented)
		return
	}

	// 通用 TaskDto 格式
	respBody, err = common.Marshal(dto.TaskResponse[any]{
		Code: "success",
		Data: TaskModel2Dto(originTask),
	})
	if err != nil {
		taskResp = service.TaskErrorWrapper(err, "marshal_response_failed", http.StatusInternalServerError)
	}
	return
}

// tryRealtimeFetch 尝试从上游实时拉取 Gemini/Vertex 任务状态。
// 仅当渠道类型为 Gemini 或 Vertex 时触发；其他渠道或出错时返回 nil。
// 当非 OpenAI Video API 时，还会构建自定义格式的响应体。
func tryRealtimeFetch(task *model.Task, isOpenAIVideoAPI bool) []byte {
	channelModel, err := model.GetChannelById(task.ChannelId, true)
	if err != nil {
		return nil
	}
	if channelModel.Type != constant.ChannelTypeVertexAi && channelModel.Type != constant.ChannelTypeGemini {
		return nil
	}

	baseURL := constant.ChannelBaseURLs[channelModel.Type]
	if channelModel.GetBaseURL() != "" {
		baseURL = channelModel.GetBaseURL()
	}
	proxy := channelModel.GetSetting().Proxy
	adaptor := GetTaskAdaptor(constant.TaskPlatform(strconv.Itoa(channelModel.Type)))
	if adaptor == nil {
		return nil
	}

	resp, err := adaptor.FetchTask(baseURL, channelModel.Key, map[string]any{
		"task_id": task.GetUpstreamTaskID(),
		"action":  task.Action,
	}, proxy)
	if err != nil || resp == nil {
		return nil
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil
	}

	ti, err := adaptor.ParseTaskResult(body)
	if err != nil || ti == nil {
		return nil
	}

	snap := task.Snapshot()
	status := model.TaskStatus(ti.Status)
	finished := status == model.TaskStatusSuccess || status == model.TaskStatusFailure
	if finished && snap.Status != model.TaskStatusSuccess && snap.Status != model.TaskStatusFailure {
		// Finishing a task settles or refunds it. Let the poller's single-task
		// update record the final status, as it does for every other task, so
		// billing runs exactly once instead of waiting for reconciliation.
		upstreamID := task.GetUpstreamTaskID()
		_ = service.UpdateVideoTasks(context.Background(), task.Platform,
			map[int][]string{task.ChannelId: {upstreamID}}, map[string]*model.Task{upstreamID: task})
	} else {
		// 将上游最新状态更新到 task
		if ti.Status != "" {
			task.Status = status
		}
		if ti.Progress != "" {
			task.Progress = ti.Progress
		}
		if strings.HasPrefix(ti.Url, "data:") {
			// data: URI — kept in Data, not ResultURL
		} else if ti.Url != "" {
			task.PrivateData.ResultURL = ti.Url
		} else if task.Status == model.TaskStatusSuccess {
			// No URL from adaptor — construct proxy URL using public task ID
			task.PrivateData.ResultURL = taskcommon.BuildProxyURL(task.TaskID)
		}

		if !snap.Equal(task.Snapshot()) {
			_, _ = task.UpdateWithStatus(snap.Status)
		}
	}

	// OpenAI Video API 由调用者的 ConvertToOpenAIVideo 分支处理
	if isOpenAIVideoAPI {
		return nil
	}

	// 非 OpenAI Video API: 构建自定义格式响应
	format := detectVideoFormat(body)
	out := map[string]any{
		"error":    nil,
		"format":   format,
		"metadata": nil,
		"status":   mapTaskStatusToSimple(task.Status),
		"task_id":  task.TaskID,
		"url":      publicTaskResultURL(task),
	}
	respBody, _ := common.Marshal(dto.TaskResponse[any]{
		Code: "success",
		Data: out,
	})
	return respBody
}

// detectVideoFormat 从 Gemini/Vertex 原始响应中探测视频格式
func detectVideoFormat(rawBody []byte) string {
	var raw map[string]any
	if err := common.Unmarshal(rawBody, &raw); err != nil {
		return "mp4"
	}
	respObj, ok := raw["response"].(map[string]any)
	if !ok {
		return "mp4"
	}
	vids, ok := respObj["videos"].([]any)
	if !ok || len(vids) == 0 {
		return "mp4"
	}
	v0, ok := vids[0].(map[string]any)
	if !ok {
		return "mp4"
	}
	mt, ok := v0["mimeType"].(string)
	if !ok || mt == "" || strings.Contains(mt, "mp4") {
		return "mp4"
	}
	return mt
}

// mapTaskStatusToSimple 将内部 TaskStatus 映射为简化状态字符串
func mapTaskStatusToSimple(status model.TaskStatus) string {
	switch status {
	case model.TaskStatusSuccess:
		return "succeeded"
	case model.TaskStatusFailure:
		return "failed"
	case model.TaskStatusQueued, model.TaskStatusSubmitted:
		return "queued"
	default:
		return "processing"
	}
}

func TaskModel2Dto(task *model.Task) *dto.TaskDto {
	data := task.Data
	if task.Platform == constant.TaskPlatform(strconv.Itoa(constant.ChannelTypeXai)) {
		data = nil
	}
	return &dto.TaskDto{
		ID:               task.ID,
		CreatedAt:        task.CreatedAt,
		UpdatedAt:        task.UpdatedAt,
		TaskID:           task.TaskID,
		Platform:         string(task.Platform),
		UserId:           task.UserId,
		Group:            task.Group,
		ChannelId:        task.ChannelId,
		Quota:            task.Quota,
		PreConsumedQuota: task.PreConsumedQuota,
		BillingSettled:   task.BillingSettled,
		Action:           task.Action,
		Status:           string(task.Status),
		FailReason:       task.FailReason,
		ResultURL:        publicTaskResultURL(task),
		LastFrameURL:     taskLastFrameURL(task),
		SubmitTime:       task.SubmitTime,
		StartTime:        task.StartTime,
		FinishTime:       task.FinishTime,
		Progress:         task.Progress,
		Properties:       task.Properties,
		Username:         task.Username,
		Data:             data,
	}
}

// taskLastFrameURL reads content.last_frame_url from a stored Ark contents
// response (native Doubao or the Volcengine gateway). Other shapes have none.
func taskLastFrameURL(task *model.Task) string {
	if task.Status != model.TaskStatusSuccess || len(task.Data) == 0 || task.Platform == constant.TaskPlatform(strconv.Itoa(constant.ChannelTypeXai)) {
		return ""
	}
	var stored struct {
		Content struct {
			LastFrameURL string `json:"last_frame_url"`
		} `json:"content"`
	}
	if err := common.Unmarshal(task.Data, &stored); err != nil {
		return ""
	}
	return strings.TrimSpace(stored.Content.LastFrameURL)
}

func publicTaskResultURL(task *model.Task) string {
	if task.Platform != constant.TaskPlatform(strconv.Itoa(constant.ChannelTypeXai)) {
		return task.GetResultURL()
	}
	if task.Status != model.TaskStatusSuccess || task.PrivateData.ResultURL == "" {
		return ""
	}
	return taskcommon.BuildProxyURL(task.TaskID)
}
