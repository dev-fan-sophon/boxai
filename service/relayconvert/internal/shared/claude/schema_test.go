package claude

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestFunctionParametersToInputSchemaFlattensTopLevelUnions(t *testing.T) {
	tests := []struct {
		name       string
		parameters any
		want       map[string]any
	}{
		{
			name: "oneOf intersects required and wraps differing properties in anyOf",
			parameters: map[string]any{
				"description":          "Discriminated target",
				"additionalProperties": false,
				"required":             []any{"action"},
				"properties": map[string]any{
					"action": map[string]any{"type": "string"},
				},
				"oneOf": []any{
					map[string]any{
						"type": "object",
						"properties": map[string]any{
							"target": map[string]any{"type": "string"},
							"shared": map[string]any{"type": "string"},
						},
						"required": []any{"target", "shared"},
					},
					map[string]any{
						"type": "object",
						"properties": map[string]any{
							"target": map[string]any{"type": "integer"},
							"shared": map[string]any{"type": "string"},
						},
						"required": []any{"shared"},
					},
				},
			},
			want: map[string]any{
				"type":                 "object",
				"description":          "Discriminated target",
				"additionalProperties": false,
				"properties": map[string]any{
					"action": map[string]any{"type": "string"},
					"shared": map[string]any{"type": "string"},
					"target": map[string]any{
						"anyOf": []any{
							map[string]any{"type": "string"},
							map[string]any{"type": "integer"},
						},
					},
				},
				"required": []string{"action", "shared"},
			},
		},
		{
			name: "anyOf drops required when a branch omits required",
			parameters: map[string]any{
				"anyOf": []any{
					map[string]any{
						"properties": map[string]any{"a": map[string]any{"type": "string"}},
						"required":   []string{"a"},
					},
					map[string]any{
						"properties": map[string]any{"b": map[string]any{"type": "boolean"}},
					},
				},
			},
			want: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"a": map[string]any{"type": "string"},
					"b": map[string]any{"type": "boolean"},
				},
			},
		},
		{
			name: "allOf unions required fields across branches",
			parameters: map[string]any{
				"allOf": []any{
					map[string]any{
						"properties": map[string]any{"id": map[string]any{"type": "string"}},
						"required":   []any{"id"},
					},
					map[string]any{
						"properties": map[string]any{"id": map[string]any{"type": "string"}, "name": map[string]any{"type": "string"}},
						"required":   []any{"name"},
					},
				},
			},
			want: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"id":   map[string]any{"type": "string"},
					"name": map[string]any{"type": "string"},
				},
				"required": []string{"id", "name"},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := FunctionParametersToInputSchema(tt.parameters)
			assert.Equal(t, tt.want, got)
		})
	}
}
