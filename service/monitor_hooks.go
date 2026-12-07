package service

import (
	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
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
		return []KeyHealth{{Index: 0, Status: keyHealthFromStatus(channel.Status)}}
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
