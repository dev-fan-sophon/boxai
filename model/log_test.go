package model

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDeleteOldLogBatchRespectsLimit(t *testing.T) {
	truncateTables(t)

	seed := []Log{
		{UserId: 1, Type: LogTypeConsume, CreatedAt: 100, Content: "old-1"},
		{UserId: 1, Type: LogTypeConsume, CreatedAt: 101, Content: "old-2"},
		{UserId: 1, Type: LogTypeConsume, CreatedAt: 102, Content: "old-3"},
		{UserId: 1, Type: LogTypeConsume, CreatedAt: 103, Content: "old-4"},
		{UserId: 1, Type: LogTypeConsume, CreatedAt: 104, Content: "old-5"},
		{UserId: 1, Type: LogTypeConsume, CreatedAt: 2000, Content: "new-1"},
		{UserId: 1, Type: LogTypeConsume, CreatedAt: 2001, Content: "new-2"},
	}
	require.NoError(t, LOG_DB.Create(&seed).Error)

	ctx := context.Background()
	for _, want := range []int64{2, 2, 1, 0} {
		deleted, err := DeleteOldLogBatch(ctx, 1000, 2)
		require.NoError(t, err)
		assert.Equal(t, want, deleted)
	}

	var remaining []Log
	require.NoError(t, LOG_DB.Order("created_at asc").Find(&remaining).Error)
	require.Len(t, remaining, 2)
	assert.Equal(t, int64(2000), remaining[0].CreatedAt)
	assert.Equal(t, int64(2001), remaining[1].CreatedAt)
}
