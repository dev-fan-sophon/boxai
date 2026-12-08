package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func resetSystemNotices(t *testing.T) {
	t.Helper()
	require.NoError(t, DB.AutoMigrate(&SystemNotice{}, &Option{}))
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&SystemNotice{}).Error)
	require.NoError(t, DB.Where(commonKeyCol+" IN ?", []string{"Notice", "console_setting.announcements", systemNoticesMigratedKey}).Delete(&Option{}).Error)
}

func TestPublishingNoticeKeepsEarlierNotices(t *testing.T) {
	resetSystemNotices(t)
	t.Cleanup(func() { resetSystemNotices(t) })
	first, err := CreateSystemNotice("  maintenance tonight  ")
	require.NoError(t, err)
	second, err := CreateSystemNotice("new models available")
	require.NoError(t, err)

	notices, err := ListSystemNotices(SystemNoticeListLimit)
	require.NoError(t, err)
	require.Len(t, notices, 2)
	assert.Equal(t, second.Id, notices[0].Id)
	assert.Equal(t, "maintenance tonight", notices[1].Content)

	require.NoError(t, DeleteSystemNotice(second.Id))
	notices, err = ListSystemNotices(SystemNoticeListLimit)
	require.NoError(t, err)
	require.Len(t, notices, 1)
	assert.Equal(t, first.Id, notices[0].Id)

	require.NoError(t, DeleteSystemNotice(first.Id))
	assert.Error(t, DeleteSystemNotice(first.Id))

	_, err = CreateSystemNotice("   ")
	assert.Error(t, err)
}

func TestMigrateLegacyAnnouncementsCopiesOnceAndKeepsRows(t *testing.T) {
	resetSystemNotices(t)
	t.Cleanup(func() { resetSystemNotices(t) })
	require.NoError(t, DB.Create(&Option{Key: "Notice", Value: "legacy notice"}).Error)
	require.NoError(t, DB.Create(&Option{Key: "console_setting.announcements", Value: `[{"content":"newer","extra":"details","publishDate":"2026-03-01T00:00:00Z"},{"content":"older","publishDate":"2026-01-01T00:00:00Z"}]`}).Error)

	require.NoError(t, migrateLegacyAnnouncements())
	notices, err := ListSystemNotices(SystemNoticeListLimit)
	require.NoError(t, err)
	require.Len(t, notices, 3)
	assert.Equal(t, "legacy notice", notices[0].Content, "the option carries no date, so it is stamped now")
	assert.Equal(t, "newer\n\ndetails", notices[1].Content)
	assert.Equal(t, int64(1772323200), notices[1].CreatedAt)
	assert.Equal(t, "older", notices[2].Content)

	// A deleted notice must not come back on the next start.
	require.NoError(t, DeleteSystemNotice(notices[2].Id))
	require.NoError(t, migrateLegacyAnnouncements())
	notices, err = ListSystemNotices(SystemNoticeListLimit)
	require.NoError(t, err)
	assert.Len(t, notices, 2)

	var legacy int64
	require.NoError(t, DB.Model(&Option{}).Where(commonKeyCol+" IN ?", []string{"Notice", "console_setting.announcements"}).Count(&legacy).Error)
	assert.Equal(t, int64(2), legacy, "legacy rows are kept")
}
