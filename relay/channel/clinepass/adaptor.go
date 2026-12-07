package clinepass

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/relay/channel"
	"github.com/dev-fan-sophon/boxai/relay/channel/openai"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	relayconstant "github.com/dev-fan-sophon/boxai/relay/constant"
	"github.com/dev-fan-sophon/boxai/relay/helper"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/service/relayconvert"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// Adaptor relays to the Cline gateway's OpenAI Chat Completions endpoint.
// Claude, Gemini and Responses requests are converted to Chat Completions by
// the embedded OpenAI adaptor. The gateway only answers streaming requests, so
// every upstream call streams and non-stream clients get the stream aggregated.
type Adaptor struct {
	openai.Adaptor
	clientStream bool
}

func (a *Adaptor) GetRequestURL(info *relaycommon.RelayInfo) (string, error) {
	return strings.TrimSuffix(info.ChannelBaseUrl, "/") + "/chat/completions", nil
}

func (a *Adaptor) SetupRequestHeader(c *gin.Context, header *http.Header, info *relaycommon.RelayInfo) error {
	if err := a.Adaptor.SetupRequestHeader(c, header, info); err != nil {
		return err
	}
	header.Set("Content-Type", "application/json")
	header.Set("Accept", "text/event-stream")
	return nil
}

func (a *Adaptor) ConvertOpenAIResponsesRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.OpenAIResponsesRequest) (any, error) {
	result, err := service.ConvertRequestByID(c, info, relayconvert.ConverterOpenAIResponsesToOpenAIChat, request)
	if err != nil {
		return nil, err
	}
	chatRequest, ok := result.Value.(*dto.GeneralOpenAIRequest)
	if !ok {
		return nil, fmt.Errorf("expected OpenAI chat completions request, got %T", result.Value)
	}
	return a.Adaptor.ConvertOpenAIRequest(c, info, chatRequest)
}

func (a *Adaptor) ConvertEmbeddingRequest(*gin.Context, *relaycommon.RelayInfo, dto.EmbeddingRequest) (any, error) {
	return nil, errors.New("Cline Pass: embeddings are not supported")
}

func (a *Adaptor) ConvertAudioRequest(*gin.Context, *relaycommon.RelayInfo, dto.AudioRequest) (io.Reader, error) {
	return nil, errors.New("Cline Pass: audio is not supported")
}

func (a *Adaptor) ConvertImageRequest(*gin.Context, *relaycommon.RelayInfo, dto.ImageRequest) (any, error) {
	return nil, errors.New("Cline Pass: images are not supported")
}

func (a *Adaptor) ConvertRerankRequest(*gin.Context, int, dto.RerankRequest) (any, error) {
	return nil, errors.New("Cline Pass: rerank is not supported")
}

// DoRequest rewrites the final outgoing body, after conversion, pass-through
// and parameter overrides: the model gains its cline-pass/ namespace, the
// gateway's rejected provider routing fields are dropped, and the request
// always streams with usage.
func (a *Adaptor) DoRequest(c *gin.Context, info *relaycommon.RelayInfo, requestBody io.Reader) (any, error) {
	a.clientStream = info.IsStream
	body, err := io.ReadAll(requestBody)
	if err != nil {
		return nil, fmt.Errorf("Cline Pass: read request body: %w", err)
	}
	model := gjson.GetBytes(body, "model").String()
	if model != "" && !strings.HasPrefix(model, UpstreamModelPrefix) {
		if body, err = sjson.SetBytes(body, "model", UpstreamModelPrefix+model); err != nil {
			return nil, err
		}
	}
	for _, field := range []string{"providerOptions", "provider"} {
		if body, err = sjson.DeleteBytes(body, field); err != nil {
			return nil, err
		}
	}
	if body, err = sjson.SetBytes(body, "stream", true); err != nil {
		return nil, err
	}
	if body, err = sjson.SetBytes(body, "stream_options.include_usage", true); err != nil {
		return nil, err
	}
	return channel.DoApiRequest(a, c, info, bytes.NewReader(body))
}

func (a *Adaptor) DoResponse(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo) (any, *types.NewAPIError) {
	if !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		defer service.CloseResponseBodyGracefully(resp)
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError)
		}
		if apiErr := upstreamBodyError(body); apiErr != nil {
			return nil, apiErr
		}
		return nil, types.NewOpenAIError(fmt.Errorf("Cline Pass: expected an event stream, got %q", resp.Header.Get("Content-Type")), types.ErrorCodeBadResponse, http.StatusBadGateway)
	}

	info.IsStream = a.clientStream
	if !a.clientStream {
		aggregated, apiErr := aggregateChatStream(resp)
		if apiErr != nil {
			return nil, apiErr
		}
		resp = &http.Response{
			StatusCode: resp.StatusCode,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(bytes.NewReader(aggregated)),
		}
	}

	if info.RelayMode == relayconstant.RelayModeResponses {
		if a.clientStream {
			return openai.OaiChatToResponsesStreamHandler(c, info, resp)
		}
		return openai.OaiChatToResponsesHandler(c, info, resp)
	}
	return a.Adaptor.DoResponse(c, resp, info)
}

func (a *Adaptor) GetModelList() []string {
	return ModelList
}

func (a *Adaptor) GetChannelName() string {
	return ChannelName
}

// upstreamBodyError reports the gateway's error payloads, which come either as
// an OpenAI error object or as {"error":"...","success":false}.
func upstreamBodyError(body []byte) *types.NewAPIError {
	errorValue := gjson.GetBytes(body, "error")
	if !errorValue.Exists() || errorValue.Type == gjson.Null {
		return nil
	}
	message := errorValue.Get("message").String()
	if message == "" {
		message = errorValue.String()
	}
	return types.NewOpenAIError(fmt.Errorf("Cline Pass upstream error: %s", message), types.ErrorCodeBadResponse, http.StatusBadGateway)
}

type choiceAggregate struct {
	role         string
	content      strings.Builder
	reasoning    strings.Builder
	toolCalls    map[int]*dto.ToolCallResponse
	finishReason string
}

// aggregateChatStream folds a Chat Completions event stream into one
// chat.completion body: text and reasoning are concatenated per choice, tool
// call fragments are joined by index, and the last reported usage is kept.
func aggregateChatStream(resp *http.Response) ([]byte, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)
	var (
		id      string
		model   string
		created int64
		usage   *dto.Usage
		choices = map[int]*choiceAggregate{}
	)
	scanner := helper.NewStreamScanner(resp.Body)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "" {
			continue
		}
		if data == "[DONE]" {
			break
		}
		if apiErr := upstreamBodyError([]byte(data)); apiErr != nil {
			return nil, apiErr
		}
		var chunk dto.ChatCompletionsStreamResponse
		if err := common.UnmarshalJsonStr(data, &chunk); err != nil {
			return nil, types.NewOpenAIError(fmt.Errorf("Cline Pass: invalid stream chunk: %w", err), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
		}
		if id == "" {
			id = chunk.Id
		}
		if model == "" {
			model = chunk.Model
		}
		if created == 0 {
			created = chunk.Created
		}
		if chunk.Usage != nil {
			usage = chunk.Usage
		}
		for _, choice := range chunk.Choices {
			aggregate := choices[choice.Index]
			if aggregate == nil {
				aggregate = &choiceAggregate{role: "assistant", toolCalls: map[int]*dto.ToolCallResponse{}}
				choices[choice.Index] = aggregate
			}
			delta := choice.Delta
			if delta.Role != "" {
				aggregate.role = delta.Role
			}
			aggregate.content.WriteString(delta.GetContentString())
			aggregate.reasoning.WriteString(delta.GetReasoningContent())
			for position, toolCall := range delta.ToolCalls {
				toolIndex := position
				if toolCall.Index != nil {
					toolIndex = *toolCall.Index
				}
				merged := aggregate.toolCalls[toolIndex]
				if merged == nil {
					merged = &dto.ToolCallResponse{Type: "function"}
					aggregate.toolCalls[toolIndex] = merged
				}
				if toolCall.ID != "" {
					merged.ID = toolCall.ID
				}
				if toolType, ok := toolCall.Type.(string); ok && toolType != "" {
					merged.Type = toolType
				}
				merged.Function.Name += toolCall.Function.Name
				merged.Function.Arguments += toolCall.Function.Arguments
			}
			if choice.FinishReason != nil && *choice.FinishReason != "" {
				aggregate.finishReason = *choice.FinishReason
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, types.NewOpenAIError(fmt.Errorf("Cline Pass: read stream: %w", err), types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway)
	}
	if len(choices) == 0 {
		return nil, types.NewOpenAIError(errors.New("Cline Pass: upstream stream returned no choices"), types.ErrorCodeEmptyResponse, http.StatusBadGateway)
	}

	indices := make([]int, 0, len(choices))
	for index := range choices {
		indices = append(indices, index)
	}
	sort.Ints(indices)
	response := dto.OpenAITextResponse{
		Id:      id,
		Object:  "chat.completion",
		Created: created,
		Model:   model,
		Choices: make([]dto.OpenAITextResponseChoice, 0, len(choices)),
	}
	if usage != nil {
		response.Usage = *usage
	}
	for _, index := range indices {
		aggregate := choices[index]
		message := dto.Message{Role: aggregate.role, Content: aggregate.content.String()}
		if aggregate.reasoning.Len() > 0 {
			reasoning := aggregate.reasoning.String()
			message.ReasoningContent = &reasoning
		}
		if len(aggregate.toolCalls) > 0 {
			toolIndices := make([]int, 0, len(aggregate.toolCalls))
			for toolIndex := range aggregate.toolCalls {
				toolIndices = append(toolIndices, toolIndex)
			}
			sort.Ints(toolIndices)
			toolCalls := make([]dto.ToolCallResponse, 0, len(toolIndices))
			for _, toolIndex := range toolIndices {
				toolCalls = append(toolCalls, *aggregate.toolCalls[toolIndex])
			}
			message.SetToolCalls(toolCalls)
		}
		response.Choices = append(response.Choices, dto.OpenAITextResponseChoice{
			Index:        index,
			Message:      message,
			FinishReason: aggregate.finishReason,
		})
	}
	body, err := common.Marshal(response)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeJsonMarshalFailed, http.StatusInternalServerError)
	}
	return body, nil
}
