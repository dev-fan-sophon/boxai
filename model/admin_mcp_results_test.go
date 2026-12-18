package model

import (
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestAdminMCPResultCancellationAndExpiry(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sql, err := db.DB()
	require.NoError(t, err)
	defer sql.Close()
	require.NoError(t, db.AutoMigrate(&AdminMCPResult{}, &AdminMCPGrant{}))
	previous := DB
	DB = db
	defer func() { DB = previous }()
	grant := &AdminMCPGrant{UserID: 42, TokenHash: "test"}
	require.NoError(t, db.Create(grant).Error)
	job := &AdminMCPResult{UserID: grant.UserID, GrantID: grant.ID, Kind: "job", State: "running", Operation: "Report"}
	args := []byte(`{"query":{"email":"private@example.com"}}`)
	require.NoError(t, job.SaveTemporary(args, nil))
	changed, err := job.Finish("cancelled", nil)
	require.NoError(t, err)
	require.True(t, changed)
	changed, err = job.Finish("completed", []byte(`{"late":true}`))
	require.NoError(t, err)
	assert.False(t, changed)
	saved, err := GetAdminMCPResult(job.ID, grant.UserID, grant.ID, false)
	require.NoError(t, err)
	assert.Equal(t, "cancelled", saved.State)
	assert.Empty(t, saved.Payload)
	assert.NotContains(t, string(saved.Args), "private@example.com")
	got, err := saved.Open(true)
	require.NoError(t, err)
	assert.Equal(t, args, got)
	_, err = GetAdminMCPResult(job.ID, grant.UserID, grant.ID, true)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	require.NoError(t, db.Model(job).Update("expires_at", time.Now().Unix()).Error)
	_, err = GetAdminMCPResult(job.ID, grant.UserID, grant.ID, false)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
}
