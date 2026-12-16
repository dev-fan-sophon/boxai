package doubao

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"

	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/relay/channel"
	"github.com/dev-fan-sophon/boxai/relay/channel/task/taskcommon"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/setting/system_setting"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

// ============================
// Request / Response structures
// ============================

type ContentItem struct {
	Type     string    `json:"type,omitempty"`
	Text     string    `json:"text,omitempty"`
	ImageURL *MediaURL `json:"image_url,omitempty"`
	VideoURL *MediaURL `json:"video_url,omitempty"`
	AudioURL *MediaURL `json:"audio_url,omitempty"`
	Role     string    `json:"role,omitempty"`
}

type MediaURL struct {
	URL string `json:"url,omitempty"`
}

type requestPayload struct {
	Model                 string         `json:"model"`
	Content               []ContentItem  `json:"content,omitempty"`
	CallbackURL           string         `json:"callback_url,omitempty"`
	ReturnLastFrame       *dto.BoolValue `json:"return_last_frame,omitempty"`
	ServiceTier           string         `json:"service_tier,omitempty"`
	ExecutionExpiresAfter *dto.IntValue  `json:"execution_expires_after,omitempty"`
	GenerateAudio         *dto.BoolValue `json:"generate_audio,omitempty"`
	Draft                 *dto.BoolValue `json:"draft,omitempty"`
	Tools                 []struct {
		Type string `json:"type,omitempty"`
	} `json:"tools,omitempty"`
	SafetyIdentifier string         `json:"safety_identifier,omitempty"`
	Priority         *dto.IntValue  `json:"priority,omitempty"`
	Resolution       string         `json:"resolution,omitempty"`
	Ratio            string         `json:"ratio,omitempty"`
	Duration         *dto.IntValue  `json:"duration,omitempty"`
	Frames           *dto.IntValue  `json:"frames,omitempty"`
	Seed             *dto.IntValue  `json:"seed,omitempty"`
	CameraFixed      *dto.BoolValue `json:"camera_fixed,omitempty"`
	Watermark        *dto.BoolValue `json:"watermark,omitempty"`
}

type responsePayload struct {
	ID string `json:"id"` // task_id
}

type responseTask struct {
	ID      string `json:"id"`
	Model   string `json:"model"`
	Status  string `json:"status"`
	Content struct {
		VideoURL     string `json:"video_url"`
		LastFrameURL string `json:"last_frame_url"`
	} `json:"content"`
	Seed            int    `json:"seed"`
	Resolution      string `json:"resolution"`
	Duration        int    `json:"duration"`
	Ratio           string `json:"ratio"`
	FramesPerSecond int    `json:"framespersecond"`
	ServiceTier     string `json:"service_tier"`
	Tools           []struct {
		Type string `json:"type"`
	} `json:"tools"`
	Usage struct {
		CompletionTokens int `json:"completion_tokens"`
		TotalTokens      int `json:"total_tokens"`
		ToolUsage        struct {
			WebSearch int `json:"web_search"`
		} `json:"tool_usage"`
	} `json:"usage"`
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
	CreatedAt int64 `json:"created_at"`
	UpdatedAt int64 `json:"updated_at"`
}

// ============================
// Adaptor implementation
// ============================

type TaskAdaptor struct {
	taskcommon.BaseBilling
	ChannelType int
	apiKey      string
	baseURL     string
}

func (a *TaskAdaptor) Init(info *relaycommon.RelayInfo) {
	a.ChannelType = info.ChannelType
	a.baseURL = info.ChannelBaseUrl
	a.apiKey = info.ApiKey
}

// ValidateRequestAndSetAction parses body, validates fields and sets default action.
func (a *TaskAdaptor) ValidateRequestAndSetAction(c *gin.Context, info *relaycommon.RelayInfo) (taskErr *dto.TaskError) {
	// Accept only POST /v1/video/generations as "generate" action.
	return relaycommon.ValidateBasicTaskRequest(c, info, constant.TaskActionGenerate)
}

// Validate the effective content after model mapping and metadata overrides,
// before quota is reserved or a request is sent upstream.
func (a *TaskAdaptor) ValidateMappedRequest(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	req, err := relaycommon.GetTaskRequest(c)
	if err == nil {
		req.Model = info.UpstreamModelName
		_, err = a.convertToRequestPayload(&req)
	}
	if err != nil {
		return service.TaskErrorWrapperLocal(err, "invalid_request", http.StatusBadRequest)
	}
	return nil
}

// BuildRequestURL constructs the upstream URL.
func (a *TaskAdaptor) BuildRequestURL(_ *relaycommon.RelayInfo) (string, error) {
	return fmt.Sprintf("%s/api/v3/contents/generations/tasks", a.baseURL), nil
}

// BuildRequestHeader sets required headers.
func (a *TaskAdaptor) BuildRequestHeader(_ *gin.Context, req *http.Request, _ *relaycommon.RelayInfo) error {
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+a.apiKey)
	return nil
}

// EstimateBilling uses the effective Ark payload for both per-second and token pricing.
func (a *TaskAdaptor) EstimateBilling(c *gin.Context, info *relaycommon.RelayInfo) map[string]float64 {
	req, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		return nil
	}
	req.Model = info.UpstreamModelName
	payload, err := a.convertToRequestPayload(&req)
	if err != nil {
		return nil
	}
	if info.PriceData.UsePrice && relaycommon.IsSeedanceModel(payload.Model) {
		seconds := relaycommon.SeedanceOmittedDurationSeconds
		switch {
		case payload.Duration != nil:
			seconds = int(*payload.Duration)
		case payload.Frames != nil:
			// Ark includes the initial frame: 24 × seconds + 1.
			const fps = relaycommon.SeedanceFramesPerSecond
			intervals := int(*payload.Frames) - 1
			seconds = max(1, (intervals+fps-1)/fps)
		}
		return relaycommon.SeedancePerSecondRatios(seconds, payload.Resolution)
	}
	hasVideo := false
	for _, item := range payload.Content {
		if item.Type == "video_url" || item.VideoURL != nil {
			hasVideo = true
			break
		}
	}
	// 价格表以上游官方模型名为键；渠道映射后 OriginModelName 是对外别名，会查不到。
	ratio, ok := relaycommon.SeedanceVideoInputRatio(payload.Model, payload.Resolution, hasVideo)
	if !ok || ratio == 1.0 {
		return nil
	}
	return map[string]float64{"video_input": ratio}
}

// EstimateUsageTokens predicts the video tokens Ark will report for a
// Seedance submission from the effective upstream payload (metadata
// overrides included), so pre-consume reserves the likely charge.
func (a *TaskAdaptor) EstimateUsageTokens(c *gin.Context, info *relaycommon.RelayInfo) (int, bool) {
	if !relaycommon.IsSeedanceModel(info.UpstreamModelName) {
		return 0, false
	}
	req, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		return 0, false
	}
	req.Model = info.UpstreamModelName
	payload, err := a.convertToRequestPayload(&req)
	if err != nil {
		return 0, false
	}
	seconds := relaycommon.SeedanceOmittedDurationSeconds
	switch {
	case payload.Duration != nil:
		seconds = int(*payload.Duration)
	case payload.Frames != nil:
		seconds = (int(*payload.Frames) + relaycommon.SeedanceFramesPerSecond - 1) / relaycommon.SeedanceFramesPerSecond
	}
	hasVideo := false
	for _, item := range payload.Content {
		if item.Type == "video_url" || item.VideoURL != nil {
			hasVideo = true
			break
		}
	}
	return relaycommon.EstimateSeedanceVideoTokens(payload.Resolution, payload.Ratio, seconds, hasVideo), true
}

// BuildRequestBody converts request into Doubao specific format.
func (a *TaskAdaptor) BuildRequestBody(c *gin.Context, info *relaycommon.RelayInfo) (io.Reader, error) {
	req, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		return nil, err
	}

	if info.IsModelMapped {
		req.Model = info.UpstreamModelName
	}
	body, err := a.convertToRequestPayload(&req)
	if err != nil {
		return nil, fmt.Errorf("convert request payload failed: %w", err)
	}
	if info.IsModelMapped {
		body.Model = info.UpstreamModelName
	} else {
		info.UpstreamModelName = body.Model
	}
	for _, item := range body.Content {
		for _, media := range []*MediaURL{item.ImageURL, item.VideoURL, item.AudioURL} {
			if media == nil {
				continue
			}
			media.URL, err = service.PrivateReferenceMediaURL(media.URL, system_setting.ServerAddress, info.UserId)
			if err != nil {
				return nil, err
			}
		}
	}
	data, err := common.Marshal(body)
	if err != nil {
		return nil, err
	}
	return bytes.NewReader(data), nil
}

// DoRequest delegates to common helper.
func (a *TaskAdaptor) DoRequest(c *gin.Context, info *relaycommon.RelayInfo, requestBody io.Reader) (*http.Response, error) {
	return channel.DoTaskApiRequest(a, c, info, requestBody)
}

// DoResponse handles upstream response, returns taskID etc.
func (a *TaskAdaptor) DoResponse(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo) (taskID string, taskData []byte, taskErr *dto.TaskError) {
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		taskErr = service.TaskErrorWrapper(err, "read_response_body_failed", http.StatusInternalServerError)
		return
	}
	_ = resp.Body.Close()

	// Parse Doubao response
	var dResp responsePayload
	if err := common.Unmarshal(responseBody, &dResp); err != nil {
		taskErr = service.TaskErrorWrapper(fmt.Errorf("body: %s: %w", responseBody, err), "unmarshal_response_body_failed", http.StatusInternalServerError)
		return
	}

	if dResp.ID == "" {
		taskErr = service.TaskErrorWrapper(fmt.Errorf("task_id is empty"), "invalid_response", http.StatusInternalServerError)
		return
	}

	ov := dto.NewOpenAIVideo()
	ov.ID = info.PublicTaskID
	ov.TaskID = info.PublicTaskID
	ov.CreatedAt = time.Now().Unix()
	ov.Model = info.OriginModelName

	c.JSON(http.StatusOK, ov)
	return dResp.ID, responseBody, nil
}

// FetchTask fetch task status
func (a *TaskAdaptor) FetchTask(baseUrl, key string, body map[string]any, proxy string) (*http.Response, error) {
	return a.FetchTaskWithContext(context.Background(), baseUrl, key, body, proxy)
}

func (a *TaskAdaptor) FetchTaskWithContext(ctx context.Context, baseUrl, key string, body map[string]any, proxy string) (*http.Response, error) {
	taskID, ok := body["task_id"].(string)
	if !ok {
		return nil, fmt.Errorf("invalid task_id")
	}

	uri := fmt.Sprintf("%s/api/v3/contents/generations/tasks/%s", baseUrl, taskID)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, uri, nil)
	if err != nil {
		return nil, err
	}

	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+key)

	client, err := service.GetHttpClientWithProxy(proxy)
	if err != nil {
		return nil, fmt.Errorf("new proxy http client failed: %w", err)
	}
	return client.Do(req)
}

func (a *TaskAdaptor) GetModelList() []string {
	return ModelList
}

func (a *TaskAdaptor) GetChannelName() string {
	return ChannelName
}

func (a *TaskAdaptor) convertToRequestPayload(req *relaycommon.TaskSubmitReq) (*requestPayload, error) {
	r := requestPayload{
		Model:   req.Model,
		Content: []ContentItem{},
	}
	modelName := strings.ToLower(req.Model)
	seedanceReferences := strings.Contains(modelName, "seedance-2-0") || strings.Contains(modelName, "seedance-2.0") ||
		strings.Contains(modelName, "seedance-2-5") || strings.Contains(modelName, "seedance-2.5")

	// Add images if present
	if req.HasImage() {
		for _, imgURL := range req.Images {
			role := ""
			switch {
			case req.FirstFrame != "" && imgURL == strings.TrimSpace(req.FirstFrame):
				role = "first_frame"
			case req.LastFrame != "" && imgURL == strings.TrimSpace(req.LastFrame):
				role = "last_frame"
			case seedanceReferences:
				role = "reference_image"
			}
			r.Content = append(r.Content, ContentItem{
				Type: "image_url",
				Role: role,
				ImageURL: &MediaURL{
					URL: imgURL,
				},
			})
		}
	}

	for _, imgURL := range req.ReferenceImages {
		r.Content = append(r.Content, ContentItem{Type: "image_url", Role: "reference_image", ImageURL: &MediaURL{URL: imgURL}})
	}
	for _, videoURL := range req.ReferenceVideos {
		r.Content = append(r.Content, ContentItem{Type: "video_url", Role: "reference_video", VideoURL: &MediaURL{URL: videoURL}})
	}
	for _, audioURL := range req.ReferenceAudios {
		r.Content = append(r.Content, ContentItem{Type: "audio_url", Role: "reference_audio", AudioURL: &MediaURL{URL: audioURL}})
	}

	metadata := req.Metadata
	if err := taskcommon.UnmarshalMetadata(metadata, &r); err != nil {
		return nil, fmt.Errorf("unmarshal metadata failed: %w", err)
	}
	// Metadata must not bypass channel model mapping or its billing price.
	r.Model = req.Model
	// Validate passthrough quantities even when unified fields override them below.
	// Adaptive duration (-1) is not documented by this upstream.
	if r.Duration != nil && (*r.Duration < 1 || *r.Duration > relaycommon.MaxTaskDurationSeconds) {
		return nil, fmt.Errorf("duration must be between 1 and %d", relaycommon.MaxTaskDurationSeconds)
	}
	// Seedance generates at 24 frames per second; apply the shared duration cap.
	if r.Frames != nil && (*r.Frames < 1 || *r.Frames > relaycommon.MaxTaskDurationSeconds*24) {
		return nil, fmt.Errorf("frames must be between 1 and %d", relaycommon.MaxTaskDurationSeconds*24)
	}

	referenceCount, videoCount, audioCount, frameCount := 0, 0, 0, 0
	for _, item := range r.Content {
		switch {
		case item.Type == "video_url":
			videoCount++
		case item.Type == "audio_url":
			audioCount++
		case item.Type != "image_url":
		case item.Role == "reference_image":
			referenceCount++
		default:
			frameCount++
		}
	}
	// Ark multimodal reference limits: 9 images / 3 videos / 3 audios on
	// Seedance 2.0 (fast, mini), 30 / 10 / 10 on 2.5.
	maxReferences, maxVideos, maxAudios := 9, 3, 3
	if strings.Contains(modelName, "seedance-2-5") || strings.Contains(modelName, "seedance-2.5") {
		maxReferences, maxVideos, maxAudios = 30, 10, 10
	}
	if !seedanceReferences && len(req.ReferenceVideos)+len(req.ReferenceAudios) > 0 {
		return nil, errors.New("reference videos and audios require Seedance 2.x")
	}
	if seedanceReferences && referenceCount > maxReferences {
		return nil, fmt.Errorf("Seedance supports at most %d reference images", maxReferences)
	}
	if seedanceReferences && videoCount > maxVideos {
		return nil, fmt.Errorf("Seedance supports at most %d reference videos", maxVideos)
	}
	if seedanceReferences && audioCount > maxAudios {
		return nil, fmt.Errorf("Seedance supports at most %d reference audios", maxAudios)
	}
	if seedanceReferences && referenceCount+len(req.ReferenceVideos)+len(req.ReferenceAudios) > 0 && frameCount > 0 {
		return nil, errors.New("reference media cannot be combined with first/last frames")
	}

	resolution, ratio := videoOutputDimensions(req.Size)
	if r.Resolution == "" {
		r.Resolution = resolution
	}
	if r.Resolution == "" && relaycommon.IsSeedanceModel(modelName) {
		// Upstream defaults may be 480p, which BoxAI does not serve; pin the
		// tier billing already assumes (ResolveSeedanceResolution → 720p).
		r.Resolution = "720p"
	}
	if r.Ratio == "" {
		r.Ratio = ratio
	}
	if (strings.Contains(modelName, "seedance-2-5") || strings.Contains(modelName, "seedance-2.5")) && frameCount > 0 && r.Ratio != "" && r.Ratio != "adaptive" {
		return nil, errors.New("Seedance 2.5 first/last-frame generation requires adaptive ratio")
	}
	duration := req.Duration
	if duration == 0 && req.Seconds != "" {
		var err error
		duration, err = strconv.Atoi(req.Seconds)
		if err != nil || duration < 1 {
			return nil, errors.New("invalid seconds")
		}
	}
	if duration < 0 || duration > relaycommon.MaxTaskDurationSeconds {
		return nil, fmt.Errorf("duration must be between 1 and %d", relaycommon.MaxTaskDurationSeconds)
	}
	if duration > 0 {
		r.Duration = lo.ToPtr(dto.IntValue(duration))
	}

	r.Content = lo.Reject(r.Content, func(c ContentItem, _ int) bool { return c.Type == "text" })
	r.Content = append(r.Content, ContentItem{
		Type: "text",
		Text: req.Prompt,
	})

	return &r, nil
}

func videoOutputDimensions(size string) (string, string) {
	switch size {
	case "1280x720":
		return "720p", "16:9"
	case "720x1280":
		return "720p", "9:16"
	case "1920x1080":
		return "1080p", "16:9"
	default:
		return "", ""
	}
}

func (a *TaskAdaptor) ParseTaskResult(respBody []byte) (*relaycommon.TaskInfo, error) {
	resTask := responseTask{}
	if err := common.Unmarshal(respBody, &resTask); err != nil {
		return nil, fmt.Errorf("unmarshal task result failed: %w", err)
	}

	taskResult := relaycommon.TaskInfo{
		Code: 0,
	}

	// Map Doubao status to internal status
	switch resTask.Status {
	case "pending", "queued":
		taskResult.Status = model.TaskStatusQueued
		taskResult.Progress = "10%"
	case "processing", "running":
		taskResult.Status = model.TaskStatusInProgress
		taskResult.Progress = "50%"
	case "succeeded":
		taskResult.Status = model.TaskStatusSuccess
		taskResult.Progress = "100%"
		taskResult.Url = resTask.Content.VideoURL
		// 解析 usage 信息用于按倍率计费
		taskResult.CompletionTokens = resTask.Usage.CompletionTokens
		taskResult.TotalTokens = resTask.Usage.TotalTokens
	case "failed":
		taskResult.Status = model.TaskStatusFailure
		taskResult.Progress = "100%"
		taskResult.Reason = resTask.Error.Message
	default:
		// Unknown status, treat as processing
		taskResult.Status = model.TaskStatusInProgress
		taskResult.Progress = "30%"
	}

	return &taskResult, nil
}

func (a *TaskAdaptor) ConvertToOpenAIVideo(originTask *model.Task) ([]byte, error) {
	var dResp responseTask
	if err := common.Unmarshal(originTask.Data, &dResp); err != nil {
		return nil, fmt.Errorf("unmarshal doubao task data failed: %w", err)
	}

	openAIVideo := dto.NewOpenAIVideo()
	openAIVideo.ID = originTask.TaskID
	openAIVideo.TaskID = originTask.TaskID
	openAIVideo.Status = originTask.Status.ToVideoStatus()
	openAIVideo.SetProgressStr(originTask.Progress)
	if originTask.Status == model.TaskStatusSuccess {
		// Gateways may return content endpoints requiring the upstream key.
		// The owner-authenticated proxy streams on demand without archiving.
		openAIVideo.SetMetadata("url", taskcommon.BuildProxyURL(originTask.TaskID))
		if dResp.Content.LastFrameURL != "" {
			openAIVideo.SetMetadata("last_frame_url", dResp.Content.LastFrameURL)
		}
	}
	openAIVideo.CreatedAt = originTask.CreatedAt
	openAIVideo.CompletedAt = originTask.UpdatedAt
	openAIVideo.Model = originTask.Properties.OriginModelName

	if dResp.Status == "failed" {
		openAIVideo.Error = &dto.OpenAIVideoError{
			Message: dResp.Error.Message,
			Code:    dResp.Error.Code,
		}
	}

	return common.Marshal(openAIVideo)
}
