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

func TestGetAllLogsFilteredQuotaSaturationAndAuditFilters(t *testing.T) {
	truncateTables(t)

	seed := []Log{
		{
			UserId:    1,
			Type:      LogTypeConsume,
			CreatedAt: 100,
			Content:   "saturated-call",
			Other:     `{"admin_info":{"quota_saturation":true}}`,
		},
		{
			UserId:    1,
			Type:      LogTypeConsume,
			CreatedAt: 101,
			Content:   "normal-call",
			Other:     `{}`,
		},
		{
			UserId:    2,
			Type:      LogTypeManage,
			CreatedAt: 102,
			Content:   "POST /api/channel/",
			Other:     `{"op":{"action":"user.token_status"},"admin_info":{"admin_username":"alice"},"audit_info":{"success":true}}`,
		},
		{
			UserId:    2,
			Type:      LogTypeManage,
			CreatedAt: 103,
			Content:   "DELETE /api/channel/:id",
			Other:     `{"op":{"action":"user.token_delete"},"admin_info":{"admin_username":"bob"},"audit_info":{"success":false}}`,
		},
	}
	require.NoError(t, LOG_DB.Create(&seed).Error)

	satLogs, satTotal, err := GetAllLogsFiltered(LogTypeUnknown, 0, 0, "", "", "", 0, 20, 0, "", "", "", LogAdminFilter{QuotaSaturation: true})
	require.NoError(t, err)
	assert.Equal(t, int64(1), satTotal)
	require.Len(t, satLogs, 1)
	assert.Equal(t, "saturated-call", satLogs[0].Content)

	auditLogs, auditTotal, err := GetAllLogsFiltered(LogTypeManage, 0, 0, "", "", "", 0, 20, 0, "", "", "", LogAdminFilter{
		AuditAction:   "user.token_status",
		AdminUsername: "alice",
		AuditSuccess:  "true",
	})
	require.NoError(t, err)
	assert.Equal(t, int64(1), auditTotal)
	require.Len(t, auditLogs, 1)
	assert.Equal(t, int64(102), auditLogs[0].CreatedAt)

	failLogs, failTotal, err := GetAllLogsFiltered(LogTypeManage, 0, 0, "", "", "", 0, 20, 0, "", "", "", LogAdminFilter{AuditSuccess: "false"})
	require.NoError(t, err)
	assert.Equal(t, int64(1), failTotal)
	require.Len(t, failLogs, 1)
	assert.Equal(t, int64(103), failLogs[0].CreatedAt)
}

func TestGetAllLogsFilteredRequestViewAndFilters(t *testing.T) {
	truncateTables(t)

	seed := []Log{
		{UserId: 1, TokenId: 10, Ip: "1.1.1.1", Type: LogTypeConsume, CreatedAt: 100, Content: "ok-u1"},
		{UserId: 1, TokenId: 11, Ip: "2.2.2.2", Type: LogTypeError, CreatedAt: 101, Content: "fail-u1"},
		{UserId: 2, TokenId: 20, Ip: "1.1.1.1", Type: LogTypeConsume, CreatedAt: 102, Content: "ok-u2"},
		{UserId: 1, Type: LogTypeTopup, CreatedAt: 103, Content: "topup"},
		{UserId: 1, Ip: "1.1.1.1", Type: LogTypeManage, CreatedAt: 104, Content: "manage"},
	}
	require.NoError(t, LOG_DB.Create(&seed).Error)

	tests := []struct {
		name    string
		logType int
		filter  LogAdminFilter
		want    []string
	}{
		{name: "request view", logType: LogTypeRequest, want: []string{"ok-u2", "fail-u1", "ok-u1"}},
		{name: "success only", logType: LogTypeRequest, filter: LogAdminFilter{RequestStatus: LogRequestStatusSuccess}, want: []string{"ok-u2", "ok-u1"}},
		{name: "failed only", logType: LogTypeRequest, filter: LogAdminFilter{RequestStatus: LogRequestStatusFailed}, want: []string{"fail-u1"}},
		{name: "user id", logType: LogTypeRequest, filter: LogAdminFilter{UserId: 2}, want: []string{"ok-u2"}},
		{name: "token id", logType: LogTypeRequest, filter: LogAdminFilter{TokenId: 11}, want: []string{"fail-u1"}},
		{name: "ip", logType: LogTypeRequest, filter: LogAdminFilter{Ip: "1.1.1.1"}, want: []string{"ok-u2", "ok-u1"}},
		{name: "per-type unchanged", logType: LogTypeConsume, want: []string{"ok-u2", "ok-u1"}},
		{name: "all types", logType: LogTypeUnknown, want: []string{"manage", "topup", "ok-u2", "fail-u1", "ok-u1"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			logs, total, err := GetAllLogsFiltered(tt.logType, 0, 0, "", "", "", 0, 20, 0, "", "", "", tt.filter)
			require.NoError(t, err)
			assert.Equal(t, int64(len(tt.want)), total)
			got := make([]string, 0, len(logs))
			for _, log := range logs {
				got = append(got, log.Content)
			}
			assert.Equal(t, tt.want, got)
		})
	}
}
