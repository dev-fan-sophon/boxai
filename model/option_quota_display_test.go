package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMigrateQuotaDisplayTypeFromRetiredOption(t *testing.T) {
	tests := []struct {
		name    string
		options []Option
		want    string // empty: no quota_display_type row
	}{
		{name: "currency display becomes USD", options: []Option{{Key: "DisplayInCurrencyEnabled", Value: "true"}}, want: "USD"},
		{name: "token display becomes TOKENS", options: []Option{{Key: "DisplayInCurrencyEnabled", Value: "false"}}, want: "TOKENS"},
		{name: "saved display type wins", options: []Option{{Key: "DisplayInCurrencyEnabled", Value: "false"}, {Key: "general_setting.quota_display_type", Value: "VND"}}, want: "VND"},
		{name: "nothing to migrate", options: nil, want: ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			keys := []string{"DisplayInCurrencyEnabled", "general_setting.quota_display_type"}
			require.NoError(t, DB.AutoMigrate(&Option{}))
			cleanup := func() { require.NoError(t, DB.Where(commonKeyCol+" IN ?", keys).Delete(&Option{}).Error) }
			cleanup()
			t.Cleanup(cleanup)
			for _, option := range tt.options {
				require.NoError(t, DB.Create(&option).Error)
			}

			require.NoError(t, migrateQuotaDisplayType())
			require.NoError(t, migrateQuotaDisplayType())

			var rows []Option
			require.NoError(t, DB.Where(commonKeyCol+" = ?", "general_setting.quota_display_type").Find(&rows).Error)
			if tt.want == "" {
				assert.Empty(t, rows)
				return
			}
			require.Len(t, rows, 1)
			assert.Equal(t, tt.want, rows[0].Value)
			var legacy int64
			require.NoError(t, DB.Model(&Option{}).Where(commonKeyCol+" = ?", "DisplayInCurrencyEnabled").Count(&legacy).Error)
			assert.Equal(t, int64(1), legacy, "the retired row is kept")
		})
	}
}

func TestRetiredOptionsAreRejected(t *testing.T) {
	for _, key := range []string{"DisplayInCurrencyEnabled", "Notice", "console_setting.announcements", "perf_metrics_setting.enabled"} {
		assert.Error(t, validateOptionValue(key, "x"), key)
	}
	assert.NoError(t, validateOptionValue("general_setting.quota_display_type", "USD"))
}
