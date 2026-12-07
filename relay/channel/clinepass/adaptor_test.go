package clinepass

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	relayconstant "github.com/dev-fan-sophon/boxai/relay/constant"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// Recorded shape of a Cline Pass stream: reasoning deltas, content deltas, a
// split tool call, and a final usage chunk carrying provider metadata.
const recordedStream = `data: {"id":"gen-1","object":"chat.completion.chunk","created":1765000000,"model":"cline-pass/kimi-k3","choices":[{"index":0,"delta":{"role":"assistant","reasoning":"Think","reasoning_details":[{"type":"reasoning.text","text":"Think"}]},"finish_reason":null}]}

data: {"id":"gen-1","object":"chat.completion.chunk","created":1765000000,"model":"cline-pass/kimi-k3","choices":[{"index":0,"delta":{"reasoning":"ing."},"finish_reason":null}]}

data: {"id":"gen-1","object":"chat.completion.chunk","created":1765000000,"model":"cline-pass/kimi-k3","choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}

data: {"id":"gen-1","object":"chat.completion.chunk","created":1765000000,"model":"cline-pass/kimi-k3","choices":[{"index":0,"delta":{"content":" world"},"finish_reason":null}]}

data: {"id":"gen-1","object":"chat.completion.chunk","created":1765000000,"model":"cline-pass/kimi-k3","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"lookup","arguments":"{\"q\":"}}]},"finish_reason":null}]}

data: {"id":"gen-1","object":"chat.completion.chunk","created":1765000000,"model":"cline-pass/kimi-k3","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"hi\"}"}}]},"finish_reason":"tool_calls"}]}

data: {"id":"gen-1","object":"chat.completion.chunk","created":1765000000,"model":"cline-pass/kimi-k3","choices":[],"provider_metadata":{"gateway":{"routing":{"finalProvider":"moonshot"}}},"usage":{"prompt_tokens":12,"completion_tokens":7,"total_tokens":19,"prompt_tokens_details":{"cached_tokens":4}}}

data: [DONE]

`

type upstreamCall struct {
	path          string
	authorization string
	accept        string
	body          []byte
}

func newUpstream(t *testing.T) (*httptest.Server, chan upstreamCall) {
	t.Helper()
	calls := make(chan upstreamCall, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		calls <- upstreamCall{path: r.URL.Path, authorization: r.Header.Get("Authorization"), accept: r.Header.Get("Accept"), body: body}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(recordedStream))
	}))
	t.Cleanup(server.Close)
	return server, calls
}

func newRelay(t *testing.T, baseURL string, isStream bool) (*gin.Context, *httptest.ResponseRecorder, *relaycommon.RelayInfo) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	service.InitHttpClient()
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader("{}"))
	c.Request.Header.Set("Content-Type", "application/json")
	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatOpenAI,
		RelayMode:       relayconstant.RelayModeChatCompletions,
		RequestURLPath:  "/v1/chat/completions",
		OriginModelName: "kimi-k3",
		IsStream:        isStream,
		DisablePing:     true,
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:       constant.ChannelTypeClinePass,
			ChannelBaseUrl:    baseURL + "/api/v1",
			ApiKey:            "cline-key",
			UpstreamModelName: "kimi-k3",
		},
	}
	return c, recorder, info
}

func TestGetRequestURLAppendsChatCompletions(t *testing.T) {
	for _, base := range []string{"https://api.cline.bot/api/v1", "https://api.cline.bot/api/v1/"} {
		info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelBaseUrl: base}}
		url, err := (&Adaptor{}).GetRequestURL(info)
		require.NoError(t, err)
		assert.Equal(t, "https://api.cline.bot/api/v1/chat/completions", url)
	}
}

func TestDoRequestPrefixesModelDropsProviderRoutingAndForcesStream(t *testing.T) {
	for _, tc := range []struct {
		name      string
		model     string
		wantModel string
	}{
		{"bare model gains prefix", "kimi-k3", "cline-pass/kimi-k3"},
		{"prefixed model is kept", "cline-pass/glm-5.3", "cline-pass/glm-5.3"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server, calls := newUpstream(t)
			c, _, info := newRelay(t, server.URL, false)
			body := `{"model":"` + tc.model + `","stream":false,"temperature":0,` +
				`"providerOptions":{"gateway":{"only":["moonshot"]}},"provider":{"only":["moonshot"]},` +
				`"messages":[{"role":"user","content":"hi"}]}`

			resp, err := (&Adaptor{}).DoRequest(c, info, strings.NewReader(body))
			require.NoError(t, err)
			require.NoError(t, resp.(*http.Response).Body.Close())

			call := <-calls
			assert.Equal(t, "/api/v1/chat/completions", call.path)
			assert.Equal(t, "Bearer cline-key", call.authorization)
			assert.Equal(t, "text/event-stream", call.accept)
			sent := gjson.ParseBytes(call.body)
			assert.Equal(t, tc.wantModel, sent.Get("model").String())
			assert.False(t, sent.Get("providerOptions").Exists())
			assert.False(t, sent.Get("provider").Exists())
			assert.True(t, sent.Get("stream").Bool())
			assert.True(t, sent.Get("stream_options.include_usage").Bool())
			assert.True(t, sent.Get("temperature").Exists(), "explicit zero values are preserved")
			assert.Equal(t, "hi", sent.Get("messages.0.content").String())
		})
	}
}

func TestNonStreamClientReceivesAggregatedCompletion(t *testing.T) {
	server, _ := newUpstream(t)
	c, recorder, info := newRelay(t, server.URL, false)
	adaptor := &Adaptor{}

	resp, err := adaptor.DoRequest(c, info, strings.NewReader(`{"model":"kimi-k3","messages":[{"role":"user","content":"hi"}]}`))
	require.NoError(t, err)
	httpResp := resp.(*http.Response)
	// The text handler marks the relay as streaming from the upstream content type.
	info.IsStream = info.IsStream || strings.HasPrefix(httpResp.Header.Get("Content-Type"), "text/event-stream")

	usage, apiErr := adaptor.DoResponse(c, httpResp, info)
	require.Nil(t, apiErr)
	assert.False(t, info.IsStream)
	require.IsType(t, &dto.Usage{}, usage)
	assert.Equal(t, 12, usage.(*dto.Usage).PromptTokens)
	assert.Equal(t, 7, usage.(*dto.Usage).CompletionTokens)
	assert.Equal(t, 19, usage.(*dto.Usage).TotalTokens)
	assert.Equal(t, 4, usage.(*dto.Usage).PromptTokensDetails.CachedTokens)

	require.True(t, gjson.Valid(recorder.Body.String()))
	result := gjson.Parse(recorder.Body.String())
	assert.Equal(t, "chat.completion", result.Get("object").String())
	assert.Equal(t, "gen-1", result.Get("id").String())
	assert.Equal(t, int64(1), result.Get("choices.#").Int())
	assert.Equal(t, "assistant", result.Get("choices.0.message.role").String())
	assert.Equal(t, "Hello world", result.Get("choices.0.message.content").String())
	assert.Equal(t, "Thinking.", result.Get("choices.0.message.reasoning_content").String())
	assert.Equal(t, "tool_calls", result.Get("choices.0.finish_reason").String())
	assert.Equal(t, "call_1", result.Get("choices.0.message.tool_calls.0.id").String())
	assert.Equal(t, "lookup", result.Get("choices.0.message.tool_calls.0.function.name").String())
	assert.Equal(t, `{"q":"hi"}`, result.Get("choices.0.message.tool_calls.0.function.arguments").String())
	assert.Equal(t, int64(19), result.Get("usage.total_tokens").Int())
	assert.NotContains(t, recorder.Body.String(), "data:")
}

func TestStreamClientReceivesPassthroughWithUsage(t *testing.T) {
	server, _ := newUpstream(t)
	c, recorder, info := newRelay(t, server.URL, true)
	info.ShouldIncludeUsage = true
	adaptor := &Adaptor{}

	resp, err := adaptor.DoRequest(c, info, strings.NewReader(`{"model":"kimi-k3","stream":true,"messages":[{"role":"user","content":"hi"}]}`))
	require.NoError(t, err)

	usage, apiErr := adaptor.DoResponse(c, resp.(*http.Response), info)
	require.Nil(t, apiErr)
	require.IsType(t, &dto.Usage{}, usage)
	assert.Equal(t, 12, usage.(*dto.Usage).PromptTokens)
	assert.Equal(t, 7, usage.(*dto.Usage).CompletionTokens)
	assert.Equal(t, 19, usage.(*dto.Usage).TotalTokens)

	body := recorder.Body.String()
	assert.Contains(t, body, "Hello")
	assert.Contains(t, body, "[DONE]")
	assert.Contains(t, body, `"total_tokens":19`)
}

func TestUpstreamJSONErrorIsReported(t *testing.T) {
	c, _, info := newRelay(t, "http://unused", false)
	resp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(`{"error":"empty response content","success":false}`)),
	}
	usage, apiErr := (&Adaptor{}).DoResponse(c, resp, info)
	require.NotNil(t, apiErr)
	assert.Nil(t, usage)
	assert.Equal(t, http.StatusBadGateway, apiErr.StatusCode)
	assert.Contains(t, apiErr.Error(), "empty response content")
}

func TestParseRecommendedModelsKeepsOnlyPassOffers(t *testing.T) {
	models, err := ParseRecommendedModels([]byte(`{"clinePass":[{"id":"cline-pass/kimi-k3"},{"id":"byok"},{"id":"cline-pass/"},{"id":"cline-pass/kimi-k3"},{"id":"cline-pass/glm-5.3"}]}`))
	require.NoError(t, err)
	assert.Equal(t, []string{"kimi-k3", "glm-5.3"}, models)
}
