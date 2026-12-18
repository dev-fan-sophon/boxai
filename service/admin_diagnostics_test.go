package service

import (
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupDiagnosticDB(t *testing.T) {
	t.Helper()
	db := setupRelayMonitorDB(t)
	logs, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	old := model.LOG_DB
	model.LOG_DB = logs
	t.Cleanup(func() { model.LOG_DB = old })
	for _, store := range []*gorm.DB{db, logs} {
		sqlDB, err := store.DB()
		require.NoError(t, err)
		sqlDB.SetMaxOpenConns(1)
		t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	}
	require.NoError(t, logs.AutoMigrate(&model.Log{}))
	require.NoError(t, db.AutoMigrate(&model.Task{}, &model.BillingOperation{}))
}

func TestAdminDiagnosticsFailureEvidenceIsScopedAndReadOnly(t *testing.T) {
	setupDiagnosticDB(t)
	require.NoError(t, model.LOG_DB.Create(&[]model.Log{
		{UserId: 1, CreatedAt: 102, Type: model.LogTypeError, RequestId: "r1", Quota: 999, Content: "private prompt", Other: "private metadata"},
		{UserId: 1, CreatedAt: 101, Type: model.LogTypeConsume, RequestId: "r2"},
		{UserId: 2, CreatedAt: 103, Type: model.LogTypeError, RequestId: "private user"},
	}).Error)
	require.NoError(t, model.DB.Create(&model.RelayAttempt{RequestId: "r1", StatusCode: 502, ErrorCode: "private message", IsFinal: true}).Error)
	require.NoError(t, model.DB.Create(&[]model.Task{
		{UserId: 1, TaskID: "task_a", CreatedAt: 102, Status: model.TaskStatusFailure, Quota: 81, PrivateData: model.TaskPrivateData{BillingOperationKey: "r1", Key: "private key"}, FailReason: "private failure"},
		{UserId: 1, TaskID: "task_b", CreatedAt: 101, Status: model.TaskStatusFailure, Quota: 82},
		{UserId: 2, TaskID: "private task", CreatedAt: 103, Status: model.TaskStatusFailure, Quota: 83},
	}).Error)
	const ref = "async:r1:initial"
	require.NoError(t, model.DB.Create(&[]model.BillingOperation{
		{UserID: 1, IdempotencyKey: ref, ReferenceKey: ref, State: "committed", Kind: model.BillingOperationInitial, BillingSource: BillingSourceWallet, Delta: 81, ChargedQuota: 81},
		{UserID: 1, IdempotencyKey: "pending", ReferenceKey: ref, State: "pending", Kind: model.BillingOperationRefund},
		{UserID: 2, IdempotencyKey: "other", ReferenceKey: ref, State: "committed", Kind: model.BillingOperationRefund},
	}).Error)
	ctx := t.Context()
	requests, err := DiagnoseUserRequests(ctx, 1, "", 100, 110, 1, false)
	require.NoError(t, err)
	assert.True(t, requests.LogsTruncated)
	report, err := ReconcileFailedCharges(ctx, 1, 100, 110, 10)
	require.NoError(t, err)
	require.Len(t, report.Logs, 1)
	require.NotNil(t, report.Logs[0].LatestCommitted)
	assert.Equal(t, 81, report.Logs[0].LatestCommitted.ChargedQuota)
	require.Len(t, report.Logs[0].Attempts, 1)
	assert.Equal(t, 502, report.Logs[0].Attempts[0].StatusCode)
	assert.Equal(t, "server_error", report.Logs[0].Finding)
	assert.Contains(t, report.Logs[0].NextStep, "GetChannelHealthReport")
	require.Len(t, report.FailedTasks, 2)
	assert.Equal(t, "journal_unknown", report.FailedTasks[1].Finding)
	assert.Nil(t, report.FailedTasks[1].OutstandingWalletQuota)
	raw, err := common.Marshal(report)
	require.NoError(t, err)
	assert.NotContains(t, string(raw), "private")
	assert.NotContains(t, string(raw), ref)
	preview, err := PreviewBillingCompensation(ctx, 1, "task_a")
	require.NoError(t, err)
	require.NotNil(t, preview.OutstandingWalletQuota)
	assert.Equal(t, 81, *preview.OutstandingWalletQuota)
	assert.True(t, preview.PreviewOnly)
	_, err = PreviewBillingCompensation(ctx, 2, "task_a")
	assert.ErrorIs(t, err, ErrDiagnosticTask)
	var count int64
	require.NoError(t, model.DB.Model(&model.BillingOperation{}).Count(&count).Error)
	assert.Equal(t, int64(3), count)
	// A later refund is authoritative even when the task projection is stale.
	require.NoError(t, model.DB.Create(&model.BillingOperation{UserID: 1, IdempotencyKey: "refund", ReferenceKey: ref, State: "committed", Kind: model.BillingOperationRefund, Delta: -81, CreatedAt: 200}).Error)
	preview, err = PreviewBillingCompensation(ctx, 1, "task_a")
	require.NoError(t, err)
	assert.Equal(t, "no_outstanding_charge", preview.Finding)
	assert.Nil(t, preview.OutstandingWalletQuota)
	assert.Equal(t, 81, preview.Quota)
}

func TestAdminDiagnosticsLoggedQuotaIsNotProfit(t *testing.T) {
	setupDiagnosticDB(t)
	require.NoError(t, model.LOG_DB.Create(&[]model.Log{
		{ModelName: "m", CreatedAt: 100, Type: model.LogTypeConsume, Quota: 2000000000},
		{ModelName: "m", CreatedAt: 101, Type: model.LogTypeConsume, Quota: 2000000000},
		{ModelName: "m", CreatedAt: 102, Type: model.LogTypeRefund, Quota: 19},
		{ModelName: "m", CreatedAt: 103, Type: model.LogTypeError, Quota: 20},
		{ModelName: "m", CreatedAt: 110, Type: model.LogTypeConsume, Quota: 21},
		{ModelName: "other", CreatedAt: 100, Type: model.LogTypeConsume, Quota: 22},
	}).Error)
	report, err := GetModelProfitability(t.Context(), "m", 100, 110)
	require.NoError(t, err)
	assert.Equal(t, int64(2), report.ConsumeRows)
	assert.Equal(t, "3999999981", report.Net.String())
	assert.Nil(t, report.UpstreamCost)
	assert.Nil(t, report.Profit)
}

func TestAdminDiagnosticsAvailabilityDistinguishesAttemptsFromRequests(t *testing.T) {
	setupDiagnosticDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Ability{}, &model.Channel{}, &model.RouteGroup{}))
	require.NoError(t, model.DB.Create(&model.Channel{Id: 7, Name: "private name", Key: "private key"}).Error)
	require.NoError(t, model.DB.Create(&model.RelayHealthMinute{BucketTs: 7200, ChannelId: 7, ModelName: "m", RelayHealthCounters: model.RelayHealthCounters{Requests: 1, Successes: 1, Attempts: 2, AttemptSuccesses: 1, ErrTimeout: 1}}).Error)
	now := time.Unix(7300, 0)
	w := ParseMonitorWindow("1h")
	availability, err := DiagnoseModelAvailability("m", w, now)
	require.NoError(t, err)
	require.NotNil(t, availability.Stats.Availability)
	assert.Equal(t, 100.0, *availability.Stats.Availability)
	health, err := GetChannelHealthReport(7, w, now)
	require.NoError(t, err)
	require.NotNil(t, health.Stats.AttemptAvailability)
	assert.Equal(t, 50.0, *health.Stats.AttemptAvailability)
	raw, err := common.Marshal([]any{availability, health})
	require.NoError(t, err)
	assert.NotContains(t, string(raw), "private")
	empty, err := DiagnoseModelAvailability("absent", w, now)
	require.NoError(t, err)
	assert.Nil(t, empty.Stats.Availability)
}
