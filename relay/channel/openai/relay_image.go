package openai

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/logger"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/relay/helper"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// JSON/base64 image protocols still need buffering for usage/error parsing.
// Apply the configured body budget rather than trusting unbounded upstream data.
func readImageResponseBody(body io.Reader) ([]byte, error) {
	maxMB := constant.MaxRequestBodyMB
	if maxMB <= 0 {
		maxMB = 128
	}
	limit := int64(maxMB) << 20
	data, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("image response exceeds %d MB", maxMB)
	}
	return data, nil
}

// imageBodyError is the failure an upstream reports in a response body. Some
// answer 200 and then report their own server error: nothing was generated, so
// it counts as a 502 and another channel may take the request. Other errors in
// a 200, such as a refused prompt, keep the status and are not retried.
func imageBodyError(upstreamErr types.OpenAIError, status int) *types.NewAPIError {
	if status >= 200 && status < 300 && (upstreamErr.Type == "server_error" || upstreamErr.Code == "server_error") {
		status = http.StatusBadGateway
	}
	return types.WithOpenAIError(upstreamErr, status)
}

// OpenaiResponsesImageHandler converts a synchronous Responses
// image_generation tool result back to the OpenAI Images response contract.
func OpenaiResponsesImageHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	responseBody, err := readImageResponseBody(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	var responsesResponse dto.OpenAIResponsesResponse
	if err := common.Unmarshal(responseBody, &responsesResponse); err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	if oaiError := responsesResponse.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, imageBodyError(*oaiError, resp.StatusCode)
	}
	return writeResponsesImage(c, info, resp.Header, &responsesResponse)
}

// OpenaiResponsesStreamImageHandler consumes upstream Responses SSE and
// combines the image output item with usage from response.completed.
func OpenaiResponsesStreamImageHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	scanner := helper.NewStreamScanner(resp.Body)
	var completed *dto.OpenAIResponsesResponse
	var imageCall *dto.ResponsesOutput
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if !bytes.HasPrefix(line, []byte("data:")) {
			continue
		}
		data := bytes.TrimSpace(bytes.TrimPrefix(line, []byte("data:")))
		if len(data) == 0 || bytes.Equal(data, []byte("[DONE]")) {
			continue
		}
		eventType := gjson.GetBytes(data, "type").String()
		if eventType != dto.ResponsesOutputTypeItemDone && eventType != "response.completed" {
			continue
		}
		var event dto.ResponsesStreamResponse
		if err := common.Unmarshal(data, &event); err != nil {
			return nil, types.NewOpenAIError(fmt.Errorf("decode Responses SSE %s event: %w", eventType, err), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
		}
		if event.Type == dto.ResponsesOutputTypeItemDone && event.Item != nil &&
			event.Item.Type == dto.ResponsesOutputTypeImageGenerationCall && event.Item.Result != "" {
			item := *event.Item
			imageCall = &item
		}
		if event.Type == "response.completed" && event.Response != nil {
			completed = event.Response
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway)
	}
	if completed == nil {
		return nil, types.NewOpenAIError(errors.New("Responses upstream stream ended without response.completed"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	if imageCall != nil {
		completed.Output = []dto.ResponsesOutput{*imageCall}
	}
	return writeResponsesImage(c, info, resp.Header, completed)
}

func writeResponsesImage(c *gin.Context, info *relaycommon.RelayInfo, header http.Header, responsesResponse *dto.OpenAIResponsesResponse) (*dto.Usage, *types.NewAPIError) {
	var imageCall *dto.ResponsesOutput
	for i := range responsesResponse.Output {
		if responsesResponse.Output[i].Type == dto.ResponsesOutputTypeImageGenerationCall &&
			responsesResponse.Output[i].Result != "" {
			imageCall = &responsesResponse.Output[i]
			break
		}
	}
	if imageCall == nil {
		return nil, types.NewOpenAIError(errors.New("Responses upstream returned no image_generation_call result"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	imageConfig, imageFormat, cleanResult, err := service.DecodeBase64ImageData(imageCall.Result)
	if err != nil || imageConfig.Width <= 0 || imageConfig.Height <= 0 {
		return nil, types.NewOpenAIError(errors.New("Responses upstream returned invalid raster image data"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	switch imageFormat {
	case "jpeg", "png", "webp":
	default:
		return nil, types.NewOpenAIError(errors.New("Responses upstream returned an unsupported image format"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	if responsesResponse.ToolUsage == nil || responsesResponse.ToolUsage.ImageGeneration == nil ||
		responsesResponse.ToolUsage.ImageGeneration.OutputTokens <= 0 {
		return nil, types.NewOpenAIError(errors.New("Responses upstream returned no image generation usage"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}

	usage := *responsesResponse.ToolUsage.ImageGeneration
	if usage.TotalTokens == 0 {
		usage.TotalTokens = usage.InputTokens + usage.OutputTokens
	}
	created := int64(responsesResponse.CreatedAt)
	if created == 0 {
		created = time.Now().Unix()
	}
	imageResponse := dto.ImageResponse{
		Created: created,
		Data: []dto.ImageData{{
			B64Json:       cleanResult,
			RevisedPrompt: imageCall.RevisedPrompt,
		}},
		Usage: &usage,
	}
	convertedBody, err := common.Marshal(imageResponse)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}

	convertedResponse := &http.Response{
		StatusCode: http.StatusOK,
		Header:     header.Clone(),
		Body:       io.NopCloser(bytes.NewReader(convertedBody)),
	}
	convertedResponse.Header.Set("Content-Type", "application/json")
	if info.IsStream {
		return OpenaiImageStreamHandler(c, info, convertedResponse)
	}
	return OpenaiImageHandler(c, info, convertedResponse)
}

func updateOpenAIImageCount(info *relaycommon.RelayInfo, count int64) {
	if info == nil || !info.PriceData.UsePrice || count <= 0 || count > int64(dto.MaxImageN) {
		return
	}
	info.PriceData.AddOtherRatio("n", float64(count))
}

// OpenaiImageHandler handles non-streaming OpenAI image responses
// (generations/edits), returning the parsed usage for billing.
func OpenaiImageHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	responseBody, err := readImageResponseBody(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}

	var usageResp dto.SimpleResponse
	err = common.Unmarshal(responseBody, &usageResp)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	if oaiError := usageResp.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, imageBodyError(*oaiError, resp.StatusCode)
	}

	updateOpenAIImageCount(info, countOpenAIImagePayloads(responseBody, requestedOpenAIImageCount(info)))

	// 写入新的 response body
	service.IOCopyBytesGracefully(c, resp, responseBody)

	normalizeOpenAIUsage(info, &usageResp.Usage, responseBody)
	applyUsagePostProcessing(info, &usageResp.Usage, responseBody)
	return &usageResp.Usage, nil
}

// normalizeOpenAIUsage maps the OpenAI Images usage shape (input_tokens /
// output_tokens / input_tokens_details) onto the canonical prompt/completion
// fields. It is used only on the OpenAI image relay paths (generations/edits,
// streaming and non-streaming): the image API never returns prompt_tokens /
// completion_tokens, so the overwrite (=) semantics here are equivalent to the
// previous additive (+=) behavior while avoiding any future double-counting if
// both field sets are ever populated. Do not reuse this on chat/embedding paths
// without revisiting the overwrite semantics.
func normalizeOpenAIUsage(info *relaycommon.RelayInfo, usage *dto.Usage, responseBody []byte) {
	if usage == nil {
		return
	}
	if usage.InputTokens != 0 {
		usage.PromptTokens = usage.InputTokens
	}
	if usage.OutputTokens != 0 {
		usage.CompletionTokens = usage.OutputTokens
	}
	if usage.InputTokensDetails != nil {
		usage.PromptTokensDetails.CachedTokens = usage.InputTokensDetails.CachedTokens
		usage.PromptTokensDetails.CachedCreationTokens = usage.InputTokensDetails.CachedCreationTokens
		usage.PromptTokensDetails.CacheWriteTokens = usage.InputTokensDetails.CacheWriteTokens
		usage.PromptTokensDetails.CacheWriteTokensDetails = usage.InputTokensDetails.Clone().CacheWriteTokensDetails
		usage.PromptTokensDetails.ImageTokens = usage.InputTokensDetails.ImageTokens
		usage.PromptTokensDetails.TextTokens = usage.InputTokensDetails.TextTokens
		usage.PromptTokensDetails.AudioTokens = usage.InputTokensDetails.AudioTokens
	}
	// dto.Usage has only the canonical completion_tokens_details field.
	if imageTokens := gjson.GetBytes(responseBody, "usage.output_tokens_details.image_tokens"); imageTokens.Type == gjson.Number {
		value, clamp := common.QuotaFromFloatChecked(imageTokens.Float())
		usage.CompletionTokenDetails.ImageTokens = value
		if clamp != nil && info != nil {
			info.QuotaClamp = clamp
		}
	}
	if usage.TotalTokens == 0 {
		value, clamp := common.QuotaFromFloatChecked(float64(usage.PromptTokens) + float64(usage.CompletionTokens))
		usage.TotalTokens = value
		if clamp != nil && info != nil {
			info.QuotaClamp = clamp
		}
	}
}

// countOpenAIImagePayloads counts billable images in an OpenAI Images response.
// Placeholders and metadata-only entries never count, and a zero result keeps
// the requested-n fallback. An object-shaped data is one image. In an array
// each payload-bearing entry is one image (the spec puts url and/or b64_json
// for one image in one entry), except for the known non-standard split where
// an upstream emits one image as a url-only entry plus a b64_json-only entry.
// That split is only assumed when the array mixes url-only and b64_json-only
// entries and the per-entry count exceeds the requested n: within the request
// the entries may be distinct images, so they are not undercounted.
func countOpenAIImagePayloads(body []byte, requestedN float64) int64 {
	data := gjson.GetBytes(body, "data")
	if data.IsObject() {
		if hasOpenAIImagePayload(data) {
			return 1
		}
		return 0
	}
	if !data.IsArray() {
		return 0
	}
	var entries, urlOnly, b64Only, both int64
	for _, image := range data.Array() {
		hasURL := hasOpenAIImageField(image, "url")
		hasB64 := hasOpenAIImageField(image, "b64_json")
		switch {
		case hasURL && hasB64:
			both++
		case hasURL:
			urlOnly++
		case hasB64:
			b64Only++
		default:
			continue
		}
		entries++
	}
	if urlOnly == 0 || b64Only == 0 || float64(entries) <= requestedN {
		return entries
	}
	return both + max(urlOnly, b64Only)
}

// requestedOpenAIImageCount is the image quantity pre-consumed for the request.
func requestedOpenAIImageCount(info *relaycommon.RelayInfo) float64 {
	if info != nil {
		if n, ok := info.PriceData.OtherRatios()["n"]; ok {
			return n
		}
	}
	return 1
}

func hasOpenAIImagePayload(image gjson.Result) bool {
	return hasOpenAIImageField(image, "url") || hasOpenAIImageField(image, "b64_json")
}

func hasOpenAIImageField(image gjson.Result, field string) bool {
	value := image.Get(field)
	return value.Type == gjson.String && strings.TrimSpace(value.String()) != ""
}

func OpenaiImageStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	if resp == nil || resp.Body == nil {
		logger.LogError(c, "invalid image stream response")
		return nil, types.NewOpenAIError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return OpenaiImageHandler(c, info, resp)
	}
	if !strings.Contains(contentType, "text/event-stream") {
		return openaiImageJSONAsStreamHandler(c, info, resp)
	}
	// Reuse the shared streaming engine (helper.StreamScannerHandler) so the
	// image streaming path gets the same ping keepalive, streaming-timeout
	// watchdog, client-disconnect detection, panic recovery and goroutine
	// cleanup as every other relay stream. The scanner delivers only the
	// "data:" payload, so the SSE "event:" line is rebuilt from the JSON "type"
	// field (real OpenAI image events keep event == type).
	usage := &dto.Usage{}
	var lastStreamData []byte
	var completedImages int64

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		raw := common.StringToByteSlice(data)
		lastStreamData = raw
		if isOpenAIImageStreamErrorEvent(raw) {
			// Record the error as a soft error; the scanner drives the final
			// EndReason. HasErrors() flags the failure for logging/handling.
			sr.Error(fmt.Errorf("%s", extractOpenAIImageStreamErrorMessage(raw)))
		}
		var chunk struct {
			Type  string    `json:"type"`
			Usage dto.Usage `json:"usage"`
		}
		if err := common.Unmarshal(raw, &chunk); err == nil {
			normalizeOpenAIUsage(info, &chunk.Usage, raw)
			if service.ValidUsage(&chunk.Usage) {
				usage = &chunk.Usage
			}
			if chunk.Type == "image_generation.completed" || chunk.Type == "image_edit.completed" {
				completedImages++
			}
		}
		if err := writeOpenaiImageStreamChunk(c, raw); err != nil {
			sr.Stop(err)
		}
	})

	// StreamScannerHandler consumes the upstream [DONE]; re-emit it so the
	// client still receives a terminal data: [DONE].
	if info.StreamStatus != nil && info.StreamStatus.EndReason == relaycommon.StreamEndReasonDone {
		helper.Done(c)
	}

	applyUsagePostProcessing(info, usage, lastStreamData)
	// Only trust completedImages when upstream finished the stream (done/eof).
	// On client-side aborts (client_gone, or handler_stop from a failed client
	// write) the counter undercounts what upstream actually generated and
	// charged, so keep the requested n — otherwise a client could pay for one
	// image by disconnecting right after the first completed event. The abort
	// guard only blocks lowering the charge: if completed events already
	// exceed the recorded n, bill the higher actual count regardless.
	if info.StreamStatus != nil {
		upstreamFinished := info.StreamStatus.EndReason == relaycommon.StreamEndReasonDone ||
			info.StreamStatus.EndReason == relaycommon.StreamEndReasonEOF
		requestedN := requestedOpenAIImageCount(info)
		if upstreamFinished || float64(completedImages) > requestedN {
			updateOpenAIImageCount(info, completedImages)
		}
	}
	return usage, nil
}

// writeOpenaiImageStreamChunk rebuilds the SSE frame for an image stream chunk:
// it emits an "event:" line derived from the JSON "type" field (when present)
// followed by the verbatim "data:" payload, mirroring helper.ResponseChunkData.
func writeOpenaiImageStreamChunk(c *gin.Context, data []byte) error {
	var payload struct {
		Type string `json:"type"`
	}
	_ = common.Unmarshal(data, &payload)
	if eventName := strings.TrimSpace(payload.Type); eventName != "" {
		return helper.ResponseChunkData(c, dto.ResponsesStreamResponse{Type: eventName}, string(data))
	}
	return helper.StringData(c, string(data))
}

// isOpenAIImageStreamErrorEvent detects upstream error chunks by JSON content
// only ("type" of error/upstream_error, or a non-empty "error" field). The SSE
// "event:" line is not available here: StreamScannerHandler delivers only the
// "data:" payload. A payload carrying just a "message" key is deliberately NOT
// treated as an error to avoid false positives.
func isOpenAIImageStreamErrorEvent(data []byte) bool {
	if !json.Valid(data) {
		return false
	}
	var payload struct {
		Type  string          `json:"type"`
		Error json.RawMessage `json:"error"`
	}
	if err := common.Unmarshal(data, &payload); err != nil {
		return false
	}
	payloadType := strings.ToLower(strings.TrimSpace(payload.Type))
	return payloadType == "error" || payloadType == "upstream_error" || len(payload.Error) > 0
}

func extractOpenAIImageStreamErrorMessage(data []byte) string {
	if len(data) == 0 || !json.Valid(data) {
		return "upstream image stream returned error event"
	}
	var payload struct {
		Message string          `json:"message"`
		Error   json.RawMessage `json:"error"`
	}
	if err := common.Unmarshal(data, &payload); err != nil {
		return "upstream image stream returned error event"
	}
	if msg := strings.TrimSpace(payload.Message); msg != "" {
		return msg
	}
	if len(payload.Error) > 0 {
		var nested struct {
			Message string `json:"message"`
		}
		if err := common.Unmarshal(payload.Error, &nested); err == nil {
			if msg := strings.TrimSpace(nested.Message); msg != "" {
				return msg
			}
		}
		if msg := strings.TrimSpace(common.JsonRawMessageToString(payload.Error)); msg != "" {
			return msg
		}
	}
	return "upstream image stream returned error event"
}

func openaiImageJSONAsStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	responseBody, err := readImageResponseBody(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}

	// Only decode usage/error. Do not Unmarshal data[] into dto.ImageResponse —
	// b64_json values are large and would be copied into Go strings then
	// re-marshaled for each SSE event.
	var usageResp dto.SimpleResponse
	if err := common.Unmarshal(responseBody, &usageResp); err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	if oaiError := usageResp.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, imageBodyError(*oaiError, resp.StatusCode)
	}
	normalizeOpenAIUsage(info, &usageResp.Usage, responseBody)
	applyUsagePostProcessing(info, &usageResp.Usage, responseBody)

	updateOpenAIImageCount(info, countOpenAIImagePayloads(responseBody, requestedOpenAIImageCount(info)))

	helper.SetEventStreamHeaders(c)
	c.Status(http.StatusOK)

	created := gjson.GetBytes(responseBody, "created").Int()
	if created == 0 {
		created = time.Now().Unix()
	}
	if info != nil {
		info.SetFirstResponseTime()
	}

	validUsage := service.ValidUsage(&usageResp.Usage)
	var usageJSON []byte
	if validUsage {
		usageJSON, err = common.Marshal(usageResp.Usage)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
	}

	// gjson Array returns the elements of an array and the single result for
	// an object-shaped data, keeping document-relative indexes for zero-copy
	// field forwarding. Every payload-bearing entry is forwarded, including
	// both halves of a split image, so the client receives all delivered data.
	emitted := 0
	for _, image := range gjson.GetBytes(responseBody, "data").Array() {
		if !hasOpenAIImagePayload(image) {
			continue
		}
		payload := []byte(`{"type":"image_generation.completed"}`)
		payload, err = sjson.SetBytes(payload, "created_at", created)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
		if validUsage {
			payload, err = sjson.SetRawBytes(payload, "usage", usageJSON)
			if err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
		}
		// b64_json goes last: every sjson.Set* reallocates the whole payload,
		// so inserting the large blob after all small fields avoids re-copying
		// multi-MB buffers.
		for _, field := range []string{"url", "revised_prompt", "b64_json"} {
			value := image.Get(field)
			if value.Type != gjson.String || value.Raw == `""` {
				continue
			}
			raw := []byte(value.Raw)
			if value.Index > 0 {
				raw = responseBody[value.Index : value.Index+len(value.Raw)]
			}
			payload, err = sjson.SetRawBytes(payload, field, raw)
			if err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
		}
		if writeErr := helper.ResponseChunkData(c, dto.ResponsesStreamResponse{Type: "image_generation.completed"}, string(payload)); writeErr != nil {
			if info != nil && info.StreamStatus != nil {
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonClientGone, writeErr)
			}
			return &usageResp.Usage, nil
		}
		emitted++
	}
	if err := writeOpenaiImageStreamDone(c); err != nil {
		if info != nil && info.StreamStatus != nil {
			info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonClientGone, err)
		}
		return &usageResp.Usage, nil
	}
	if info != nil {
		info.ReceivedResponseCount += emitted
		if info.StreamStatus == nil {
			info.StreamStatus = relaycommon.NewStreamStatus()
		}
		info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonDone, nil)
	}
	return &usageResp.Usage, nil
}

func writeOpenaiImageStreamDone(c *gin.Context) error {
	return helper.StringData(c, "[DONE]")
}
