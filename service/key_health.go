package service

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
)

// ClassifyKeyFailure decides how a failed attempt affects the key that served
// it. Errors BoxAI raised itself and request errors the client must fix never
// rest a key; credential failures are left to the persistent disable path.
func ClassifyKeyFailure(err *types.NewAPIError) keyhealth.Class {
	if err == nil {
		return keyhealth.ClassNone
	}
	if types.IsChannelError(err) {
		if err.GetErrorCode() == types.ErrorCodeChannelInvalidKey {
			return keyhealth.ClassCredential
		}
		return keyhealth.ClassNone
	}
	if isLocalRelayError(err) {
		return keyhealth.ClassNone
	}
	switch err.GetErrorCode() {
	case types.ErrorCodeDoRequestFailed, types.ErrorCodeFirstTokenTimeout, types.ErrorCodeReadResponseBodyFailed, types.ErrorCodeEmptyResponse:
		return keyhealth.ClassServer
	}
	status := err.OriginalStatusCode()
	message := strings.ToLower(err.Error() + " " + string(err.GetErrorCode()))
	if (status == http.StatusNotFound || status == http.StatusBadRequest) && isModelUnsupportedMessage(message) {
		return keyhealth.ClassModelUnsupported
	}
	switch {
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return keyhealth.ClassCredential
	case status == http.StatusPaymentRequired || containsAny(message, "insufficient balance", "insufficient credit", "credit balance is too low", "insufficient_balance"):
		return keyhealth.ClassCredit
	case containsAny(message, "insufficient_quota", "exceeded your current quota", "quota exhausted", "quota exceeded"):
		return keyhealth.ClassQuota
	case status == http.StatusTooManyRequests:
		return keyhealth.ClassRateLimit
	case status == http.StatusRequestTimeout || status >= 500 && status <= 599:
		return keyhealth.ClassServer
	}
	return keyhealth.ClassNone
}

func isModelUnsupportedMessage(message string) bool {
	if !strings.Contains(message, "model") {
		return false
	}
	return containsAny(message, "not supported", "unsupported", "not found", "does not exist", "model_not_found", "no such model", "not available")
}

func containsAny(text string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(text, needle) {
			return true
		}
	}
	return false
}

// usedKeyIndex is the key index the current attempt was sent with; single-key
// channels always use index 0.
func usedKeyIndex(c *gin.Context) int {
	if !common.GetContextKeyBool(c, constant.ContextKeyChannelIsMultiKey) {
		return 0
	}
	return common.GetContextKeyInt(c, constant.ContextKeyChannelMultiKeyIndex)
}

// RecordKeyFailure rests the key that served a failed attempt according to
// the failure class and records the rest in the request policy events.
func RecordKeyFailure(c *gin.Context, channel *model.Channel, err *types.NewAPIError) {
	if c == nil || channel == nil || err == nil || IsRelayRequestCancellation(err) {
		return
	}
	class := ClassifyKeyFailure(err)
	keyIndex := usedKeyIndex(c)
	modelName := c.GetString("original_model")
	duration := keyhealth.Default.RecordFailure(keyhealth.Failure{
		ChannelID: channel.Id,
		KeyIndex:  keyIndex,
		Model:     modelName,
		Class:     class,
		// relay/channel.UpstreamRetryAfterKey; relay/channel imports service.
		RetryAfter: time.Duration(c.GetInt("upstream_retry_after")) * time.Second,
		Message:    common.LocalLogPreview(err.MaskSensitiveErrorWithStatusCode()),
	})
	if duration <= 0 {
		return
	}
	health := "key_resting"
	if class == keyhealth.ClassModelUnsupported {
		health = "key_model_resting"
	} else if !channel.ChannelInfo.IsMultiKey {
		health = "channel_resting"
	}
	RequestPolicy(c).AddEvent(PolicyEvent{
		ChannelID: channel.Id,
		Status:    err.StatusCode,
		ErrorCode: string(err.GetErrorCode()),
		Decision:  PolicyDecision{Action: "cooldown", Reason: fmt.Sprintf("%s:key_%d:%ds", class, keyIndex, int(duration.Seconds())), Source: "key_health"},
		Health:    health,
	})
}

// RecordKeySuccess ends the rest of the key that just served the request.
func RecordKeySuccess(c *gin.Context) {
	channelID := common.GetContextKeyInt(c, constant.ContextKeyChannelId)
	if channelID <= 0 {
		return
	}
	keyhealth.Default.RecordSuccess(channelID, usedKeyIndex(c), c.GetString("original_model"))
}

// NextKeyOnSameChannel reports whether the retry after a failure on channel
// should first try another healthy, untried key of the same channel.
func NextKeyOnSameChannel(c *gin.Context, channel *model.Channel) bool {
	if channel == nil || !channel.ChannelInfo.IsMultiKey {
		return false
	}
	return channel.HasUntriedHealthyKey(KeySelectionFor(c, channel.Id))
}

// KeySelectionFor builds the key selection of this request for a channel: the
// keys it already attempted there and the key subset its route group allows.
func KeySelectionFor(c *gin.Context, channelID int) model.KeySelection {
	selection := model.KeySelection{Model: c.GetString("original_model")}
	if attempted, ok := common.GetContextKeyType[map[int][]int](c, constant.ContextKeyChannelAttemptedKeys); ok {
		selection.Attempted = attempted[channelID]
	}
	if allowed, ok := common.GetContextKeyType[map[int][]int](c, constant.ContextKeyRouteGroupKeyIndexes); ok {
		selection.Allowed = allowed[channelID]
	}
	return selection
}

// RecordKeyAttempt remembers that this request sent to a key of a channel.
func RecordKeyAttempt(c *gin.Context, channelID int, keyIndex int) {
	attempted, _ := common.GetContextKeyType[map[int][]int](c, constant.ContextKeyChannelAttemptedKeys)
	if attempted == nil {
		attempted = map[int][]int{}
	}
	attempted[channelID] = append(attempted[channelID], keyIndex)
	common.SetContextKey(c, constant.ContextKeyChannelAttemptedKeys, attempted)
}

// KeyProbeTester tests one key; probeChannel holds only that key.
type KeyProbeTester func(ctx context.Context, probeChannel *model.Channel) error

// SingleKeyProbeChannel returns a copy of channel that holds only one key, so
// a channel test exercises exactly that key even when it is disabled.
func SingleKeyProbeChannel(channel *model.Channel, keyIndex int) (*model.Channel, string, error) {
	probe := *channel
	if !channel.ChannelInfo.IsMultiKey {
		return &probe, channel.Key, nil
	}
	keys := channel.GetKeys()
	if keyIndex < 0 || keyIndex >= len(keys) {
		return nil, "", fmt.Errorf("key index %d out of range", keyIndex)
	}
	probe.Key = keys[keyIndex]
	probe.Keys = nil
	probe.ChannelInfo = model.ChannelInfo{}
	return &probe, keys[keyIndex], nil
}

// keyHealthProbeTargets lists keys and single-key channels that were
// automatically disabled; manual disables are never probed.
func keyHealthProbeTargets(channels []*model.Channel) []keyhealth.ProbeTarget {
	var targets []keyhealth.ProbeTarget
	for _, channel := range channels {
		if channel.Status == common.ChannelStatusManuallyDisabled {
			continue
		}
		if !channel.ChannelInfo.IsMultiKey {
			if channel.Status != common.ChannelStatusAutoDisabled {
				continue
			}
			disabledAt := time.Time{}
			if raw, ok := channel.GetOtherInfo()["status_time"].(float64); ok && raw > 0 {
				disabledAt = time.Unix(int64(raw), 0)
			}
			targets = append(targets, keyhealth.ProbeTarget{ChannelID: channel.Id, KeyIndex: 0, DisabledAt: disabledAt})
			continue
		}
		for index, status := range channel.ChannelInfo.MultiKeyStatusList {
			if status != common.ChannelStatusAutoDisabled {
				continue
			}
			disabledAt := time.Time{}
			if raw := channel.ChannelInfo.MultiKeyDisabledTime[index]; raw > 0 {
				disabledAt = time.Unix(raw, 0)
			}
			targets = append(targets, keyhealth.ProbeTarget{ChannelID: channel.Id, KeyIndex: index, DisabledAt: disabledAt})
		}
	}
	return targets
}

// ProbeKey tests one key and re-enables it when the test passes and the key
// (or single-key channel) is automatically disabled.
func ProbeKey(ctx context.Context, channel *model.Channel, keyIndex int, test KeyProbeTester) error {
	probeChannel, key, err := SingleKeyProbeChannel(channel, keyIndex)
	if err != nil {
		keyhealth.Default.FinishProbe(channel.Id, keyIndex, false, err.Error())
		return err
	}
	testErr := test(ctx, probeChannel)
	if testErr != nil {
		keyhealth.Default.FinishProbe(channel.Id, keyIndex, false, common.LocalLogPreview(testErr.Error()))
		return testErr
	}
	keyhealth.Default.FinishProbe(channel.Id, keyIndex, true, "")
	disabled := channel.Status == common.ChannelStatusAutoDisabled
	if channel.ChannelInfo.IsMultiKey {
		disabled = channel.ChannelInfo.MultiKeyStatusList[keyIndex] == common.ChannelStatusAutoDisabled
	}
	if disabled {
		common.SysLog(fmt.Sprintf("key health probe passed, re-enabling channel #%d key %d", channel.Id, keyIndex))
		EnableChannel(channel.Id, key, channel.Name)
	}
	return nil
}

// RunKeyHealthProbes schedules probes for disabled keys and runs the ones due.
func RunKeyHealthProbes(ctx context.Context, test KeyProbeTester) {
	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		common.SysLog("key health probe: failed to load channels: " + err.Error())
		return
	}
	keyhealth.Default.SyncProbes(keyHealthProbeTargets(channels))
	byID := make(map[int]*model.Channel, len(channels))
	for _, channel := range channels {
		byID[channel.Id] = channel
	}
	for _, target := range keyhealth.Default.ClaimDueProbes(10) {
		if ctx.Err() != nil {
			keyhealth.Default.FinishProbe(target.ChannelID, target.KeyIndex, false, "probe cancelled")
			return
		}
		channel := byID[target.ChannelID]
		if channel == nil {
			keyhealth.Default.FinishProbe(target.ChannelID, target.KeyIndex, false, "channel not found")
			continue
		}
		if err := ProbeKey(ctx, channel, target.KeyIndex, test); err != nil {
			common.SysLog(fmt.Sprintf("key health probe failed: channel #%d key %d: %s", channel.Id, target.KeyIndex, common.LocalLogPreview(err.Error())))
		}
	}
}

// StartKeyHealthProber probes disabled keys every minute while enabled.
func StartKeyHealthProber(test KeyProbeTester) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		if !common.KeyHealthProbeEnabled {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		RunKeyHealthProbes(ctx, test)
		cancel()
	}
}

// KeyHealthView is the admin view of one key of a channel.
type KeyHealthView struct {
	Index         int             `json:"index"`
	Status        string          `json:"status"`
	RestUntil     int64           `json:"rest_until,omitempty"`
	Reason        string          `json:"reason,omitempty"`
	LastError     string          `json:"last_error,omitempty"`
	LastErrorAt   int64           `json:"last_error_at,omitempty"`
	LastSuccessAt int64           `json:"last_success_at,omitempty"`
	SuccessCount  int             `json:"success_count"`
	FailureCount  int             `json:"failure_count"`
	ModelRests    []ModelRestView `json:"model_rests,omitempty"`
	NextProbeAt   int64           `json:"next_probe_at,omitempty"`
	// Quota is the key's latest upstream quota snapshot; only the channel
	// key health endpoint fills it.
	Quota *KeyQuotaView `json:"quota,omitempty"`
}

type ModelRestView struct {
	Model     string `json:"model"`
	RestUntil int64  `json:"rest_until"`
}

const (
	KeyStatusHealthy  = "healthy"
	KeyStatusResting  = "resting"
	KeyStatusDisabled = "disabled"
	KeyStatusProbing  = "probing"
)

func unixOrZero(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.Unix()
}

// ChannelKeyHealth reports the health of every key of a channel; a
// single-key channel reports one key with index 0.
func ChannelKeyHealth(channel *model.Channel) []KeyHealthView {
	keyCount := 1
	if channel.ChannelInfo.IsMultiKey {
		keyCount = len(channel.GetKeys())
	}
	snapshots := keyhealth.Default.Snapshot(channel.Id)
	views := make([]KeyHealthView, 0, keyCount)
	for index := range keyCount {
		snapshot := snapshots[index]
		view := KeyHealthView{
			Index:         index,
			Status:        KeyStatusHealthy,
			LastError:     snapshot.LastError,
			LastErrorAt:   unixOrZero(snapshot.LastErrorAt),
			LastSuccessAt: unixOrZero(snapshot.LastSuccessAt),
			SuccessCount:  snapshot.Successes,
			FailureCount:  snapshot.Failures,
			NextProbeAt:   unixOrZero(snapshot.NextProbeAt),
		}
		for _, rest := range snapshot.ModelRests {
			view.ModelRests = append(view.ModelRests, ModelRestView{Model: rest.Model, RestUntil: rest.Until.Unix()})
		}
		disabled, reason := keyDisabled(channel, index)
		switch {
		case snapshot.Probing:
			view.Status, view.Reason = KeyStatusProbing, reason
		case disabled:
			view.Status, view.Reason = KeyStatusDisabled, reason
		case !snapshot.RestUntil.IsZero():
			view.Status, view.RestUntil, view.Reason = KeyStatusResting, snapshot.RestUntil.Unix(), string(snapshot.RestClass)
		}
		views = append(views, view)
	}
	return views
}

// keyStoredStatus is the saved status of one key: a single key's is the
// channel's own status, a multi-key channel's comes from its status list.
func keyStoredStatus(channel *model.Channel, index int) int {
	if !channel.ChannelInfo.IsMultiKey {
		return channel.Status
	}
	if status, ok := channel.ChannelInfo.MultiKeyStatusList[index]; ok {
		return status
	}
	return common.ChannelStatusEnabled
}

func keyDisabled(channel *model.Channel, index int) (bool, string) {
	if keyStoredStatus(channel, index) == common.ChannelStatusEnabled {
		return false, ""
	}
	if !channel.ChannelInfo.IsMultiKey {
		reason, _ := channel.GetOtherInfo()["status_reason"].(string)
		return true, reason
	}
	return true, channel.ChannelInfo.MultiKeyDisabledReason[index]
}

// KeyHealthSummary counts the keys of a channel that can serve traffic now.
type KeyHealthSummary struct {
	Alive int `json:"alive"`
	Total int `json:"total"`
	// Quota is the lowest remaining upstream quota meter of the keys, for
	// channels whose upstream reports it.
	Quota *KeyQuotaSummary `json:"quota,omitempty"`
}

func ChannelKeyHealthSummary(channel *model.Channel) KeyHealthSummary {
	views := ChannelKeyHealth(channel)
	summary := KeyHealthSummary{Total: len(views), Quota: CachedKeyQuotaSummary(channel.Id)}
	for _, view := range views {
		if view.Status == KeyStatusHealthy {
			summary.Alive++
		}
	}
	return summary
}

// RemapChannelKeys moves everything kept per key index — rests in the key
// tracker, monitor history and upstream quota snapshots — after a channel's key list changed. mapping
// gives each old index its new one, or a negative index for a removed key.
// The persisted per-key status is rewritten by the caller with the keys.
func RemapChannelKeys(channelID int, mapping map[int]int) {
	keyhealth.Default.Remap(channelID, mapping)
	if err := model.RemapRelayKeyIndexes(channelID, mapping); err != nil {
		common.SysError(fmt.Sprintf("remap monitor key indexes of channel %d failed: %v", channelID, err))
	}
	if err := model.RemapChannelKeyQuotas(channelID, mapping); err != nil {
		common.SysError(fmt.Sprintf("remap key quota snapshots of channel %d failed: %v", channelID, err))
	}
	keyQuotaCache.Lock()
	for id := range keyQuotaCache.applied {
		if id[0] == channelID {
			delete(keyQuotaCache.applied, id)
		}
	}
	keyQuotaCache.Unlock()
	SyncKeyQuotas()
}
