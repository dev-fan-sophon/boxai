package channel

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/dto"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestProcessHeaderOverride_ChannelTestSkipsPassthroughRules(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Request.Header.Set("X-Trace-Id", "trace-123")

	info := &relaycommon.RelayInfo{
		IsChannelTest: true,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"*": "",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Empty(t, headers)
}

func TestProcessHeaderOverride_ChannelTestSkipsClientHeaderPlaceholder(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Request.Header.Set("X-Trace-Id", "trace-123")

	info := &relaycommon.RelayInfo{
		IsChannelTest: true,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"X-Upstream-Trace": "{client_header:X-Trace-Id}",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	_, ok := headers["x-upstream-trace"]
	require.False(t, ok)
}

func TestProcessHeaderOverride_NonTestKeepsClientHeaderPlaceholder(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Request.Header.Set("X-Trace-Id", "trace-123")

	info := &relaycommon.RelayInfo{
		IsChannelTest: false,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"X-Upstream-Trace": "{client_header:X-Trace-Id}",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Equal(t, "trace-123", headers["x-upstream-trace"])
}

func TestProcessHeaderOverride_RuntimeOverrideIsFinalHeaderMap(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	info := &relaycommon.RelayInfo{
		IsChannelTest:             false,
		UseRuntimeHeadersOverride: true,
		RuntimeHeadersOverride: map[string]any{
			"x-static":  "runtime-value",
			"x-runtime": "runtime-only",
		},
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"X-Static": "legacy-value",
				"X-Legacy": "legacy-only",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Equal(t, "runtime-value", headers["x-static"])
	require.Equal(t, "runtime-only", headers["x-runtime"])
	_, exists := headers["x-legacy"]
	require.False(t, exists)
}

func TestProcessHeaderOverride_PassthroughSkipsAcceptEncoding(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Request.Header.Set("X-Trace-Id", "trace-123")
	ctx.Request.Header.Set("Accept-Encoding", "gzip")

	info := &relaycommon.RelayInfo{
		IsChannelTest: false,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"*": "",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Equal(t, "trace-123", headers["x-trace-id"])

	_, hasAcceptEncoding := headers["accept-encoding"]
	require.False(t, hasAcceptEncoding)
}

func TestProcessHeaderOverride_PassHeadersTemplateSetsRuntimeHeaders(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	ctx.Request.Header.Set("Originator", "Codex CLI")
	ctx.Request.Header.Set("Session_id", "sess-123")

	info := &relaycommon.RelayInfo{
		IsChannelTest: false,
		RequestHeaders: map[string]string{
			"Originator": "Codex CLI",
			"Session_id": "sess-123",
		},
		ChannelMeta: &relaycommon.ChannelMeta{
			ParamOverride: map[string]any{
				"operations": []any{
					map[string]any{
						"mode":  "pass_headers",
						"value": []any{"Originator", "Session_id", "X-Codex-Beta-Features"},
					},
				},
			},
			HeadersOverride: map[string]any{
				"X-Static": "legacy-value",
			},
		},
	}

	_, err := relaycommon.ApplyParamOverrideWithRelayInfo([]byte(`{"model":"gpt-4.1"}`), info)
	require.NoError(t, err)
	require.True(t, info.UseRuntimeHeadersOverride)
	require.Equal(t, "Codex CLI", info.RuntimeHeadersOverride["originator"])
	require.Equal(t, "sess-123", info.RuntimeHeadersOverride["session_id"])
	_, exists := info.RuntimeHeadersOverride["x-codex-beta-features"]
	require.False(t, exists)
	require.Equal(t, "legacy-value", info.RuntimeHeadersOverride["x-static"])

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Equal(t, "Codex CLI", headers["originator"])
	require.Equal(t, "sess-123", headers["session_id"])
	_, exists = headers["x-codex-beta-features"]
	require.False(t, exists)

	upstreamReq := httptest.NewRequest(http.MethodPost, "https://example.com/v1/responses", nil)
	applyHeaderOverrideToRequest(upstreamReq, headers)
	require.Equal(t, "Codex CLI", upstreamReq.Header.Get("Originator"))
	require.Equal(t, "sess-123", upstreamReq.Header.Get("Session_id"))
	require.Empty(t, upstreamReq.Header.Get("X-Codex-Beta-Features"))
}

// adaptorHeaderTaskAdaptor sets the provider's default credential header, as
// Go task adaptors do in BuildRequestHeader.
type adaptorHeaderTaskAdaptor struct {
	TaskAdaptor
	baseURL string
}

func (a *adaptorHeaderTaskAdaptor) BuildRequestURL(*relaycommon.RelayInfo) (string, error) {
	return a.baseURL, nil
}

func (a *adaptorHeaderTaskAdaptor) BuildRequestHeader(_ *gin.Context, req *http.Request, info *relaycommon.RelayInfo) error {
	req.Header.Set("Authorization", "Bearer "+info.ApiKey)
	return nil
}

func TestDoTaskApiRequestAppliesChannelHeaderOverride(t *testing.T) {
	service.InitHttpClient()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "provider-key", r.Header.Get("X-API-Key"), "{api_key} resolves to the submitting credential")
		assert.Equal(t, "Token override", r.Header.Get("Authorization"), "channel overrides win over adaptor headers")
		assert.Equal(t, "trace-1", r.Header.Get("X-Upstream-Trace"))
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/video/generations", strings.NewReader("{}"))
	c.Request.Header.Set("X-Trace-Id", "trace-1")
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{
		ApiKey: "provider-key",
		HeadersOverride: map[string]any{
			"X-API-Key":        "{api_key}",
			"Authorization":    "Token override",
			"X-Upstream-Trace": "{client_header:X-Trace-Id}",
		},
	}}

	resp, err := DoTaskApiRequest(&adaptorHeaderTaskAdaptor{baseURL: server.URL}, c, info, strings.NewReader("{}"))
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
}

func TestProcessHeaderOverrideWithoutClientRequestKeepsStaticValues(t *testing.T) {
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{
		ApiKey: "polling-key",
		HeadersOverride: map[string]any{
			"*":                "",
			"X-API-Key":        "{api_key}",
			"X-Static":         "static",
			"X-Upstream-Trace": "{client_header:X-Trace-Id}",
		},
	}}

	headers, err := processHeaderOverride(info, nil)
	require.NoError(t, err, "background requests have no client headers to copy")
	require.Equal(t, map[string]string{"x-api-key": "polling-key", "x-static": "static"}, headers)
}

func TestApplyHeaderOverrideGivesOpenCodeAStableSession(t *testing.T) {
	gin.SetMode(gin.TestMode)
	send := func(baseURL string, clientHeaders map[string]string, override map[string]any, messages ...string) http.Header {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		for name, value := range clientHeaders {
			ctx.Request.Header.Set(name, value)
		}
		request := &dto.GeneralOpenAIRequest{}
		for i, content := range messages {
			role := "user"
			if i%2 == 1 {
				role = "assistant"
			}
			request.Messages = append(request.Messages, dto.Message{Role: role, Content: content})
		}
		info := &relaycommon.RelayInfo{TokenId: 7, Request: request, ChannelMeta: &relaycommon.ChannelMeta{ChannelBaseUrl: baseURL, HeadersOverride: override}}
		upstream := httptest.NewRequest(http.MethodPost, baseURL+"/v1/chat/completions", nil)
		require.NoError(t, ApplyHeaderOverride(info, ctx, upstream))
		return upstream.Header
	}
	const openCode = "https://opencode.ai/inference/go/openai"

	firstTurn := send(openCode, nil, nil, "fix the build")
	laterTurn := send(openCode, nil, nil, "fix the build", "done", "now add a test")
	otherChat := send(openCode, nil, nil, "write a poem")
	session := firstTurn.Get("x-opencode-session")
	assert.NotEmpty(t, session)
	assert.Equal(t, session, laterTurn.Get("x-opencode-session"), "one conversation keeps one session across turns")
	assert.NotEqual(t, session, otherChat.Get("x-opencode-session"))
	assert.NotEmpty(t, firstTurn.Get("User-Agent"))

	claudeCode := send(openCode, map[string]string{"X-Claude-Code-Session-Id": "cc-123", "User-Agent": "claude-cli/2.1"}, nil, "fix the build")
	assert.Equal(t, "cc-123", claudeCode.Get("x-opencode-session"))
	assert.Equal(t, "claude-cli/2.1", claudeCode.Get("User-Agent"))

	configured := send(openCode, nil, map[string]any{"x-opencode-session": "fixed"}, "fix the build")
	assert.Equal(t, "fixed", configured.Get("x-opencode-session"), "a channel header override still wins")

	assert.Empty(t, send("https://api.openai.com", nil, nil, "fix the build").Get("x-opencode-session"))
}
