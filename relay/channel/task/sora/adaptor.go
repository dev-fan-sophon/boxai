package sora

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"strconv"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/relay/channel"
	taskcommon "github.com/dev-fan-sophon/boxai/relay/channel/task/taskcommon"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/service"

	"github.com/gin-gonic/gin"
	"github.com/pkg/errors"
	"github.com/tidwall/sjson"
)

// ============================
// Request / Response structures
// ============================

type ContentItem struct {
	Type     string    `json:"type"`                // "text" or "image_url"
	Text     string    `json:"text,omitempty"`      // for text type
	ImageURL *ImageURL `json:"image_url,omitempty"` // for image_url type
}

type ImageURL struct {
	URL string `json:"url"`
}

type responseTask struct {
	ID                 string `json:"id"`
	TaskID             string `json:"task_id,omitempty"` //兼容旧接口
	Object             string `json:"object"`
	Model              string `json:"model"`
	Status             string `json:"status"`
	Progress           int    `json:"progress"`
	CreatedAt          int64  `json:"created_at"`
	CompletedAt        int64  `json:"completed_at,omitempty"`
	ExpiresAt          int64  `json:"expires_at,omitempty"`
	Seconds            string `json:"seconds,omitempty"`
	Size               string `json:"size,omitempty"`
	RemixedFromVideoID string `json:"remixed_from_video_id,omitempty"`
	Error              *struct {
		Message string `json:"message"`
		Code    string `json:"code"`
	} `json:"error,omitempty"`
	Metadata struct {
		URL string `json:"url,omitempty"`
	} `json:"metadata,omitempty"`
}

// OpenAI returns seconds as a string; compatible providers also return a
// number. Normalize both without changing our public OpenAI response shape.
func (r *responseTask) UnmarshalJSON(data []byte) error {
	type alias responseTask
	decoded := struct {
		Seconds json.Number `json:"seconds"`
		*alias
	}{alias: (*alias)(r)}
	if err := common.Unmarshal(data, &decoded); err != nil {
		return err
	}
	r.Seconds = decoded.Seconds.String()
	return nil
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

func validateRemixRequest(c *gin.Context) *dto.TaskError {
	var req relaycommon.TaskSubmitReq
	if err := common.UnmarshalBodyReusable(c, &req); err != nil {
		return service.TaskErrorWrapperLocal(err, "invalid_request", http.StatusBadRequest)
	}
	if strings.TrimSpace(req.Prompt) == "" {
		return service.TaskErrorWrapperLocal(fmt.Errorf("field prompt is required"), "invalid_request", http.StatusBadRequest)
	}
	// 存储原始请求到 context，与 ValidateMultipartDirect 路径保持一致
	c.Set("task_request", req)
	return nil
}

func (a *TaskAdaptor) ValidateRequestAndSetAction(c *gin.Context, info *relaycommon.RelayInfo) (taskErr *dto.TaskError) {
	if info.Action == constant.TaskActionRemix {
		// The Volcengine gateway speaks the Ark contents API, which has no
		// remix endpoint; fail before quota is reserved.
		if isVolcengineGateway(a.baseURL) {
			return service.TaskErrorWrapperLocal(fmt.Errorf("remix is not supported for Seedance tasks on this channel"), "unsupported_action", http.StatusBadRequest)
		}
		return validateRemixRequest(c)
	}
	if isWanModel(info.OriginModelName) {
		return a.validateWanRequest(c, info, info.OriginModelName)
	}
	return relaycommon.ValidateMultipartDirect(c, info)
}

// ValidateMappedRequest normalizes Wan options and rejects Seedance references
// that the passthrough cannot transport before quota is reserved. The upstream
// model name is only known after channel mapping, hence the separate hook.
func (a *TaskAdaptor) ValidateMappedRequest(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	if profiles := service.SuperGPTVideoProfiles(info.UpstreamModelName); profiles != nil {
		// These aliases speak the supplier's /v1/videos contract, not Ark.
		req, err := relaycommon.GetTaskRequest(c)
		if err != nil {
			return service.TaskErrorWrapperLocal(err, "invalid_request", http.StatusBadRequest)
		}
		if req.Size == "" {
			switch profiles["text"].Defaults.Resolution {
			case "768p":
				req.Size = "1344x768"
			case "1440p":
				req.Size = "2560x1440"
			default:
				req.Size = "1280x720"
			}
			c.Set("task_request", req)
		}
		return nil
	}
	if isWanModel(info.UpstreamModelName) {
		if info.Action == constant.TaskActionRemix {
			return service.TaskErrorWrapperLocal(fmt.Errorf("Wan remix is not supported"), "unsupported_action", http.StatusBadRequest)
		}
		if _, validated := c.Get("wan_request"); validated && info.UpstreamModelName == info.OriginModelName {
			return nil
		}
		return a.validateWanRequest(c, info, info.UpstreamModelName)
	}
	if info.Action == constant.TaskActionRemix || !isSeedanceModel(info.UpstreamModelName) {
		return nil
	}
	if !strings.HasPrefix(c.GetHeader("Content-Type"), "application/json") {
		return nil
	}
	body, err := a.passthroughJSONBody(c)
	if err != nil {
		return nil
	}
	if err := normalizeSeedancePassthroughBody(body, info.UpstreamModelName); err != nil {
		return service.TaskErrorWrapperLocal(err, "invalid_request", http.StatusBadRequest)
	}
	return nil
}

func (a *TaskAdaptor) passthroughJSONBody(c *gin.Context) (map[string]interface{}, error) {
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return nil, err
	}
	cachedBody, err := storage.Bytes()
	if err != nil {
		return nil, err
	}
	var body map[string]interface{}
	if err := common.Unmarshal(cachedBody, &body); err != nil {
		return nil, err
	}
	return body, nil
}

// EstimateBilling 根据用户请求的 seconds 和 size 计算 OtherRatios。
func (a *TaskAdaptor) EstimateBilling(c *gin.Context, info *relaycommon.RelayInfo) map[string]float64 {
	// remix 路径的 OtherRatios 已在 ResolveOriginTask 中设置
	if info.Action == constant.TaskActionRemix {
		return nil
	}

	// SuperGPT's JL 2K SKU costs one fixed amount for either 10s or 15s.
	// Its configured ModelPrice is per task, not per second.
	if info.UpstreamModelName == "JL-minimax-video-h3-2k" {
		return nil
	}

	req, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		return nil
	}

	if isWanModel(info.UpstreamModelName) {
		if value, ok := c.Get("wan_request"); ok {
			return value.(*wanRequest).Ratios
		}
		return nil
	}

	if isSeedanceModel(info.UpstreamModelName) {
		metadataResolution := ""
		if req.Metadata != nil {
			metadataResolution, _ = req.Metadata["resolution"].(string)
		}
		seconds := relaycommon.ResolveSeedanceDurationSeconds(req.Seconds, req.Duration)
		resolution := relaycommon.ResolveSeedanceResolution(metadataResolution, req.Size)
		ratios := map[string]float64{
			"seconds": float64(seconds),
		}
		if ratio := relaycommon.SeedanceResolutionRatio(resolution); ratio != 1 {
			ratios["resolution"] = ratio
		}
		return ratios
	}

	seconds, _ := strconv.Atoi(req.Seconds)
	if seconds == 0 {
		seconds = req.Duration
	}
	if seconds <= 0 {
		seconds = 4
	}

	size := req.Size
	if size == "" {
		size = "720x1280"
	}

	ratios := map[string]float64{
		"seconds": float64(seconds),
		"size":    1,
	}
	if size == "1792x1024" || size == "1024x1792" {
		ratios["size"] = 1.666667
	}
	return ratios
}

func (a *TaskAdaptor) BuildRequestURL(info *relaycommon.RelayInfo) (string, error) {
	if isVolcengineGateway(a.baseURL) && info.Action != constant.TaskActionRemix {
		return fmt.Sprintf("%s/api/v3/contents/generations/tasks", strings.TrimRight(a.baseURL, "/")), nil
	}
	if info.Action == constant.TaskActionRemix {
		return fmt.Sprintf("%s/v1/videos/%s/remix", a.baseURL, info.OriginTaskID), nil
	}
	return fmt.Sprintf("%s/v1/videos", a.baseURL), nil
}

// BuildRequestHeader sets required headers.
func (a *TaskAdaptor) BuildRequestHeader(c *gin.Context, req *http.Request, info *relaycommon.RelayInfo) error {
	req.Header.Set("Authorization", "Bearer "+a.apiKey)
	if service.SuperGPTVideoProfiles(info.UpstreamModelName) != nil {
		req.Header.Set("Content-Type", "application/json")
		return nil
	}
	if isVolcengineGateway(a.baseURL) {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json")
		return nil
	}
	req.Header.Set("Content-Type", c.Request.Header.Get("Content-Type"))
	return nil
}

func (a *TaskAdaptor) BuildRequestBody(c *gin.Context, info *relaycommon.RelayInfo) (io.Reader, error) {
	if isWanModel(info.UpstreamModelName) {
		value, ok := c.Get("wan_request")
		if !ok {
			return nil, fmt.Errorf("Wan request has not been validated")
		}
		body, err := common.Marshal(value.(*wanRequest).Body)
		return bytes.NewReader(body), err
	}
	if isVolcengineGateway(a.baseURL) && info.Action != constant.TaskActionRemix {
		return a.buildVolcengineGatewayBody(c, info)
	}
	if service.SuperGPTVideoProfiles(info.UpstreamModelName) != nil {
		req, err := relaycommon.GetTaskRequest(c)
		if err != nil {
			return nil, err
		}
		seconds := req.Duration
		if req.Seconds != "" {
			seconds, err = strconv.Atoi(req.Seconds)
			if err != nil {
				return nil, err
			}
		}
		images := req.ReferenceImages
		if len(images) == 0 {
			images = req.Images
		}
		if len(images) == 0 && req.InputReference != "" {
			images = []string{req.InputReference}
		}
		// Match the proven JSON transport: text generation sends only these
		// four fields. Never inject empty references or default switches.
		body := map[string]any{
			"model": info.UpstreamModelName, "prompt": req.Prompt,
			"seconds": seconds, "size": req.Size,
		}
		if len(images) > 0 {
			body["reference_images"] = images
		}
		if len(req.ReferenceVideos) > 0 {
			body["reference_videos"] = req.ReferenceVideos
		}
		if len(req.ReferenceAudios) > 0 {
			body["reference_audios"] = req.ReferenceAudios
		}
		var original map[string]any
		if err := common.UnmarshalBodyReusable(c, &original); err != nil {
			return nil, err
		}
		if value, exists := original["disable_face_mask"]; exists {
			body["disable_face_mask"] = value
		}
		data, err := common.Marshal(body)
		return bytes.NewReader(data), err
	}
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return nil, errors.Wrap(err, "get_request_body_failed")
	}
	cachedBody, err := storage.Bytes()
	if err != nil {
		return nil, errors.Wrap(err, "read_body_bytes_failed")
	}
	contentType := c.GetHeader("Content-Type")

	if strings.HasPrefix(contentType, "application/json") {
		var bodyMap map[string]interface{}
		if err := common.Unmarshal(cachedBody, &bodyMap); err == nil {
			bodyMap["model"] = info.UpstreamModelName
			if info.Action != constant.TaskActionRemix && isSeedanceModel(info.UpstreamModelName) {
				if err := normalizeSeedancePassthroughBody(bodyMap, info.UpstreamModelName); err != nil {
					return nil, errors.Wrap(err, "normalize_seedance_request_failed")
				}
			}
			if newBody, err := common.Marshal(bodyMap); err == nil {
				return bytes.NewReader(newBody), nil
			}
		}
		return bytes.NewReader(cachedBody), nil
	}

	if strings.Contains(contentType, "multipart/form-data") {
		formData, err := common.ParseMultipartFormReusable(c)
		if err != nil {
			return bytes.NewReader(cachedBody), nil
		}
		var buf bytes.Buffer
		writer := multipart.NewWriter(&buf)
		writer.WriteField("model", info.UpstreamModelName)
		for key, values := range formData.Value {
			if key == "model" {
				continue
			}
			for _, v := range values {
				writer.WriteField(key, v)
			}
		}
		for fieldName, fileHeaders := range formData.File {
			for _, fh := range fileHeaders {
				f, err := fh.Open()
				if err != nil {
					continue
				}
				ct := fh.Header.Get("Content-Type")
				if ct == "" || ct == "application/octet-stream" {
					buf512 := make([]byte, 512)
					n, _ := io.ReadFull(f, buf512)
					ct = http.DetectContentType(buf512[:n])
					// Re-open after sniffing so the full content is copied below
					f.Close()
					f, err = fh.Open()
					if err != nil {
						continue
					}
				}
				h := make(textproto.MIMEHeader)
				h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`, fieldName, fh.Filename))
				h.Set("Content-Type", ct)
				part, err := writer.CreatePart(h)
				if err != nil {
					f.Close()
					continue
				}
				io.Copy(part, f)
				f.Close()
			}
		}
		writer.Close()
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())
		return &buf, nil
	}

	return common.NewReplayableBodyReader(storage), nil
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

	if isVolcengineGateway(a.baseURL) {
		var created gatewayCreateResponse
		if err := common.Unmarshal(responseBody, &created); err != nil || created.ID == "" {
			taskErr = service.TaskErrorWrapper(fmt.Errorf("task_id is empty"), "invalid_response", http.StatusInternalServerError)
			return
		}
		ov := dto.NewOpenAIVideo()
		ov.ID = info.PublicTaskID
		ov.TaskID = info.PublicTaskID
		ov.Model = info.OriginModelName
		if !info.StartTime.IsZero() {
			ov.CreatedAt = info.StartTime.Unix()
		}
		c.JSON(http.StatusOK, ov)
		return created.ID, responseBody, nil
	}

	// Parse Sora response
	var dResp responseTask
	if err := common.Unmarshal(responseBody, &dResp); err != nil {
		taskErr = service.TaskErrorWrapper(errors.Wrapf(err, "body: %s", responseBody), "unmarshal_response_body_failed", http.StatusInternalServerError)
		return
	}

	upstreamID := dResp.ID
	if upstreamID == "" {
		upstreamID = dResp.TaskID
	}
	if upstreamID == "" {
		taskErr = service.TaskErrorWrapper(fmt.Errorf("task_id is empty"), "invalid_response", http.StatusInternalServerError)
		return
	}

	// 使用公开 task_xxxx ID 返回给客户端
	dResp.ID = info.PublicTaskID
	dResp.TaskID = info.PublicTaskID
	c.JSON(http.StatusOK, dResp)
	return upstreamID, responseBody, nil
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
	if isVolcengineGateway(baseUrl) {
		return a.fetchVolcengineGatewayTask(ctx, baseUrl, key, taskID, proxy)
	}

	uri := fmt.Sprintf("%s/v1/videos/%s", baseUrl, taskID)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, uri, nil)
	if err != nil {
		return nil, err
	}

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

func (a *TaskAdaptor) ParseTaskResult(respBody []byte) (*relaycommon.TaskInfo, error) {
	if isVolcengineGatewayTask(respBody) {
		return parseVolcengineGatewayTask(respBody)
	}
	resTask := responseTask{}
	if err := common.Unmarshal(respBody, &resTask); err != nil {
		return nil, errors.Wrap(err, "unmarshal task result failed")
	}

	taskResult := relaycommon.TaskInfo{
		Code: 0,
	}

	switch resTask.Status {
	case "queued", "pending":
		taskResult.Status = model.TaskStatusQueued
	case "processing", "in_progress":
		taskResult.Status = model.TaskStatusInProgress
	case "completed":
		taskResult.Status = model.TaskStatusSuccess
		taskResult.Url = resTask.Metadata.URL
	case "failed", "cancelled":
		taskResult.Status = model.TaskStatusFailure
		if resTask.Error != nil {
			taskResult.Reason = resTask.Error.Message
		} else {
			taskResult.Reason = "task failed"
		}
	default:
	}
	if resTask.Progress > 0 && resTask.Progress < 100 {
		taskResult.Progress = fmt.Sprintf("%d%%", resTask.Progress)
	}

	return &taskResult, nil
}

func (a *TaskAdaptor) ConvertToOpenAIVideo(task *model.Task) ([]byte, error) {
	if isVolcengineGatewayTask(task.Data) {
		return convertVolcengineGatewayToOpenAIVideo(task)
	}
	data := task.Data
	var err error
	if data, err = sjson.SetBytes(data, "id", task.TaskID); err != nil {
		return nil, errors.Wrap(err, "set id failed")
	}
	if task.Status == model.TaskStatusSuccess && service.SuperGPTVideoProfiles(task.Properties.UpstreamModelName) != nil {
		// Supplier content URLs contain private upstream IDs. Clients must
		// download through BoxAI with their public task ID and gateway key.
		data, err = sjson.SetBytes(data, "content_url", "/v1/videos/"+task.TaskID+"/content")
		if err != nil {
			return nil, errors.Wrap(err, "set content URL failed")
		}
	}
	return data, nil
}
