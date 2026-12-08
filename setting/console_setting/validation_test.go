package console_setting

import (
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestValidateConsoleSettingsUsesUTF16CharacterLimits(t *testing.T) {
	tests := []struct {
		name        string
		settingType string
		atLimit     string
		overLimit   string
		errorText   string
	}{
		{
			name:        "API route",
			settingType: "ApiInfo",
			atLimit:     fmt.Sprintf(`[{"url":"https://example.com","route":%q,"description":"ok","color":"blue"}]`, strings.Repeat("😀", 50)),
			overLimit:   fmt.Sprintf(`[{"url":"https://example.com","route":%q,"description":"ok","color":"blue"}]`, strings.Repeat("😀", 51)),
			errorText:   "线路描述长度不能超过100字符",
		},
		{
			name:        "FAQ question",
			settingType: "FAQ",
			atLimit:     fmt.Sprintf(`[{"question":%q,"answer":"ok"}]`, strings.Repeat("😀", 100)),
			overLimit:   fmt.Sprintf(`[{"question":%q,"answer":"ok"}]`, strings.Repeat("😀", 101)),
			errorText:   "问题长度不能超过200字符",
		},
		{
			name:        "uptime category",
			settingType: "UptimeKumaGroups",
			atLimit:     fmt.Sprintf(`[{"categoryName":%q,"url":"https://example.com","slug":"status"}]`, strings.Repeat("😀", 25)),
			overLimit:   fmt.Sprintf(`[{"categoryName":%q,"url":"https://example.com","slug":"status"}]`, strings.Repeat("😀", 26)),
			errorText:   "分类名称长度不能超过50字符",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			require.NoError(t, ValidateConsoleSettings(test.atLimit, test.settingType))
			require.ErrorContains(t, ValidateConsoleSettings(test.overLimit, test.settingType), test.errorText)
		})
	}
}
