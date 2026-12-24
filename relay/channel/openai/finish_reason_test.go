package openai

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	relayconstant "github.com/dev-fan-sophon/boxai/relay/constant"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOpenaiHandlerFinishReason(t *testing.T) {
	for _, reason := range []string{"error", "stop", "length", "content_filter", "tool_calls"} {
		t.Run(reason, func(t *testing.T) {
			// A preceding filtered choice must not hide a later failed choice.
			body := fmt.Sprintf(`{"choices":[{"index":0,"message":{"content":""},"finish_reason":"content_filter"},{"index":1,"message":{"content":"{\"partial\":"},"finish_reason":%q}],"usage":{"prompt_tokens":3,"completion_tokens":4,"total_tokens":7}}`, reason)
			c, recorder, resp, info := newImageTestContext(t, body, "application/json", false)
			info.RelayFormat = types.RelayFormatOpenAI
			usage, apiErr := OpenaiHandler(c, info, resp)
			if reason == "error" {
				require.NotNil(t, apiErr)
				assert.Equal(t, http.StatusBadGateway, apiErr.StatusCode)
				assert.False(t, types.IsSkipRetryError(apiErr))
				assert.Nil(t, usage)
				assert.False(t, c.Writer.Written())
				assert.Empty(t, recorder.Body.String())
				return
			}
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			assert.Equal(t, 7, usage.TotalTokens)
			assert.JSONEq(t, body, recorder.Body.String())
		})
	}
}

func TestOaiStreamHandlerFinishReason(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })
	for _, reason := range []string{"error", "stop", "length", "content_filter", "tool_calls"} {
		for _, suffix := range []string{"data: [DONE]\n\n", "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":4,\"total_tokens\":7}}\n\ndata: [DONE]\n\n"} {
			t.Run(fmt.Sprintf("%s/usage=%t", reason, len(suffix) > 20), func(t *testing.T) {
				body := "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"partial\"}}]}\n\n" +
					"data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\" output\"}}]}\n\n" +
					fmt.Sprintf("data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"},{\"index\":1,\"delta\":{},\"finish_reason\":%q}],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":4,\"total_tokens\":7}}\n\n", reason) + suffix
				c, recorder, resp, info := newImageTestContext(t, body, "text/event-stream", true)
				info.RelayFormat = types.RelayFormatOpenAI
				info.RelayMode = relayconstant.RelayModeChatCompletions
				info.DisablePing = true
				usage, apiErr := OaiStreamHandler(c, info, resp)
				if reason == "error" {
					require.NotNil(t, apiErr)
					assert.Equal(t, http.StatusBadGateway, apiErr.StatusCode)
					assert.True(t, types.IsSkipRetryError(apiErr), "do not concatenate a retry after emitted output")
					assert.Nil(t, usage)
					assert.True(t, info.StreamStatus.HasErrors())
					assert.Contains(t, recorder.Body.String(), "partial", "already emitted output remains committed")
					assert.NotContains(t, recorder.Body.String(), "[DONE]")
					assert.NotContains(t, recorder.Body.String(), `"usage"`)
					return
				}
				require.Nil(t, apiErr)
				require.NotNil(t, usage)
				assert.Equal(t, 7, usage.TotalTokens)
				assert.Contains(t, recorder.Body.String(), "[DONE]")
			})
		}
	}
}

func TestOaiStreamHandlerFailedStream(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	const (
		role    = `data: {"choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}` + "\n\n"
		text    = `data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}` + "\n\n"
		failure = `data: {"error":{"message":"The request could not be completed.","type":"server_error","code":null}}` + "\n\n"
	)
	tests := []struct {
		name      string
		body      string
		message   string
		retryable bool
	}{
		{name: "error event first", body: failure, message: "could not be completed", retryable: true},
		{name: "error event after a held role chunk", body: role + failure, message: "could not be completed", retryable: true},
		{name: "error event after emitted text", body: role + text + failure, message: "could not be completed", retryable: false},
		{name: "closed without any event", body: ": ping\n\n", message: "without a response", retryable: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			c, recorder, resp, info := newImageTestContext(t, tc.body, "text/event-stream", true)
			info.RelayFormat = types.RelayFormatOpenAI
			info.RelayMode = relayconstant.RelayModeChatCompletions
			info.DisablePing = true

			usage, apiErr := OaiStreamHandler(c, info, resp)

			require.NotNil(t, apiErr)
			assert.Nil(t, usage, "a failed stream must not be billed")
			assert.Equal(t, http.StatusBadGateway, apiErr.StatusCode)
			assert.Contains(t, apiErr.Error(), tc.message)
			assert.Equal(t, tc.retryable, !types.IsSkipRetryError(apiErr))
			assert.Equal(t, tc.retryable, !c.Writer.Written())
			assert.NotContains(t, recorder.Body.String(), "[DONE]")
		})
	}
}

func TestHasOpenAIStreamOutput(t *testing.T) {
	tests := []struct {
		name string
		data string
		want bool
	}{
		{name: "role only", data: `{"choices":[{"index":0,"delta":{"role":"assistant"}}]}`, want: false},
		{name: "empty content", data: `{"choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}`, want: false},
		{name: "usage only empty choices", data: `{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":0}}`, want: false},
		{name: "empty tool_calls array", data: `{"choices":[{"index":0,"delta":{"tool_calls":[]}}]}`, want: false},
		{name: "invalid json", data: `{not-json`, want: false},
		{name: "text content", data: `{"choices":[{"index":0,"delta":{"content":"hi"}}]}`, want: true},
		{name: "reasoning content", data: `{"choices":[{"index":0,"delta":{"reasoning_content":"hmm"}}]}`, want: true},
		{name: "tool calls", data: `{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0}]}}]}`, want: true},
		{name: "legacy completions text", data: `{"choices":[{"index":0,"text":"ok"}]}`, want: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, hasOpenAIStreamOutput(tc.data))
		})
	}
}

func TestOaiStreamHandler_ZeroOutputDoesNotSetFirstResponseTime(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	body := strings.Join([]string{
		`data: {"id":"chatcmpl-2","object":"chat.completion.chunk","created":1700000005,"model":"gpt-4o-mini","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}`,
		`data: {"id":"chatcmpl-2","object":"chat.completion.chunk","created":1700000000,"model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":""},"finish_reason":"content_filter"}],"usage":{"prompt_tokens":100,"completion_tokens":0,"total_tokens":100}}`,
		`data: [DONE]`,
		``,
	}, "\n\n")

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	stream := true
	info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &dto.GeneralOpenAIRequest{Model: "gpt-4o-mini", Stream: &stream}, nil)
	require.NoError(t, err)
	info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o-mini"}
	info.DisablePing = true

	usage, apiErr := OaiStreamHandler(c, info, &http.Response{Body: io.NopCloser(strings.NewReader(body))})
	require.Nil(t, apiErr)
	require.NotNil(t, usage)
	assert.Equal(t, 0, usage.CompletionTokens)
	assert.False(t, info.HasSendResponse())
	assert.True(t, info.IsFirstResponsePending())
}
