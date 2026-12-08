package model

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The check-in reward is bounded by MaxWalletQuota on every database; the
// MySQL/PostgreSQL branch once credited past the ceiling.
func TestCheckinRewardRespectsWalletCeilingOnEveryDatabase(t *testing.T) {
	require.NoError(t, DB.AutoMigrate(&Checkin{}))
	setting := operation_setting.GetCheckinSetting()
	savedSetting, savedType := *setting, common.MainDatabaseType()
	*setting = operation_setting.CheckinSetting{Enabled: true, MinQuota: 100, MaxQuota: 100}
	t.Cleanup(func() {
		*setting = savedSetting
		common.SetMainDatabaseType(savedType)
		DB.Exec("DELETE FROM checkins")
	})

	for i, databaseType := range []common.DatabaseType{common.DatabaseTypeSQLite, common.DatabaseTypeMySQL, common.DatabaseTypePostgreSQL} {
		t.Run(string(databaseType), func(t *testing.T) {
			truncateTables(t)
			common.SetMainDatabaseType(databaseType)
			userID := 8800 + i
			require.NoError(t, DB.Create(&User{Id: userID, Username: "checkin", AffCode: string(databaseType), Quota: common.MaxWalletQuota - 50}).Error)

			_, err := UserCheckin(userID)
			require.Error(t, err)

			var user User
			require.NoError(t, DB.First(&user, userID).Error)
			assert.Equal(t, common.MaxWalletQuota-50, user.Quota)
			checkedIn, err := HasCheckedInToday(userID)
			require.NoError(t, err)
			assert.False(t, checkedIn, "a rejected reward must not record the check-in")
		})
	}
}
