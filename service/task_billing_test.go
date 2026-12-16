package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/glebarez/sqlite"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestMain(m *testing.M) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		panic("failed to open test db: " + err.Error())
	}
	sqlDB, err := db.DB()
	if err != nil {
		panic("failed to get sql.DB: " + err.Error())
	}
	sqlDB.SetMaxOpenConns(1)

	model.DB = db
	model.LOG_DB = db

	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.BatchUpdateEnabled = false
	common.LogConsumeEnabled = true

	if err := db.AutoMigrate(
		&model.Task{},
		&model.BillingOperation{},
		&model.User{},
		&model.Token{},
		&model.Log{},
		&model.Channel{},
		&model.TopUp{},
		&model.UserSubscription{},
		&model.SystemTask{},
		&model.SystemTaskLock{},
		&model.UserCampaign{},
		&model.UserCampaignRecipient{},
		&model.EmailSuppression{},
	); err != nil {
		panic("failed to migrate: " + err.Error())
	}

	os.Exit(m.Run())
}

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

func truncate(t *testing.T) {
	t.Helper()
	t.Cleanup(func() {
		model.DB.Exec("DELETE FROM tasks")
		model.DB.Exec("DELETE FROM billing_operations")
		model.DB.Exec("DELETE FROM users")
		model.DB.Exec("DELETE FROM tokens")
		model.DB.Exec("DELETE FROM logs")
		model.DB.Exec("DELETE FROM channels")
		model.DB.Exec("DELETE FROM top_ups")
		model.DB.Exec("DELETE FROM user_subscriptions")
		model.DB.Exec("DELETE FROM system_task_locks")
		model.DB.Exec("DELETE FROM system_tasks")
	})
}

func seedUser(t *testing.T, id int, quota int) {
	t.Helper()
	user := &model.User{Id: id, Username: "test_user", Quota: quota, Status: common.UserStatusEnabled}
	require.NoError(t, model.DB.Create(user).Error)
}

func seedToken(t *testing.T, id int, userId int, key string, remainQuota int) {
	t.Helper()
	token := &model.Token{
		Id:          id,
		UserId:      userId,
		Key:         key,
		Name:        "test_token",
		Status:      common.TokenStatusEnabled,
		RemainQuota: remainQuota,
		UsedQuota:   0,
	}
	require.NoError(t, model.DB.Create(token).Error)
}

func seedSubscription(t *testing.T, id int, userId int, amountTotal int64, amountUsed int64) {
	t.Helper()
	sub := &model.UserSubscription{
		Id:          id,
		UserId:      userId,
		AmountTotal: amountTotal,
		AmountUsed:  amountUsed,
		Status:      "active",
		StartTime:   time.Now().Unix(),
		EndTime:     time.Now().Add(30 * 24 * time.Hour).Unix(),
	}
	require.NoError(t, model.DB.Create(sub).Error)
}

func seedChannel(t *testing.T, id int) {
	t.Helper()
	ch := &model.Channel{Id: id, Name: "test_channel", Key: "sk-test", Status: common.ChannelStatusEnabled}
	require.NoError(t, model.DB.Create(ch).Error)
}

func makeTask(userId, channelId, quota, tokenId int, billingSource string, subscriptionId int) *model.Task {
	return &model.Task{
		TaskID:    "task_" + time.Now().Format("150405.000"),
		UserId:    userId,
		ChannelId: channelId,
		Quota:     quota,
		Status:    model.TaskStatus(model.TaskStatusInProgress),
		Group:     "default",
		Data:      json.RawMessage(`{}`),
		CreatedAt: time.Now().Unix(),
		UpdatedAt: time.Now().Unix(),
		Properties: model.Properties{
			OriginModelName: "test-model",
		},
		PrivateData: model.TaskPrivateData{
			BillingSource:               billingSource,
			SubscriptionId:              subscriptionId,
			SubscriptionUsageGeneration: 1,
			TokenId:                     tokenId,
			BillingContext: &model.TaskBillingContext{
				ModelPrice:      0.02,
				GroupRatio:      1.0,
				OriginModelName: "test-model",
			},
		},
	}
}

func TestRecalculateTaskQuotaByTokensSnapshotAndLegacy(t *testing.T) {
	savedRatios := ratio_setting.ModelRatio2JSONString()
	savedGroups := ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(savedRatios))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(savedGroups))
	})
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"dreamina-seedance-2-5":9,"other-token-task":9}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"snapshot-test":2}`))
	for _, tt := range []struct {
		name, modelName string
		snapshot        *model.TaskBillingContext
		tokens, want    int
	}{
		{"seedance frozen", "dreamina-seedance-2-5", &model.TaskBillingContext{ModelRatio: 4.9, GroupRatio: 1.25, OtherRatios: map[string]float64{"video": 0.6}}, 12347, 45375},
		{"other frozen", "other-token-task", &model.TaskBillingContext{ModelRatio: 2.5, GroupRatio: 1.5, OtherRatios: map[string]float64{"quality": 1.2}}, 12347, 55561},
		{"removed live pricing", "removed-model", &model.TaskBillingContext{ModelRatio: 2.5, GroupRatio: 1.5}, 12347, 46301},
		{"legacy live pricing", "other-token-task", nil, 12347, 222246},
		{"zero model stays free", "other-token-task", &model.TaskBillingContext{GroupRatio: 1.5}, 12347, 1000},
		{"zero group stays free", "other-token-task", &model.TaskBillingContext{ModelRatio: 2.5}, 12347, 1000},
		{"fixed price unchanged", "other-token-task", &model.TaskBillingContext{ModelPrice: 0.1, GroupRatio: 1.5}, 12347, 1000},
		{"per call unchanged", "other-token-task", &model.TaskBillingContext{ModelRatio: 2.5, GroupRatio: 1.5, PerCallBilling: true}, 12347, 1000},
		{"negative tokens ignored", "other-token-task", &model.TaskBillingContext{ModelRatio: 2.5, GroupRatio: 1.5}, -1, 1000},
		{"negative ratios cannot credit", "other-token-task", &model.TaskBillingContext{ModelRatio: -2.5, GroupRatio: -1.5}, 12347, 1000},
		{"overflow saturates", "other-token-task", &model.TaskBillingContext{ModelRatio: 1e12, GroupRatio: 1.5}, 12347, common.MaxQuota},
	} {
		t.Run(tt.name, func(t *testing.T) {
			truncate(t)
			seedUser(t, 95, common.MaxQuota)
			task := makeTask(95, 0, 1000, 0, BillingSourceWallet, 0)
			task.Properties.OriginModelName = tt.modelName
			task.Group = "snapshot-test"
			task.PrivateData.BillingContext = tt.snapshot
			require.NoError(t, model.DB.Create(task).Error)
			RecalculateTaskQuotaByTokens(context.Background(), task, tt.tokens)
			assert.Equal(t, tt.want, task.Quota)
			assert.Equal(t, tt.want, getTaskQuota(t, task.ID))
			assert.Equal(t, common.MaxQuota-(tt.want-1000), getUserQuota(t, 95))
			if tt.want != 1000 {
				log := getLastLog(t)
				require.NotNil(t, log)
				assert.Equal(t, tt.want-1000, log.Quota)
				if tt.want == common.MaxQuota {
					assert.Contains(t, log.Other, `"quota_saturation"`)
					assert.Contains(t, log.Other, `"overflow"`)
				}
			} else {
				assert.Zero(t, countLogs(t))
			}
		})
	}
}

func TestTaskSettlementDoesNotMutateNewerSubscriptionGeneration(t *testing.T) {
	truncate(t)
	const userID, subscriptionID = 46, 46
	seedUser(t, userID, 0)
	seedSubscription(t, subscriptionID, userID, 5000, 100)
	task := makeTask(userID, 0, 100, 0, BillingSourceSubscription, subscriptionID)
	task.PrivateData.BillingOperationKey = "period-task-settlement"
	initial, err := taskInitialBillingOperation(task)
	require.NoError(t, err)
	require.EqualValues(t, 1, initial.SubscriptionUsageGeneration)
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", subscriptionID).
		Updates(map[string]any{"amount_used": 60, "usage_generation": 2}).Error)

	applied, err := settleTaskBillingOperation(context.Background(), task, 150)
	require.NoError(t, err)
	require.True(t, applied)
	assert.EqualValues(t, 60, getSubscriptionUsed(t, subscriptionID))
}

func TestTaskRefundDoesNotMutateNewerSubscriptionGeneration(t *testing.T) {
	truncate(t)
	const userID, subscriptionID = 47, 47
	seedUser(t, userID, 0)
	seedSubscription(t, subscriptionID, userID, 5000, 100)
	task := makeTask(userID, 0, 100, 0, BillingSourceSubscription, subscriptionID)
	task.PrivateData.BillingOperationKey = "period-task-refund"
	task.Status = model.TaskStatusFailure
	_, err := taskInitialBillingOperation(task)
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", subscriptionID).
		Updates(map[string]any{"amount_used": 60, "usage_generation": 2}).Error)

	require.True(t, RefundTaskQuota(context.Background(), task, "failed after reset"))
	assert.EqualValues(t, 60, getSubscriptionUsed(t, subscriptionID))
}

func TestLegacyTaskWithoutGenerationFailsClosed(t *testing.T) {
	truncate(t)
	const userID, subscriptionID = 48, 48
	seedUser(t, userID, 0)
	seedSubscription(t, subscriptionID, userID, 5000, 60)
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", subscriptionID).
		Update("usage_generation", 2).Error)

	legacyJSON := `{"billing_source":"subscription","subscription_id":48}`
	var privateData model.TaskPrivateData
	require.NoError(t, privateData.Scan([]byte(legacyJSON)))
	require.EqualValues(t, model.UnknownSubscriptionUsageGeneration, privateData.SubscriptionUsageGeneration)

	task := makeTask(userID, 0, 100, 0, BillingSourceSubscription, subscriptionID)
	task.PrivateData = privateData
	task.Status = model.TaskStatusFailure
	require.True(t, RefundTaskQuota(context.Background(), task, "legacy failure after reset"))
	assert.EqualValues(t, 60, getSubscriptionUsed(t, subscriptionID))
}

func TestTaskRecoveryUsesPersistedBillingOperationKey(t *testing.T) {
	truncate(t)
	const userID, subscriptionID = 49, 49
	seedUser(t, userID, 0)
	seedSubscription(t, subscriptionID, userID, 5000, 100)
	task := makeTask(userID, 0, 100, 0, BillingSourceSubscription, subscriptionID)
	task.PrivateData.BillingOperationKey = "persisted-task-lineage"
	original, _, err := model.ApplyBillingOperation(model.BillingOperationInput{
		IdempotencyKey: "async:persisted-task-lineage:initial", Kind: model.BillingOperationInitial,
		UserID: userID, SubscriptionID: subscriptionID, SubscriptionUsageGeneration: 1,
		BillingSource: BillingSourceSubscription, ChargedQuota: 100,
		ReferenceKey: "async:persisted-task-lineage:initial",
	})
	require.NoError(t, err)

	recovered, err := taskInitialBillingOperation(task)
	require.NoError(t, err)
	assert.Equal(t, original.ID, recovered.ID)
	assert.Equal(t, original.IdempotencyKey, recovered.IdempotencyKey)
}

func TestPriceDataOtherRatiosFilterAndSnapshot(t *testing.T) {
	priceData := types.PriceData{}

	priceData.AddOtherRatio("zero", 0)
	priceData.AddOtherRatio("negative", -0.5)
	priceData.AddOtherRatio("nan", math.NaN())
	priceData.AddOtherRatio("inf", math.Inf(1))
	priceData.AddOtherRatio("one", 1)
	priceData.AddOtherRatio("positive", 2.5)

	ratios := priceData.OtherRatios()
	require.Len(t, ratios, 2)
	assert.Equal(t, 1.0, ratios["one"])
	assert.Equal(t, 2.5, ratios["positive"])
	assert.True(t, priceData.HasOtherRatio("one"))
	assert.False(t, priceData.HasOtherRatio("zero"))

	ratios["positive"] = 99
	ratios["new"] = 3
	nextSnapshot := priceData.OtherRatios()
	assert.Equal(t, 2.5, nextSnapshot["positive"])
	assert.NotContains(t, nextSnapshot, "new")
}

func TestPriceDataReplaceAndApplyOtherRatios(t *testing.T) {
	priceData := types.PriceData{}

	replaced := priceData.ReplaceOtherRatios(map[string]float64{
		"zero":     0,
		"negative": -3,
		"nan":      math.NaN(),
		"inf":      math.Inf(1),
		"one":      1,
		"duration": 2,
		"size":     1.5,
	})

	require.True(t, replaced)
	assert.Equal(t, 3.0, priceData.OtherRatioMultiplier())
	assert.Equal(t, 30.0, priceData.ApplyOtherRatiosToFloat(10))
	assert.Equal(t, 10.0, priceData.RemoveOtherRatiosFromFloat(30))
	assert.True(t, decimal.NewFromInt(30).Equal(priceData.ApplyOtherRatiosToDecimal(decimal.NewFromInt(10))))

	replaced = priceData.ReplaceOtherRatios(map[string]float64{
		"zero": 0,
		"nan":  math.NaN(),
	})

	require.False(t, replaced)
	assert.Nil(t, priceData.OtherRatios())
	assert.Equal(t, 1.0, priceData.OtherRatioMultiplier())
}

func TestTaskBillingOtherFiltersHistoricalOtherRatios(t *testing.T) {
	task := makeTask(1, 1, 100, 0, BillingSourceWallet, 0)
	task.PrivateData.BillingContext.OtherRatios = map[string]float64{
		"seconds":  2,
		"identity": 1,
		"zero":     0,
		"negative": -1,
		"nan":      math.NaN(),
		"inf":      math.Inf(1),
	}

	other := taskBillingOther(task)

	assert.Equal(t, true, other["is_task"])
	assert.Equal(t, 2.0, other["seconds"])
	assert.Equal(t, 1.0, other["identity"])
	assert.NotContains(t, other, "zero")
	assert.NotContains(t, other, "negative")
	assert.NotContains(t, other, "nan")
	assert.NotContains(t, other, "inf")
}

func TestTaskBillingContextPriceDataFiltersMultiplier(t *testing.T) {
	priceData := taskBillingContextPriceData(&model.TaskBillingContext{
		OtherRatios: map[string]float64{
			"seconds":  2,
			"size":     3,
			"identity": 1,
			"zero":     0,
			"negative": -1,
			"nan":      math.NaN(),
			"inf":      math.Inf(1),
		},
	})

	require.NotNil(t, priceData)
	assert.Equal(t, 6.0, priceData.OtherRatioMultiplier())
	assert.Equal(t, map[string]float64{
		"seconds":  2,
		"size":     3,
		"identity": 1,
	}, priceData.OtherRatios())
}

// ---------------------------------------------------------------------------
// Read-back helpers
// ---------------------------------------------------------------------------

func getUserQuota(t *testing.T, id int) int {
	t.Helper()
	var user model.User
	require.NoError(t, model.DB.Select("quota").Where("id = ?", id).First(&user).Error)
	return user.Quota
}

func getTokenRemainQuota(t *testing.T, id int) int {
	t.Helper()
	var token model.Token
	require.NoError(t, model.DB.Select("remain_quota").Where("id = ?", id).First(&token).Error)
	return token.RemainQuota
}

func getTokenUsedQuota(t *testing.T, id int) int {
	t.Helper()
	var token model.Token
	require.NoError(t, model.DB.Select("used_quota").Where("id = ?", id).First(&token).Error)
	return token.UsedQuota
}

func getSubscriptionUsed(t *testing.T, id int) int64 {
	t.Helper()
	var sub model.UserSubscription
	require.NoError(t, model.DB.Select("amount_used").Where("id = ?", id).First(&sub).Error)
	return sub.AmountUsed
}

func getSubscriptionOverage(t *testing.T, id int) int64 {
	t.Helper()
	var sub model.UserSubscription
	require.NoError(t, model.DB.Select("overage_used").Where("id = ?", id).First(&sub).Error)
	return sub.OverageUsed
}

func getTaskQuota(t *testing.T, id int64) int {
	t.Helper()
	var task model.Task
	require.NoError(t, model.DB.Select("quota").Where("id = ?", id).First(&task).Error)
	return task.Quota
}

func getLastLog(t *testing.T) *model.Log {
	t.Helper()
	var log model.Log
	err := model.LOG_DB.Order("id desc").First(&log).Error
	if err != nil {
		return nil
	}
	return &log
}

func countLogs(t *testing.T) int64 {
	t.Helper()
	var count int64
	model.LOG_DB.Model(&model.Log{}).Count(&count)
	return count
}

// ===========================================================================
// RefundTaskQuota tests
// ===========================================================================

func TestRefundTaskQuota_Wallet(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 1, 1, 1
	const initQuota, preConsumed = 10000, 3000
	const tokenRemain = 5000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-test-key", tokenRemain)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)
	require.NoError(t, model.DB.Create(task).Error)

	assert.True(t, RefundTaskQuota(ctx, task, "task failed: upstream error"))

	// User quota should increase by preConsumed
	assert.Equal(t, initQuota+preConsumed, getUserQuota(t, userID))

	// Token remain_quota should increase, used_quota should decrease
	assert.Equal(t, tokenRemain+preConsumed, getTokenRemainQuota(t, tokenID))
	assert.Equal(t, -preConsumed, getTokenUsedQuota(t, tokenID))

	// A refund log should be created
	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, model.LogTypeRefund, log.Type)
	assert.Equal(t, preConsumed, log.Quota)
	assert.Equal(t, "test-model", log.ModelName)
	assert.Zero(t, task.Quota)
	assert.Zero(t, getTaskQuota(t, task.ID))
}

func TestRefundTaskQuota_Subscription(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID, subID = 2, 2, 2, 1
	const preConsumed = 2000
	const subTotal, subUsed int64 = 100000, 50000
	const tokenRemain = 8000

	seedUser(t, userID, 0)
	seedToken(t, tokenID, userID, "sk-sub-key", tokenRemain)
	seedChannel(t, channelID)
	seedSubscription(t, subID, userID, subTotal, subUsed)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceSubscription, subID)
	require.NoError(t, model.DB.Create(task).Error)

	assert.True(t, RefundTaskQuota(ctx, task, "subscription task failed"))

	// Subscription used should decrease by preConsumed
	assert.Equal(t, subUsed-int64(preConsumed), getSubscriptionUsed(t, subID))

	// Token should also be refunded
	assert.Equal(t, tokenRemain+preConsumed, getTokenRemainQuota(t, tokenID))

	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, model.LogTypeRefund, log.Type)
	assert.Zero(t, getTaskQuota(t, task.ID))
}

func TestRefundTaskQuota_ZeroQuota(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID = 3
	seedUser(t, userID, 5000)

	task := makeTask(userID, 0, 0, 0, BillingSourceWallet, 0)

	assert.True(t, RefundTaskQuota(ctx, task, "zero quota task"))

	// No change to user quota
	assert.Equal(t, 5000, getUserQuota(t, userID))

	// No log created
	assert.Equal(t, int64(0), countLogs(t))
}

func TestRefundTaskQuota_NoToken(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, channelID = 4, 4
	const initQuota, preConsumed = 10000, 1500

	seedUser(t, userID, initQuota)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, 0, BillingSourceWallet, 0) // TokenId=0
	require.NoError(t, model.DB.Create(task).Error)

	assert.True(t, RefundTaskQuota(ctx, task, "no token task failed"))

	// User quota refunded
	assert.Equal(t, initQuota+preConsumed, getUserQuota(t, userID))

	// Log created
	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, model.LogTypeRefund, log.Type)
	assert.Zero(t, getTaskQuota(t, task.ID))
}

func TestRefundTaskQuota_DeletedSubscriptionStillRefundsToken(t *testing.T) {
	truncate(t)

	const userID, tokenID, quota = 5, 5, 1200
	seedUser(t, userID, 5000)
	seedToken(t, tokenID, userID, "sk-deleted-subscription", 3800)
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", tokenID).Update("used_quota", quota).Error)
	task := makeTask(userID, 0, quota, tokenID, BillingSourceSubscription, 9999)
	require.NoError(t, model.DB.Create(task).Error)

	require.True(t, RefundTaskQuota(context.Background(), task, "subscription deleted"))
	assert.Zero(t, task.Quota)
	assert.Zero(t, getTaskQuota(t, task.ID))
	assert.Equal(t, 5000, getTokenRemainQuota(t, tokenID))
	var token model.Token
	require.NoError(t, model.DB.First(&token, tokenID).Error)
	assert.Zero(t, token.UsedQuota)
	assert.Equal(t, int64(1), countLogs(t))
}

func TestNegativeTaskQuotaCannotMutateFunding(t *testing.T) {
	truncate(t)

	const userID, negativeQuota = 7, -1200
	seedUser(t, userID, 5000)
	task := makeTask(userID, 0, negativeQuota, 0, BillingSourceWallet, 0)
	require.NoError(t, model.DB.Create(task).Error)

	assert.False(t, RefundTaskQuota(context.Background(), task, "invalid negative quota"))
	RecalculateTaskQuota(context.Background(), task, 1000, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "invalid negative pre-consume"})

	assert.Equal(t, 5000, getUserQuota(t, userID))
	assert.Equal(t, negativeQuota, getTaskQuota(t, task.ID))
	assert.Equal(t, int64(0), countLogs(t))
}

func TestRefundTaskQuota_IdempotentDoesNotRefundTwice(t *testing.T) {
	truncate(t)

	const userID, quota = 6, 1300
	seedUser(t, userID, 5000)
	task := makeTask(userID, 0, quota, 0, BillingSourceWallet, 0)

	assert.True(t, RefundTaskQuota(context.Background(), task, "first refund"))
	assert.True(t, RefundTaskQuota(context.Background(), task, "must not refund again"))
	assert.Equal(t, 5000+quota, getUserQuota(t, userID))
	assert.Equal(t, int64(1), countLogs(t))
	assert.Zero(t, task.Quota)
}

func TestReconcileTaskRefundsConcurrentAttemptsRefundOnce(t *testing.T) {
	truncate(t)

	const userID, initialQuota, taskQuota = 8, 5000, 1300
	seedUser(t, userID, initialQuota)
	seedChannel(t, userID)
	require.NoError(t, model.DB.Model(&model.User{}).Where("id = ?", userID).
		Updates(map[string]any{"used_quota": taskQuota, "request_count": 1}).Error)
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", userID).Update("used_quota", taskQuota).Error)
	operationKey := "async:concurrent-refund-recovery:initial"
	_, applied, err := model.ApplyBillingOperation(model.BillingOperationInput{
		IdempotencyKey: operationKey,
		Kind:           model.BillingOperationInitial,
		UserID:         userID,
		BillingSource:  BillingSourceWallet,
		Delta:          taskQuota,
		ChargedQuota:   taskQuota,
		ReferenceKey:   operationKey,
	})
	require.NoError(t, err)
	require.True(t, applied)

	task := makeTask(userID, userID, taskQuota, 0, BillingSourceWallet, 0)
	task.TaskID = "concurrent_refund_recovery"
	task.Status = model.TaskStatusFailure
	task.Progress = "100%"
	task.FailReason = "upstream failed"
	task.PrivateData.BillingOperationKey = "concurrent-refund-recovery"
	require.NoError(t, model.DB.Create(task).Error)

	start := make(chan struct{})
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			ReconcileTaskRefunds(context.Background())
		}()
	}
	close(start)
	wg.Wait()

	var user model.User
	var channel model.Channel
	require.NoError(t, model.DB.First(&user, userID).Error)
	require.NoError(t, model.DB.First(&channel, userID).Error)
	assert.Zero(t, user.UsedQuota)
	assert.Zero(t, channel.UsedQuota)
	assert.Equal(t, 1, user.RequestCount)
	assert.Equal(t, initialQuota, getUserQuota(t, userID))
	assert.Zero(t, getTaskQuota(t, task.ID))
	assert.Equal(t, int64(1), countLogs(t))
	var refundCount int64
	require.NoError(t, model.DB.Model(&model.BillingOperation{}).
		Where("idempotency_key = ? AND state = ?", operationKey+":refund", "committed").
		Count(&refundCount).Error)
	assert.Equal(t, int64(1), refundCount)
}

func TestRefundTaskQuotaReversesSubscriptionWalletOverage(t *testing.T) {
	truncate(t)

	const userID, subscriptionID, initialQuota, taskQuota = 9, 9, 5000, 1200
	seedUser(t, userID, initialQuota)
	seedSubscription(t, subscriptionID, userID, 1000, 1000)
	operationKey := "async:wallet-overage-refund:initial"
	_, applied, err := model.ApplyBillingOperation(model.BillingOperationInput{
		IdempotencyKey:         operationKey,
		Kind:                   model.BillingOperationInitial,
		UserID:                 userID,
		OverageSubscriptionID:  subscriptionID,
		OverageUsageGeneration: 1,
		BillingSource:          BillingSourceWallet,
		Delta:                  taskQuota,
		ChargedQuota:           taskQuota,
		ReferenceKey:           operationKey,
	})
	require.NoError(t, err)
	require.True(t, applied)
	assert.Equal(t, initialQuota-taskQuota, getUserQuota(t, userID))
	assert.EqualValues(t, taskQuota, getSubscriptionOverage(t, subscriptionID))

	task := makeTask(userID, 0, taskQuota, 0, BillingSourceWallet, 0)
	task.Status = model.TaskStatusFailure
	task.PrivateData.BillingOperationKey = "wallet-overage-refund"
	require.NoError(t, model.DB.Create(task).Error)

	require.True(t, RefundTaskQuota(context.Background(), task, "provider failed"))
	assert.Equal(t, initialQuota, getUserQuota(t, userID))
	assert.Zero(t, getSubscriptionOverage(t, subscriptionID))
	assert.Zero(t, getTaskQuota(t, task.ID))
}

func TestRefundTaskQuotaDoesNotMutateNewerOverageGeneration(t *testing.T) {
	truncate(t)

	const userID, subscriptionID, initialQuota, taskQuota = 10, 10, 5000, 1200
	seedUser(t, userID, initialQuota)
	seedSubscription(t, subscriptionID, userID, 1000, 1000)
	operationKey := "async:stale-wallet-overage-refund:initial"
	_, applied, err := model.ApplyBillingOperation(model.BillingOperationInput{
		IdempotencyKey:         operationKey,
		Kind:                   model.BillingOperationInitial,
		UserID:                 userID,
		OverageSubscriptionID:  subscriptionID,
		OverageUsageGeneration: 1,
		BillingSource:          BillingSourceWallet,
		Delta:                  taskQuota,
		ChargedQuota:           taskQuota,
		ReferenceKey:           operationKey,
	})
	require.NoError(t, err)
	require.True(t, applied)
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", subscriptionID).
		Updates(map[string]any{"overage_used": 400, "usage_generation": 2}).Error)

	task := makeTask(userID, 0, taskQuota, 0, BillingSourceWallet, 0)
	task.Status = model.TaskStatusFailure
	task.PrivateData.BillingOperationKey = "stale-wallet-overage-refund"
	require.NoError(t, model.DB.Create(task).Error)

	require.True(t, RefundTaskQuota(context.Background(), task, "provider failed after period reset"))
	assert.Equal(t, initialQuota, getUserQuota(t, userID))
	assert.EqualValues(t, 400, getSubscriptionOverage(t, subscriptionID))
	assert.Zero(t, getTaskQuota(t, task.ID))
}

// ===========================================================================
// RecalculateTaskQuota tests
// ===========================================================================

func TestRecalculate_PositiveDelta(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 10, 10, 10
	const initQuota, preConsumed = 10000, 2000
	const actualQuota = 3000 // under-charged by 1000
	const tokenRemain = 5000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-recalc-pos", tokenRemain)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)

	RecalculateTaskQuota(ctx, task, actualQuota, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "adaptor adjustment"})

	// User quota should decrease by the delta (1000 additional charge)
	assert.Equal(t, initQuota-(actualQuota-preConsumed), getUserQuota(t, userID))

	// Token should also be charged the delta
	assert.Equal(t, tokenRemain-(actualQuota-preConsumed), getTokenRemainQuota(t, tokenID))

	// task.Quota should be updated to actualQuota
	assert.Equal(t, actualQuota, task.Quota)

	// Log type should be Consume (additional charge)
	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, model.LogTypeConsume, log.Type)
	assert.Equal(t, actualQuota-preConsumed, log.Quota)
}

func TestRecalculate_NegativeDelta(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 11, 11, 11
	const initQuota, preConsumed = 10000, 5000
	const actualQuota = 3000 // over-charged by 2000
	const tokenRemain = 5000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-recalc-neg", tokenRemain)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)

	RecalculateTaskQuota(ctx, task, actualQuota, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "adaptor adjustment"})

	// User quota should increase by abs(delta) = 2000 (refund overpayment)
	assert.Equal(t, initQuota+(preConsumed-actualQuota), getUserQuota(t, userID))

	// Token should be refunded the difference
	assert.Equal(t, tokenRemain+(preConsumed-actualQuota), getTokenRemainQuota(t, tokenID))

	// task.Quota updated
	assert.Equal(t, actualQuota, task.Quota)

	// Log type should be Refund
	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, model.LogTypeRefund, log.Type)
	assert.Equal(t, preConsumed-actualQuota, log.Quota)
}

// Settlement and failure-refund logs publish a structured summary tied to
// the task, so users see pre-charge, final charge and refund in their own
// locale; the pricing formula is visible to admins only.
func TestTaskSettlementLogsPublishSummary(t *testing.T) {
	const userID, tokenID, channelID = 15, 15, 15
	for _, tt := range []struct {
		name     string
		run      func(task *model.Task)
		logType  int
		quota    int
		summary  map[string]interface{}
		adminHas string
	}{
		{
			name: "token usage refund",
			// 1000 tokens × 2.5 × 1.2 = 3000 actual against a 5000 pre-charge.
			run: func(task *model.Task) {
				task.PrivateData.BillingContext = &model.TaskBillingContext{ModelRatio: 2.5, GroupRatio: 1.2, OriginModelName: "test-model"}
				require.True(t, RecalculateTaskQuotaByTokens(context.Background(), task, 1000))
			},
			logType:  model.LogTypeRefund,
			quota:    2000,
			summary:  map[string]interface{}{"reason": TaskSettlementTokenUsage, "pre_consumed_quota": 5000.0, "actual_quota": 3000.0, "delta": -2000.0, "usage_tokens": 1000.0},
			adminHas: "modelRatio=2.5000",
		},
		{
			name: "failure refund",
			run: func(task *model.Task) {
				require.True(t, RefundTaskQuota(context.Background(), task, "upstream failed"))
			},
			logType: model.LogTypeRefund,
			quota:   5000,
			summary: map[string]interface{}{"reason": TaskSettlementTaskFailed, "pre_consumed_quota": 5000.0, "actual_quota": 0.0, "delta": -5000.0},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			truncate(t)
			seedUser(t, userID, 10000)
			seedToken(t, tokenID, userID, "sk-settle-log", 5000)
			seedChannel(t, channelID)
			task := makeTask(userID, channelID, 5000, tokenID, BillingSourceWallet, 0)
			require.NoError(t, model.DB.Create(task).Error)

			tt.run(task)

			raw := getLastLog(t)
			require.NotNil(t, raw)
			assert.Equal(t, tt.logType, raw.Type)
			assert.Equal(t, tt.quota, raw.Quota)
			assert.Empty(t, raw.Content, "clients render other.settlement in their locale")
			rawOther, err := common.StrToMap(raw.Other)
			require.NoError(t, err)
			if tt.adminHas != "" {
				assert.Contains(t, rawOther["admin_info"].(map[string]interface{})["settlement_detail"], tt.adminHas)
			}

			logs, _, err := model.GetUserLogs(userID, model.LogTypeRefund, 0, 0, "", "", 0, 10, "", "", "")
			require.NoError(t, err)
			require.Len(t, logs, 1)
			other, err := common.StrToMap(logs[0].Other)
			require.NoError(t, err)
			assert.Equal(t, task.TaskID, other["task_id"])
			assert.Equal(t, tt.summary, other["settlement"])
			assert.NotContains(t, other, "admin_info")
		})
	}
}

func TestRecalculate_ZeroDelta(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID = 12
	const initQuota, preConsumed = 10000, 3000

	seedUser(t, userID, initQuota)

	task := makeTask(userID, 0, preConsumed, 0, BillingSourceWallet, 0)

	RecalculateTaskQuota(ctx, task, preConsumed, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "exact match"})

	// No change to user quota
	assert.Equal(t, initQuota, getUserQuota(t, userID))

	// No log created (delta is zero)
	assert.Equal(t, int64(0), countLogs(t))
}

func TestRecalculate_ActualQuotaZero(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID = 13
	const initQuota = 10000

	seedUser(t, userID, initQuota)

	task := makeTask(userID, 0, 5000, 0, BillingSourceWallet, 0)

	RecalculateTaskQuota(ctx, task, 0, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "zero actual"})

	// No change (early return)
	assert.Equal(t, initQuota, getUserQuota(t, userID))
	assert.Equal(t, int64(0), countLogs(t))
}

func TestRecalculate_Subscription_NegativeDelta(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID, subID = 14, 14, 14, 2
	const preConsumed = 5000
	const actualQuota = 2000 // over-charged by 3000
	const subTotal, subUsed int64 = 100000, 50000
	const tokenRemain = 8000

	seedUser(t, userID, 0)
	seedToken(t, tokenID, userID, "sk-sub-recalc", tokenRemain)
	seedChannel(t, channelID)
	seedSubscription(t, subID, userID, subTotal, subUsed)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceSubscription, subID)

	RecalculateTaskQuota(ctx, task, actualQuota, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "subscription over-charge"})

	// Subscription used should decrease by delta (refund 3000)
	assert.Equal(t, subUsed-int64(preConsumed-actualQuota), getSubscriptionUsed(t, subID))

	// Token refunded
	assert.Equal(t, tokenRemain+(preConsumed-actualQuota), getTokenRemainQuota(t, tokenID))

	assert.Equal(t, actualQuota, task.Quota)

	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, model.LogTypeRefund, log.Type)
}

// ===========================================================================
// CAS + Billing integration tests
// Simulates the flow in updateVideoSingleTask (service/task_polling.go)
// ===========================================================================

// simulatePollBilling reproduces the CAS + billing logic from updateVideoSingleTask.
// It takes a persisted task (already in DB), applies the new status, and performs
// the conditional update + billing exactly as the polling loop does.
func simulatePollBilling(ctx context.Context, task *model.Task, newStatus model.TaskStatus, actualQuota int) {
	snap := task.Snapshot()

	shouldRefund := false
	shouldSettle := false
	quota := task.Quota

	task.Status = newStatus
	switch string(newStatus) {
	case model.TaskStatusSuccess:
		task.Progress = "100%"
		task.FinishTime = 9999
		shouldSettle = true
	case model.TaskStatusFailure:
		task.Progress = "100%"
		task.FinishTime = 9999
		task.FailReason = "upstream error"
		if quota != 0 {
			shouldRefund = true
		}
	default:
		task.Progress = "50%"
	}

	isDone := task.Status == model.TaskStatus(model.TaskStatusSuccess) || task.Status == model.TaskStatus(model.TaskStatusFailure)
	if isDone && snap.Status != task.Status {
		won, err := task.UpdateIfUnchanged(snap)
		if err != nil {
			shouldRefund = false
			shouldSettle = false
		} else if !won {
			shouldRefund = false
			shouldSettle = false
		}
	} else if !snap.Equal(task.Snapshot()) {
		_, _ = task.UpdateIfUnchanged(snap)
	}

	if shouldSettle && actualQuota > 0 {
		RecalculateTaskQuota(ctx, task, actualQuota, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "test settle"})
	}
	if shouldRefund {
		RefundTaskQuota(ctx, task, task.FailReason)
	}
}

func TestCASGuardedRefund_Win(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 20, 20, 20
	const initQuota, preConsumed = 10000, 4000
	const tokenRemain = 6000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-cas-refund-win", tokenRemain)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)
	task.Status = model.TaskStatus(model.TaskStatusInProgress)
	require.NoError(t, model.DB.Create(task).Error)

	simulatePollBilling(ctx, task, model.TaskStatus(model.TaskStatusFailure), 0)

	// CAS wins: task in DB should now be FAILURE
	var reloaded model.Task
	require.NoError(t, model.DB.First(&reloaded, task.ID).Error)
	assert.EqualValues(t, model.TaskStatusFailure, reloaded.Status)

	// Refund should have happened
	assert.Equal(t, initQuota+preConsumed, getUserQuota(t, userID))
	assert.Equal(t, tokenRemain+preConsumed, getTokenRemainQuota(t, tokenID))

	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, model.LogTypeRefund, log.Type)
}

func TestCASGuardedRefund_Lose(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 21, 21, 21
	const initQuota, preConsumed = 10000, 4000
	const tokenRemain = 6000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-cas-refund-lose", tokenRemain)
	seedChannel(t, channelID)

	// Create task with IN_PROGRESS in DB
	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)
	task.Status = model.TaskStatus(model.TaskStatusInProgress)
	require.NoError(t, model.DB.Create(task).Error)

	// Simulate another process already transitioning to FAILURE
	model.DB.Model(&model.Task{}).Where("id = ?", task.ID).Update("status", model.TaskStatusFailure)

	// Our process still has the old in-memory state (IN_PROGRESS) and tries to transition
	// task.Status is still IN_PROGRESS in the snapshot
	simulatePollBilling(ctx, task, model.TaskStatus(model.TaskStatusFailure), 0)

	// CAS lost: user quota should NOT change (no double refund)
	assert.Equal(t, initQuota, getUserQuota(t, userID))
	assert.Equal(t, tokenRemain, getTokenRemainQuota(t, tokenID))

	// No billing log should be created
	assert.Equal(t, int64(0), countLogs(t))
}

func TestCASGuardedSettle_Win(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 22, 22, 22
	const initQuota, preConsumed = 10000, 5000
	const actualQuota = 3000 // over-charged, should get partial refund
	const tokenRemain = 8000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-cas-settle-win", tokenRemain)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)
	task.Status = model.TaskStatus(model.TaskStatusInProgress)
	require.NoError(t, model.DB.Create(task).Error)

	simulatePollBilling(ctx, task, model.TaskStatus(model.TaskStatusSuccess), actualQuota)

	// CAS wins: task should be SUCCESS
	var reloaded model.Task
	require.NoError(t, model.DB.First(&reloaded, task.ID).Error)
	assert.EqualValues(t, model.TaskStatusSuccess, reloaded.Status)

	// Settlement should refund the over-charge (5000 - 3000 = 2000 back to user)
	assert.Equal(t, initQuota+(preConsumed-actualQuota), getUserQuota(t, userID))
	assert.Equal(t, tokenRemain+(preConsumed-actualQuota), getTokenRemainQuota(t, tokenID))

	// task.Quota should be updated to actualQuota
	assert.Equal(t, actualQuota, task.Quota)
}

func TestNonTerminalUpdate_NoBilling(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, channelID = 23, 23
	const initQuota, preConsumed = 10000, 3000

	seedUser(t, userID, initQuota)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, 0, BillingSourceWallet, 0)
	task.Status = model.TaskStatus(model.TaskStatusInProgress)
	task.Progress = "20%"
	require.NoError(t, model.DB.Create(task).Error)

	// Simulate a non-terminal poll update (still IN_PROGRESS, progress changed)
	simulatePollBilling(ctx, task, model.TaskStatus(model.TaskStatusInProgress), 0)

	// User quota should NOT change
	assert.Equal(t, initQuota, getUserQuota(t, userID))

	// No billing log
	assert.Equal(t, int64(0), countLogs(t))

	// Task progress should be updated in DB
	var reloaded model.Task
	require.NoError(t, model.DB.First(&reloaded, task.ID).Error)
	assert.Equal(t, "50%", reloaded.Progress)
}

// ===========================================================================
// Mock adaptor for settleTaskBillingOnComplete tests
// ===========================================================================

type mockAdaptor struct {
	adjustReturn int
}

func (m *mockAdaptor) Init(_ *relaycommon.RelayInfo) {}
func (m *mockAdaptor) FetchTask(string, string, map[string]any, string) (*http.Response, error) {
	return nil, nil
}
func (m *mockAdaptor) ParseTaskResult([]byte) (*relaycommon.TaskInfo, error) { return nil, nil }
func (m *mockAdaptor) AdjustBillingOnComplete(_ *model.Task, _ *relaycommon.TaskInfo) int {
	return m.adjustReturn
}

// ===========================================================================
// PerCallBilling tests — settleTaskBillingOnComplete
// ===========================================================================

func TestSeedanceDurationSettlement(t *testing.T) {
	const precharge = 5000 // 5 seconds at 720p, $0.004/s with a 0.5 group ratio
	for _, tc := range []struct {
		name, result  string
		want, seconds int
	}{
		{"shorter", `{"duration":3,"resolution":"720p"}`, 3000, 3},
		{"longer", `{"duration":8}`, 8000, 8},
		{"changed resolution", `{"seconds":"4","size":"1920x1080"}`, 10000, 4},
		{"unchanged", `{"duration":5}`, precharge, 5},
		{"missing duration", `{"resolution":"1080p"}`, precharge, 0},
		{"invalid duration", `{"duration":-1}`, precharge, 0},
		{"oversized duration", `{"duration":3601}`, precharge, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			truncate(t)
			seedUser(t, 901, 10000)
			seedToken(t, 901, 901, "seedance-settle", 8000)
			seedChannel(t, 901)
			task := makeTask(901, 901, precharge, 901, BillingSourceWallet, 0)
			task.PreConsumedQuota = precharge
			task.Status = model.TaskStatusSuccess
			task.Data = []byte(tc.result)
			task.PrivateData.BillingContext = &model.TaskBillingContext{
				OriginModelName: "dreamina-seedance-2-5", PerCallBilling: true,
				ModelPrice: 0.004, GroupRatio: 0.5, QuotaPerSecond: 1000, OtherRatios: map[string]float64{"seconds": 5},
			}
			task.PrivateData.CompletionBilling = &model.TaskCompletionBilling{TotalTokens: 108900}
			require.NoError(t, model.DB.Create(task).Error)
			ReconcileTaskRefunds(context.Background())
			ReconcileTaskRefunds(context.Background())
			var row model.Task
			require.NoError(t, model.DB.First(&row, task.ID).Error)
			assert.True(t, row.BillingSettled)
			assert.Equal(t, precharge, row.PreConsumedQuota)
			assert.Equal(t, tc.want, row.Quota)
			assert.Equal(t, 10000+precharge-tc.want, getUserQuota(t, 901))
			assert.Equal(t, 8000+precharge-tc.want, getTokenRemainQuota(t, 901))
			if tc.want == precharge {
				assert.Zero(t, countLogs(t))
				return
			}
			require.Equal(t, int64(1), countLogs(t))
			other, err := common.StrToMap(getLastLog(t).Other)
			require.NoError(t, err)
			assert.Equal(t, float64(tc.seconds), other["seconds"])
		})
	}
}

func TestSettle_PerCallBilling_SkipsAdaptorAdjust(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 30, 30, 30
	const initQuota, preConsumed = 10000, 5000
	const tokenRemain = 8000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-percall-adaptor", tokenRemain)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)
	task.PrivateData.BillingContext.PerCallBilling = true

	adaptor := &mockAdaptor{adjustReturn: 2000}
	taskResult := &relaycommon.TaskInfo{Status: model.TaskStatusSuccess}

	settleTaskBillingOnComplete(ctx, adaptor, task, taskResult)

	// Per-call: no adjustment despite adaptor returning 2000
	assert.Equal(t, initQuota, getUserQuota(t, userID))
	assert.Equal(t, tokenRemain, getTokenRemainQuota(t, tokenID))
	assert.Equal(t, preConsumed, task.Quota)
	assert.Equal(t, int64(0), countLogs(t))
}

func TestSettle_PerCallBilling_SkipsTotalTokens(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 31, 31, 31
	const initQuota, preConsumed = 10000, 4000
	const tokenRemain = 7000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-percall-tokens", tokenRemain)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)
	task.PrivateData.BillingContext.PerCallBilling = true

	adaptor := &mockAdaptor{adjustReturn: 0}
	taskResult := &relaycommon.TaskInfo{Status: model.TaskStatusSuccess, TotalTokens: 9999}

	settleTaskBillingOnComplete(ctx, adaptor, task, taskResult)

	// Per-call: no recalculation by tokens
	assert.Equal(t, initQuota, getUserQuota(t, userID))
	assert.Equal(t, tokenRemain, getTokenRemainQuota(t, tokenID))
	assert.Equal(t, preConsumed, task.Quota)
	assert.Equal(t, int64(0), countLogs(t))
}

func TestSettle_NonPerCallBilling_AppliesAdaptorAdjustment(t *testing.T) {
	truncate(t)
	ctx := context.Background()

	const userID, tokenID, channelID = 32, 32, 32
	const initQuota, preConsumed = 10000, 5000
	const adaptorQuota = 3000
	const tokenRemain = 8000

	seedUser(t, userID, initQuota)
	seedToken(t, tokenID, userID, "sk-nonpercall-adj", tokenRemain)
	seedChannel(t, channelID)

	task := makeTask(userID, channelID, preConsumed, tokenID, BillingSourceWallet, 0)
	// PerCallBilling defaults to false

	adaptor := &mockAdaptor{adjustReturn: adaptorQuota}
	taskResult := &relaycommon.TaskInfo{Status: model.TaskStatusSuccess}

	settleTaskBillingOnComplete(ctx, adaptor, task, taskResult)

	// This legacy task's pre-charge predates the journal. Backfill records that
	// charge with a zero delta, so settlement applies only the 2000 refund and
	// must not replay the original charge.
	assert.Equal(t, initQuota+(preConsumed-adaptorQuota), getUserQuota(t, userID))
	assert.Equal(t, tokenRemain+(preConsumed-adaptorQuota), getTokenRemainQuota(t, tokenID))
	assert.Equal(t, adaptorQuota, task.Quota)

	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, model.LogTypeRefund, log.Type)
}

func TestTaskSettlementRetryDelayBacksOffAndCaps(t *testing.T) {
	for _, tc := range []struct {
		reason   string
		attempts int
		want     int64
	}{
		{TaskBillingRetryWalletInsufficient, 1, 60},
		{TaskBillingRetryWalletInsufficient, 2, 120},
		{TaskBillingRetryWalletInsufficient, 5, 960},
		{TaskBillingRetryWalletInsufficient, 6, 1800},
		{TaskBillingRetryTokenInsufficient, 100, 1800},
		{TaskBillingRetryError, 1, 15},
		{TaskBillingRetryError, 5, 240},
		{TaskBillingRetryError, 100, 300},
		{"", 1, 15},
	} {
		assert.Equal(t, tc.want, taskBillingRetryDelay(tc.attempts, tc.reason), "%s attempt %d", tc.reason, tc.attempts)
	}
}

func TestTaskSettlementInsufficientWalletBacksOffThenRecoversOnce(t *testing.T) {
	truncate(t)
	const userID = 960
	now := time.Now().Unix()
	previousNow := taskBillingNow
	taskBillingNow = func() int64 { return now }
	t.Cleanup(func() { taskBillingNow = previousNow })

	seedUser(t, userID, 100)
	task := makeTask(userID, 0, 1000, 0, BillingSourceWallet, 0)
	task.PrivateData.BillingOperationKey = "insufficient-wallet-settlement"
	_, err := taskInitialBillingOperation(task)
	require.NoError(t, err)
	task.Status = model.TaskStatusSuccess
	task.Progress = "100%"
	task.PrivateData.CompletionBilling = &model.TaskCompletionBilling{Quota: 1600}
	require.NoError(t, model.DB.Save(task).Error)

	persisted := func() model.Task {
		var row model.Task
		require.NoError(t, model.DB.First(&row, task.ID).Error)
		return row
	}
	countOps := func(kind string) int64 {
		var count int64
		require.NoError(t, model.DB.Model(&model.BillingOperation{}).Where("kind = ?", kind).Count(&count).Error)
		return count
	}

	// Inline settlement after the terminal CAS cannot cover the +600 delta.
	settleTaskBillingOnComplete(context.Background(), nil, task, nil)
	row := persisted()
	assert.False(t, row.BillingSettled, "debt must stay pending")
	assert.Equal(t, 1000, row.Quota, "precharge retained")
	require.NotNil(t, row.PrivateData.CompletionBilling)
	assert.Equal(t, 1600, row.PrivateData.CompletionBilling.Quota, "final usage retained for recovery")
	assert.Equal(t, 1, row.BillingAttempts)
	assert.Equal(t, TaskBillingRetryWalletInsufficient, row.BillingRetryReason)
	assert.Equal(t, now+60, row.BillingNextAt)
	assert.Equal(t, 100, getUserQuota(t, userID))
	assert.Zero(t, countOps(model.BillingOperationSettle))
	assert.Zero(t, countLogs(t))

	// Reconcile passes before the retry is due do not attempt again.
	assert.False(t, model.HasPendingTerminalTaskSettlements())
	for range 5 {
		ReconcileTaskRefunds(context.Background())
	}
	assert.Equal(t, 1, persisted().BillingAttempts, "no hot retry while backing off")

	// A due retry that still lacks funds doubles the backoff.
	now += 60
	ReconcileTaskRefunds(context.Background())
	ReconcileTaskRefunds(context.Background())
	row = persisted()
	assert.Equal(t, 2, row.BillingAttempts)
	assert.Equal(t, now+120, row.BillingNextAt)
	assert.False(t, row.BillingSettled)
	assert.Equal(t, 100, getUserQuota(t, userID))

	// Funds arrive; recovery waits for the scheduled retry, then settles once.
	require.NoError(t, model.DB.Model(&model.User{}).Where("id = ?", userID).Update("quota", 1000).Error)
	now += 60
	ReconcileTaskRefunds(context.Background())
	assert.False(t, persisted().BillingSettled)
	now += 60
	ReconcileTaskRefunds(context.Background())
	row = persisted()
	assert.True(t, row.BillingSettled)
	assert.Equal(t, 1600, row.Quota)
	assert.Zero(t, row.BillingNextAt)
	assert.Empty(t, row.BillingRetryReason)
	assert.Equal(t, 2, row.BillingAttempts, "failed attempt history is kept for audit")
	assert.Equal(t, 400, getUserQuota(t, userID))
	assert.EqualValues(t, 1, countLogs(t))
	log := getLastLog(t)
	require.NotNil(t, log)
	assert.Equal(t, 600, log.Quota)

	// Later passes and a replayed inline settlement never charge again.
	now += 3600
	ReconcileTaskRefunds(context.Background())
	settleTaskBillingOnComplete(context.Background(), nil, task, nil)
	assert.Equal(t, 400, getUserQuota(t, userID))
	assert.EqualValues(t, 1, countLogs(t))
	assert.EqualValues(t, 1, countOps(model.BillingOperationSettle))
}

func TestTaskUsageAdjustmentsAreNetAndIdempotent(t *testing.T) {
	for _, source := range []string{BillingSourceWallet, BillingSourceSubscription} {
		for _, target := range []int{150, 60, 100, 0} {
			t.Run(fmt.Sprintf("%s/%d", source, target), func(t *testing.T) {
				truncate(t)
				seedUser(t, 970, 900)
				seedChannel(t, 970)
				seedToken(t, 970, 970, "task-usage-token", 900)
				seedSubscription(t, 970, 970, 1000, 100)
				require.NoError(t, model.DB.Model(&model.User{}).Where("id = ?", 970).
					Updates(map[string]any{"used_quota": 140, "request_count": 7}).Error)
				require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", 970).Update("used_quota", 160).Error)
				task := makeTask(970, 970, 100, 970, source, 970)
				require.NoError(t, model.DB.Create(task).Error)
				stale := *task
				for _, attempt := range []*model.Task{task, &stale} {
					if target == 0 {
						require.True(t, RefundTaskQuota(context.Background(), attempt, "usage refund"))
					} else {
						RecalculateTaskQuota(context.Background(), attempt, target, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "usage settlement"})
					}
				}
				var user model.User
				var channel model.Channel
				require.NoError(t, model.DB.First(&user, 970).Error)
				require.NoError(t, model.DB.First(&channel, 970).Error)
				assert.Equal(t, 40+target, user.UsedQuota)
				assert.EqualValues(t, 60+target, channel.UsedQuota)
				assert.Equal(t, 7, user.RequestCount)
				assert.Equal(t, target, getTaskQuota(t, task.ID))
				assert.Equal(t, 1000-target, getTokenRemainQuota(t, 970))
				if source == BillingSourceWallet {
					assert.Equal(t, 1000-target, user.Quota)
					assert.EqualValues(t, 100, getSubscriptionUsed(t, 970))
				} else {
					assert.Equal(t, 900, user.Quota)
					assert.EqualValues(t, target, getSubscriptionUsed(t, 970))
				}
				// Refund the committed charge, not a stale task's original quota.
				stale.Quota = 100
				require.True(t, RefundTaskQuota(context.Background(), &stale, "refund after settlement"))
				require.NoError(t, model.DB.First(&user, 970).Error)
				require.NoError(t, model.DB.First(&channel, 970).Error)
				assert.Equal(t, 40, user.UsedQuota)
				assert.EqualValues(t, 60, channel.UsedQuota)
				assert.Equal(t, 7, user.RequestCount)
			})
		}
	}
}

func TestTaskUsageAdjustmentFailureAndRecovery(t *testing.T) {
	for _, target := range []int{150, 0} {
		for _, failingTable := range []string{"channels", "tasks"} {
			t.Run(fmt.Sprintf("%d/%s", target, failingTable), func(t *testing.T) {
				truncate(t)
				seedUser(t, 971, 900)
				seedChannel(t, 971)
				require.NoError(t, model.DB.Model(&model.User{}).Where("id = ?", 971).
					Updates(map[string]any{"used_quota": 100, "request_count": 1}).Error)
				require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", 971).Update("used_quota", 100).Error)
				task := makeTask(971, 971, 100, 0, BillingSourceWallet, 0)
				require.NoError(t, model.DB.Create(task).Error)
				const callback = "test:task_usage_failure"
				require.NoError(t, model.DB.Callback().Update().Before("gorm:update").Register(callback, func(tx *gorm.DB) {
					if tx.Statement.Table == failingTable {
						tx.AddError(errors.New("injected write failure"))
					}
				}))
				t.Cleanup(func() { model.DB.Callback().Update().Remove(callback) })
				if target == 0 {
					assert.False(t, RefundTaskQuota(context.Background(), task, "failed write"))
				} else {
					RecalculateTaskQuota(context.Background(), task, target, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "failed write"})
				}
				// Channel failure rolls back funding and user usage. Task projection
				// failure happens after the journal and usage transaction commits.
				want := target
				if failingTable == "channels" {
					want = 100
				}
				var user model.User
				var channel model.Channel
				require.NoError(t, model.DB.First(&user, 971).Error)
				require.NoError(t, model.DB.First(&channel, 971).Error)
				assert.Equal(t, want, user.UsedQuota)
				assert.EqualValues(t, want, channel.UsedQuota)
				assert.Equal(t, 1000-want, user.Quota)
				require.NoError(t, model.DB.Callback().Update().Remove(callback))
				for range 2 {
					if target == 0 {
						require.True(t, RefundTaskQuota(context.Background(), task, "retry"))
					} else {
						RecalculateTaskQuota(context.Background(), task, target, TaskSettlement{Reason: TaskSettlementAdaptorAdjust, Detail: "retry"})
					}
				}
				require.NoError(t, model.DB.First(&user, 971).Error)
				require.NoError(t, model.DB.First(&channel, 971).Error)
				assert.Equal(t, target, user.UsedQuota)
				assert.EqualValues(t, target, channel.UsedQuota)
				assert.Equal(t, 1000-target, user.Quota)
				assert.Equal(t, 1, user.RequestCount)
				assert.Equal(t, target, getTaskQuota(t, task.ID))
			})
		}
	}
}

func TestTaskSettlementRetryClaimIsExclusive(t *testing.T) {
	truncate(t)
	seedUser(t, 961, 0)
	task := makeTask(961, 0, 100, 0, BillingSourceWallet, 0)
	task.Status = model.TaskStatusSuccess
	require.NoError(t, model.DB.Create(task).Error)
	stale := *task
	const now = int64(1_800_000_000)

	claimed, err := task.ClaimBillingRetry(now, now+15)
	require.NoError(t, err)
	assert.True(t, claimed)
	claimed, err = stale.ClaimBillingRetry(now, now+15)
	require.NoError(t, err)
	assert.False(t, claimed, "a concurrent reconciler must not attempt the same retry")
	claimed, err = stale.ClaimBillingRetry(now+15, now+30)
	require.NoError(t, err)
	assert.True(t, claimed, "an expired lease is reclaimable after a crash")
}
