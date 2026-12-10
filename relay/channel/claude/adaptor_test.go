package claude

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestClaudeOmitsSamplingOnModelsThatRejectIt(t *testing.T) {
	rejects := map[string]bool{
		"claude-sonnet-5": true, "claude-sonnet-5-5": true, "claude-opus-5": true, "claude-opus-5-5": true,
		"claude-opus-4-8": true, "claude-opus-4-7": true,
		"claude-sonnet-4-6": false, "claude-opus-4-6": false, "claude-haiku-4-5": false,
	}
	for model, reject := range rejects {
		for _, native := range []bool{true, false} {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			info := &relaycommon.RelayInfo{OriginModelName: model, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: model}}
			var converted any
			var err error
			if native {
				converted, err = (&Adaptor{}).ConvertClaudeRequest(c, info, &dto.ClaudeRequest{Model: model, Temperature: common.GetPointer(0.0), TopP: common.GetPointer(0.9)})
			} else {
				converted, err = (&Adaptor{}).ConvertOpenAIRequest(c, info, &dto.GeneralOpenAIRequest{Model: model, Temperature: common.GetPointer(0.0)})
			}
			require.NoError(t, err)
			encoded, err := common.Marshal(converted)
			require.NoError(t, err)
			var upstream map[string]any
			require.NoError(t, common.Unmarshal(encoded, &upstream))
			if reject {
				assert.NotContains(t, upstream, "temperature", model)
				assert.NotContains(t, upstream, "top_p", model)
			} else {
				assert.Equal(t, 0.0, upstream["temperature"], "preserve explicit zero on models that support sampling")
			}
		}
	}
}

func TestClaudeManualThinkingBecomesAdaptiveOnModelsThatRequireIt(t *testing.T) {
	cases := []struct {
		name, body string
		thinking   map[string]any
		effort     any
	}{
		{"native budget", `{"model":"claude-opus-5-5","max_tokens":8000,"thinking":{"type":"enabled","budget_tokens":1500},"messages":[{"role":"user","content":"hi"}]}`,
			map[string]any{"type": "adaptive", "display": "summarized"}, "low"},
		{"client effort stays", `{"model":"claude-sonnet-5-5","max_tokens":8000,"thinking":{"type":"enabled","budget_tokens":6000},"output_config":{"effort":"max"},"messages":[{"role":"user","content":"hi"}]}`,
			map[string]any{"type": "adaptive", "display": "summarized"}, "max"},
		{"older model keeps budget", `{"model":"claude-sonnet-4-6","max_tokens":8000,"thinking":{"type":"enabled","budget_tokens":3000},"messages":[{"role":"user","content":"hi"}]}`,
			map[string]any{"type": "enabled", "budget_tokens": 3000.0}, nil},
	}
	for _, tc := range cases {
		upstream := convertNativeClaudeRequestForTest(t, tc.body)
		assert.Equal(t, tc.thinking, upstream["thinking"], tc.name)
		if tc.effort == nil {
			assert.NotContains(t, upstream, "output_config", tc.name)
		} else {
			assert.Equal(t, map[string]any{"effort": tc.effort}, upstream["output_config"], tc.name)
		}
	}

	// An OpenAI client's reasoning_effort reaches Opus 5.5 as adaptive thinking.
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &relaycommon.RelayInfo{OriginModelName: "claude-opus-5-5", ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "claude-opus-5-5"}}
	converted, err := (&Adaptor{}).ConvertOpenAIRequest(c, info, &dto.GeneralOpenAIRequest{Model: "claude-opus-5-5", ReasoningEffort: "medium",
		Messages: []dto.Message{{Role: "user", Content: "hi"}}})
	require.NoError(t, err)
	encoded, err := common.Marshal(converted)
	require.NoError(t, err)
	var upstream map[string]any
	require.NoError(t, common.Unmarshal(encoded, &upstream))
	assert.Equal(t, map[string]any{"type": "adaptive", "display": "summarized"}, upstream["thinking"])
	assert.Equal(t, map[string]any{"effort": "medium"}, upstream["output_config"])
}

func convertNativeClaudeRequestForTest(t *testing.T, body string) map[string]any {
	t.Helper()
	var req dto.ClaudeRequest
	require.NoError(t, common.UnmarshalJsonStr(body, &req))
	info := &relaycommon.RelayInfo{
		OriginModelName: req.Model,
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: req.Model,
		},
	}

	out, err := (&Adaptor{}).ConvertClaudeRequest(nil, info, &req)
	require.NoError(t, err)
	encoded, err := common.Marshal(out)
	require.NoError(t, err)

	var upstream map[string]any
	require.NoError(t, common.Unmarshal(encoded, &upstream))
	return upstream
}

func TestConvertClaudeRequestPreservesMessageOutputConfig(t *testing.T) {
	body := `{"model":"claude-opus-5-5","max_tokens":64,"output_config":{"effort":"medium"},"messages":[` +
		`{"role":"user","content":"summary"},` +
		`{"role":"system","content":[],"output_config":{"effort":"high"}},` +
		`{"role":"assistant","content":"done"}]}`

	upstream := convertNativeClaudeRequestForTest(t, body)

	assert.Equal(t, map[string]any{"effort": "medium"}, upstream["output_config"])
	messages, ok := upstream["messages"].([]any)
	require.True(t, ok)
	require.Len(t, messages, 3)
	assert.Equal(t, map[string]any{"effort": "high"}, messages[1].(map[string]any)["output_config"])
	assert.NotContains(t, messages[0], "output_config")
	assert.NotContains(t, messages[2], "output_config")
}

func TestConvertClaudeRequestPreservesSafeguards(t *testing.T) {
	withSafeguards := convertNativeClaudeRequestForTest(t,
		`{"model":"claude-opus-5-5","max_tokens":64,"safeguards":{"auto_mode":{"enabled":true}},"messages":[{"role":"user","content":"hi"}]}`)
	assert.Equal(t, map[string]any{"auto_mode": map[string]any{"enabled": true}}, withSafeguards["safeguards"])

	withoutSafeguards := convertNativeClaudeRequestForTest(t,
		`{"model":"claude-opus-5-5","max_tokens":64,"messages":[{"role":"user","content":"hi"}]}`)
	assert.NotContains(t, withoutSafeguards, "safeguards")
}

func TestClaudeThinkingKeepsBlockBindingAndUnknownFields(t *testing.T) {
	body := `{"model":"claude-opus-5-5","max_tokens":1024,"thinking":{"type":"adaptive","display":"summarized","block_binding":{"prefix_mismatch_behavior":"drop_block"},"future_field":{"a":1}},"messages":[{"role":"user","content":"hi"}]}`
	var request dto.ClaudeRequest
	require.NoError(t, common.UnmarshalJsonStr(body, &request))
	copied, err := common.DeepCopy(&request)
	require.NoError(t, err)

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &relaycommon.RelayInfo{OriginModelName: "claude-opus-5-5", ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "claude-opus-5-5"}}
	out, err := (&Adaptor{}).ConvertClaudeRequest(c, info, copied)
	require.NoError(t, err)
	encoded, err := common.Marshal(out)
	require.NoError(t, err)
	var upstream struct {
		Thinking any `json:"thinking"`
	}
	require.NoError(t, common.Unmarshal(encoded, &upstream))
	assert.Equal(t, map[string]any{
		"type":          "adaptive",
		"display":       "summarized",
		"block_binding": map[string]any{"prefix_mismatch_behavior": "drop_block"},
		"future_field":  map[string]any{"a": 1.0},
	}, upstream.Thinking)
}

func TestSetupRequestHeaderForwardsEveryAnthropicBetaValue(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	c.Request.Header.Add("anthropic-beta", "fast-mode-2026-02-01")
	c.Request.Header.Add("anthropic-beta", "thinking-binding-controls-2026-08-01")
	info := &relaycommon.RelayInfo{
		OriginModelName: "claude-opus-5-5",
		ChannelMeta:     &relaycommon.ChannelMeta{ApiKey: "sk-test"},
	}

	header := http.Header{}
	require.NoError(t, (&Adaptor{}).SetupRequestHeader(c, &header, info))
	assert.Equal(t, []string{"fast-mode-2026-02-01,thinking-binding-controls-2026-08-01"}, header.Values("anthropic-beta"))
}
