package dto

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestOptionalBoolPointersPreserveFalseAndOmitNil(t *testing.T) {
	t.Run("GeminiThinkingConfig IncludeThoughts", func(t *testing.T) {
		cases := []struct {
			name      string
			cfg       GeminiThinkingConfig
			wantExist bool
			wantBool  bool
		}{
			{name: "nil omitted", cfg: GeminiThinkingConfig{}, wantExist: false},
			{name: "explicit false preserved", cfg: GeminiThinkingConfig{IncludeThoughts: common.GetPointer(false)}, wantExist: true, wantBool: false},
			{name: "explicit true preserved", cfg: GeminiThinkingConfig{IncludeThoughts: common.GetPointer(true)}, wantExist: true, wantBool: true},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				encoded, err := common.Marshal(tc.cfg)
				require.NoError(t, err)
				res := gjson.GetBytes(encoded, "includeThoughts")
				assert.Equal(t, tc.wantExist, res.Exists())
				if tc.wantExist {
					assert.Equal(t, tc.wantBool, res.Bool())
				}
			})
		}

		var fromSnake GeminiThinkingConfig
		require.NoError(t, common.Unmarshal([]byte(`{"include_thoughts":false}`), &fromSnake))
		require.NotNil(t, fromSnake.IncludeThoughts)
		assert.False(t, *fromSnake.IncludeThoughts)
	})

	t.Run("ClaudeToolChoice DisableParallelToolUse", func(t *testing.T) {
		cases := []struct {
			name      string
			choice    ClaudeToolChoice
			wantExist bool
			wantBool  bool
		}{
			{name: "nil omitted", choice: ClaudeToolChoice{Type: "auto"}, wantExist: false},
			{name: "explicit false preserved", choice: ClaudeToolChoice{Type: "auto", DisableParallelToolUse: common.GetPointer(false)}, wantExist: true, wantBool: false},
			{name: "explicit true preserved", choice: ClaudeToolChoice{Type: "auto", DisableParallelToolUse: common.GetPointer(true)}, wantExist: true, wantBool: true},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				encoded, err := common.Marshal(tc.choice)
				require.NoError(t, err)
				res := gjson.GetBytes(encoded, "disable_parallel_tool_use")
				assert.Equal(t, tc.wantExist, res.Exists())
				if tc.wantExist {
					assert.Equal(t, tc.wantBool, res.Bool())
				}
			})
		}
	})

	t.Run("StreamOptions IncludeObfuscation", func(t *testing.T) {
		cases := []struct {
			name      string
			opts      StreamOptions
			wantExist bool
			wantBool  bool
		}{
			{name: "nil omitted", opts: StreamOptions{}, wantExist: false},
			{name: "explicit false preserved", opts: StreamOptions{IncludeObfuscation: common.GetPointer(false)}, wantExist: true, wantBool: false},
			{name: "explicit true preserved", opts: StreamOptions{IncludeObfuscation: common.GetPointer(true)}, wantExist: true, wantBool: true},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				encoded, err := common.Marshal(tc.opts)
				require.NoError(t, err)
				res := gjson.GetBytes(encoded, "include_obfuscation")
				assert.Equal(t, tc.wantExist, res.Exists())
				if tc.wantExist {
					assert.Equal(t, tc.wantBool, res.Bool())
				}
			})
		}
	})
}
