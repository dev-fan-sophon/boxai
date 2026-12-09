// Package keyhealth tracks short-lived health of channel keys in memory: which
// keys are resting after a transient failure, which models a key cannot serve,
// recent outcome counts, and the probe schedule of keys that were disabled for
// credential failures. State is per process; a restart forgets every rest.
package keyhealth

import (
	"maps"
	"sort"
	"sync"
	"time"
)

// Class is the failure class that decides how long a key rests.
type Class string

const (
	ClassNone             Class = ""
	ClassRateLimit        Class = "rate_limit"
	ClassServer           Class = "server_error"
	ClassQuota            Class = "quota_exhausted"
	ClassCredit           Class = "insufficient_credit"
	ClassCredential       Class = "credential"
	ClassModelUnsupported Class = "model_unsupported"
)

const (
	rateLimitBaseRest   = 60 * time.Second
	rateLimitMaxRest    = 30 * time.Minute
	retryAfterMaxRest   = 6 * time.Hour
	serverBaseRest      = 30 * time.Second
	serverMaxRest       = 10 * time.Minute
	quotaRest           = 15 * time.Minute
	creditRest          = 30 * time.Minute
	modelRest           = 30 * time.Minute
	ProbeInitialBackoff = 15 * time.Minute
	ProbeMaxBackoff     = 6 * time.Hour
	countWindow         = time.Hour
)

// RestDuration returns how long a key rests after the streak-th consecutive
// failure of class. A positive retryAfter from a rate limit wins over the
// exponential schedule. Credential failures rest the key like a credit failure
// so it is skipped even when automatic disabling is off or the disable is
// still being written; the persistent disable and probe recovery stay with
// the channel status path.
func RestDuration(class Class, streak int, retryAfter time.Duration) time.Duration {
	if streak < 1 {
		streak = 1
	}
	switch class {
	case ClassRateLimit:
		if retryAfter > 0 {
			return min(retryAfter, retryAfterMaxRest)
		}
		return doubling(rateLimitBaseRest, rateLimitMaxRest, streak)
	case ClassServer:
		return doubling(serverBaseRest, serverMaxRest, streak)
	case ClassQuota:
		return quotaRest
	case ClassCredit, ClassCredential:
		return creditRest
	case ClassModelUnsupported:
		return modelRest
	}
	return 0
}

func doubling(base, limit time.Duration, streak int) time.Duration {
	rest := base
	for i := 1; i < streak && rest < limit; i++ {
		rest *= 2
	}
	return min(rest, limit)
}

// Failure describes one failed attempt on a key.
type Failure struct {
	ChannelID  int
	KeyIndex   int
	Model      string
	Class      Class
	RetryAfter time.Duration
	Message    string
}

type rest struct {
	until  time.Time
	class  Class
	streak int
}

type probe struct {
	next    time.Time
	backoff time.Duration
	running bool
	result  string
}

type keyState struct {
	rest          rest
	lastError     string
	lastErrorAt   time.Time
	lastSuccessAt time.Time
	windowStart   time.Time
	successes     int
	failures      int
	probe         *probe
}

type keyID struct {
	channelID int
	keyIndex  int
}

type modelID struct {
	keyID
	model string
}

// Tracker holds key health for every channel of this process.
type Tracker struct {
	mu     sync.Mutex
	now    func() time.Time
	keys   map[keyID]*keyState
	models map[modelID]*rest
}

// Default is the tracker routing and the admin API share.
var Default = New(time.Now)

func New(now func() time.Time) *Tracker {
	return &Tracker{now: now, keys: map[keyID]*keyState{}, models: map[modelID]*rest{}}
}

func (t *Tracker) state(id keyID) *keyState {
	state := t.keys[id]
	if state == nil {
		state = &keyState{}
		t.keys[id] = state
	}
	now := t.now()
	if now.Sub(state.windowStart) > countWindow {
		state.windowStart, state.successes, state.failures = now, 0, 0
	}
	return state
}

// RecordFailure counts a failure and starts the rest its class calls for. It
// returns the rest applied, zero when the class does not rest the key.
// Model-unsupported failures rest only that model on the key.
func (t *Tracker) RecordFailure(failure Failure) time.Duration {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	id := keyID{failure.ChannelID, failure.KeyIndex}
	state := t.state(id)
	state.failures++
	state.lastError, state.lastErrorAt = failure.Message, now
	target := &state.rest
	if failure.Class == ClassModelUnsupported {
		mid := modelID{id, failure.Model}
		if t.models[mid] == nil {
			t.models[mid] = &rest{}
		}
		target = t.models[mid]
	}
	if failure.Class == target.class && target.streak > 0 {
		target.streak++
	} else {
		target.streak = 1
	}
	duration := RestDuration(failure.Class, target.streak, failure.RetryAfter)
	if duration <= 0 {
		return 0
	}
	target.class = failure.Class
	if until := now.Add(duration); until.After(target.until) {
		target.until = until
	}
	return duration
}

// RecordSuccess counts a success and ends the key's rest and the rest of the
// model it just served.
func (t *Tracker) RecordSuccess(channelID, keyIndex int, model string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	id := keyID{channelID, keyIndex}
	state := t.state(id)
	state.successes++
	state.lastSuccessAt = t.now()
	state.rest = rest{}
	delete(t.models, modelID{id, model})
}

// RestUntil reports whether the key rests for model and when the later of its
// key and model rests ends.
func (t *Tracker) RestUntil(channelID, keyIndex int, model string) (time.Time, Class, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	id := keyID{channelID, keyIndex}
	var until time.Time
	var class Class
	if state := t.keys[id]; state != nil && state.rest.until.After(now) {
		until, class = state.rest.until, state.rest.class
	}
	if model != "" {
		if modelRest := t.models[modelID{id, model}]; modelRest != nil && modelRest.until.After(until) && modelRest.until.After(now) {
			until, class = modelRest.until, modelRest.class
		}
	}
	return until, class, !until.IsZero()
}

// RestForQuota rests a key until until because a quota meter the upstream
// reported is used up. A longer rest of another class stays.
func (t *Tracker) RestForQuota(channelID, keyIndex int, until time.Time, message string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	state := t.state(keyID{channelID, keyIndex})
	if state.rest.until.After(until) && state.rest.class != ClassQuota {
		return
	}
	if state.rest.class != ClassQuota {
		state.lastError, state.lastErrorAt = message, t.now()
	}
	state.rest = rest{until: until, class: ClassQuota, streak: 1}
}

// ClearQuotaRest ends a key's rest when it rests for an exhausted quota, once
// the upstream reports quota available again. Rests of other classes stay.
func (t *Tracker) ClearQuotaRest(channelID, keyIndex int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if state := t.keys[keyID{channelID, keyIndex}]; state != nil && state.rest.class == ClassQuota {
		state.rest = rest{}
	}
}

// Clear ends the rests of one key, or of every key of the channel when
// keyIndex is negative. Counters and probe schedules stay.
func (t *Tracker) Clear(channelID, keyIndex int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for id, state := range t.keys {
		if id.channelID == channelID && (keyIndex < 0 || id.keyIndex == keyIndex) {
			state.rest = rest{}
		}
	}
	for id := range t.models {
		if id.channelID == channelID && (keyIndex < 0 || id.keyIndex == keyIndex) {
			delete(t.models, id)
		}
	}
}

// Remap moves a channel's key states to new key indexes after keys were
// deleted. mapping gives each old index its new one; an index mapped below
// zero, or missing, belonged to a deleted key and is dropped.
func (t *Tracker) Remap(channelID int, mapping map[int]int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	keys := map[keyID]*keyState{}
	for id, state := range t.keys {
		if id.channelID != channelID {
			continue
		}
		delete(t.keys, id)
		if newIndex, ok := mapping[id.keyIndex]; ok && newIndex >= 0 {
			keys[keyID{channelID, newIndex}] = state
		}
	}
	maps.Copy(t.keys, keys)
	models := map[modelID]*rest{}
	for id, value := range t.models {
		if id.channelID != channelID {
			continue
		}
		delete(t.models, id)
		if newIndex, ok := mapping[id.keyIndex]; ok && newIndex >= 0 {
			models[modelID{keyID{channelID, newIndex}, id.model}] = value
		}
	}
	maps.Copy(t.models, models)
}

// ModelRest is one model a key currently cannot serve.
type ModelRest struct {
	Model string
	Until time.Time
}

// KeySnapshot is the tracked state of one key.
type KeySnapshot struct {
	RestUntil     time.Time
	RestClass     Class
	LastError     string
	LastErrorAt   time.Time
	LastSuccessAt time.Time
	Successes     int
	Failures      int
	ModelRests    []ModelRest
	NextProbeAt   time.Time
	Probing       bool
	ProbeResult   string
}

// Snapshot returns the tracked state of the channel's keys by key index.
func (t *Tracker) Snapshot(channelID int) map[int]KeySnapshot {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	snapshots := map[int]KeySnapshot{}
	for id, state := range t.keys {
		if id.channelID != channelID {
			continue
		}
		snapshot := KeySnapshot{LastError: state.lastError, LastErrorAt: state.lastErrorAt, LastSuccessAt: state.lastSuccessAt}
		if now.Sub(state.windowStart) <= countWindow {
			snapshot.Successes, snapshot.Failures = state.successes, state.failures
		}
		if state.rest.until.After(now) {
			snapshot.RestUntil, snapshot.RestClass = state.rest.until, state.rest.class
		}
		if state.probe != nil {
			snapshot.NextProbeAt, snapshot.Probing, snapshot.ProbeResult = state.probe.next, state.probe.running, state.probe.result
		}
		snapshots[id.keyIndex] = snapshot
	}
	for id, modelRest := range t.models {
		if id.channelID != channelID || !modelRest.until.After(now) {
			continue
		}
		snapshot := snapshots[id.keyIndex]
		snapshot.ModelRests = append(snapshot.ModelRests, ModelRest{Model: id.model, Until: modelRest.until})
		snapshots[id.keyIndex] = snapshot
	}
	for index, snapshot := range snapshots {
		sort.Slice(snapshot.ModelRests, func(i, j int) bool { return snapshot.ModelRests[i].Model < snapshot.ModelRests[j].Model })
		snapshots[index] = snapshot
	}
	return snapshots
}

// ProbeTarget is a key disabled for a credential failure that the prober
// tests until it works again.
type ProbeTarget struct {
	ChannelID  int
	KeyIndex   int
	DisabledAt time.Time
}

// SyncProbes schedules every target not yet tracked for its first probe
// ProbeInitialBackoff after it was disabled, and forgets probes of keys that
// are no longer disabled.
func (t *Tracker) SyncProbes(targets []ProbeTarget) {
	t.mu.Lock()
	defer t.mu.Unlock()
	wanted := make(map[keyID]ProbeTarget, len(targets))
	for _, target := range targets {
		wanted[keyID{target.ChannelID, target.KeyIndex}] = target
	}
	for id, state := range t.keys {
		if _, ok := wanted[id]; !ok && state.probe != nil && !state.probe.running {
			state.probe = nil
		}
	}
	for id, target := range wanted {
		state := t.state(id)
		if state.probe != nil {
			continue
		}
		next := target.DisabledAt.Add(ProbeInitialBackoff)
		if target.DisabledAt.IsZero() {
			next = t.now().Add(ProbeInitialBackoff)
		}
		state.probe = &probe{next: next, backoff: ProbeInitialBackoff}
	}
}

// ClaimDueProbes marks up to limit due probes as running and returns them.
func (t *Tracker) ClaimDueProbes(limit int) []ProbeTarget {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	var due []ProbeTarget
	for id, state := range t.keys {
		if state.probe == nil || state.probe.running || state.probe.next.After(now) {
			continue
		}
		due = append(due, ProbeTarget{ChannelID: id.channelID, KeyIndex: id.keyIndex})
	}
	sort.Slice(due, func(i, j int) bool {
		if due[i].ChannelID != due[j].ChannelID {
			return due[i].ChannelID < due[j].ChannelID
		}
		return due[i].KeyIndex < due[j].KeyIndex
	})
	if len(due) > limit {
		due = due[:limit]
	}
	for _, target := range due {
		t.keys[keyID{target.ChannelID, target.KeyIndex}].probe.running = true
	}
	return due
}

// BeginProbe marks a key as being probed now, for a manual probe.
func (t *Tracker) BeginProbe(channelID, keyIndex int) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	state := t.state(keyID{channelID, keyIndex})
	if state.probe == nil {
		state.probe = &probe{backoff: ProbeInitialBackoff}
	}
	if state.probe.running {
		return false
	}
	state.probe.running = true
	return true
}

// FinishProbe records a probe outcome. Success forgets the probe and ends the
// key's rests; failure doubles the backoff up to ProbeMaxBackoff.
func (t *Tracker) FinishProbe(channelID, keyIndex int, ok bool, message string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	id := keyID{channelID, keyIndex}
	state := t.state(id)
	if ok {
		state.probe = nil
		state.rest = rest{}
		state.lastSuccessAt = t.now()
		for mid := range t.models {
			if mid.keyID == id {
				delete(t.models, mid)
			}
		}
		return
	}
	if state.probe == nil {
		state.probe = &probe{backoff: ProbeInitialBackoff / 2}
	}
	state.probe.running = false
	state.probe.result = message
	state.probe.backoff = min(state.probe.backoff*2, ProbeMaxBackoff)
	state.probe.next = t.now().Add(state.probe.backoff)
	state.lastError, state.lastErrorAt = message, t.now()
}
