package model

import (
	"context"
	"encoding/json"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestMain(m *testing.M) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		panic("failed to open test db: " + err.Error())
	}
	DB = db
	LOG_DB = db

	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.BatchUpdateEnabled = false
	common.LogConsumeEnabled = true
	initCol()

	sqlDB, err := db.DB()
	if err != nil {
		panic("failed to get sql.DB: " + err.Error())
	}
	sqlDB.SetMaxOpenConns(1)

	if err := db.AutoMigrate(
		&Task{},
		&User{},
		&Token{},
		&PasskeyCredential{},
		&TwoFA{},
		&TwoFABackupCode{},
		&Log{},
		&Channel{},
		&QuotaData{},
		&Ability{},
		&TopUp{},
		&SubscriptionPlan{},
		&SubscriptionOrder{},
		&UserSubscription{},
		&UserOAuthBinding{},
		&PerfMetric{},
		&SystemInstance{},
		&SystemTask{},
		&SystemTaskLock{},
		&UserDailyMetric{},
		&UserLifecycle{},
		&UserTag{},
		&UserSegment{},
		&UserCampaign{},
		&UserCampaignRecipient{},
		&EmailTemplate{},
		&EmailSuppression{},
	); err != nil {
		panic("failed to migrate: " + err.Error())
	}

	os.Exit(m.Run())
}

func truncateTables(t *testing.T) {
	t.Helper()
	t.Cleanup(func() {
		DB.Exec("DELETE FROM tasks")
		DB.Exec("DELETE FROM passkey_credentials")
		DB.Exec("DELETE FROM two_fa_backup_codes")
		DB.Exec("DELETE FROM two_fas")
		DB.Exec("DELETE FROM tokens")
		DB.Exec("DELETE FROM user_oauth_bindings")
		DB.Exec("DELETE FROM users")
		DB.Exec("DELETE FROM logs")
		DB.Exec("DELETE FROM channels")
		DB.Exec("DELETE FROM quota_data")
		DB.Exec("DELETE FROM abilities")
		DB.Exec("DELETE FROM top_ups")
		DB.Exec("DELETE FROM subscription_orders")
		DB.Exec("DELETE FROM subscription_plans")
		DB.Exec("DELETE FROM user_subscriptions")
		DB.Exec("DELETE FROM perf_metrics")
		DB.Exec("DELETE FROM system_instances")
		DB.Exec("DELETE FROM system_task_locks")
		DB.Exec("DELETE FROM system_tasks")
		DB.Exec("DELETE FROM user_daily_metrics")
		DB.Exec("DELETE FROM user_lifecycles")
		DB.Exec("DELETE FROM user_tags")
		DB.Exec("DELETE FROM user_segments")
		DB.Exec("DELETE FROM user_campaigns")
		DB.Exec("DELETE FROM user_campaign_recipients")
		DB.Exec("DELETE FROM email_templates")
		DB.Exec("DELETE FROM email_suppressions")
	})
}

func insertTask(t *testing.T, task *Task) {
	t.Helper()
	task.CreatedAt = time.Now().Unix()
	task.UpdatedAt = time.Now().Unix()
	require.NoError(t, DB.Create(task).Error)
}

// ---------------------------------------------------------------------------
// Snapshot / Equal — pure logic tests (no DB)
// ---------------------------------------------------------------------------

func TestSnapshotEqual_Same(t *testing.T) {
	s := taskSnapshot{
		Status:     TaskStatusInProgress,
		Progress:   "50%",
		StartTime:  1000,
		FinishTime: 0,
		FailReason: "",
		ResultURL:  "",
		Data:       json.RawMessage(`{"key":"value"}`),
	}
	assert.True(t, s.Equal(s))
}

func TestSnapshotEqual_DifferentStatus(t *testing.T) {
	a := taskSnapshot{Status: TaskStatusInProgress, Data: json.RawMessage(`{}`)}
	b := taskSnapshot{Status: TaskStatusSuccess, Data: json.RawMessage(`{}`)}
	assert.False(t, a.Equal(b))
}

func TestSnapshotEqual_DifferentProgress(t *testing.T) {
	a := taskSnapshot{Status: TaskStatusInProgress, Progress: "30%", Data: json.RawMessage(`{}`)}
	b := taskSnapshot{Status: TaskStatusInProgress, Progress: "60%", Data: json.RawMessage(`{}`)}
	assert.False(t, a.Equal(b))
}

func TestSnapshotEqual_DifferentData(t *testing.T) {
	a := taskSnapshot{Status: TaskStatusInProgress, Data: json.RawMessage(`{"a":1}`)}
	b := taskSnapshot{Status: TaskStatusInProgress, Data: json.RawMessage(`{"a":2}`)}
	assert.False(t, a.Equal(b))
}

func TestSnapshotEqual_NilVsEmpty(t *testing.T) {
	a := taskSnapshot{Status: TaskStatusInProgress, Data: nil}
	b := taskSnapshot{Status: TaskStatusInProgress, Data: json.RawMessage{}}
	// bytes.Equal(nil, []byte{}) == true
	assert.True(t, a.Equal(b))
}

func TestSnapshot_Roundtrip(t *testing.T) {
	task := &Task{
		Status:     TaskStatusInProgress,
		Progress:   "42%",
		SubmitTime: 1111,
		StartTime:  1234,
		FinishTime: 5678,
		FailReason: "timeout",
		PrivateData: TaskPrivateData{
			ResultURL: "https://example.com/result.mp4",
		},
		Data: json.RawMessage(`{"model":"test-model"}`),
	}
	snap := task.Snapshot()
	assert.Equal(t, task.Status, snap.Status)
	assert.Equal(t, task.Progress, snap.Progress)
	assert.Equal(t, task.SubmitTime, snap.SubmitTime)
	assert.Equal(t, task.StartTime, snap.StartTime)
	assert.Equal(t, task.FinishTime, snap.FinishTime)
	assert.Equal(t, task.FailReason, snap.FailReason)
	assert.Equal(t, task.PrivateData.ResultURL, snap.ResultURL)
	assert.JSONEq(t, string(task.Data), string(snap.Data))
}

// ---------------------------------------------------------------------------
// UpdateWithStatus CAS — DB integration tests
// ---------------------------------------------------------------------------

func TestUpdateWithStatus_Win(t *testing.T) {
	truncateTables(t)

	task := &Task{
		TaskID:   "task_cas_win",
		Status:   TaskStatusInProgress,
		Progress: "50%",
		Data:     json.RawMessage(`{}`),
	}
	insertTask(t, task)

	task.Status = TaskStatusSuccess
	task.Progress = "100%"
	won, err := task.UpdateWithStatus(TaskStatusInProgress)
	require.NoError(t, err)
	assert.True(t, won)

	var reloaded Task
	require.NoError(t, DB.First(&reloaded, task.ID).Error)
	assert.EqualValues(t, TaskStatusSuccess, reloaded.Status)
	assert.Equal(t, "100%", reloaded.Progress)
}

func TestUpdateWithStatus_Lose(t *testing.T) {
	truncateTables(t)

	task := &Task{
		TaskID: "task_cas_lose",
		Status: TaskStatusFailure,
		Data:   json.RawMessage(`{}`),
	}
	insertTask(t, task)

	task.Status = TaskStatusSuccess
	won, err := task.UpdateWithStatus(TaskStatusInProgress) // wrong fromStatus
	require.NoError(t, err)
	assert.False(t, won)

	var reloaded Task
	require.NoError(t, DB.First(&reloaded, task.ID).Error)
	assert.EqualValues(t, TaskStatusFailure, reloaded.Status) // unchanged
}

func TestUpdateIfUnchangedRejectsStaleSameStatusSnapshot(t *testing.T) {
	truncateTables(t)

	task := &Task{
		TaskID:   "task_snapshot_cas",
		Status:   TaskStatusInProgress,
		Progress: "10%",
		Data:     json.RawMessage(`{"step":1}`),
	}
	insertTask(t, task)

	var fresh, stale Task
	require.NoError(t, DB.First(&fresh, task.ID).Error)
	require.NoError(t, DB.First(&stale, task.ID).Error)
	freshSnapshot := fresh.Snapshot()
	staleSnapshot := stale.Snapshot()

	fresh.Progress = "80%"
	fresh.Data = json.RawMessage(`{"step":8}`)
	won, err := fresh.UpdateIfUnchanged(freshSnapshot)
	require.NoError(t, err)
	assert.True(t, won)

	stale.Progress = "20%"
	stale.Data = json.RawMessage(`{"step":2}`)
	won, err = stale.UpdateIfUnchanged(staleSnapshot)
	require.NoError(t, err)
	assert.False(t, won)

	var reloaded Task
	require.NoError(t, DB.First(&reloaded, task.ID).Error)
	assert.Equal(t, "80%", reloaded.Progress)
	assert.JSONEq(t, `{"step":8}`, string(reloaded.Data))
}

func TestUpdateWithStatus_ConcurrentWinner(t *testing.T) {
	truncateTables(t)

	task := &Task{
		TaskID: "task_cas_race",
		Status: TaskStatusInProgress,
		Quota:  1000,
		Data:   json.RawMessage(`{}`),
	}
	insertTask(t, task)

	const goroutines = 5
	wins := make([]bool, goroutines)
	var wg sync.WaitGroup
	wg.Add(goroutines)

	for i := 0; i < goroutines; i++ {
		go func(idx int) {
			defer wg.Done()
			t := &Task{}
			*t = Task{
				ID:       task.ID,
				TaskID:   task.TaskID,
				Status:   TaskStatusSuccess,
				Progress: "100%",
				Quota:    task.Quota,
				Data:     json.RawMessage(`{}`),
			}
			t.CreatedAt = task.CreatedAt
			t.UpdatedAt = time.Now().Unix()
			won, err := t.UpdateWithStatus(TaskStatusInProgress)
			if err == nil {
				wins[idx] = won
			}
		}(i)
	}
	wg.Wait()

	winCount := 0
	for _, w := range wins {
		if w {
			winCount++
		}
	}
	assert.Equal(t, 1, winCount, "exactly one goroutine should win the CAS")
}

func TestDueTasksRotatePastFullBatchAndPersistBackoff(t *testing.T) {
	require.NoError(t, DB.Exec("DELETE FROM tasks").Error)
	t.Cleanup(func() { DB.Exec("DELETE FROM tasks") })
	ctx := context.Background()
	for _, id := range []string{"old-a", "old-b", "new"} {
		require.NoError(t, DB.Create(&Task{TaskID: id, Status: TaskStatusInProgress, Progress: "30%"}).Error)
	}
	first, err := GetDueSyncTasks(ctx, 100, 2)
	require.NoError(t, err)
	require.Len(t, first, 2)
	for _, task := range first {
		require.NoError(t, task.ScheduleNextPoll(ctx, 100, true))
	}
	// Even after the retry becomes due, never-polled work is first.
	next, err := GetDueSyncTasks(ctx, 200, 1)
	require.NoError(t, err)
	require.Len(t, next, 1)
	assert.Equal(t, "new", next[0].TaskID)
	var persisted Task
	require.NoError(t, DB.First(&persisted, first[0].ID).Error)
	assert.EqualValues(t, 110, persisted.NextPollAt)
	assert.Equal(t, 1, persisted.PollFailures)
	for _, delay := range []int64{20, 40, 80, 160, 300, 300} {
		require.NoError(t, persisted.ScheduleNextPoll(ctx, 200, true))
		assert.Equal(t, 200+delay, persisted.NextPollAt)
	}
	snapshot := persisted.Snapshot()
	require.NoError(t, persisted.ScheduleNextPoll(ctx, 300, false))
	assert.Zero(t, persisted.PollFailures)
	assert.EqualValues(t, 305, persisted.NextPollAt)
	// A stale lifecycle write must not roll back the scheduling columns.
	stale := *first[0]
	stale.Progress = "40%"
	won, err := stale.UpdateIfUnchanged(snapshot)
	require.NoError(t, err)
	require.True(t, won)
	require.NoError(t, DB.First(&persisted, persisted.ID).Error)
	assert.EqualValues(t, 305, persisted.NextPollAt)
	assert.Zero(t, persisted.PollFailures)
}

func TestVideoPublicStatusLifecycle(t *testing.T) {
	for _, tc := range []struct {
		internal TaskStatus
		public   string
	}{
		{TaskStatusNotStart, "queued"},
		{TaskStatusSubmitted, "queued"},
		{TaskStatusQueued, "queued"},
		{TaskStatusInProgress, "in_progress"},
		{TaskStatusSuccess, "completed"},
		{TaskStatusFailure, "failed"},
		{TaskStatusUnknown, "unknown"},
	} {
		assert.Equal(t, tc.public, tc.internal.ToVideoStatus(), tc.internal)
	}
}

// Held quota counts only the caller's unsettled charges: running tasks and
// finished ones awaiting settlement, never settled or refunded tasks.
func TestUserTaskBillingAndHeldQuota(t *testing.T) {
	truncateTables(t)
	for _, task := range []*Task{
		{TaskID: "running", UserId: 7, Status: TaskStatusInProgress, Quota: 300, PreConsumedQuota: 300},
		{TaskID: "awaiting-settle", UserId: 7, Status: TaskStatusSuccess, Quota: 200, PreConsumedQuota: 200},
		{TaskID: "settled", UserId: 7, Status: TaskStatusSuccess, Quota: 120, PreConsumedQuota: 200, BillingSettled: true},
		{TaskID: "refunded", UserId: 7, Status: TaskStatusFailure, Quota: 0, PreConsumedQuota: 500, BillingSettled: true},
		{TaskID: "other-user", UserId: 8, Status: TaskStatusInProgress, Quota: 900, PreConsumedQuota: 900},
	} {
		require.NoError(t, DB.Create(task).Error)
	}

	held, err := GetUserUnsettledTaskQuota(7)
	require.NoError(t, err)
	assert.Equal(t, UnsettledTaskQuota{Quota: 500, Count: 2}, held)

	views, err := GetUserTaskBilling(7, []string{"settled", "refunded", "other-user"})
	require.NoError(t, err)
	assert.ElementsMatch(t, []TaskBillingView{
		{TaskID: "settled", Status: TaskStatusSuccess, Quota: 120, PreConsumedQuota: 200, BillingSettled: true},
		{TaskID: "refunded", Status: TaskStatusFailure, Quota: 0, PreConsumedQuota: 500, BillingSettled: true},
	}, views)
}

func TestUnfinishedTaskQueriesStatusMatrix(t *testing.T) {
	truncateTables(t)
	assert.False(t, HasUnfinishedSyncTasks())

	const cutoff int64 = 1_800_000_000
	ctx := context.Background()
	statuses := []TaskStatus{
		"",
		TaskStatusNotStart,
		TaskStatusSubmitted,
		TaskStatusQueued,
		TaskStatusInProgress,
		TaskStatusUnknown,
		TaskStatusSuccess,
		TaskStatusFailure,
	}
	for _, status := range statuses {
		for _, progress := range []string{"99%", "100%"} {
			t.Run(string(status)+"/"+progress, func(t *testing.T) {
				require.NoError(t, DB.Exec("DELETE FROM tasks").Error)
				task := &Task{
					TaskID:     "query_candidate",
					Status:     status,
					Progress:   progress,
					SubmitTime: cutoff - 1,
					Platform:   "kling",
				}
				insertTask(t, task)

				wantUnfinished := status != TaskStatusSuccess && status != TaskStatusFailure
				assert.Equal(t, wantUnfinished, HasUnfinishedSyncTasks())

				due, err := GetDueSyncTasks(ctx, cutoff, 10)
				require.NoError(t, err)
				timedOut := GetTimedOutUnfinishedTasks(cutoff, 10)
				if wantUnfinished {
					require.Len(t, due, 1)
					assert.Equal(t, task.ID, due[0].ID)
					require.Len(t, timedOut, 1)
					assert.Equal(t, task.ID, timedOut[0].ID)
				} else {
					assert.Empty(t, due)
					assert.Empty(t, timedOut)
				}
			})
		}
	}
}

