package operation_setting

import "github.com/dev-fan-sophon/boxai/setting/config"

// SLOModelOverride replaces the global targets for one model. Zero fields
// inherit the global value.
type SLOModelOverride struct {
	AvailabilityTarget float64 `json:"availability_target,omitempty"`
	TTFTP95TargetMs    int64   `json:"ttft_p95_target_ms,omitempty"`
	DegradedThreshold  float64 `json:"degraded_threshold,omitempty"`
}

// SLOSetting configures availability monitoring. Percentages are 0-100.
type SLOSetting struct {
	AvailabilityTarget float64                     `json:"availability_target"`
	TTFTP95TargetMs    int64                       `json:"ttft_p95_target_ms"`
	DegradedThreshold  float64                     `json:"degraded_threshold"`
	ModelOverrides     map[string]SLOModelOverride `json:"model_overrides"`
	// IncidentMinRequests is the minimum number of eligible requests in the
	// 5-minute window before a model incident can open.
	IncidentMinRequests int64 `json:"incident_min_requests"`
	AlertEmailEnabled   bool  `json:"alert_email_enabled"`
}

var sloSetting = SLOSetting{
	AvailabilityTarget:  99.5,
	TTFTP95TargetMs:     8000,
	DegradedThreshold:   95,
	ModelOverrides:      map[string]SLOModelOverride{},
	IncidentMinRequests: 5,
}

func init() {
	config.GlobalConfig.Register("slo_setting", &sloSetting)
}

// SLOTargets are the effective targets for one model.
type SLOTargets struct {
	AvailabilityTarget float64 `json:"availability_target"`
	TTFTP95TargetMs    int64   `json:"ttft_p95_target_ms"`
	DegradedThreshold  float64 `json:"degraded_threshold"`
}

func GetSLOSetting() SLOSetting {
	return sloSetting
}

// GetSLOTargets returns the targets for a model, applying its override and
// falling back to the defaults when a configured value is out of range.
func GetSLOTargets(modelName string) SLOTargets {
	targets := SLOTargets{
		AvailabilityTarget: sloSetting.AvailabilityTarget,
		TTFTP95TargetMs:    sloSetting.TTFTP95TargetMs,
		DegradedThreshold:  sloSetting.DegradedThreshold,
	}
	if override, ok := sloSetting.ModelOverrides[modelName]; ok {
		if override.AvailabilityTarget > 0 {
			targets.AvailabilityTarget = override.AvailabilityTarget
		}
		if override.TTFTP95TargetMs > 0 {
			targets.TTFTP95TargetMs = override.TTFTP95TargetMs
		}
		if override.DegradedThreshold > 0 {
			targets.DegradedThreshold = override.DegradedThreshold
		}
	}
	if targets.AvailabilityTarget <= 0 || targets.AvailabilityTarget > 100 {
		targets.AvailabilityTarget = 99.5
	}
	if targets.TTFTP95TargetMs <= 0 {
		targets.TTFTP95TargetMs = 8000
	}
	if targets.DegradedThreshold <= 0 || targets.DegradedThreshold > targets.AvailabilityTarget {
		targets.DegradedThreshold = min(95, targets.AvailabilityTarget)
	}
	return targets
}
