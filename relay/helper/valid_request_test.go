package helper

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	relayconstant "github.com/dev-fan-sophon/boxai/relay/constant"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newValidationJSONContext(body string) *gin.Context {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/relay", bytes.NewBufferString(body))
	c.Request.Header.Set("Content-Type", "application/json")
	return c
}

func TestValidateRerankAndEmbeddingRejectNullBody(t *testing.T) {
	t.Run("rerank null JSON body", func(t *testing.T) {
		c := newValidationJSONContext("null")
		require.NotPanics(t, func() {
			_, err := GetAndValidateRerankRequest(c)
			require.Error(t, err)
		})
	})

	t.Run("embedding null JSON body", func(t *testing.T) {
		c := newValidationJSONContext("null")
		require.NotPanics(t, func() {
			_, err := GetAndValidateEmbeddingRequest(c, relayconstant.RelayModeEmbeddings)
			require.Error(t, err)
		})
	})
}

func TestValidateThinkingBudgets(t *testing.T) {
	overLimit := strconv.Itoa(maxTokensLimit + 1)

	claudeTests := []struct {
		name    string
		body    string
		wantErr string
	}{
		{
			name:    "claude negative budget rejected",
			body:    `{"model":"claude-sonnet-4","messages":[{"role":"user","content":"hi"}],"thinking":{"type":"enabled","budget_tokens":-1}}`,
			wantErr: "budget_tokens is invalid",
		},
		{
			name:    "claude overflow budget rejected",
			body:    `{"model":"claude-sonnet-4","messages":[{"role":"user","content":"hi"}],"thinking":{"type":"enabled","budget_tokens":` + overLimit + `}}`,
			wantErr: "budget_tokens is invalid",
		},
		{
			name: "claude valid budget accepted",
			body: `{"model":"claude-sonnet-4","messages":[{"role":"user","content":"hi"}],"thinking":{"type":"enabled","budget_tokens":1024}}`,
		},
	}

	for _, tt := range claudeTests {
		t.Run(tt.name, func(t *testing.T) {
			req, err := GetAndValidateClaudeRequest(newValidationJSONContext(tt.body))
			if tt.wantErr != "" {
				require.Error(t, err)
				assert.Contains(t, err.Error(), tt.wantErr)
				return
			}
			require.NoError(t, err)
			require.NotNil(t, req.Thinking)
			require.NotNil(t, req.Thinking.BudgetTokens)
			assert.Equal(t, 1024, *req.Thinking.BudgetTokens)
		})
	}

	geminiTests := []struct {
		name    string
		body    string
		wantErr string
		wantVal int
	}{
		{
			name:    "gemini below -1 rejected",
			body:    `{"contents":[{"parts":[{"text":"hi"}]}],"generationConfig":{"thinkingConfig":{"thinkingBudget":-2}}}`,
			wantErr: "thinkingBudget is invalid",
		},
		{
			name:    "gemini overflow rejected",
			body:    `{"contents":[{"parts":[{"text":"hi"}]}],"generationConfig":{"thinkingConfig":{"thinkingBudget":` + overLimit + `}}}`,
			wantErr: "thinkingBudget is invalid",
		},
		{
			name:    "gemini -1 dynamic thinking accepted",
			body:    `{"contents":[{"parts":[{"text":"hi"}]}],"generationConfig":{"thinkingConfig":{"thinkingBudget":-1}}}`,
			wantVal: -1,
		},
		{
			name:    "gemini 0 accepted",
			body:    `{"contents":[{"parts":[{"text":"hi"}]}],"generationConfig":{"thinkingConfig":{"thinkingBudget":0}}}`,
			wantVal: 0,
		},
		{
			name:    "gemini 1024 accepted",
			body:    `{"contents":[{"parts":[{"text":"hi"}]}],"generationConfig":{"thinkingConfig":{"thinkingBudget":1024}}}`,
			wantVal: 1024,
		},
	}

	for _, tt := range geminiTests {
		t.Run(tt.name, func(t *testing.T) {
			req, err := GetAndValidateGeminiRequest(newValidationJSONContext(tt.body))
			if tt.wantErr != "" {
				require.Error(t, err)
				assert.Contains(t, err.Error(), tt.wantErr)
				return
			}
			require.NoError(t, err)
			require.NotNil(t, req.GenerationConfig.ThinkingConfig)
			require.NotNil(t, req.GenerationConfig.ThinkingConfig.ThinkingBudget)
			assert.Equal(t, tt.wantVal, *req.GenerationConfig.ThinkingConfig.ThinkingBudget)
		})
	}
}
