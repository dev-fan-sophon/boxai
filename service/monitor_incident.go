package service

import (
	"fmt"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
)

// Incident kinds.
const (
	IncidentModelAvailability = "model_availability"
	IncidentChannelDown       = "channel_down"
	IncidentChannelDisabled   = "channel_disabled"
	IncidentKeyDisabled       = "key_disabled"
)

const (
	monitorIncidentWindow  = 5 * time.Minute
	monitorAlertDedupe     = 30 * time.Minute
	incidentSeverityMinor  = "degraded"
	incidentSeverityMajor  = "down"
	defaultIncidentMinimum = 5
)

// incidentCandidate is an incident the current health data calls for.
type incidentCandidate struct {
	Kind      string
	ModelName string
	ChannelId int
	KeyIndex  int
	Severity  string
	Value     float64
	Detail    string
}

func (c incidentCandidate) scopeKey() string {
	switch c.Kind {
	case IncidentModelAvailability:
		return "model:" + c.ModelName
	case IncidentKeyDisabled:
		return "key:" + strconv.Itoa(c.ChannelId) + ":" + strconv.Itoa(c.KeyIndex)
	}
	return c.Kind + ":" + strconv.Itoa(c.ChannelId)
}

// computeIncidentCandidates decides which incidents should be open given the
// last five minutes of health per model and per channel and the key states.
func computeIncidentCandidates(modelRows, channelRows []model.RelayHealthGroup, keyHealth map[int][]KeyHealth, setting operation_setting.SLOSetting) map[string]incidentCandidate {
	minimum := setting.IncidentMinRequests
	if minimum <= 0 {
		minimum = defaultIncidentMinimum
	}
	candidates := map[string]incidentCandidate{}
	add := func(candidate incidentCandidate) { candidates[candidate.scopeKey()] = candidate }
	for _, row := range modelRows {
		eligible := row.Requests - row.Excluded
		if eligible < minimum {
			continue
		}
		availability := *Availability(row.Requests, row.Successes, row.Excluded)
		targets := operation_setting.GetSLOTargets(row.ModelName)
		if availability >= targets.AvailabilityTarget {
			continue
		}
		severity := incidentSeverityMinor
		if availability < targets.DegradedThreshold {
			severity = incidentSeverityMajor
		}
		add(incidentCandidate{Kind: IncidentModelAvailability, ModelName: row.ModelName, Severity: severity, Value: availability,
			Detail: fmt.Sprintf("availability %.2f%% over 5 minutes (target %.2f%%, %d/%d requests)", availability, targets.AvailabilityTarget, row.Successes, eligible)})
	}
	for _, row := range channelRows {
		eligible := row.Attempts - row.ErrClient - row.ErrCancelled
		if row.ChannelId <= 0 || eligible < minimum || row.AttemptSuccesses > 0 {
			continue
		}
		add(incidentCandidate{Kind: IncidentChannelDown, ChannelId: row.ChannelId, Severity: incidentSeverityMajor,
			Detail: fmt.Sprintf("all %d attempts failed over 5 minutes", eligible)})
	}
	for channelId, keys := range keyHealth {
		autoDisabled := 0
		for _, key := range keys {
			if key.Status == KeyHealthAutoDisabled {
				autoDisabled++
			}
		}
		if autoDisabled == 0 {
			continue
		}
		if autoDisabled == len(keys) {
			add(incidentCandidate{Kind: IncidentChannelDisabled, ChannelId: channelId, Severity: incidentSeverityMajor, Detail: "all keys automatically disabled"})
			continue
		}
		for _, key := range keys {
			if key.Status == KeyHealthAutoDisabled {
				add(incidentCandidate{Kind: IncidentKeyDisabled, ChannelId: channelId, KeyIndex: key.Index, Severity: incidentSeverityMinor, Detail: common.LocalLogPreview(key.Reason)})
			}
		}
	}
	return candidates
}

// EvaluateMonitorIncidents opens and closes incidents from the last five
// minutes of health data and the current key states.
func EvaluateMonitorIncidents(now time.Time) error {
	filter := model.RelayHealthFilter{From: now.Add(-monitorIncidentWindow).Unix(), To: now.Unix() + 1}
	modelRows, err := model.AggregateRelayHealth(filter, []string{"model_name"}, 0)
	if err != nil {
		return err
	}
	channelRows, err := model.AggregateRelayHealth(filter, []string{"channel_id"}, 0)
	if err != nil {
		return err
	}
	channels, err := model.GetMonitorChannels(nil)
	if err != nil {
		return err
	}
	keyHealth := make(map[int][]KeyHealth, len(channels))
	for _, channel := range channels {
		if channel.Status == common.ChannelStatusManuallyDisabled {
			continue
		}
		keyHealth[channel.Id] = KeyHealthSnapshot(channel.Id)
	}
	_, err = reconcileMonitorIncidents(now, computeIncidentCandidates(modelRows, channelRows, keyHealth, operation_setting.GetSLOSetting()))
	return err
}

// MonitorIncidentChange is an incident opened, updated or closed.
type MonitorIncidentChange struct {
	Event    string                `json:"event"` // opened, updated, closed
	Incident model.MonitorIncident `json:"incident"`
}

// reconcileMonitorIncidents makes the stored open incidents match the
// candidates and alerts on every open and close.
func reconcileMonitorIncidents(now time.Time, candidates map[string]incidentCandidate) ([]MonitorIncidentChange, error) {
	open, err := model.GetOpenMonitorIncidents()
	if err != nil {
		return nil, err
	}
	var changes []MonitorIncidentChange
	existing := map[string]bool{}
	for _, incident := range open {
		existing[incident.ScopeKey] = true
		candidate, stillOpen := candidates[incident.ScopeKey]
		if !stillOpen {
			incident.Status, incident.ClosedAt = model.MonitorIncidentClosed, now.Unix()
			if err := model.DB.Model(&model.MonitorIncident{}).Where("id = ?", incident.Id).
				Updates(map[string]any{"status": incident.Status, "closed_at": incident.ClosedAt}).Error; err != nil {
				return changes, err
			}
			changes = append(changes, MonitorIncidentChange{Event: "closed", Incident: incident})
			continue
		}
		if candidate.Severity == incident.Severity && candidate.Value == incident.LastValue {
			continue
		}
		severityChanged := candidate.Severity != incident.Severity
		incident.Severity, incident.LastValue, incident.Detail = candidate.Severity, candidate.Value, candidate.Detail
		if err := model.DB.Model(&model.MonitorIncident{}).Where("id = ?", incident.Id).
			Updates(map[string]any{"severity": incident.Severity, "last_value": incident.LastValue, "detail": incident.Detail}).Error; err != nil {
			return changes, err
		}
		if severityChanged {
			changes = append(changes, MonitorIncidentChange{Event: "updated", Incident: incident})
		}
	}
	scopes := make([]string, 0, len(candidates))
	for scope := range candidates {
		scopes = append(scopes, scope)
	}
	sort.Strings(scopes)
	for _, scope := range scopes {
		if existing[scope] {
			continue
		}
		candidate := candidates[scope]
		incident := model.MonitorIncident{
			ScopeKey: scope, Kind: candidate.Kind, ModelName: candidate.ModelName, ChannelId: candidate.ChannelId, KeyIndex: candidate.KeyIndex,
			Severity: candidate.Severity, Status: model.MonitorIncidentOpen, OpenedAt: now.Unix(), LastValue: candidate.Value, Detail: candidate.Detail,
		}
		if err := model.DB.Create(&incident).Error; err != nil {
			return changes, err
		}
		changes = append(changes, MonitorIncidentChange{Event: "opened", Incident: incident})
	}
	for _, change := range changes {
		if change.Event != "updated" {
			alertMonitorIncident(change, now)
		}
	}
	return changes, nil
}

var (
	monitorAlertMu   sync.Mutex
	monitorAlertSent = map[string]time.Time{}
	// monitorAlertNotify delivers incident alerts; tests replace it.
	monitorAlertNotify = NotifyRootUser
)

// alertMonitorIncident emails the root user, at most once per incident scope
// and event every 30 minutes, when monitor alerts are enabled.
func alertMonitorIncident(change MonitorIncidentChange, now time.Time) bool {
	if !operation_setting.GetSLOSetting().AlertEmailEnabled {
		return false
	}
	key := change.Incident.ScopeKey + ":" + change.Event
	monitorAlertMu.Lock()
	if last, ok := monitorAlertSent[key]; ok && now.Sub(last) < monitorAlertDedupe {
		monitorAlertMu.Unlock()
		return false
	}
	monitorAlertSent[key] = now
	for scope, sent := range monitorAlertSent {
		if now.Sub(sent) >= monitorAlertDedupe {
			delete(monitorAlertSent, scope)
		}
	}
	monitorAlertMu.Unlock()
	incident := change.Incident
	subject := fmt.Sprintf("[BoxAI monitor] incident %s: %s", change.Event, incident.ScopeKey)
	content := fmt.Sprintf("Incident %s (%s, severity %s).<br/>%s", change.Event, incident.Kind, incident.Severity, incident.Detail)
	if change.Event == "opened" {
		model.DB.Model(&model.MonitorIncident{}).Where("id = ?", incident.Id).Update("notified_at", now.Unix())
	}
	gopool.Go(func() { monitorAlertNotify(dto.NotifyTypeChannelUpdate, subject, content) })
	return true
}

// MonitorLiveState is the state the monitor stream compares between ticks.
type MonitorLiveState struct {
	Ts        int64                   `json:"ts"`
	Models    map[string]string       `json:"models"`
	Incidents []model.MonitorIncident `json:"incidents"`
}

func GetMonitorLiveState(now time.Time) (*MonitorLiveState, error) {
	filter := model.RelayHealthFilter{From: now.Add(-monitorIncidentWindow).Unix(), To: now.Unix() + 1}
	rows, err := model.AggregateRelayHealth(filter, []string{"model_name"}, 0)
	if err != nil {
		return nil, err
	}
	state := &MonitorLiveState{Ts: now.Unix(), Models: make(map[string]string, len(rows))}
	for _, row := range rows {
		state.Models[row.ModelName] = SummarizeHealth(row.RelayHealthCounters, operation_setting.GetSLOTargets(row.ModelName)).Status
	}
	state.Incidents, err = model.GetOpenMonitorIncidents()
	return state, err
}

// MonitorStreamEvent is one change pushed by the monitor stream.
type MonitorStreamEvent struct {
	Type      string                 `json:"type"` // incident_open, incident_close, status
	ModelName string                 `json:"model_name,omitempty"`
	From      string                 `json:"from,omitempty"`
	To        string                 `json:"to,omitempty"`
	Incident  *model.MonitorIncident `json:"incident,omitempty"`
}

// DiffMonitorLiveState lists incident opens/closes and model status changes.
func DiffMonitorLiveState(prev, next *MonitorLiveState) []MonitorStreamEvent {
	var events []MonitorStreamEvent
	prevIncidents := map[int64]bool{}
	for _, incident := range prev.Incidents {
		prevIncidents[incident.Id] = true
	}
	nextIncidents := map[int64]bool{}
	for i := range next.Incidents {
		nextIncidents[next.Incidents[i].Id] = true
		if !prevIncidents[next.Incidents[i].Id] {
			events = append(events, MonitorStreamEvent{Type: "incident_open", Incident: &next.Incidents[i]})
		}
	}
	for i := range prev.Incidents {
		if !nextIncidents[prev.Incidents[i].Id] {
			events = append(events, MonitorStreamEvent{Type: "incident_close", Incident: &prev.Incidents[i]})
		}
	}
	names := make([]string, 0, len(next.Models)+len(prev.Models))
	for name := range next.Models {
		names = append(names, name)
	}
	for name := range prev.Models {
		if _, ok := next.Models[name]; !ok {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		from, to := prev.Models[name], next.Models[name]
		if from == "" {
			from = MonitorStatusNoTraffic
		}
		if to == "" {
			to = MonitorStatusNoTraffic
		}
		if from != to {
			events = append(events, MonitorStreamEvent{Type: "status", ModelName: name, From: from, To: to})
		}
	}
	return events
}
