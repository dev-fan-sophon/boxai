package operation_setting

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/setting/config"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSeedMonitorSettingFromEnvSeedsDefaults(t *testing.T) {
	orig := monitorSetting
	t.Cleanup(func() { monitorSetting = orig })
	monitorSetting = MonitorSetting{AutoTestChannelMinutes: 10, ChannelTestMode: ChannelTestModeAutoBanOnly}
	t.Setenv("CHANNEL_TEST_FREQUENCY", "5")
	t.Setenv("CHANNEL_TEST_ENABLED", "false")

	SeedMonitorSettingFromEnv()

	setting := GetMonitorSetting()
	assert.False(t, setting.AutoTestChannelEnabled, "CHANNEL_TEST_ENABLED overrides the frequency's implied enable")
	assert.Equal(t, float64(5), setting.AutoTestChannelMinutes)
	assert.Equal(t, ChannelTestModeScheduledAll, setting.ChannelTestMode)
}

func TestSavedMonitorSettingWinsOverEnvAfterStartup(t *testing.T) {
	orig := monitorSetting
	t.Cleanup(func() { monitorSetting = orig })
	monitorSetting = MonitorSetting{}
	t.Setenv("CHANNEL_TEST_FREQUENCY", "5")
	t.Setenv("CHANNEL_TEST_ENABLED", "true")
	SeedMonitorSettingFromEnv()

	// Options saved in the admin UI load through the config manager.
	require.NoError(t, config.GlobalConfig.UpdateRegistered("monitor_setting", map[string]string{
		"auto_test_channel_enabled": "false",
		"auto_test_channel_minutes": "30",
		"channel_test_mode":         ChannelTestModePassiveRecovery,
	}))

	setting := GetMonitorSetting()
	assert.False(t, setting.AutoTestChannelEnabled)
	assert.Equal(t, float64(30), setting.AutoTestChannelMinutes)
	assert.Equal(t, ChannelTestModePassiveRecovery, setting.ChannelTestMode)
}

func TestGetMonitorSettingPreservesSupportedChannelTestModes(t *testing.T) {
	tests := []struct {
		name string
		mode string
		want string
	}{
		{name: "all channels", mode: ChannelTestModeScheduledAll, want: ChannelTestModeScheduledAll},
		{name: "auto-disable enabled", mode: ChannelTestModeAutoBanOnly, want: ChannelTestModeAutoBanOnly},
		{name: "passive recovery", mode: ChannelTestModePassiveRecovery, want: ChannelTestModePassiveRecovery},
		{name: "unknown falls back safely", mode: "unknown", want: ChannelTestModeScheduledAll},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			orig := monitorSetting
			t.Cleanup(func() { monitorSetting = orig })
			monitorSetting = MonitorSetting{ChannelTestMode: tt.mode}

			setting := GetMonitorSetting()

			require.NotNil(t, setting)
			assert.Equal(t, tt.want, setting.ChannelTestMode)
		})
	}
}
