package minimax

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/relay/channel"
	"github.com/dev-fan-sophon/boxai/relay/channel/claude"
	"github.com/dev-fan-sophon/boxai/relay/channel/openai"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/relay/constant"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

type Adaptor struct {
	channel.BaseAdaptor
}

func (a *Adaptor) ConvertClaudeRequest(c *gin.Context, info *relaycommon.RelayInfo, req *dto.ClaudeRequest) (any, error) {
	adaptor := claude.Adaptor{}
	return adaptor.ConvertClaudeRequest(c, info, req)
}

func mapMiniMaxVoiceID(voice string) string {
	trimmed := strings.TrimSpace(voice)
	if trimmed == "" {
		return "English_expressive_narrator"
	}
	switch strings.ToLower(trimmed) {
	case "alloy", "ash", "ballad", "sage", "verse":
		return "English_expressive_narrator"
	case "shimmer", "coral", "marin":
		return "English_CalmWoman"
	case "nova":
		return "female-shaonv"
	case "echo", "cedar":
		return "male-qn-qingse"
	case "onyx":
		return "male-qn-jingying"
	case "fable":
		return "audiobook_male_1"
	default:
		return trimmed
	}
}

func (a *Adaptor) ConvertAudioRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.AudioRequest) (io.Reader, error) {
	if info.RelayMode != constant.RelayModeAudioSpeech {
		return nil, errors.New("unsupported audio relay mode")
	}

	voiceID := mapMiniMaxVoiceID(request.Voice)
	speed := lo.FromPtrOr(request.Speed, 0.0)
	if speed > 0 {
		if speed < 0.5 {
			speed = 0.5
		} else if speed > 2.0 {
			speed = 2.0
		}
	}
	codec := strings.ToLower(strings.TrimSpace(request.ResponseFormat))
	if codec == "" {
		codec = "mp3"
	}

	minimaxRequest := MiniMaxTTSRequest{
		Text: request.Input,
		VoiceSetting: VoiceSetting{
			VoiceID: voiceID,
			Speed:   speed,
		},
		AudioSetting: &AudioSetting{
			Format: codec,
		},
		OutputFormat: "hex",
	}

	// 同步扩展字段的厂商自定义metadata
	if len(request.Metadata) > 0 {
		if err := common.Unmarshal(request.Metadata, &minimaxRequest); err != nil {
			return nil, fmt.Errorf("error unmarshalling metadata to minimax request: %w", err)
		}
		if strings.TrimSpace(minimaxRequest.VoiceSetting.VoiceID) == "" {
			minimaxRequest.VoiceSetting.VoiceID = voiceID
		}
	}

	// Channel routing owns the model, even when native metadata is supplied.
	minimaxRequest.Model = info.UpstreamModelName
	if minimaxRequest.Model == "" {
		minimaxRequest.Model = request.Model
	}
	if minimaxRequest.Stream || request.IsStream(c) || info.IsStream {
		return nil, errors.New("MiniMax streaming speech is not supported")
	}
	if minimaxRequest.AudioSetting == nil {
		minimaxRequest.AudioSetting = &AudioSetting{}
	}
	minimaxRequest.AudioSetting.Format = strings.ToLower(strings.TrimSpace(minimaxRequest.AudioSetting.Format))
	if minimaxRequest.AudioSetting.Format == "" {
		minimaxRequest.AudioSetting.Format = codec
	}
	if minimaxRequest.OutputFormat == "" {
		minimaxRequest.OutputFormat = "hex"
	}
	if minimaxRequest.OutputFormat != "hex" && minimaxRequest.OutputFormat != "url" {
		return nil, errors.New("MiniMax output_format must be hex or url")
	}

	jsonData, err := common.Marshal(minimaxRequest)
	if err != nil {
		return nil, fmt.Errorf("error marshalling minimax request: %w", err)
	}
	c.Set("response_format", minimaxRequest.AudioSetting.Format)

	return bytes.NewReader(jsonData), nil
}

func (a *Adaptor) ConvertImageRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.ImageRequest) (any, error) {
	if info.RelayMode != constant.RelayModeImagesGenerations {
		return nil, fmt.Errorf("unsupported image relay mode: %d", info.RelayMode)
	}
	return oaiImage2MiniMaxImageRequest(request), nil
}

func (a *Adaptor) Init(info *relaycommon.RelayInfo) {
}

func (a *Adaptor) GetRequestURL(info *relaycommon.RelayInfo) (string, error) {
	return GetRequestURL(info)
}

func (a *Adaptor) SetupRequestHeader(c *gin.Context, req *http.Header, info *relaycommon.RelayInfo) error {
	channel.SetupApiRequestHeader(info, c, req)
	req.Set("Authorization", "Bearer "+info.ApiKey)
	return nil
}

func (a *Adaptor) ConvertOpenAIRequest(c *gin.Context, info *relaycommon.RelayInfo, request *dto.GeneralOpenAIRequest) (any, error) {
	if request == nil {
		return nil, errors.New("request is nil")
	}
	return request, nil
}

func (a *Adaptor) ConvertRerankRequest(c *gin.Context, relayMode int, request dto.RerankRequest) (any, error) {
	return nil, nil
}

func (a *Adaptor) ConvertEmbeddingRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.EmbeddingRequest) (any, error) {
	return request, nil
}

func (a *Adaptor) DoRequest(c *gin.Context, info *relaycommon.RelayInfo, requestBody io.Reader) (any, error) {
	return channel.DoApiRequest(a, c, info, requestBody)
}

func (a *Adaptor) DoResponse(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo) (usage any, err *types.NewAPIError) {
	if info.RelayMode == constant.RelayModeAudioSpeech {
		return handleTTSResponse(c, resp, info)
	}
	if info.RelayMode == constant.RelayModeImagesGenerations {
		return miniMaxImageHandler(c, resp, info)
	}

	switch info.RelayFormat {
	case types.RelayFormatClaude:
		adaptor := claude.Adaptor{}
		return adaptor.DoResponse(c, resp, info)
	default:
		adaptor := openai.Adaptor{}
		return adaptor.DoResponse(c, resp, info)
	}
}

func (a *Adaptor) GetModelList() []string {
	return ModelList
}

func (a *Adaptor) GetChannelName() string {
	return ChannelName
}
