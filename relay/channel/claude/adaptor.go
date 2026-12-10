package claude

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/relay/channel"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/service/relayconvert"
	"github.com/dev-fan-sophon/boxai/setting/model_setting"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/gin-gonic/gin"
)

type Adaptor struct {
	channel.BaseAdaptor
}

func (a *Adaptor) ConvertClaudeRequest(c *gin.Context, info *relaycommon.RelayInfo, request *dto.ClaudeRequest) (any, error) {
	if err := ApplyModernClaudeRules(request); err != nil {
		return nil, err
	}
	return request, nil
}

// ApplyModernClaudeRules fits a request to the Claude models that reject
// custom sampling and manual thinking budgets (Opus 4.7 and later, and the
// Sonnet, Opus, Fable and Mythos 5 families). Those models answer
// temperature, top_p, top_k or thinking.type=enabled with a 400, even when a
// client sends them by default. Sampling is dropped, and manual thinking
// becomes adaptive thinking at the effort its budget asked for: under 2048
// tokens is low, under 4096 medium, otherwise high. An effort the client set
// stays. Older models keep the request as sent.
func ApplyModernClaudeRules(request *dto.ClaudeRequest) error {
	model := strings.ToLower(request.Model)
	if i := strings.Index(model, "claude-"); i >= 0 {
		model = model[i:]
	}
	modern := false
	for _, prefix := range []string{"claude-opus-4-7", "claude-opus-4-8", "claude-opus-5", "claude-sonnet-5", "claude-fable-5", "claude-mythos"} {
		modern = modern || strings.HasPrefix(model, prefix)
	}
	if !modern {
		return nil
	}
	request.Temperature = nil
	request.TopP = nil
	request.TopK = nil
	if request.Thinking == nil || request.Thinking.Type != "enabled" {
		return nil
	}
	budget := request.Thinking.GetBudgetTokens()
	request.Thinking.Type = "adaptive"
	request.Thinking.BudgetTokens = nil
	if request.Thinking.Display == "" {
		// Manual thinking returned its text; keep it visible.
		request.Thinking.Display = "summarized"
	}
	outputConfig := map[string]any{}
	if len(request.OutputConfig) > 0 && common.GetJsonType(request.OutputConfig) == "object" {
		if err := common.Unmarshal(request.OutputConfig, &outputConfig); err != nil {
			return fmt.Errorf("invalid output_config: %w", err)
		}
	}
	if _, set := outputConfig["effort"]; set {
		return nil
	}
	switch {
	case budget < 2048:
		outputConfig["effort"] = "low"
	case budget < 4096:
		outputConfig["effort"] = "medium"
	default:
		outputConfig["effort"] = "high"
	}
	encoded, err := common.Marshal(outputConfig)
	if err != nil {
		return err
	}
	request.OutputConfig = encoded
	return nil
}

func (a *Adaptor) Init(info *relaycommon.RelayInfo) {
}

func (a *Adaptor) GetRequestURL(info *relaycommon.RelayInfo) (string, error) {
	requestURL := fmt.Sprintf("%s/v1/messages", info.ChannelBaseUrl)
	if !shouldAppendClaudeBetaQuery(info) {
		return requestURL, nil
	}

	parsedURL, err := url.Parse(requestURL)
	if err != nil {
		return "", err
	}
	query := parsedURL.Query()
	query.Set("beta", "true")
	parsedURL.RawQuery = query.Encode()
	return parsedURL.String(), nil
}

func shouldAppendClaudeBetaQuery(info *relaycommon.RelayInfo) bool {
	if info == nil {
		return false
	}
	if info.IsClaudeBetaQuery {
		return true
	}
	if info.ChannelOtherSettings.ClaudeBetaQuery {
		return true
	}
	return false
}

func CommonClaudeHeadersOperation(c *gin.Context, req *http.Header, info *relaycommon.RelayInfo) {
	// common headers operation
	// A client may send several anthropic-beta lines; the API reads one
	// comma-separated list, so forward all of them.
	anthropicBeta := strings.Join(c.Request.Header.Values("anthropic-beta"), ",")
	if anthropicBeta != "" {
		req.Set("anthropic-beta", anthropicBeta)
	}
	model_setting.GetClaudeSettings().WriteHeaders(info.OriginModelName, req)
}

func (a *Adaptor) SetupRequestHeader(c *gin.Context, req *http.Header, info *relaycommon.RelayInfo) error {
	channel.SetupApiRequestHeader(info, c, req)
	req.Set("x-api-key", info.ApiKey)
	anthropicVersion := c.Request.Header.Get("anthropic-version")
	if anthropicVersion == "" {
		anthropicVersion = "2023-06-01"
	}
	req.Set("anthropic-version", anthropicVersion)
	CommonClaudeHeadersOperation(c, req, info)
	return nil
}

func (a *Adaptor) ConvertOpenAIRequest(c *gin.Context, info *relaycommon.RelayInfo, request *dto.GeneralOpenAIRequest) (any, error) {
	if request == nil {
		return nil, errors.New("request is nil")
	}
	result, err := relayconvert.ConvertRequest(c, info, types.RelayFormatClaude, request)
	if err != nil {
		return nil, err
	}
	return a.ConvertClaudeRequest(c, info, result.Value.(*dto.ClaudeRequest))
}

func (a *Adaptor) ConvertRerankRequest(c *gin.Context, relayMode int, request dto.RerankRequest) (any, error) {
	return nil, nil
}

func (a *Adaptor) DoRequest(c *gin.Context, info *relaycommon.RelayInfo, requestBody io.Reader) (any, error) {
	return channel.DoApiRequest(a, c, info, requestBody)
}

func (a *Adaptor) DoResponse(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo) (usage any, err *types.NewAPIError) {
	info.FinalRequestRelayFormat = types.RelayFormatClaude
	if info.IsStream {
		return ClaudeStreamHandler(c, resp, info)
	} else {
		return ClaudeHandler(c, resp, info)
	}
}

func (a *Adaptor) GetModelList() []string {
	return ModelList
}

func (a *Adaptor) GetChannelName() string {
	return ChannelName
}
