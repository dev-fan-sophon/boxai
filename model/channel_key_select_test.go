package model

import (
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func useTestKeyHealth(t *testing.T, now time.Time) *keyhealth.Tracker {
	t.Helper()
	previous := keyhealth.Default
	tracker := keyhealth.New(func() time.Time { return now })
	keyhealth.Default = tracker
	t.Cleanup(func() { keyhealth.Default = previous })
	return tracker
}

// Key selection skips resting and already-attempted keys, and when nothing
// healthy is left it uses the untried key whose rest ends soonest before
// replaying an attempted one.
func TestSelectKeySkipsRestingKeysAndFallsBackToSoonestRest(t *testing.T) {
	now := time.Unix(2_000_000, 0)
	channel := &Channel{Id: 9101, Key: "k0\nk1\nk2", ChannelInfo: ChannelInfo{IsMultiKey: true, MultiKeyMode: constant.MultiKeyModeRandom}}

	type rest struct {
		key   int
		class keyhealth.Class
		model string
	}
	for _, tc := range []struct {
		name      string
		rests     []rest
		disabled  []int
		selection KeySelection
		want      int
	}{
		{name: "same channel retry takes the untried healthy key", rests: []rest{{0, keyhealth.ClassServer, ""}}, selection: KeySelection{Attempted: []int{1}}, want: 2},
		{name: "disabled keys are never chosen", disabled: []int{1}, selection: KeySelection{Attempted: []int{0}}, want: 2},
		{name: "allowed subset", selection: KeySelection{Allowed: []int{2}}, want: 2},
		{name: "model rest skips only that model", rests: []rest{{0, keyhealth.ClassModelUnsupported, "m1"}, {1, keyhealth.ClassModelUnsupported, "m1"}}, selection: KeySelection{Model: "m1"}, want: 2},
		{
			name:  "all resting picks the soonest recovery",
			rests: []rest{{0, keyhealth.ClassQuota, ""}, {1, keyhealth.ClassServer, ""}, {2, keyhealth.ClassRateLimit, ""}},
			want:  1,
		},
		{
			name:      "all resting prefers an untried key",
			rests:     []rest{{0, keyhealth.ClassQuota, ""}, {1, keyhealth.ClassServer, ""}, {2, keyhealth.ClassRateLimit, ""}},
			selection: KeySelection{Attempted: []int{1}},
			want:      2,
		},
		{name: "every key attempted replays the soonest", rests: []rest{{0, keyhealth.ClassQuota, ""}}, selection: KeySelection{Attempted: []int{0, 1, 2}}, want: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tracker := useTestKeyHealth(t, now)
			for _, r := range tc.rests {
				tracker.RecordFailure(keyhealth.Failure{ChannelID: channel.Id, KeyIndex: r.key, Model: r.model, Class: r.class})
			}
			channel.ChannelInfo.MultiKeyStatusList = map[int]int{}
			for _, index := range tc.disabled {
				channel.ChannelInfo.MultiKeyStatusList[index] = common.ChannelStatusAutoDisabled
			}
			for range 20 {
				key, index, err := channel.SelectKey(tc.selection)
				require.Nil(t, err)
				assert.Equal(t, tc.want, index)
				assert.Equal(t, channel.GetKeys()[tc.want], key)
			}
		})
	}
}

func TestChannelRestUntilNeedsEveryAllowedKeyResting(t *testing.T) {
	now := time.Unix(2_000_000, 0)
	tracker := useTestKeyHealth(t, now)
	multi := &Channel{Id: 9102, Key: "a\nb", ChannelInfo: ChannelInfo{IsMultiKey: true}}
	single := &Channel{Id: 9103, Key: "solo"}

	tracker.RecordFailure(keyhealth.Failure{ChannelID: multi.Id, KeyIndex: 0, Class: keyhealth.ClassServer})
	_, resting := ChannelRestUntil(multi, "m", nil)
	assert.False(t, resting, "one healthy key keeps the channel available")
	until, resting := ChannelRestUntil(multi, "m", []int{0})
	assert.True(t, resting, "the allowed subset is all resting")
	assert.Equal(t, now.Add(30*time.Second), until)

	tracker.RecordFailure(keyhealth.Failure{ChannelID: single.Id, KeyIndex: 0, Class: keyhealth.ClassRateLimit, RetryAfter: 5 * time.Second})
	until, resting = ChannelRestUntil(single, "m", nil)
	assert.True(t, resting, "a single-key channel rests instead of being disabled")
	assert.Equal(t, now.Add(5*time.Second), until)
}
