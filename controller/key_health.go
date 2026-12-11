package controller

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
)

// KeyHealthProbeTester runs the regular channel test against a channel copy
// that holds only the probed key.
func KeyHealthProbeTester(ctx context.Context, probeChannel *model.Channel) error {
	testUserID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return err
	}
	result := testChannel(ctx, probeChannel, testUserID, "", "", shouldUseStreamForAutomaticChannelTest(probeChannel))
	if result.localErr != nil {
		return result.localErr
	}
	if result.newAPIError != nil {
		return result.newAPIError
	}
	return nil
}

func keyHealthChannel(c *gin.Context) (*model.Channel, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return nil, false
	}
	channel, err := model.GetChannelById(id, true)
	if err != nil {
		common.ApiError(c, err)
		return nil, false
	}
	return channel, true
}

// GetChannelKeyHealth returns the health of every key of a channel, with
// each key's latest upstream quota snapshot when its upstream reports quota.
func GetChannelKeyHealth(c *gin.Context) {
	channel, ok := keyHealthChannel(c)
	if !ok {
		return
	}
	keys := service.ChannelKeyHealth(channel)
	quotaSupported := service.KeyQuotaProvider(channel) != ""
	if quotaSupported {
		quotas, _, err := service.ChannelKeyQuotas(channel)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		for i := range keys {
			if quota, ok := quotas[keys[i].Index]; ok {
				keys[i].Quota = &quota
			}
		}
	}
	common.ApiSuccess(c, gin.H{
		"channel_id":      channel.Id,
		"keys":            keys,
		"summary":         service.ChannelKeyHealthSummary(channel),
		"quota_supported": quotaSupported,
	})
}

// GetChannelKeyHealthSummary returns alive/total key counts for the channel
// ids in the comma-separated ids query parameter.
func GetChannelKeyHealthSummary(c *gin.Context) {
	var ids []int
	for _, raw := range strings.Split(c.Query("ids"), ",") {
		if id, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil && id > 0 {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 || len(ids) > 500 {
		common.ApiErrorMsg(c, "ids must list between 1 and 500 channel ids")
		return
	}
	channels, err := model.GetChannelsByIds(ids)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	summaries := make(map[int]service.KeyHealthSummary, len(channels))
	for _, channel := range channels {
		summaries[channel.Id] = service.ChannelKeyHealthSummary(channel)
	}
	common.ApiSuccess(c, summaries)
}

type keyHealthActionRequest struct {
	// KeyIndex selects one key; nil applies to every key of the channel.
	KeyIndex *int `json:"key_index"`
}

func keyHealthActionIndex(c *gin.Context) (*int, bool) {
	var request keyHealthActionRequest
	if c.Request.ContentLength != 0 {
		if err := common.DecodeJson(c.Request.Body, &request); err != nil {
			common.ApiErrorMsg(c, "invalid request body")
			return nil, false
		}
	}
	return request.KeyIndex, true
}

// ClearChannelKeyRest ends the in-memory rests of one key or the whole channel.
func ClearChannelKeyRest(c *gin.Context) {
	channel, ok := keyHealthChannel(c)
	if !ok {
		return
	}
	index, ok := keyHealthActionIndex(c)
	if !ok {
		return
	}
	keyIndex := -1
	if index != nil {
		keyIndex = *index
	}
	keyhealth.Default.Clear(channel.Id, keyIndex)
	common.ApiSuccess(c, gin.H{"keys": service.ChannelKeyHealth(channel)})
}

// ProbeChannelKey tests one key now and re-enables it when it was
// automatically disabled and the test passes.
func ProbeChannelKey(c *gin.Context) {
	channel, ok := keyHealthChannel(c)
	if !ok {
		return
	}
	index, ok := keyHealthActionIndex(c)
	if !ok {
		return
	}
	keyIndex := 0
	if index != nil {
		keyIndex = *index
	}
	if !keyhealth.Default.BeginProbe(channel.Id, keyIndex) {
		common.ApiErrorMsg(c, "a probe of this key is already running")
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Minute)
	defer cancel()
	probeErr := service.ProbeKey(ctx, channel, keyIndex, KeyHealthProbeTester)
	if probeErr != nil && errors.Is(probeErr, context.Canceled) {
		probeErr = errors.New("probe cancelled")
	}
	refreshed, err := model.GetChannelById(channel.Id, true)
	if err != nil {
		refreshed = channel
	}
	message := ""
	if probeErr != nil {
		message = common.LocalLogPreview(probeErr.Error())
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    gin.H{"probe_ok": probeErr == nil, "probe_error": message, "keys": service.ChannelKeyHealth(refreshed)},
	})
}
