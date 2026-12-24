package controller

import (
	"errors"
	"fmt"
	"io"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/gin-gonic/gin"
)

func Playground(c *gin.Context) {
	playgroundRelay(c, types.RelayFormatOpenAI, false)
}

const playgroundSearchReservedToolCalls = 32

func PlaygroundImage(c *gin.Context) {
	playgroundRelay(c, types.RelayFormatOpenAIImage, false)
}

func PlaygroundImageEdit(c *gin.Context) {
	playgroundRelay(c, types.RelayFormatOpenAIImage, false)
}

func PlaygroundAudio(c *gin.Context) {
	playgroundRelay(c, types.RelayFormatOpenAIAudio, false)
}

func PlaygroundAudioTranscription(c *gin.Context) {
	playgroundRelay(c, types.RelayFormatOpenAIAudio, false)
}

// PlaygroundElevenLabs serves the native ElevenLabs passthrough
// (/pg/elevenlabs/*path) with the signed-in user's session instead of an API
// key, so the audio studio can use every ElevenLabs tool (speech, sound
// effects, music, transcription, voice changer, isolation, voice library)
// with the same endpoint allow-list, validation and billing as /elevenlabs.
func PlaygroundElevenLabs(c *gin.Context) {
	if !preparePlaygroundRelay(c) {
		return
	}
	RelayElevenLabs(c)
}

// PlaygroundRealtime, PlaygroundSoniox and PlaygroundLive serve the live voice
// WebSockets to a session or a sibling service acting as a user.
func PlaygroundRealtime(c *gin.Context) {
	playgroundRelay(c, types.RelayFormatOpenAIRealtime, false)
}

func PlaygroundSoniox(c *gin.Context) {
	if preparePlaygroundRelay(c) {
		RelaySoniox(c)
	}
}

func PlaygroundLive(c *gin.Context) {
	if preparePlaygroundRelay(c) {
		RelayLive(c)
	}
}

func PlaygroundVideo(c *gin.Context) {
	_ = playgroundNormalizeVideoBody(c)
	playgroundRelay(c, types.RelayFormatTask, true)
}

func PlaygroundVideoRemix(c *gin.Context) {
	playgroundRelay(c, types.RelayFormatTask, true)
}

func playgroundRelay(c *gin.Context, relayFormat types.RelayFormat, task bool) {
	if !preparePlaygroundRelay(c) {
		return
	}
	if task {
		RelayTask(c)
		return
	}
	Relay(c, relayFormat)
}

// preparePlaygroundRelay turns a signed-in session into the relay identity the
// relay handlers expect: the user's cached profile plus a temporary,
// unlimited token bound to the selected group, so billing and logs attribute
// the request to the user. It writes the error response and returns false
// when the session cannot relay.
func preparePlaygroundRelay(c *gin.Context) bool {
	if c.GetBool("use_access_token") {
		newAPIError := types.NewError(errors.New("暂不支持使用 access token"), types.ErrorCodeAccessDenied, types.ErrOptionWithSkipRetry())
		c.JSON(newAPIError.StatusCode, gin.H{"error": newAPIError.ToOpenAIError()})
		return false
	}

	userId := c.GetInt("id")

	userCache, err := model.GetUserCache(userId)
	if err != nil {
		newAPIError := types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
		c.JSON(newAPIError.StatusCode, gin.H{"error": newAPIError.ToOpenAIError()})
		return false
	}
	userCache.WriteContext(c)

	usingGroup := common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
	tempToken := &model.Token{
		UserId: userId,
		Name:   fmt.Sprintf("playground-%s", usingGroup),
		Group:  usingGroup,
	}
	_ = middleware.SetupContextForToken(c, tempToken)
	return true
}

func playgroundNormalizeVideoBody(c *gin.Context) error {
	var m map[string]any
	if err := common.UnmarshalBodyReusable(c, &m); err != nil {
		return nil
	}
	first, _ := m["first_frame"].(string)
	last, _ := m["last_frame"].(string)
	if first == "" && last == "" {
		return nil
	}
	if first != "" {
		if _, ok := m["input_reference"]; !ok {
			m["input_reference"] = first
		}
		if _, ok := m["image"]; !ok {
			m["image"] = first
		}
	}
	if images, ok := m["images"].([]any); !ok || len(images) == 0 {
		var arr []any
		if first != "" {
			arr = append(arr, first)
		}
		if last != "" {
			arr = append(arr, last)
		}
		if len(arr) > 0 {
			m["images"] = arr
		}
	}
	newBody, err := common.Marshal(m)
	if err != nil {
		return nil
	}
	return replaceRequestBody(c, newBody)
}

func replaceRequestBody(c *gin.Context, newBody []byte) error {
	common.CleanupBodyStorage(c)
	bs, err := common.CreateBodyStorage(newBody)
	if err != nil {
		return err
	}
	c.Set(common.KeyBodyStorage, bs)
	c.Set(common.KeyRequestBody, newBody)
	if _, seekErr := bs.Seek(0, io.SeekStart); seekErr != nil {
		return seekErr
	}
	c.Request.Body = io.NopCloser(bs)
	c.Request.ContentLength = int64(len(newBody))
	return nil
}
