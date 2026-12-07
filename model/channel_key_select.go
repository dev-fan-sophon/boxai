package model

import (
	"errors"
	"math/rand"
	"slices"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/logger"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
	"github.com/dev-fan-sophon/boxai/types"
)

// KeySelection narrows which key of a multi-key channel serves a request.
type KeySelection struct {
	// Model skips keys resting for this model; empty checks key rests only.
	Model string
	// Attempted keys were already sent this request and are tried last.
	Attempted []int
	// Allowed restricts selection to these key indexes; empty allows all.
	Allowed []int
}

func (channel *Channel) keyEnabled(index int) bool {
	status, ok := channel.ChannelInfo.MultiKeyStatusList[index]
	return !ok || status == common.ChannelStatusEnabled
}

// enabledKeyIndexes lists the enabled key indexes the selection allows.
func (channel *Channel) enabledKeyIndexes(keyCount int, allowed []int) []int {
	indexes := make([]int, 0, keyCount)
	for i := range keyCount {
		if channel.keyEnabled(i) && (len(allowed) == 0 || slices.Contains(allowed, i)) {
			indexes = append(indexes, i)
		}
	}
	return indexes
}

// SelectKey picks the key that serves a request. Multi-key channels skip keys
// resting in keyhealth.Default and keys this request already attempted, using
// the channel's random or polling mode among the rest. When every enabled key
// rests or was attempted, the untried key whose rest ends soonest is used, and
// only then an attempted one, so a channel never refuses for resting keys.
func (channel *Channel) SelectKey(selection KeySelection) (string, int, *types.NewAPIError) {
	if !channel.ChannelInfo.IsMultiKey {
		return channel.Key, 0, nil
	}
	keys := channel.GetKeys()
	if len(keys) == 0 {
		return "", 0, types.NewError(errors.New("no keys available"), types.ErrorCodeChannelNoAvailableKey)
	}

	lock := GetChannelPollingLock(channel.Id)
	lock.Lock()
	defer lock.Unlock()

	enabled := channel.enabledKeyIndexes(len(keys), selection.Allowed)
	if len(enabled) == 0 {
		// Returning the first key here would keep using a disabled key.
		return "", 0, types.NewError(errors.New("no enabled keys"), types.ErrorCodeChannelNoAvailableKey)
	}
	healthy := make([]int, 0, len(enabled))
	for _, index := range enabled {
		if slices.Contains(selection.Attempted, index) {
			continue
		}
		if _, _, resting := keyhealth.Default.RestUntil(channel.Id, index, selection.Model); !resting {
			healthy = append(healthy, index)
		}
	}
	if len(healthy) == 0 {
		index := channel.soonestRestedKey(enabled, selection)
		return keys[index], index, nil
	}

	switch channel.ChannelInfo.MultiKeyMode {
	case constant.MultiKeyModeRandom:
		index := healthy[rand.Intn(len(healthy))]
		return keys[index], index, nil
	case constant.MultiKeyModePolling:
		channelInfo, err := CacheGetChannelInfo(channel.Id)
		if err != nil {
			return "", 0, types.NewError(err, types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
		}
		start := channelInfo.MultiKeyPollingIndex
		if start < 0 || start >= len(keys) {
			start = 0
		}
		index := healthy[0]
		for i := range len(keys) {
			if candidate := (start + i) % len(keys); slices.Contains(healthy, candidate) {
				index = candidate
				break
			}
		}
		channel.ChannelInfo.MultiKeyPollingIndex = (index + 1) % len(keys)
		if common.DebugEnabled {
			logger.LogDebug(nil, "channel %d polling index: %d", channel.Id, channel.ChannelInfo.MultiKeyPollingIndex)
		}
		if !common.MemoryCacheEnabled {
			_ = channel.SaveChannelInfo()
		}
		return keys[index], index, nil
	default:
		return keys[healthy[0]], healthy[0], nil
	}
}

// soonestRestedKey is the last-resort key: untried keys before attempted ones,
// then the earliest rest end. Caller holds the polling lock.
func (channel *Channel) soonestRestedKey(enabled []int, selection KeySelection) int {
	best, bestAttempted, bestUntil := enabled[0], true, time.Time{}
	for i, index := range enabled {
		attempted := slices.Contains(selection.Attempted, index)
		until, _, _ := keyhealth.Default.RestUntil(channel.Id, index, selection.Model)
		better := i == 0 || (!attempted && bestAttempted) || (attempted == bestAttempted && until.Before(bestUntil))
		if better {
			best, bestAttempted, bestUntil = index, attempted, until
		}
	}
	return best
}

// HasUntriedHealthyKey reports whether a multi-key channel still has an
// enabled, non-resting key the request has not attempted.
func (channel *Channel) HasUntriedHealthyKey(selection KeySelection) bool {
	if !channel.ChannelInfo.IsMultiKey {
		return false
	}
	lock := GetChannelPollingLock(channel.Id)
	lock.Lock()
	defer lock.Unlock()
	for _, index := range channel.enabledKeyIndexes(len(channel.GetKeys()), selection.Allowed) {
		if slices.Contains(selection.Attempted, index) {
			continue
		}
		if _, _, resting := keyhealth.Default.RestUntil(channel.Id, index, selection.Model); !resting {
			return true
		}
	}
	return false
}

// ChannelRestUntil reports whether every enabled key the selection allows is
// resting for model, and the earliest time one of them recovers. A channel
// with any healthy key is not resting. Callers must not hold channelSyncLock.
func ChannelRestUntil(channel *Channel, modelName string, allowed []int) (time.Time, bool) {
	indexes := []int{0}
	if channel.ChannelInfo.IsMultiKey {
		lock := GetChannelPollingLock(channel.Id)
		lock.Lock()
		indexes = channel.enabledKeyIndexes(len(channel.GetKeys()), allowed)
		lock.Unlock()
	}
	var earliest time.Time
	for _, index := range indexes {
		until, _, resting := keyhealth.Default.RestUntil(channel.Id, index, modelName)
		if !resting {
			return time.Time{}, false
		}
		if earliest.IsZero() || until.Before(earliest) {
			earliest = until
		}
	}
	return earliest, !earliest.IsZero()
}
