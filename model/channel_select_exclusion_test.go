package model

import (
	"fmt"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const exclusionTestModel = "exclusion-test-model"

func createExclusionTestChannel(t *testing.T, id int, group string, priority int64) {
	t.Helper()
	weight := uint(100)
	require.NoError(t, DB.Create(&Channel{
		Id:       id,
		Type:     constant.ChannelTypeOpenAI,
		Key:      fmt.Sprintf("key-%d", id),
		Status:   common.ChannelStatusEnabled,
		Name:     fmt.Sprintf("channel-%d", id),
		Weight:   &weight,
		Models:   exclusionTestModel,
		Group:    group,
		Priority: &priority,
	}).Error)
	require.NoError(t, DB.Create(&Ability{
		Group:     group,
		Model:     exclusionTestModel,
		ChannelId: id,
		Enabled:   true,
		Priority:  &priority,
		Weight:    weight,
	}).Error)
}

func TestPickWeightedAndWeightShares(t *testing.T) {
	assert.Equal(t, -1, PickWeighted(nil))
	assert.Equal(t, []float64{0.75, 0.25, 0}, WeightShares([]int{3, 1, 0}))
	assert.Equal(t, []float64{0.5, 0.5}, WeightShares([]int{0, -4}), "non-positive weights count as zero")
	for range 50 {
		assert.Equal(t, 1, PickWeighted([]int{0, 5, -1}))
	}
}

// Status changes reach the selection index at once: a re-enabled channel is
// selectable again without waiting for the periodic sync, and a channel whose
// group has no ability rows does not break the cache build.
func TestChannelCacheIndexFollowsStatusChanges(t *testing.T) {
	truncateTables(t)
	originalMemoryCache := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = true
	t.Cleanup(func() {
		common.MemoryCacheEnabled = originalMemoryCache
		DB.Exec("DELETE FROM abilities")
		DB.Exec("DELETE FROM channels")
		InitChannelCache()
	})
	createExclusionTestChannel(t, 3401, "default", 0)
	require.NoError(t, DB.Model(&Channel{}).Where("id = ?", 3401).Update("group", "default,orphan").Error)
	require.NotPanics(t, InitChannelCache)

	assert.True(t, IsChannelEnabledForGroupModel("orphan", exclusionTestModel, 3401))
	CacheUpdateChannelStatus(3401, common.ChannelStatusAutoDisabled)
	assert.False(t, IsChannelEnabledForGroupModel("default", exclusionTestModel, 3401))
	CacheUpdateChannelStatus(3401, common.ChannelStatusEnabled)
	assert.True(t, IsChannelEnabledForGroupModel("default", exclusionTestModel, 3401), "a re-enabled channel is selectable immediately")
}
