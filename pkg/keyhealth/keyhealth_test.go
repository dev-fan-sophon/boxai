package keyhealth

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRestDuration(t *testing.T) {
	for _, tc := range []struct {
		name       string
		class      Class
		streak     int
		retryAfter time.Duration
		want       time.Duration
	}{
		{"rate limit honors Retry-After", ClassRateLimit, 1, 7 * time.Second, 7 * time.Second},
		{"Retry-After is capped", ClassRateLimit, 1, 48 * time.Hour, 6 * time.Hour},
		{"rate limit first", ClassRateLimit, 1, 0, time.Minute},
		{"rate limit doubles", ClassRateLimit, 3, 0, 4 * time.Minute},
		{"rate limit caps at 30m", ClassRateLimit, 20, 0, 30 * time.Minute},
		{"server first", ClassServer, 1, 0, 30 * time.Second},
		{"server doubles", ClassServer, 2, 0, time.Minute},
		{"server caps at 10m", ClassServer, 30, 0, 10 * time.Minute},
		{"quota", ClassQuota, 4, 0, 15 * time.Minute},
		{"credit", ClassCredit, 1, 0, 30 * time.Minute},
		{"model unsupported", ClassModelUnsupported, 1, 0, 30 * time.Minute},
		{"credential rests until disabled or probed", ClassCredential, 1, 0, 30 * time.Minute},
		{"client errors never rest", ClassNone, 1, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, RestDuration(tc.class, tc.streak, tc.retryAfter))
		})
	}
}

func TestTrackerRestStreakAndSuccessClears(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	tracker := New(func() time.Time { return now })

	assert.Equal(t, 30*time.Second, tracker.RecordFailure(Failure{ChannelID: 1, KeyIndex: 0, Class: ClassServer}))
	assert.Equal(t, time.Minute, tracker.RecordFailure(Failure{ChannelID: 1, KeyIndex: 0, Class: ClassServer}))
	until, class, resting := tracker.RestUntil(1, 0, "m")
	require.True(t, resting)
	assert.Equal(t, ClassServer, class)
	assert.Equal(t, now.Add(time.Minute), until)

	_, _, otherResting := tracker.RestUntil(1, 1, "m")
	assert.False(t, otherResting, "rest is per key")

	tracker.RecordSuccess(1, 0, "m")
	_, _, resting = tracker.RestUntil(1, 0, "m")
	assert.False(t, resting)
	assert.Equal(t, 30*time.Second, tracker.RecordFailure(Failure{ChannelID: 1, KeyIndex: 0, Class: ClassServer}), "success resets the streak")

	now = now.Add(31 * time.Second)
	_, _, resting = tracker.RestUntil(1, 0, "m")
	assert.False(t, resting, "rest expires")
}

func TestTrackerModelRestOnlyAffectsThatModel(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	tracker := New(func() time.Time { return now })
	tracker.RecordFailure(Failure{ChannelID: 2, KeyIndex: 1, Model: "gpt-x", Class: ClassModelUnsupported})

	_, _, resting := tracker.RestUntil(2, 1, "gpt-x")
	assert.True(t, resting)
	_, _, resting = tracker.RestUntil(2, 1, "gpt-y")
	assert.False(t, resting)
	_, _, resting = tracker.RestUntil(2, 0, "gpt-x")
	assert.False(t, resting)

	tracker.Clear(2, -1)
	_, _, resting = tracker.RestUntil(2, 1, "gpt-x")
	assert.False(t, resting)
}

func TestTrackerProbeBackoff(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	tracker := New(func() time.Time { return now })
	tracker.SyncProbes([]ProbeTarget{{ChannelID: 3, KeyIndex: 2, DisabledAt: now}})

	assert.Empty(t, tracker.ClaimDueProbes(10), "first probe waits 15m")
	now = now.Add(ProbeInitialBackoff)
	due := tracker.ClaimDueProbes(10)
	require.Equal(t, []ProbeTarget{{ChannelID: 3, KeyIndex: 2}}, due)
	assert.Empty(t, tracker.ClaimDueProbes(10), "a running probe is not claimed twice")

	tracker.FinishProbe(3, 2, false, "still unauthorized")
	assert.Equal(t, now.Add(30*time.Minute), tracker.Snapshot(3)[2].NextProbeAt)
	for range 10 {
		now = tracker.Snapshot(3)[2].NextProbeAt
		require.Len(t, tracker.ClaimDueProbes(10), 1)
		tracker.FinishProbe(3, 2, false, "still unauthorized")
	}
	assert.Equal(t, now.Add(ProbeMaxBackoff), tracker.Snapshot(3)[2].NextProbeAt, "backoff caps at 6h")

	tracker.FinishProbe(3, 2, true, "")
	assert.True(t, tracker.Snapshot(3)[2].NextProbeAt.IsZero(), "success ends probing")
}

func TestTrackerRemapFollowsKeysAfterDelete(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	tracker := New(func() time.Time { return now })
	// Keys 0, 1, 2 of channel 7; key 1 is deleted, so key 2 becomes key 1.
	tracker.RecordFailure(Failure{ChannelID: 7, KeyIndex: 1, Class: ClassServer})
	tracker.RecordFailure(Failure{ChannelID: 7, KeyIndex: 2, Model: "gpt-x", Class: ClassModelUnsupported})
	tracker.RecordFailure(Failure{ChannelID: 8, KeyIndex: 1, Class: ClassServer})

	tracker.Remap(7, map[int]int{0: 0, 1: -1, 2: 1})

	_, _, resting := tracker.RestUntil(7, 1, "")
	assert.False(t, resting, "the deleted key's rest must not move onto the next key")
	_, _, resting = tracker.RestUntil(7, 1, "gpt-x")
	assert.True(t, resting, "the old key 2's model rest follows it to index 1")
	_, _, resting = tracker.RestUntil(7, 2, "gpt-x")
	assert.False(t, resting)
	_, _, resting = tracker.RestUntil(8, 1, "")
	assert.True(t, resting, "other channels are untouched")
}

func TestQuotaRestEndsOnlyQuotaRests(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	tracker := New(func() time.Time { return now })
	resetAt := now.Add(48 * time.Hour)
	tracker.RestForQuota(1, 0, resetAt, "quota used up")
	until, class, resting := tracker.RestUntil(1, 0, "")
	require.True(t, resting)
	assert.Equal(t, ClassQuota, class)
	assert.Equal(t, resetAt, until)
	tracker.ClearQuotaRest(1, 0)
	_, _, resting = tracker.RestUntil(1, 0, "")
	assert.False(t, resting)

	tracker.RecordFailure(Failure{ChannelID: 1, KeyIndex: 1, Class: ClassServer})
	tracker.ClearQuotaRest(1, 1)
	_, class, resting = tracker.RestUntil(1, 1, "")
	assert.True(t, resting)
	assert.Equal(t, ClassServer, class)
}
