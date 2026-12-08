package operation_setting

import (
	"os"
	"strconv"

	"github.com/dev-fan-sophon/boxai/setting/config"
)

type MonitorSetting struct {
	AutoTestChannelEnabled bool    `json:"auto_test_channel_enabled"`
	AutoTestChannelMinutes float64 `json:"auto_test_channel_minutes"`
	ChannelTestMode        string  `json:"channel_test_mode"`
}

const (
	ChannelTestModeScheduledAll    = "scheduled_all"
	ChannelTestModeAutoBanOnly     = "auto_ban_only"
	ChannelTestModePassiveRecovery = "passive_recovery"
)

// 默认配置
var monitorSetting = MonitorSetting{
	AutoTestChannelEnabled: false,
	AutoTestChannelMinutes: 10,
	ChannelTestMode:        ChannelTestModeScheduledAll,
}

func init() {
	// 注册到全局配置管理器
	config.GlobalConfig.Register("monitor_setting", &monitorSetting)
}

// SeedMonitorSettingFromEnv applies CHANNEL_TEST_FREQUENCY and
// CHANNEL_TEST_ENABLED to the defaults once at startup, before saved options
// load; a setting saved in the admin UI wins afterwards.
func SeedMonitorSettingFromEnv() {
	if frequency, err := strconv.Atoi(os.Getenv("CHANNEL_TEST_FREQUENCY")); err == nil && frequency > 0 {
		monitorSetting.AutoTestChannelEnabled = true
		monitorSetting.AutoTestChannelMinutes = float64(frequency)
		monitorSetting.ChannelTestMode = ChannelTestModeScheduledAll
	}
	if enabled, ok := os.LookupEnv("CHANNEL_TEST_ENABLED"); ok {
		if parsed, err := strconv.ParseBool(enabled); err == nil {
			monitorSetting.AutoTestChannelEnabled = parsed
		}
	}
}

func GetMonitorSetting() *MonitorSetting {
	switch monitorSetting.ChannelTestMode {
	case ChannelTestModeAutoBanOnly, ChannelTestModePassiveRecovery:
	default:
		monitorSetting.ChannelTestMode = ChannelTestModeScheduledAll
	}
	return &monitorSetting
}
