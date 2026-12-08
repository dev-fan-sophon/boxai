package minimax

import (
	"encoding/json"
	"testing"

	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/stretchr/testify/assert"
)

func TestAspectRatioFromImageRequest(t *testing.T) {
	tests := []struct {
		name string
		req  dto.ImageRequest
		want string
	}{
		{
			name: "top-level AspectRatio wins over Extra and Size",
			req: dto.ImageRequest{
				AspectRatio: "3:2",
				Size:        "1024x1024",
				Extra:       map[string]json.RawMessage{"aspect_ratio": json.RawMessage(`"16:9"`)},
			},
			want: "3:2",
		},
		{
			name: "Extra aspect_ratio used when AspectRatio empty",
			req: dto.ImageRequest{
				Size:  "1024x1024",
				Extra: map[string]json.RawMessage{"aspect_ratio": json.RawMessage(`"16:9"`)},
			},
			want: "16:9",
		},
		{
			name: "Size fallback reduces pixels to aspect ratio",
			req: dto.ImageRequest{
				Size: "1280x720",
			},
			want: "16:9",
		},
		{
			name: "empty request returns empty",
			req:  dto.ImageRequest{},
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, aspectRatioFromImageRequest(tt.req))
		})
	}
}
