package suno

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/constant"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSunoValidateRequestHandlesNullBodySafely(t *testing.T) {
	gin.SetMode(gin.TestMode)

	newCtx := func(action, body string) *gin.Context {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/suno/submit/"+action, bytes.NewBufferString(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Params = gin.Params{{Key: "action", Value: action}}
		return c
	}

	t.Run("music null JSON body does not panic", func(t *testing.T) {
		info := &relaycommon.RelayInfo{
			ChannelMeta:   &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeSunoAPI},
			TaskRelayInfo: &relaycommon.TaskRelayInfo{},
		}
		require.NotPanics(t, func() {
			taskErr := (&TaskAdaptor{}).ValidateRequestAndSetAction(newCtx("music", "null"), info)
			assert.Nil(t, taskErr)
		})
	})

	t.Run("lyrics null JSON body returns 400 without panic", func(t *testing.T) {
		info := &relaycommon.RelayInfo{
			ChannelMeta:   &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeSunoAPI},
			TaskRelayInfo: &relaycommon.TaskRelayInfo{},
		}
		require.NotPanics(t, func() {
			taskErr := (&TaskAdaptor{}).ValidateRequestAndSetAction(newCtx("lyrics", "null"), info)
			require.NotNil(t, taskErr)
			assert.Equal(t, http.StatusBadRequest, taskErr.StatusCode)
		})
	})
}
