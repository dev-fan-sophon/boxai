package service

import (
	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
)

// Key health states reported to the availability monitor.
const (
	KeyHealthEnabled          = "enabled"
	KeyHealthResting          = "resting"
	KeyHealthAutoDisabled     = "auto_disabled"
	KeyHealthManuallyDisabled = "manually_disabled"
)

// KeyHealth is the routing state of one channel key. Single-key channels
// report one key with index 0.
type KeyHealth struct {
	Index        int    `json:"index"`
	Status       string `json:"status"`
	RestingUntil int64  `json:"resting_until,omitempty"`
	Reason       string `json:"reason,omitempty"`
}

// KeyHealthSnapshot reports the key states of a channel to the monitor.
// The default derives them from the channel and multi-key status; a key
// cooldown implementation replaces it to report resting keys.
var KeyHealthSnapshot func(channelID int) []KeyHealth = channelStatusKeyHealth

func channelStatusKeyHealth(channelID int) []KeyHealth {
	channel, err := model.CacheGetChannel(channelID)
	if err != nil || channel == nil {
		return nil
	}
	if !channel.ChannelInfo.IsMultiKey {
		return withRests(channel.Id, []KeyHealth{{Index: 0, Status: keyHealthFromStatus(channel.Status)}})
	}
	size := max(channel.ChannelInfo.MultiKeySize, 1)
	keys := make([]KeyHealth, size)
	for i := range keys {
		keys[i] = KeyHealth{Index: i, Status: KeyHealthEnabled}
		if channel.Status != common.ChannelStatusEnabled {
			keys[i].Status = keyHealthFromStatus(channel.Status)
		}
		if status, ok := channel.ChannelInfo.MultiKeyStatusList[i]; ok {
			keys[i].Status = keyHealthFromStatus(status)
			keys[i].Reason = channel.ChannelInfo.MultiKeyDisabledReason[i]
		}
	}
	return withRests(channel.Id, keys)
}

// withRests marks enabled keys that the relay's key-health tracker is
// currently resting, so the monitor shows the same state routing uses.
func withRests(channelID int, keys []KeyHealth) []KeyHealth {
	snapshots := keyhealth.Default.Snapshot(channelID)
	for i := range keys {
		snapshot, ok := snapshots[keys[i].Index]
		if !ok || keys[i].Status != KeyHealthEnabled || snapshot.RestUntil.IsZero() {
			continue
		}
		keys[i].Status = KeyHealthResting
		keys[i].RestingUntil = snapshot.RestUntil.Unix()
		keys[i].Reason = string(snapshot.RestClass)
	}
	return keys
}

func keyHealthFromStatus(status int) string {
	switch status {
	case common.ChannelStatusEnabled:
		return KeyHealthEnabled
	case common.ChannelStatusAutoDisabled:
		return KeyHealthAutoDisabled
	default:
		return KeyHealthManuallyDisabled
	}
}
