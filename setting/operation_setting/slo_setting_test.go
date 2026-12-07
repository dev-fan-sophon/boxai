package operation_setting

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestValidateSLOSetting(t *testing.T) {
	base := func() SLOSetting {
		return SLOSetting{AvailabilityTarget: 99.5, DegradedThreshold: 95, TTFTP95TargetMs: 8000, IncidentMinRequests: 5, ModelOverrides: map[string]SLOModelOverride{}}
	}
	cases := []struct {
		name   string
		edit   func(*SLOSetting)
		wantOK bool
	}{
		{"defaults", func(*SLOSetting) {}, true},
		{"override inherits with zero fields", func(s *SLOSetting) { s.ModelOverrides["video"] = SLOModelOverride{TTFTP95TargetMs: 60000} }, true},
		{"global availability above 100", func(s *SLOSetting) { s.AvailabilityTarget = 100.5 }, false},
		{"global availability zero", func(s *SLOSetting) { s.AvailabilityTarget = 0 }, false},
		{"degraded above availability", func(s *SLOSetting) { s.DegradedThreshold = 99.9 }, false},
		{"zero incident minimum", func(s *SLOSetting) { s.IncidentMinRequests = 0 }, false},
		{"negative override ttft", func(s *SLOSetting) { s.ModelOverrides["m"] = SLOModelOverride{TTFTP95TargetMs: -1} }, false},
		{"override lowers availability below inherited degraded", func(s *SLOSetting) { s.ModelOverrides["m"] = SLOModelOverride{AvailabilityTarget: 90} }, false},
		{"override lowers both", func(s *SLOSetting) { s.ModelOverrides["m"] = SLOModelOverride{AvailabilityTarget: 90, DegradedThreshold: 80} }, true},
		{"blank override name", func(s *SLOSetting) { s.ModelOverrides[" "] = SLOModelOverride{TTFTP95TargetMs: 1000} }, false},
	}
	for _, tc := range cases {
		setting := base()
		tc.edit(&setting)
		err := ValidateSLOSetting(setting)
		assert.Equal(t, tc.wantOK, err == nil, "%s: %v", tc.name, err)
	}
}
