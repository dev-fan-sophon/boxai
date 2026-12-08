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

// KeyHealthSnapshot reports the key states of a channel to the monitor. It
// reads the same per-key view as key management (ChannelKeyHealth) and only
// tells manual from automatic disables, which incidents need.
func KeyHealthSnapshot(channelID int) []KeyHealth {
	channel, err := model.CacheGetChannel(channelID)
	if err != nil || channel == nil {
		return nil
	}
	views := ChannelKeyHealth(channel)
	keys := make([]KeyHealth, len(views))
	for i, view := range views {
		key := KeyHealth{Index: view.Index, Status: KeyHealthEnabled, Reason: view.Reason}
		switch view.Status {
		case KeyStatusDisabled, KeyStatusProbing:
			key.Status = keyHealthFromStatus(keyStoredStatus(channel, view.Index))
		case KeyStatusResting:
			key.Status, key.RestingUntil = KeyHealthResting, view.RestUntil
		}
		keys[i] = key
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
