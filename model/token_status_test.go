package model

import (
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupTokenStatusTestDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Token{}))

	oldDB := DB
	DB = db
	t.Cleanup(func() {
		DB = oldDB
		sqlDB, _ := db.DB()
		_ = sqlDB.Close()
	})
}

func TestUserTokenStatusFiltering(t *testing.T) {
	setupTokenStatusTestDB(t)

	seed := []*Token{
		{UserId: 1, Key: "key-alpha-1", Name: "alpha-enabled", Status: 1},
		{UserId: 1, Key: "key-alpha-2", Name: "alpha-disabled", Status: 2},
		{UserId: 1, Key: "key-beta-1", Name: "beta-exhausted", Status: 4},
		{UserId: 2, Key: "key-other-1", Name: "alpha-other-user", Status: 1},
	}
	for _, tok := range seed {
		require.NoError(t, DB.Create(tok).Error)
	}

	allCount, err := CountUserTokensByStatus(1, 0)
	require.NoError(t, err)
	assert.Equal(t, int64(3), allCount)

	enabledCount, err := CountUserTokensByStatus(1, 1)
	require.NoError(t, err)
	assert.Equal(t, int64(1), enabledCount)

	enabledTokens, err := GetAllUserTokensByStatus(1, 0, 10, 1)
	require.NoError(t, err)
	require.Len(t, enabledTokens, 1)
	assert.Equal(t, "alpha-enabled", enabledTokens[0].Name)

	disabledTokens, err := GetAllUserTokensByStatus(1, 0, 10, 2)
	require.NoError(t, err)
	require.Len(t, disabledTokens, 1)
	assert.Equal(t, "alpha-disabled", disabledTokens[0].Name)

	searchedEnabled, searchTotal, err := SearchUserTokensByStatus(1, "%alpha%", "", 1, 0, 10)
	require.NoError(t, err)
	assert.Equal(t, int64(1), searchTotal)
	require.Len(t, searchedEnabled, 1)
	assert.Equal(t, "alpha-enabled", searchedEnabled[0].Name)

	searchedDisabled, disabledTotal, err := SearchUserTokensByStatus(1, "%alpha%", "", 2, 0, 10)
	require.NoError(t, err)
	assert.Equal(t, int64(1), disabledTotal)
	require.Len(t, searchedDisabled, 1)
	assert.Equal(t, "alpha-disabled", searchedDisabled[0].Name)
}
