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

// Both the memory cache and the database selection paths must exclude channels
// already attempted by the request and pick the highest remaining priority.
func TestGetRandomSatisfiedChannelExcludesAttemptedChannels(t *testing.T) {
	for _, memoryCache := range []bool{true, false} {
		t.Run(fmt.Sprintf("memory_cache=%v", memoryCache), func(t *testing.T) {
			truncateTables(t)
			originalMemoryCache := common.MemoryCacheEnabled
			common.MemoryCacheEnabled = memoryCache
			t.Cleanup(func() {
				common.MemoryCacheEnabled = originalMemoryCache
				DB.Exec("DELETE FROM abilities")
				DB.Exec("DELETE FROM channels")
				if memoryCache {
					InitChannelCache()
				}
			})

			createExclusionTestChannel(t, 3101, "default", 10)
			createExclusionTestChannel(t, 3102, "default", 10)
			createExclusionTestChannel(t, 3103, "default", 5)
			createExclusionTestChannel(t, 3201, "solo", 0)
			if memoryCache {
				InitChannelCache()
			}

			tests := []struct {
				name     string
				group    string
				excluded []int
				want     []int // nil means no channel
			}{
				{name: "initial selection uses highest priority", group: "default", want: []int{3101, 3102}},
				{name: "untried same priority channel comes first", group: "default", excluded: []int{3101}, want: []int{3102}},
				{name: "other same priority channel excluded", group: "default", excluded: []int{3102}, want: []int{3101}},
				{name: "falls back to lower priority after same priority exhausted", group: "default", excluded: []int{3101, 3102}, want: []int{3103}},
				{name: "all channels attempted", group: "default", excluded: []int{3101, 3102, 3103}},
				{name: "unrelated exclusion keeps highest priority", group: "default", excluded: []int{3201}, want: []int{3101, 3102}},
				{name: "single channel initial selection", group: "solo", want: []int{3201}},
				{name: "single channel exhausted", group: "solo", excluded: []int{3201}},
			}
			for _, tt := range tests {
				t.Run(tt.name, func(t *testing.T) {
					channel, err := GetRandomSatisfiedChannel(tt.group, exclusionTestModel, "/v1/chat/completions", tt.excluded...)
					require.NoError(t, err)
					if tt.want == nil {
						assert.Nil(t, channel)
						return
					}
					require.NotNil(t, channel)
					assert.Contains(t, tt.want, channel.Id)
				})
			}
		})
	}
}

// Weight follows one rule on both selection paths: traffic is proportional to
// weight, so a zero weight next to a positive one gets nothing, and channels
// that all weigh zero share traffic equally.
func TestGetRandomSatisfiedChannelWeightRuleMatchesAcrossPaths(t *testing.T) {
	for _, memoryCache := range []bool{true, false} {
		t.Run(fmt.Sprintf("memory_cache=%v", memoryCache), func(t *testing.T) {
			truncateTables(t)
			originalMemoryCache := common.MemoryCacheEnabled
			common.MemoryCacheEnabled = memoryCache
			t.Cleanup(func() {
				common.MemoryCacheEnabled = originalMemoryCache
				DB.Exec("DELETE FROM abilities")
				DB.Exec("DELETE FROM channels")
				if memoryCache {
					InitChannelCache()
				}
			})
			createExclusionTestChannel(t, 3301, "weighted", 0)
			createExclusionTestChannel(t, 3302, "weighted", 0)
			createExclusionTestChannel(t, 3311, "zero", 0)
			createExclusionTestChannel(t, 3312, "zero", 0)
			require.NoError(t, DB.Model(&Channel{}).Where("id IN ?", []int{3302, 3311, 3312}).Update("weight", 0).Error)
			require.NoError(t, DB.Model(&Ability{}).Where("channel_id IN ?", []int{3302, 3311, 3312}).Update("weight", 0).Error)
			if memoryCache {
				InitChannelCache()
			}

			picked := map[int]int{}
			for range 200 {
				weighted, err := GetRandomSatisfiedChannel("weighted", exclusionTestModel, "")
				require.NoError(t, err)
				require.NotNil(t, weighted)
				picked[weighted.Id]++
				zero, err := GetRandomSatisfiedChannel("zero", exclusionTestModel, "")
				require.NoError(t, err)
				require.NotNil(t, zero)
				picked[zero.Id]++
			}
			assert.Equal(t, 200, picked[3301], "weight 0 next to a positive weight gets no traffic")
			assert.Zero(t, picked[3302])
			assert.Positive(t, picked[3311], "all-zero weights share traffic")
			assert.Positive(t, picked[3312], "all-zero weights share traffic")
		})
	}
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

	selected := func(group string) int {
		channel, err := GetRandomSatisfiedChannel(group, exclusionTestModel, "")
		require.NoError(t, err)
		if channel == nil {
			return 0
		}
		return channel.Id
	}
	assert.Equal(t, 3401, selected("orphan"))
	CacheUpdateChannelStatus(3401, common.ChannelStatusAutoDisabled)
	assert.Zero(t, selected("default"))
	CacheUpdateChannelStatus(3401, common.ChannelStatusEnabled)
	assert.Equal(t, 3401, selected("default"), "a re-enabled channel is selectable immediately")
}
