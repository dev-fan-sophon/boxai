package service

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func useServiceKeyHealth(t *testing.T) *keyhealth.Tracker {
	t.Helper()
	previous := keyhealth.Default
	tracker := keyhealth.New(time.Now)
	keyhealth.Default = tracker
	t.Cleanup(func() { keyhealth.Default = previous })
	return tracker
}

func TestClassifyKeyFailure(t *testing.T) {
	upstream := func(status int, message string) *types.NewAPIError {
		return types.NewOpenAIError(errors.New(message), types.ErrorCodeBadResponseStatusCode, status)
	}
	for _, tc := range []struct {
		name string
		err  *types.NewAPIError
		want keyhealth.Class
	}{
		{"rate limit", upstream(429, "too many requests"), keyhealth.ClassRateLimit},
		{"quota exhausted 429", upstream(429, "You exceeded your current quota"), keyhealth.ClassQuota},
		{"server error", upstream(502, "bad gateway"), keyhealth.ClassServer},
		{"upstream timeout", upstream(408, "timeout"), keyhealth.ClassServer},
		{"connection failure", types.NewError(errors.New("dial tcp"), types.ErrorCodeDoRequestFailed), keyhealth.ClassServer},
		{"first token timeout", types.NewErrorWithStatusCode(errors.New("slow"), types.ErrorCodeFirstTokenTimeout, http.StatusGatewayTimeout), keyhealth.ClassServer},
		{"payment required", upstream(402, "payment required"), keyhealth.ClassCredit},
		{"insufficient credit text", upstream(400, "Your credit balance is too low"), keyhealth.ClassCredit},
		{"unauthorized", upstream(401, "invalid api key"), keyhealth.ClassCredential},
		{"forbidden", upstream(403, "forbidden"), keyhealth.ClassCredential},
		{"channel invalid key", types.NewError(errors.New("bad key"), types.ErrorCodeChannelInvalidKey), keyhealth.ClassCredential},
		{"model not found", upstream(404, "The model `gpt-x` does not exist"), keyhealth.ClassModelUnsupported},
		{"model unsupported 400", upstream(400, "model not supported"), keyhealth.ClassModelUnsupported},
		{"bad request", upstream(400, "messages is required"), keyhealth.ClassNone},
		{"payload too large", upstream(413, "too large"), keyhealth.ClassNone},
		{"unprocessable", upstream(422, "invalid"), keyhealth.ClassNone},
		{"local error never rests", types.NewErrorWithStatusCode(errors.New("bad image"), types.ErrorCodeConvertRequestFailed, http.StatusInternalServerError), keyhealth.ClassNone},
		{"other channel error", types.NewError(errors.New("override"), types.ErrorCodeChannelParamOverrideInvalid), keyhealth.ClassNone},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, ClassifyKeyFailure(tc.err))
		})
	}
}

// Transient upstream failures rest the key instead of disabling it, even
// when an administrator listed their status among the disabling ones.
func TestShouldDisableChannelLeavesTransientStatusesToKeyHealth(t *testing.T) {
	previous := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previous })
	for _, status := range []int{408, 429, 500, 503} {
		assert.False(t, ShouldDisableChannel(types.NewOpenAIError(errors.New("x"), types.ErrorCodeBadResponseStatusCode, status)), status)
	}
	assert.True(t, ShouldDisableChannel(types.NewOpenAIError(errors.New("x"), types.ErrorCodeBadResponseStatusCode, 401)))
}

func TestProbeKeyReEnablesDisabledKeyOnlyOnSuccess(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	require.NoError(t, db.AutoMigrate(&model.User{}))
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "root", Role: common.RoleRootUser, Status: common.UserStatusEnabled}).Error)
	useServiceKeyHealth(t)

	const modelName = "probe-model"
	createExclusionChannel(t, db, 5101, []string{"default"}, modelName, 0)
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 5101).Updates(map[string]any{
		"key":          "good\nbad",
		"channel_info": model.ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyStatusList: map[int]int{1: common.ChannelStatusAutoDisabled}},
	}).Error)
	model.InitChannelCache()

	channel, err := model.GetChannelById(5101, true)
	require.NoError(t, err)
	targets := keyHealthProbeTargets([]*model.Channel{channel})
	require.Len(t, targets, 1)
	assert.Equal(t, 1, targets[0].KeyIndex)

	var probed []string
	failing := func(_ context.Context, probe *model.Channel) error {
		probed = append(probed, probe.Key)
		return errors.New("401 unauthorized")
	}
	require.Error(t, ProbeKey(context.Background(), channel, 1, failing))
	assert.Equal(t, []string{"bad"}, probed, "the probe tests exactly the disabled key")
	channel, err = model.GetChannelById(5101, true)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusAutoDisabled, channel.ChannelInfo.MultiKeyStatusList[1])
	assert.False(t, keyhealth.Default.Snapshot(5101)[1].NextProbeAt.IsZero(), "a failed probe schedules the next one")

	passing := func(context.Context, *model.Channel) error { return nil }
	require.NoError(t, ProbeKey(context.Background(), channel, 1, passing))
	channel, err = model.GetChannelById(5101, true)
	require.NoError(t, err)
	_, stillDisabled := channel.ChannelInfo.MultiKeyStatusList[1]
	assert.False(t, stillDisabled, "a passing probe re-enables the key")
	assert.True(t, keyhealth.Default.Snapshot(5101)[1].NextProbeAt.IsZero())
}

func TestKeyHealthProbeTargetsSkipManualDisables(t *testing.T) {
	auto := &model.Channel{Id: 1, Status: common.ChannelStatusAutoDisabled}
	manual := &model.Channel{Id: 2, Status: common.ChannelStatusManuallyDisabled}
	enabled := &model.Channel{Id: 3, Status: common.ChannelStatusEnabled}
	multiManual := &model.Channel{Id: 4, Status: common.ChannelStatusEnabled, ChannelInfo: model.ChannelInfo{IsMultiKey: true, MultiKeyStatusList: map[int]int{0: common.ChannelStatusManuallyDisabled}}}
	targets := keyHealthProbeTargets([]*model.Channel{auto, manual, enabled, multiManual})
	require.Len(t, targets, 1)
	assert.Equal(t, 1, targets[0].ChannelID)
}

// A multi-key failure keeps the retry on the same channel while it still has
// an untried healthy key.
func TestNextKeyOnSameChannel(t *testing.T) {
	useServiceKeyHealth(t)
	ctx := newExclusionRetryContext("default")
	ctx.Set("original_model", "m")
	channel := &model.Channel{Id: 5201, Key: "a\nb", ChannelInfo: model.ChannelInfo{IsMultiKey: true, MultiKeyMode: constant.MultiKeyModeRandom}}

	RecordKeyAttempt(ctx, channel.Id, 0)
	keyhealth.Default.RecordFailure(keyhealth.Failure{ChannelID: channel.Id, KeyIndex: 0, Class: keyhealth.ClassServer})
	assert.True(t, NextKeyOnSameChannel(ctx, channel))
	_, index, apiErr := channel.SelectKey(KeySelectionFor(ctx, channel.Id))
	require.Nil(t, apiErr)
	assert.Equal(t, 1, index)

	RecordKeyAttempt(ctx, channel.Id, 1)
	assert.False(t, NextKeyOnSameChannel(ctx, channel), "every key tried: move to the next channel")
	assert.False(t, NextKeyOnSameChannel(ctx, &model.Channel{Id: 5202, Key: "solo"}), "single-key channels move on")
}
