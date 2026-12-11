package service

import (
	"fmt"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func createExclusionChannel(t *testing.T, db *gorm.DB, id int, groups []string, modelName string, priority int64) {
	t.Helper()
	weight := uint(100)
	require.NoError(t, db.Create(&model.Channel{
		Id:       id,
		Type:     constant.ChannelTypeOpenAI,
		Key:      fmt.Sprintf("key-%d", id),
		Status:   common.ChannelStatusEnabled,
		Name:     fmt.Sprintf("channel-%d", id),
		Weight:   &weight,
		Models:   modelName,
		Group:    strings.Join(groups, ","),
		Priority: &priority,
	}).Error)
	for _, group := range groups {
		require.NoError(t, db.Create(&model.Ability{
			Group:     group,
			Model:     modelName,
			ChannelId: id,
			Enabled:   true,
			Priority:  &priority,
			Weight:    weight,
		}).Error)
	}
}

// useDatabaseChannelSelection disables the memory cache so selection goes
// through the abilities table, initializing dialect column names on the test DB.
func useDatabaseChannelSelection(t *testing.T) {
	t.Helper()
	originalLogDB := model.LOG_DB
	t.Cleanup(func() { model.LOG_DB = originalLogDB })
	t.Setenv("LOG_SQL_DSN", "")
	require.NoError(t, model.InitLogDB())
	common.MemoryCacheEnabled = false
}

func newExclusionRetryContext(userGroup string) *gin.Context {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, userGroup)
	return ctx
}

// recordAttempt mirrors controller.addUsedChannel.
func recordAttempt(ctx *gin.Context, channel *model.Channel) {
	ctx.Set("use_channel", append(ctx.GetStringSlice("use_channel"), strconv.Itoa(channel.Id)))
}

// saveSingleModelRoute routes modelName through the given tiers of channel IDs,
// every member with the same weight.
func saveSingleModelRoute(t *testing.T, modelName string, tiers ...[]int) {
	t.Helper()
	route := &model.RouteGroup{Models: []string{modelName}, Enabled: true}
	for _, ids := range tiers {
		tier := model.RouteTier{}
		for _, id := range ids {
			tier.Members = append(tier.Members, model.RouteMember{ChannelID: id, Weight: 100})
		}
		route.Tiers = append(route.Tiers, tier)
	}
	require.NoError(t, model.SaveRouteGroup(route, 1))
}

// A model without an enabled route is never served, whatever its channels.
func TestCacheGetRandomSatisfiedChannelRequiresModelRoute(t *testing.T) {
	db := setupRouteGroupTest(t)
	const modelName = "exclusion-unrouted-model"
	createExclusionChannel(t, db, 4001, []string{"default"}, modelName, 10)
	model.InitChannelCache()

	channel, group, err := CacheGetRandomSatisfiedChannel(&RetryParam{Ctx: newExclusionRetryContext("default"), TokenGroup: "default", ModelName: modelName, RequestPath: "/v1/chat/completions"})
	require.ErrorIs(t, err, ErrModelRouteNotConfigured)
	assert.EqualError(t, err, "model exclusion-unrouted-model has no route configured")
	assert.Nil(t, channel)
	assert.Equal(t, "default", group)

	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{modelName}, Enabled: false, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 4001, Weight: 1}}}}}, 1))
	_, _, err = CacheGetRandomSatisfiedChannel(&RetryParam{Ctx: newExclusionRetryContext("default"), TokenGroup: "default", ModelName: modelName})
	assert.ErrorIs(t, err, ErrModelRouteNotConfigured, "a disabled route does not serve the model")
}

func TestCacheGetRandomSatisfiedChannelRetriesUntriedChannelsThenExhausts(t *testing.T) {
	for _, memoryCache := range []bool{true, false} {
		t.Run(fmt.Sprintf("memory_cache=%v", memoryCache), func(t *testing.T) {
			db := setupRouteGroupTest(t)
			const modelName = "exclusion-retry-model"
			createExclusionChannel(t, db, 4101, []string{"default"}, modelName, 0)
			createExclusionChannel(t, db, 4102, []string{"default"}, modelName, 0)
			createExclusionChannel(t, db, 4103, []string{"default"}, modelName, 0)
			model.InitChannelCache()
			saveSingleModelRoute(t, modelName, []int{4101, 4102}, []int{4103})
			if !memoryCache {
				useDatabaseChannelSelection(t)
			}

			ctx := newExclusionRetryContext("default")
			param := &RetryParam{Ctx: ctx, TokenGroup: "default", ModelName: modelName, RequestPath: "/v1/chat/completions"}

			first, group, err := CacheGetRandomSatisfiedChannel(param)
			require.NoError(t, err)
			require.NotNil(t, first)
			assert.Equal(t, "default", group)
			assert.Contains(t, []int{4101, 4102}, first.Id)
			recordAttempt(ctx, first)

			second, _, err := CacheGetRandomSatisfiedChannel(param)
			require.NoError(t, err)
			require.NotNil(t, second)
			assert.Contains(t, []int{4101, 4102}, second.Id)
			assert.NotEqual(t, first.Id, second.Id, "retry must try the other member of the tier")
			recordAttempt(ctx, second)

			third, _, err := CacheGetRandomSatisfiedChannel(param)
			require.NoError(t, err)
			require.NotNil(t, third)
			assert.Equal(t, 4103, third.Id)
			recordAttempt(ctx, third)

			exhausted, _, err := CacheGetRandomSatisfiedChannel(param)
			require.NoError(t, err)
			assert.Nil(t, exhausted)
		})
	}
}

func TestCacheGetRandomSatisfiedChannelReplaysRejectedSubmission(t *testing.T) {
	db := setupRouteGroupTest(t)
	const modelName = "exclusion-replay-model"
	createExclusionChannel(t, db, 4501, []string{"default"}, modelName, 0)
	createExclusionChannel(t, db, 4502, []string{"default"}, modelName, 0)
	model.InitChannelCache()
	saveSingleModelRoute(t, modelName, []int{4501, 4502})

	ctx := newExclusionRetryContext("default")
	param := &RetryParam{Ctx: ctx, TokenGroup: "default", ModelName: modelName, RequestPath: "/v1/videos"}

	first, _, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, first)
	recordAttempt(ctx, first)

	// An untried channel still wins while one can serve the model.
	param.AllowReplay = true
	second, _, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, second)
	assert.NotEqual(t, first.Id, second.Id, "replay must not preempt failover to an untried channel")
	recordAttempt(ctx, second)

	// Every candidate was attempted: the rejection may be replayed.
	third, _, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, third, "a rejected submission may replay an attempted channel")
	assert.Contains(t, []int{4501, 4502}, third.Id)

	param.AllowReplay = false
	none, _, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	assert.Nil(t, none, "without replay an attempted channel is never selected again")
}

// For the auto token group a route member is used through the first group of
// the auto chain that may use it, and attempted members stay excluded across
// groups.
func TestCacheGetRandomSatisfiedChannelAutoGroupExcludesAcrossGroups(t *testing.T) {
	db := setupRouteGroupTest(t)
	const modelName = "exclusion-auto-model"
	createExclusionChannel(t, db, 4401, []string{"vip"}, modelName, 0)
	// 4402 belongs to both groups and must not be retried in "default" after "vip".
	createExclusionChannel(t, db, 4402, []string{"vip", "default"}, modelName, 0)
	createExclusionChannel(t, db, 4403, []string{"default"}, modelName, 0)
	model.InitChannelCache()
	saveSingleModelRoute(t, modelName, []int{4401, 4402}, []int{4403})

	ctx := newExclusionRetryContext("default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	param := &RetryParam{Ctx: ctx, TokenGroup: "auto", ModelName: modelName, RequestPath: "/v1/chat/completions"}

	selected := make([]int, 0, 3)
	groups := make([]string, 0, 3)
	for attempt := 0; attempt < 3; attempt++ {
		channel, group, err := CacheGetRandomSatisfiedChannel(param)
		require.NoError(t, err)
		require.NotNil(t, channel, "attempt %d", attempt)
		selected = append(selected, channel.Id)
		groups = append(groups, group)
		assert.Equal(t, group, common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
		recordAttempt(ctx, channel)
	}
	assert.ElementsMatch(t, []int{4401, 4402}, selected[:2])
	assert.Equal(t, []string{"vip", "vip", "default"}, groups)
	assert.Equal(t, 4403, selected[2])

	channel, _, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	assert.Nil(t, channel, "every route member was attempted")
}
