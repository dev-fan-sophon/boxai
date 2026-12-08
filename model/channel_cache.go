package model

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/logger"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/samber/lo"
)

var group2model2channels map[string]map[string][]int // enabled channel
var channelsIDM map[int]*Channel                     // all channels include disabled
// channel2advancedCustomConfig caches parsed Advanced Custom (type 58) configs so
// path-aware selection avoids re-parsing JSON per request. Refreshed on full sync.
var channel2advancedCustomConfig map[int]*dto.AdvancedCustomConfig
var channelSyncLock sync.RWMutex

func InitChannelCache() {
	if !common.MemoryCacheEnabled {
		InvalidatePricingCache()
		return
	}
	newChannelId2channel := make(map[int]*Channel)
	newChannel2advancedCustomConfig := make(map[int]*dto.AdvancedCustomConfig)
	var channels []*Channel
	DB.Find(&channels)
	for _, channel := range channels {
		newChannelId2channel[channel.Id] = channel
		if channel.Type == constant.ChannelTypeAdvancedCustom {
			if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
				newChannel2advancedCustomConfig[channel.Id] = config
			}
		}
	}
	newGroup2model2channels := groupModelIndex(newChannelId2channel)

	channelSyncLock.Lock()
	group2model2channels = newGroup2model2channels
	//channelsIDM = newChannelId2channel
	for i, channel := range newChannelId2channel {
		if channel.ChannelInfo.IsMultiKey {
			channel.Keys = channel.GetKeys()
			if channel.ChannelInfo.MultiKeyMode == constant.MultiKeyModePolling {
				if oldChannel, ok := channelsIDM[i]; ok {
					// 存在旧的渠道，如果是多key且轮询，保留轮询索引信息
					if oldChannel.ChannelInfo.IsMultiKey && oldChannel.ChannelInfo.MultiKeyMode == constant.MultiKeyModePolling {
						channel.ChannelInfo.MultiKeyPollingIndex = oldChannel.ChannelInfo.MultiKeyPollingIndex
					}
				}
			}
		}
	}
	channelsIDM = newChannelId2channel
	channel2advancedCustomConfig = newChannel2advancedCustomConfig
	channelSyncLock.Unlock()
	// Lock ordering: InvalidatePricingCache acquires updatePricingLock, and
	// GetPricing (holding updatePricingLock) nests channelSyncLock.RLock via
	// loadPricingAdvancedCustomConfigs. channelSyncLock MUST be released before
	// invalidating the pricing cache, otherwise the reversed order deadlocks.
	InvalidatePricingCache()
	common.SysLog("channels synced from database")
}

func SyncChannelCache(frequency int) {
	for {
		time.Sleep(time.Duration(frequency) * time.Second)
		common.SysLog("syncing channels from database")
		InitChannelCache()
	}
}

// groupModelIndex lists the enabled channels of each group and model, highest
// priority first. Every channel cache change rebuilds it from the cached
// channels, so enabling, disabling or editing a channel takes effect at once.
func groupModelIndex(channels map[int]*Channel) map[string]map[string][]int {
	index := make(map[string]map[string][]int)
	for _, channel := range channels {
		if channel.Status != common.ChannelStatusEnabled {
			continue
		}
		for _, group := range strings.Split(channel.Group, ",") {
			if index[group] == nil {
				index[group] = make(map[string][]int)
			}
			for _, name := range strings.Split(channel.Models, ",") {
				index[group][name] = append(index[group][name], channel.Id)
			}
		}
	}
	for _, model2channels := range index {
		for _, ids := range model2channels {
			slices.SortFunc(ids, func(a, b int) int {
				if priorityA, priorityB := channels[a].GetPriority(), channels[b].GetPriority(); priorityA != priorityB {
					return cmp.Compare(priorityB, priorityA)
				}
				return cmp.Compare(a, b)
			})
		}
	}
	return index
}

// GetRandomSatisfiedChannel selects a channel for group/model among the
// channels that serve the request path and were not attempted yet: the
// highest remaining priority level wins and its channels are drawn by weight
// (see PickWeighted). It returns (nil, nil) when no candidate remains.
func GetRandomSatisfiedChannel(group string, modelName string, requestPath string, excludedChannelIds ...int) (*Channel, error) {
	candidates, err := ChannelCandidates(group, modelName, requestPath)
	if err != nil {
		return nil, err
	}
	candidates = lo.Filter(candidates, func(channel *Channel, _ int) bool {
		return !slices.Contains(excludedChannelIds, channel.Id)
	})
	level := PrimaryChannels(candidates)
	if len(level) == 0 {
		return nil, nil
	}
	return level[PickWeighted(lo.Map(level, func(channel *Channel, _ int) int { return channel.GetWeight() }))], nil
}

// ChannelCandidates lists the enabled channels of group that serve modelName
// (or, when none does, its normalized name) on requestPath. It reads the
// memory cache when enabled and the abilities table otherwise.
func ChannelCandidates(group string, modelName string, requestPath string) ([]*Channel, error) {
	for _, name := range []string{modelName, ratio_setting.FormatMatchingModelName(modelName)} {
		channels, err := enabledGroupModelChannels(group, name)
		if err != nil {
			return nil, err
		}
		candidates := lo.Filter(channels, func(channel *Channel, _ int) bool {
			return ChannelSupportsRequestPath(channel, requestPath, modelName)
		})
		if len(candidates) > 0 {
			return candidates, nil
		}
	}
	return nil, nil
}

func enabledGroupModelChannels(group string, modelName string) ([]*Channel, error) {
	if !common.MemoryCacheEnabled {
		var ids []int
		if err := DB.Model(&Ability{}).Where(map[string]any{"group": group, "model": modelName, "enabled": true}).Pluck("channel_id", &ids).Error; err != nil {
			return nil, err
		}
		var channels []*Channel
		if len(ids) == 0 {
			return channels, nil
		}
		err := DB.Where("id IN ? AND status = ?", ids, common.ChannelStatusEnabled).Order("id ASC").Find(&channels).Error
		return channels, err
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()
	ids := group2model2channels[group][modelName]
	channels := make([]*Channel, 0, len(ids))
	for _, id := range ids {
		channel, ok := channelsIDM[id]
		if !ok {
			return nil, fmt.Errorf("数据库一致性错误，渠道# %d 不存在，请联系管理员修复", id)
		}
		channels = append(channels, channel)
	}
	return channels, nil
}

// PrimaryChannels keeps the channels of the highest priority level, the ones
// priority routing tries first; lower levels only serve as fallbacks.
func PrimaryChannels(channels []*Channel) []*Channel {
	if len(channels) == 0 {
		return nil
	}
	top := slices.MaxFunc(channels, func(a, b *Channel) int { return cmp.Compare(a.GetPriority(), b.GetPriority()) }).GetPriority()
	return lo.Filter(channels, func(channel *Channel, _ int) bool { return channel.GetPriority() == top })
}

// ChannelSupportsRequestPath reports whether a channel can serve the request
// path for the model. Only Advanced Custom channels are path-checked: they
// serve a path only when one of their routes matches it and the model. An
// empty path always passes. Every selection path uses this one check.
func ChannelSupportsRequestPath(channel *Channel, requestPath string, modelName string) bool {
	if channel == nil {
		return false
	}
	if requestPath == "" || channel.Type != constant.ChannelTypeAdvancedCustom {
		return true
	}
	var config *dto.AdvancedCustomConfig
	cached := false
	if common.MemoryCacheEnabled {
		channelSyncLock.RLock()
		// The parsed config is reused only for the cached copy of the channel.
		if channelsIDM[channel.Id] == channel {
			config, cached = channel2advancedCustomConfig[channel.Id], true
		}
		channelSyncLock.RUnlock()
	}
	if !cached {
		config = channel.GetOtherSettings().AdvancedCustom
	}
	return config != nil && config.SupportsPathForModel(requestPath, modelName)
}

func CacheGetChannel(id int) (*Channel, error) {
	if !common.MemoryCacheEnabled {
		return GetChannelById(id, true)
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	c, ok := channelsIDM[id]
	if !ok {
		return nil, fmt.Errorf("渠道# %d，已不存在", id)
	}
	return c, nil
}

func CacheGetChannelInfo(id int) (*ChannelInfo, error) {
	if !common.MemoryCacheEnabled {
		channel, err := GetChannelById(id, true)
		if err != nil {
			return nil, err
		}
		return &channel.ChannelInfo, nil
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	c, ok := channelsIDM[id]
	if !ok {
		return nil, fmt.Errorf("渠道# %d，已不存在", id)
	}
	return &c.ChannelInfo, nil
}

func CacheUpdateChannelStatus(id int, status int) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	defer channelSyncLock.Unlock()
	if channel, ok := channelsIDM[id]; ok {
		channel.Status = status
	}
	group2model2channels = groupModelIndex(channelsIDM)
}

func CacheUpdateChannel(channel *Channel) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	if channel == nil {
		channelSyncLock.Unlock()
		return
	}

	if channelsIDM == nil {
		channelsIDM = make(map[int]*Channel)
	}
	if oldChannel, ok := channelsIDM[channel.Id]; ok {
		logger.LogDebug(nil, "CacheUpdateChannel before: id=%d, name=%s, status=%d, polling_index=%d", channel.Id, channel.Name, channel.Status, oldChannel.ChannelInfo.MultiKeyPollingIndex)
	}
	channelsIDM[channel.Id] = channel
	if channel2advancedCustomConfig == nil {
		channel2advancedCustomConfig = make(map[int]*dto.AdvancedCustomConfig)
	}
	delete(channel2advancedCustomConfig, channel.Id)
	if channel.Type == constant.ChannelTypeAdvancedCustom {
		if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
			channel2advancedCustomConfig[channel.Id] = config
		}
	}
	group2model2channels = groupModelIndex(channelsIDM)
	logger.LogDebug(nil, "CacheUpdateChannel after: id=%d, name=%s, status=%d, polling_index=%d", channel.Id, channel.Name, channel.Status, channel.ChannelInfo.MultiKeyPollingIndex)
	// Lock ordering: do NOT hold channelSyncLock while calling
	// InvalidatePricingCache. GetPricing acquires updatePricingLock first and then
	// channelSyncLock.RLock (via loadPricingAdvancedCustomConfigs); acquiring
	// updatePricingLock while holding channelSyncLock would be an AB-BA deadlock.
	channelSyncLock.Unlock()
	InvalidatePricingCache()
}
