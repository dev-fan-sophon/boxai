package controller

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// Results and the call log must not carry channel keys or secret options,
// while ordinary option rows stay readable.
func TestRedactAdminMCPValueHidesSecrets(t *testing.T) {
	got := redactAdminMCPValue("", map[string]any{
		"data": []any{
			map[string]any{"id": float64(1), "name": "openai", "key": "sk-live", "models": "gpt-4o"},
			map[string]any{"key": "SMTPToken", "value": "smtp-secret"},
			map[string]any{"key": "PasswordLoginEnabled", "value": "true"},
			map[string]any{"client_secret": "cs", "prompt_tokens": float64(12), "token_name": "default"},
		},
	})
	rows := got.(map[string]any)["data"].([]any)
	assert.Equal(t, map[string]any{"id": float64(1), "name": "openai", "key": "[redacted]", "models": "gpt-4o"}, rows[0])
	assert.Equal(t, map[string]any{"key": "SMTPToken", "value": "[redacted]"}, rows[1])
	assert.Equal(t, map[string]any{"key": "PasswordLoginEnabled", "value": "true"}, rows[2])
	assert.Equal(t, map[string]any{"client_secret": "[redacted]", "prompt_tokens": float64(12), "token_name": "default"}, rows[3])
}
