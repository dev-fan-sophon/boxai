package service

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRecordPolicyFailureNeverRequestsDisableForLocalErrors(t *testing.T) {
	previous := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previous })
	retry := PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}
	for _, tc := range []struct {
		name       string
		err        *types.NewAPIError
		wantSource string
		wantHealth string
	}{
		{name: "local rejection", err: types.NewErrorWithStatusCode(errors.New("bad input"), types.ErrorCodeInvalidRequest, http.StatusUnauthorized), wantSource: "local", wantHealth: "unchanged"},
		{name: "upstream status", err: types.NewOpenAIError(errors.New("denied"), types.ErrorCodeBadResponseStatusCode, http.StatusUnauthorized), wantSource: "upstream", wantHealth: "channel_disable_requested"},
		{name: "transport", err: types.NewError(errors.New("dial"), types.ErrorCodeDoRequestFailed), wantSource: "transport", wantHealth: "unchanged"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Set("auto_ban", true)
			RecordPolicyFailure(c, 7, tc.err, retry)
			events := RequestPolicy(c).Events()
			require.Len(t, events, 2)
			assert.Equal(t, tc.wantSource, events[0].ErrorSource)
			assert.Equal(t, retry, events[1].Decision)
			assert.Equal(t, tc.wantHealth, events[1].Health)
			assert.Equal(t, tc.wantHealth == "channel_disable_requested", ShouldDisableChannel(tc.err), "the record mirrors the real disable check")
		})
	}
}

func TestEffectiveSessionMode(t *testing.T) {
	global := &operation_setting.ChannelAffinitySetting{SessionMode: "strict"}
	for _, tc := range []struct {
		name               string
		setting            *operation_setting.ChannelAffinitySetting
		rule               operation_setting.ChannelAffinityRule
		wantMode, wantFrom string
	}{
		{name: "inherit global", setting: global, rule: operation_setting.ChannelAffinityRule{SessionMode: "inherit"}, wantMode: "strict", wantFrom: "global"},
		{name: "inherit empty global prefers", setting: &operation_setting.ChannelAffinitySetting{}, rule: operation_setting.ChannelAffinityRule{SessionMode: "inherit"}, wantMode: "prefer", wantFrom: "global"},
		{name: "rule override", setting: global, rule: operation_setting.ChannelAffinityRule{SessionMode: "off"}, wantMode: "off", wantFrom: "session_rule"},
		{name: "legacy skip retry is strict", setting: global, rule: operation_setting.ChannelAffinityRule{SkipRetryOnFailure: true}, wantMode: "strict", wantFrom: "session_rule"},
		{name: "legacy retry is prefer", setting: global, rule: operation_setting.ChannelAffinityRule{}, wantMode: "prefer", wantFrom: "session_rule"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mode, source := EffectiveSessionMode(tc.setting, tc.rule)
			assert.Equal(t, tc.wantMode, mode)
			assert.Equal(t, tc.wantFrom, source)
		})
	}
}
