package controller

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/logger"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/service/storage"
	"github.com/dev-fan-sophon/boxai/setting/system_setting"

	"github.com/gin-gonic/gin"
)

// videoProxyError returns a standardized OpenAI-style error response.
func videoProxyError(c *gin.Context, status int, errType, message string) {
	c.JSON(status, gin.H{
		"error": gin.H{
			"message": message,
			"type":    errType,
		},
	})
}

func VideoProxy(c *gin.Context) {
	taskID := c.Param("task_id")
	if taskID == "" {
		videoProxyError(c, http.StatusBadRequest, "invalid_request_error", "task_id is required")
		return
	}

	userID := c.GetInt("id")
	task, exists, err := model.GetByTaskId(userID, taskID)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to query task %s: %s", taskID, err.Error()))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to query task")
		return
	}
	if !exists || task == nil {
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Task not found")
		return
	}

	if task.Status != model.TaskStatusSuccess {
		videoProxyError(c, http.StatusBadRequest, "invalid_request_error",
			fmt.Sprintf("Task is not completed yet, current status: %s", task.Status))
		return
	}
	select {
	case mediaProxyCapacity <- struct{}{}:
		defer func() { <-mediaProxyCapacity }()
	default:
		c.Header("Retry-After", "2")
		videoProxyError(c, http.StatusServiceUnavailable, "server_error", "Media transfer capacity reached")
		return
	}

	// Ordinary API and Playground tasks share the same owner-scoped durable output.
	if task.OutputAssetID > 0 {
		if asset, assetErr := model.GetPlaygroundAsset(task.OutputAssetID, userID); assetErr == nil {
			if c.Query("redirect") == "1" && redirectPresignedVideo(c, asset) {
				return
			}
			streamPlaygroundVideoAsset(c, asset)
			return
		}
	}
	// Playground video outputs are persisted independently of the upstream
	// task. Prefer that durable, owner-scoped asset once it is available so old
	// chat cards do not depend on temporary provider URLs or channel secrets.
	// Stream (do not 302 to R2) so browser fetch downloads stay same-origin.
	if run, runErr := model.GetPlaygroundRunByTaskId(taskID, userID); runErr == nil && run.AssetId > 0 {
		if asset, assetErr := model.GetPlaygroundAsset(run.AssetId, userID); assetErr == nil {
			// Default stays same-origin so browser fetch/download can read the body.
			// ?redirect=1 is the opt-in that hands the bytes to a signed URL.
			if c.Query("redirect") == "1" && redirectPresignedVideo(c, asset) {
				return
			}
			streamPlaygroundVideoAsset(c, asset)
			return
		}
	}

	channel, err := model.CacheGetChannel(task.ChannelId)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to get channel for task %s: %s", taskID, err.Error()))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to retrieve channel information")
		return
	}
	baseURL := channel.GetBaseURL()
	if baseURL == "" {
		baseURL = "https://api.openai.com"
	}

	var videoURL string
	isXAITask := task.Platform == constant.TaskPlatform(strconv.Itoa(constant.ChannelTypeXai))
	untrustedResultURL := isUntrustedVideoResultURL(isXAITask, channel.Type)
	operatorManagedURL := false

	ctx, cancel := context.WithTimeout(c.Request.Context(), service.VideoOutputTransferTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "", nil)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to create request: %s", err.Error()))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to create proxy request")
		return
	}

	if isXAITask {
		// xAI returns a temporary media URL in the completed task response and
		// does not expose the OpenAI-compatible /content endpoint.
		videoURL = task.GetResultURL()
		if parsed, parseErr := url.Parse(videoURL); parseErr == nil && !parsed.IsAbs() && parsed.Host == "" && strings.HasPrefix(parsed.Path, "/") {
			base, baseErr := url.Parse(baseURL)
			if baseErr != nil {
				videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to resolve video content URL")
				return
			}
			videoURL = base.ResolveReference(parsed).String()
			apiKey := task.PrivateData.Key
			if apiKey == "" {
				apiKey = channel.Key
			}
			req.Header.Set("Authorization", "Bearer "+apiKey)
			untrustedResultURL = false
			operatorManagedURL = true
		}
	} else {
		switch channel.Type {
		case constant.ChannelTypeGemini:
			apiKey := task.PrivateData.Key
			if apiKey == "" {
				logger.LogError(c.Request.Context(), fmt.Sprintf("Missing stored API key for Gemini task %s", taskID))
				videoProxyError(c, http.StatusInternalServerError, "server_error", "API key not stored for task")
				return
			}
			videoURL, err = getGeminiVideoURL(channel, task, apiKey)
			if err != nil {
				logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to resolve Gemini video URL for task %s: %s", taskID, err.Error()))
				videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to resolve Gemini video URL")
				return
			}
			req.Header.Set("x-goog-api-key", apiKey)
		case constant.ChannelTypeVertexAi:
			videoURL, err = getVertexVideoURL(channel, task)
			if err != nil {
				logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to resolve Vertex video URL for task %s: %s", taskID, err.Error()))
				videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to resolve Vertex video URL")
				return
			}
		case constant.ChannelTypeDoubaoVideo:
			videoURL = task.GetResultURL()
			// Gateways can return their authenticated content endpoint instead
			// of a signed CDN URL. Only this exact operator-owned endpoint may
			// receive the channel credential; arbitrary media URLs must not.
			contentURL := strings.TrimRight(baseURL, "/") + "/v1/videos/" + url.PathEscape(task.GetUpstreamTaskID()) + "/content"
			if videoURL == contentURL {
				apiKey := task.PrivateData.Key
				if apiKey == "" {
					apiKey = channel.Key
				}
				req.Header.Set("Authorization", "Bearer "+apiKey)
				untrustedResultURL = false
				operatorManagedURL = true
			}
		case constant.ChannelTypeOpenAI:
			videoURL = fmt.Sprintf("%s/v1/videos/%s/content", baseURL, task.GetUpstreamTaskID())
			apiKey := task.PrivateData.Key
			if apiKey == "" {
				apiKey = channel.Key
			}
			req.Header.Set("Authorization", "Bearer "+apiKey)
		case constant.ChannelTypeSora:
			videoURL = soraVideoResultURL(task.Data)
			if videoURL != "" {
				untrustedResultURL = true
			} else {
				videoURL = fmt.Sprintf("%s/v1/videos/%s/content", baseURL, task.GetUpstreamTaskID())
				apiKey := task.PrivateData.Key
				if apiKey == "" {
					apiKey = channel.Key
				}
				req.Header.Set("Authorization", "Bearer "+apiKey)
			}
		default:
			// Video URL is stored in PrivateData.ResultURL (fallback to FailReason for old data)
			videoURL = task.GetResultURL()
		}
	}

	videoURL = strings.TrimSpace(videoURL)
	if videoURL == "" {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Video URL is empty for task %s", taskID))
		videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to fetch video content")
		return
	}

	if strings.HasPrefix(videoURL, "data:") {
		if err := writeVideoDataURL(c, videoURL); err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to decode video data URL for task %s: %s", taskID, err.Error()))
			videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to fetch video content")
		}
		return
	}

	proxy := channel.GetSetting().Proxy
	client := service.GetSSRFProtectedHTTPClient()
	fetchSetting := system_setting.GetFetchSetting()
	if untrustedResultURL {
		// Media result URLs are upstream-controlled. Resolve and dial them
		// locally with non-configurable destination validation.
		proxy = ""
		client = service.GetStrictUntrustedMediaHTTPClient()
	} else if proxy != "" {
		client, err = service.GetHttpClientWithProxy(proxy)
		if err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to create proxy client for task %s: %s", taskID, err.Error()))
			videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to create proxy client")
			return
		}
	} else if operatorManagedURL {
		client = service.GetHttpClient()
	}
	if channel.Type == constant.ChannelTypeDoubaoVideo && operatorManagedURL {
		// Do not forward credentials (or bypass media destination validation)
		// through a redirect, even to a subdomain trusted by net/http.
		clientCopy := *client
		clientCopy.CheckRedirect = func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		}
		client = &clientCopy
	}

	var validateErr error
	if operatorManagedURL {
		validateErr = nil
	} else if untrustedResultURL {
		validateErr = service.ValidateUntrustedMediaURL(videoURL)
	} else if proxy == "" {
		validateErr = service.ValidateSSRFProtectedFetchURL(videoURL)
	} else {
		validateErr = common.ValidateURLWithFetchSetting(videoURL, fetchSetting.EnableSSRFProtection, fetchSetting.AllowPrivateIp, fetchSetting.DomainFilterMode, fetchSetting.IpFilterMode, fetchSetting.DomainList, fetchSetting.IpList, fetchSetting.AllowedPorts, fetchSetting.ApplyIPFilterForDomain)
	}
	if validateErr != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Video URL blocked for task %s: %v", taskID, validateErr))
		videoProxyError(c, http.StatusForbidden, "server_error", fmt.Sprintf("request blocked: %v", validateErr))
		return
	}

	req.URL, err = url.Parse(videoURL)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to parse video URL for task %s", taskID))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to create proxy request")
		return
	}

	// Ignore malformed and multi-range requests rather than accepting multipart
	// responses. If-Range only has meaning with a valid single byte range.
	if ranges := c.Request.Header.Values("Range"); len(ranges) == 1 {
		value := strings.TrimSpace(ranges[0])
		if strings.HasPrefix(value, "bytes=") {
			if _, _, ok := parseVideoByteRange(strings.TrimPrefix(value, "bytes=")); ok {
				req.Header.Set("Range", value)
				req.Header.Set("If-Range", c.GetHeader("If-Range"))
			}
		}
	}
	// Keep byte offsets and lengths in the original representation.
	req.Header.Set("Accept-Encoding", "identity")

	// A shared client's shorter timeout would otherwise override our transfer
	// deadline. Copy it without mutating clients used by other relay requests.
	transferClient := *client
	transferClient.Timeout = service.VideoOutputTransferTimeout
	client = &transferClient
	resp, err := client.Do(req)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to fetch video for task %s from host %s", taskID, req.URL.Hostname()))
		videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to fetch video content")
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusRequestedRangeNotSatisfiable && req.Header.Get("Range") != "" {
		// Do not relay an upstream HTML error page as video content.
		if value := resp.Header.Get("Content-Range"); strings.HasPrefix(value, "bytes */") {
			if _, err := strconv.ParseUint(strings.TrimPrefix(value, "bytes */"), 10, 63); err == nil {
				c.Header("Content-Range", value)
				c.Header("Cache-Control", "private, no-store")
				c.Header("Content-Length", "0")
				c.Status(http.StatusRequestedRangeNotSatisfiable)
				return
			}
		}
	}
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
		// Vendors delete generated results after their retention window. That
		// is a permanent client-visible state, not a gateway failure.
		logger.LogWarn(c.Request.Context(), fmt.Sprintf("Upstream video result gone (status %d) for task %s from host %s", resp.StatusCode, taskID, req.URL.Hostname()))
		videoProxyError(c, http.StatusGone, "invalid_request_error", "Video result has expired upstream and is no longer available")
		return
	}
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Upstream returned status %d for video task %s from host %s", resp.StatusCode, taskID, req.URL.Hostname()))
		videoProxyError(c, http.StatusBadGateway, "server_error",
			fmt.Sprintf("Upstream service returned status %d", resp.StatusCode))
		return
	}

	if resp.StatusCode == http.StatusPartialContent {
		value := resp.Header.Get("Content-Range")
		span, total, found := strings.Cut(strings.TrimPrefix(value, "bytes "), "/")
		start, end, valid := parseVideoByteRange(span)
		size, sizeErr := strconv.ParseInt(total, 10, 64)
		if req.Header.Get("Range") == "" || !strings.HasPrefix(value, "bytes ") || !found || !valid || start < 0 || end < 0 ||
			(total != "*" && (sizeErr != nil || size <= end)) ||
			end-start == int64(1<<63-1) || (resp.ContentLength >= 0 && resp.ContentLength != end-start+1) {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Upstream returned invalid video range")
			return
		}
	}

	// Partial chunks may omit or truncate the container signature. Use a narrowly allowed
	// declared video MIME instead; full responses still require sniffing.
	mimeType, _, mimeErr := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	var header []byte
	if resp.StatusCode == http.StatusPartialContent {
		if mimeErr != nil || (mimeType != "video/mp4" && mimeType != "video/webm" && mimeType != "video/quicktime") {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Upstream returned invalid video content type")
			return
		}
	} else {
		header = make([]byte, 512)
		n, readErr := io.ReadFull(resp.Body, header)
		if readErr != nil && readErr != io.EOF && readErr != io.ErrUnexpectedEOF {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to read video content")
			return
		}
		header = header[:n]
		var kind string
		mimeType, kind, err = service.SniffPlaygroundMime(header, resp.Header.Get("Content-Type"))
		if err != nil || kind != "video" {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Upstream returned invalid video content")
			return
		}
	}

	copyVideoResponseHeaders(c.Writer.Header(), resp.Header)
	c.Writer.Header().Set("Content-Type", mimeType)
	c.Writer.Header().Set("X-Content-Type-Options", "nosniff")

	c.Writer.Header().Set("Cache-Control", "private, no-store")
	c.Writer.WriteHeader(resp.StatusCode)
	if _, err = io.Copy(c.Writer, io.MultiReader(bytes.NewReader(header), resp.Body)); err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to stream video content: %s", err.Error()))
	}
}

// parseVideoByteRange accepts one bounded, open-ended, or suffix byte range.
// Missing endpoints are represented by -1; integers cannot overflow int64.
func parseVideoByteRange(value string) (start, end int64, ok bool) {
	first, last, found := strings.Cut(value, "-")
	if !found || (first == "" && last == "") {
		return 0, 0, false
	}
	values := [2]int64{-1, -1}
	for i, part := range []string{first, last} {
		if part == "" {
			continue
		}
		if strings.Trim(part, "0123456789") != "" {
			return 0, 0, false
		}
		n, err := strconv.ParseInt(part, 10, 64)
		if err != nil {
			return 0, 0, false
		}
		values[i] = n
	}
	start, end = values[0], values[1]
	return start, end, (start < 0 && end > 0) || (start >= 0 && (end < 0 || end >= start))
}

// redirectPresignedVideo hands a finished playground video to object storage
// when the caller asked for it and the backend can sign a GET. Otherwise the
// caller keeps the same-origin stream.
func redirectPresignedVideo(c *gin.Context, asset *model.PlaygroundAsset) bool {
	if asset == nil || asset.StorageKey == "" {
		return false
	}
	store, err := storage.ForBackend(asset.Backend)
	if err != nil {
		return false
	}
	signed, err := store.PresignGet(c.Request.Context(), asset.StorageKey, 10*time.Minute)
	if err != nil || signed == "" {
		return false
	}
	c.Header("Cache-Control", "private, no-store")
	c.Redirect(http.StatusFound, signed)
	return true
}

// streamPlaygroundVideoAsset delivers a stored playground video asset inline
// (or as attachment when ?download=1), always streaming through the app so
// browser downloads are not blocked by cross-origin R2 redirects.
func streamPlaygroundVideoAsset(c *gin.Context, asset *model.PlaygroundAsset) {
	forceDownload := c.Query("download") == "1"
	// R2 supports byte ranges at the object endpoint. Proxy that response for
	// clients that did not opt into redirects, without buffering the object.
	if asset.Backend == "r2" || asset.Backend == "ovh" {
		store, err := storage.ForBackend(asset.Backend)
		if err != nil {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Video storage unavailable")
			return
		}
		signed, err := store.PresignGet(c.Request.Context(), asset.StorageKey, 10*time.Minute)
		if err != nil || signed == "" {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Video storage unavailable")
			return
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), service.VideoOutputTransferTimeout)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, signed, nil)
		if err != nil {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Video storage unavailable")
			return
		}
		for _, header := range []string{"Range", "If-Range"} {
			req.Header.Set(header, c.GetHeader(header))
		}
		resp, err := service.GetHttpClient().Do(req)
		if err != nil {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Video storage unavailable")
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent && resp.StatusCode != http.StatusRequestedRangeNotSatisfiable {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Video storage unavailable")
			return
		}
		copyVideoResponseHeaders(c.Writer.Header(), resp.Header)
		c.Header("Content-Type", asset.Mime)
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Cache-Control", "private, no-store")
		if forceDownload {
			c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filepath.Base(asset.Name)}))
		}
		c.Status(resp.StatusCode)
		_, _ = io.Copy(c.Writer, resp.Body)
		return
	}
	body, err := service.OpenPlaygroundAssetContentDirect(c.Request.Context(), asset.Backend, asset.StorageKey)
	if err != nil {
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Video asset not found")
		return
	}
	defer body.Close()
	if asset.Mime != "" {
		c.Writer.Header().Set("Content-Type", asset.Mime)
	} else {
		c.Writer.Header().Set("Content-Type", "video/mp4")
	}
	c.Writer.Header().Set("X-Content-Type-Options", "nosniff")
	if forceDownload {
		name := asset.Name
		if name == "" {
			name = "video.mp4"
		}
		c.Writer.Header().Set(
			"Content-Disposition",
			mime.FormatMediaType("attachment", map[string]string{"filename": filepath.Base(name)}),
		)
		c.Writer.Header().Set("Cache-Control", "private, no-store")
	} else {
		c.Writer.Header().Set("Cache-Control", "private, max-age=3600")
	}
	if seekable, ok := body.(io.ReadSeeker); ok {
		http.ServeContent(c.Writer, c.Request, asset.Name, time.Time{}, seekable)
		return
	}
	c.Status(http.StatusOK)
	if _, err := io.Copy(c.Writer, body); err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("stream playground video asset: %s", err.Error()))
	}
}

func isUntrustedVideoResultURL(isXAITask bool, channelType int) bool {
	if isXAITask {
		return true
	}
	return channelType != constant.ChannelTypeOpenAI && channelType != constant.ChannelTypeSora
}

func soraVideoResultURL(data []byte) string {
	var response struct {
		Metadata struct {
			URL string `json:"url"`
		} `json:"metadata"`
	}
	if err := common.Unmarshal(data, &response); err != nil {
		return ""
	}
	return strings.TrimSpace(response.Metadata.URL)
}

func copyVideoResponseHeaders(dst, src http.Header) {
	for _, key := range []string{
		"Accept-Ranges",
		"Content-Disposition",
		"Content-Length",
		"Content-Range",
		"ETag",
		"Last-Modified",
	} {
		for _, value := range src.Values(key) {
			dst.Add(key, value)
		}
	}
}

func writeVideoDataURL(c *gin.Context, dataURL string) error {
	parts := strings.SplitN(dataURL, ",", 2)
	if len(parts) != 2 {
		return fmt.Errorf("invalid data url")
	}

	header := parts[0]
	payload := parts[1]
	if !strings.HasPrefix(header, "data:") || !strings.Contains(header, ";base64") {
		return fmt.Errorf("unsupported data url")
	}

	declaredMime := strings.TrimSuffix(strings.TrimPrefix(header, "data:"), ";base64")

	videoBytes, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		videoBytes, err = base64.RawStdEncoding.DecodeString(payload)
		if err != nil {
			return err
		}
	}

	sniffHeader := videoBytes
	if len(sniffHeader) > 512 {
		sniffHeader = sniffHeader[:512]
	}
	mimeType, kind, err := service.SniffPlaygroundMime(sniffHeader, declaredMime)
	if err != nil || kind != "video" {
		return fmt.Errorf("data URL does not contain video content")
	}
	c.Writer.Header().Set("Content-Type", mimeType)
	c.Writer.Header().Set("X-Content-Type-Options", "nosniff")
	c.Writer.Header().Set("Cache-Control", "private, no-store")
	c.Writer.WriteHeader(http.StatusOK)
	_, err = c.Writer.Write(videoBytes)
	return err
}
