package operation_setting

import (
	"errors"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/setting/config"
)

const DefaultBusinessTimezone = "Asia/Ho_Chi_Minh"

type GeneralSetting struct {
	DocsLink            string `json:"docs_link"`
	PingIntervalEnabled bool   `json:"ping_interval_enabled"`
	PingIntervalSeconds int    `json:"ping_interval_seconds"`
	// 业务日期边界使用的 IANA 时区；数据库时间仍统一存储为 UTC/Unix 时间戳。
	BusinessTimezone string `json:"business_timezone"`
}

// 默认配置
var generalSetting = GeneralSetting{
	DocsLink:            "https://you-box.com",
	PingIntervalEnabled: false,
	PingIntervalSeconds: 60,
	BusinessTimezone:    DefaultBusinessTimezone,
}

func init() {
	// 注册到全局配置管理器
	config.GlobalConfig.Register("general_setting", &generalSetting)
}

func GetGeneralSetting() *GeneralSetting {
	return &generalSetting
}

func ValidateBusinessTimezone(value string) (string, error) {
	timezone := strings.TrimSpace(value)
	if timezone == "" || timezone == "Local" {
		return "", errors.New("business timezone must be an explicit IANA timezone")
	}
	if _, err := time.LoadLocation(timezone); err != nil {
		return "", err
	}
	return timezone, nil
}

func GetBusinessTimezone() string {
	timezone, err := ValidateBusinessTimezone(generalSetting.BusinessTimezone)
	if err != nil {
		return DefaultBusinessTimezone
	}
	return timezone
}

func GetBusinessLocation() *time.Location {
	location, err := time.LoadLocation(GetBusinessTimezone())
	if err != nil {
		return time.FixedZone("ICT", 7*60*60)
	}
	return location
}
