package clinepass

import (
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
)

const ChannelName = "cline-pass"

// UpstreamModelPrefix namespaces Cline Pass offers on the Cline gateway.
const UpstreamModelPrefix = "cline-pass/"

// RecommendedModelsPath lists the current Cline Pass offers relative to the
// channel base URL.
const RecommendedModelsPath = "/ai/cline/recommended-models"

var ModelList = []string{
	"deepseek-v4-pro",
	"deepseek-v4.1-flash-1017",
	"glm-5.3",
	"glm-5.3-flash",
	"kimi-k3",
	"kimi-k3.1-pro",
	"minimax-m3.1-flash",
	"muse-spark-1.3-contributor",
	"qwen3.8-max",
}

// ParseRecommendedModels returns the Cline Pass offers of a recommended-models
// response without their upstream prefix. BYOK entries are skipped.
func ParseRecommendedModels(body []byte) ([]string, error) {
	var catalog struct {
		ClinePass []struct {
			ID string `json:"id"`
		} `json:"clinePass"`
	}
	if err := common.Unmarshal(body, &catalog); err != nil {
		return nil, err
	}
	models := make([]string, 0, len(catalog.ClinePass))
	seen := make(map[string]struct{}, len(catalog.ClinePass))
	for _, offer := range catalog.ClinePass {
		id := strings.TrimSpace(offer.ID)
		if !strings.HasPrefix(id, UpstreamModelPrefix) {
			continue
		}
		id = strings.TrimPrefix(id, UpstreamModelPrefix)
		if id == "" {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		models = append(models, id)
	}
	return models, nil
}
