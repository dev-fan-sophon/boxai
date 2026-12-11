package model

import (
	"fmt"
	"sort"
	"strings"

	"sync"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/types"
)

type Pricing struct {
	ModelName   string `json:"model_name"`
	Description string `json:"description,omitempty"`
	Icon        string `json:"icon,omitempty"`
	Tags        string `json:"tags,omitempty"`
	VendorID    int    `json:"vendor_id,omitempty"`
	ModelPrice
	// Official is the provider's published price for the same model.
	Official *OfficialPrice `json:"official,omitempty"`
	// SavingsPercent is how much cheaper the model is than Official.
	SavingsPercent         *int                    `json:"savings_percent,omitempty"`
	EnableGroup            []string                `json:"enable_groups"`
	SupportedEndpointTypes []constant.EndpointType `json:"supported_endpoint_types"`
	Integrations           []ModelIntegration      `json:"integrations"`
	DisplayName            string                  `json:"display_name,omitempty"`
	ContextLength          int                     `json:"context_length,omitempty"`
	MaxInputTokens         int                     `json:"max_input_tokens,omitempty"`
	MaxOutputTokens        int                     `json:"max_output_tokens,omitempty"`
	KnowledgeCutoff        string                  `json:"knowledge_cutoff,omitempty"`
	ReleaseDate            string                  `json:"release_date,omitempty"`
	LastUpdated            string                  `json:"last_updated,omitempty"`
	ParameterCount         string                  `json:"parameter_count,omitempty"`
	InputModalities        []string                `json:"input_modalities,omitempty"`
	OutputModalities       []string                `json:"output_modalities,omitempty"`
	Capabilities           []string                `json:"capabilities,omitempty"`
	SupportedReasoning     bool                    `json:"supported_reasoning"`
	ReasoningEfforts       []string                `json:"reasoning_efforts,omitempty"`
	ReasoningOptions       []ReasoningOption       `json:"reasoning_options,omitempty"`
	Temperature            *bool                   `json:"temperature,omitempty"`
	Attachment             bool                    `json:"attachment,omitempty"`
	OpenWeights            bool                    `json:"open_weights,omitempty"`
	Interleaved            any                     `json:"interleaved,omitempty"`
	UsageNotes             string                  `json:"usage_notes,omitempty"`
}

// ReasoningOption is the models.dev reasoning control copied onto pricing and
// the public /v1/models catalog.
type ReasoningOption struct {
	Type   string   `json:"type"`
	Values []string `json:"values,omitempty"`
	Min    *int     `json:"min,omitempty"`
	Max    *int     `json:"max,omitempty"`
}

type PricingVendor struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Icon        string `json:"icon,omitempty"`
}

var (
	pricingMap           []Pricing
	vendorsList          []PricingVendor
	supportedEndpointMap map[string]common.EndpointInfo
	lastGetPricingTime   time.Time
	updatePricingLock    sync.Mutex

	// 缓存映射：模型名 -> 启用分组
	modelEnableGroups     = make(map[string][]string)
	modelEnableGroupsLock = sync.RWMutex{}
)

var (
	modelSupportEndpointTypes = make(map[string][]constant.EndpointType)
	modelSupportEndpointsLock = sync.RWMutex{}
)

func GetPricing() []Pricing {
	if time.Since(lastGetPricingTime) > time.Minute*1 || len(pricingMap) == 0 {
		updatePricingLock.Lock()
		defer updatePricingLock.Unlock()
		// Double check after acquiring the lock
		if time.Since(lastGetPricingTime) > time.Minute*1 || len(pricingMap) == 0 {
			modelSupportEndpointsLock.Lock()
			defer modelSupportEndpointsLock.Unlock()
			updatePricing()
		}
	}
	return pricingMap
}

func InvalidatePricingCache() {
	updatePricingLock.Lock()
	defer updatePricingLock.Unlock()

	pricingMap = nil
	vendorsList = nil
	lastGetPricingTime = time.Time{}
}

// GetVendors 返回当前定价接口使用到的供应商信息
func GetVendors() []PricingVendor {
	if time.Since(lastGetPricingTime) > time.Minute*1 || len(pricingMap) == 0 {
		// 保证先刷新一次
		GetPricing()
	}
	return vendorsList
}

func GetModelSupportEndpointTypes(model string) []constant.EndpointType {
	if model == "" {
		return make([]constant.EndpointType, 0)
	}
	// Connect provisioning can be the first pricing consumer after startup;
	// do not require a pricing-page request to populate endpoint support.
	GetPricing()
	modelSupportEndpointsLock.RLock()
	defer modelSupportEndpointsLock.RUnlock()
	if endpoints, ok := modelSupportEndpointTypes[model]; ok {
		return endpoints
	}
	return make([]constant.EndpointType, 0)
}

func getPricingEndpointTypesForAbility(ability AbilityWithChannel, advancedCustomConfigs map[int]*dto.AdvancedCustomConfig) []constant.EndpointType {
	if ability.ChannelType != constant.ChannelTypeAdvancedCustom {
		return common.GetEndpointTypesByChannelType(ability.ChannelType, ability.Model)
	}
	if config := advancedCustomConfigs[ability.ChannelId]; config != nil {
		return config.SupportedEndpointTypesForModel(ability.Model)
	}
	return common.GetEndpointTypesByChannelType(ability.ChannelType, ability.Model)
}

// loadPricingAdvancedCustomConfigs runs inside updatePricing while
// updatePricingLock is held, and nests channelSyncLock.RLock. This defines the
// global lock order updatePricingLock -> channelSyncLock: any code path holding
// channelSyncLock must release it before touching the pricing cache (see
// InitChannelCache / CacheUpdateChannel), otherwise it deadlocks.
// The returned configs are pointers shared with the channel cache; they are
// replaced wholesale on update and never mutated in place, so reading them after
// RUnlock is safe.
func loadPricingAdvancedCustomConfigs(enableAbilities []AbilityWithChannel) map[int]*dto.AdvancedCustomConfig {
	channelIDs := make([]int, 0)
	seen := make(map[int]struct{})
	for _, ability := range enableAbilities {
		if ability.ChannelType != constant.ChannelTypeAdvancedCustom {
			continue
		}
		if _, exists := seen[ability.ChannelId]; exists {
			continue
		}
		seen[ability.ChannelId] = struct{}{}
		channelIDs = append(channelIDs, ability.ChannelId)
	}
	if len(channelIDs) == 0 {
		return nil
	}

	configs := make(map[int]*dto.AdvancedCustomConfig, len(channelIDs))
	if common.MemoryCacheEnabled {
		channelSyncLock.RLock()
		defer channelSyncLock.RUnlock()
		for _, channelID := range channelIDs {
			if config := channel2advancedCustomConfig[channelID]; config != nil {
				configs[channelID] = config
			}
		}
		return configs
	}

	for _, channelID := range channelIDs {
		channel, err := CacheGetChannel(channelID)
		if err != nil {
			common.SysLog(fmt.Sprintf("load advanced custom channel settings error: channel_id=%d, error=%v", channelID, err))
			continue
		}
		if channel.Type != constant.ChannelTypeAdvancedCustom {
			continue
		}
		if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
			configs[channelID] = config
		}
	}
	return configs
}

func appendPricingEndpoint(endpoints []string, endpoint string) []string {
	if endpoint == "" || common.StringsContains(endpoints, endpoint) {
		return endpoints
	}
	return append(endpoints, endpoint)
}

func updatePricing() {
	enableAbilities, err := GetAllEnableAbilityWithChannels()
	if err != nil {
		common.SysLog(fmt.Sprintf("GetAllEnableAbilityWithChannels error: %v", err))
		return
	}
	var allMeta []Model
	_ = DB.Find(&allMeta).Error
	metaMap := make(map[string]*Model, len(allMeta))
	for i := range allMeta {
		metaMap[allMeta[i].ModelName] = &allMeta[i]
	}

	// 预加载供应商
	var vendors []Vendor
	_ = DB.Find(&vendors).Error
	vendorMap := make(map[int]*Vendor)
	for i := range vendors {
		vendorMap[vendors[i].Id] = &vendors[i]
	}

	modelGroupsMap := make(map[string]*types.Set[string])
	groupIntegrationSets := make(map[string]map[string]map[string]struct{})

	for _, ability := range enableAbilities {
		groups, ok := modelGroupsMap[ability.Model]
		if !ok {
			groups = types.NewSet[string]()
			modelGroupsMap[ability.Model] = groups
		}
		groups.Add(ability.Group)
		if groupIntegrationSets[ability.Model] == nil {
			groupIntegrationSets[ability.Model] = make(map[string]map[string]struct{})
		}
		if groupIntegrationSets[ability.Model][ability.Group] == nil {
			groupIntegrationSets[ability.Model][ability.Group] = make(map[string]struct{})
		}
	}

	//这里使用切片而不是Set，因为一个模型可能支持多个端点类型，并且第一个端点是优先使用端点
	modelSupportEndpointsStr := make(map[string][]string)
	advancedCustomConfigs := loadPricingAdvancedCustomConfigs(enableAbilities)

	// 先根据已有能力填充原生端点
	for _, ability := range enableAbilities {
		endpoints := modelSupportEndpointsStr[ability.Model]
		channelTypes := getPricingEndpointTypesForAbility(ability, advancedCustomConfigs)
		for _, channelType := range channelTypes {
			if !common.StringsContains(endpoints, string(channelType)) {
				endpoints = append(endpoints, string(channelType))
			}
			if profileID := endpointProfileIDs[channelType]; profileID != "" {
				groupIntegrationSets[ability.Model][ability.Group][profileID] = struct{}{}
			}
		}
		modelSupportEndpointsStr[ability.Model] = endpoints
	}

	// 再补充模型自定义端点：若配置有效则追加到已有推断，不再裁剪渠道真实能力
	for modelName, meta := range metaMap {
		if strings.TrimSpace(meta.Endpoints) == "" {
			continue
		}
		var raw map[string]interface{}
		if err := common.Unmarshal([]byte(meta.Endpoints), &raw); err == nil {
			endpoints := modelSupportEndpointsStr[modelName]
			for k, v := range raw {
				switch v.(type) {
				case string, map[string]interface{}:
					endpoints = appendPricingEndpoint(endpoints, k)
				}
			}
			if len(endpoints) > 0 {
				modelSupportEndpointsStr[modelName] = endpoints
			}
		}
	}

	modelSupportEndpointTypes = make(map[string][]constant.EndpointType)
	for model, endpoints := range modelSupportEndpointsStr {
		supportedEndpoints := make([]constant.EndpointType, 0)
		for _, endpointStr := range endpoints {
			endpointType := constant.EndpointType(endpointStr)
			supportedEndpoints = append(supportedEndpoints, endpointType)
		}
		modelSupportEndpointTypes[model] = supportedEndpoints
	}

	// 构建全局 supportedEndpointMap（默认 + 自定义覆盖）
	supportedEndpointMap = make(map[string]common.EndpointInfo)
	// 1. 默认端点
	for _, endpoints := range modelSupportEndpointTypes {
		for _, et := range endpoints {
			if info, ok := common.GetDefaultEndpointInfo(et); ok {
				if _, exists := supportedEndpointMap[string(et)]; !exists {
					supportedEndpointMap[string(et)] = info
				}
			}
		}
	}
	// 2. 自定义端点（models 表）覆盖默认
	for _, meta := range metaMap {
		if strings.TrimSpace(meta.Endpoints) == "" {
			continue
		}
		var raw map[string]interface{}
		if err := common.Unmarshal([]byte(meta.Endpoints), &raw); err == nil {
			for k, v := range raw {
				switch val := v.(type) {
				case string:
					supportedEndpointMap[k] = common.EndpointInfo{Path: val, Method: "POST"}
				case map[string]interface{}:
					ep := common.EndpointInfo{Method: "POST"}
					if p, ok := val["path"].(string); ok {
						ep.Path = p
					}
					if m, ok := val["method"].(string); ok {
						ep.Method = strings.ToUpper(m)
					}
					supportedEndpointMap[k] = ep
				default:
					// ignore unsupported types
				}
			}
		}
	}

	pricingMap = make([]Pricing, 0)
	for model, groups := range modelGroupsMap {
		pricing := Pricing{
			ModelName:              model,
			EnableGroup:            groups.Items(),
			SupportedEndpointTypes: modelSupportEndpointTypes[model],
		}
		profileGroups := make(map[string][]string)
		for group, profiles := range groupIntegrationSets[model] {
			for profileID := range profiles {
				profileGroups[profileID] = append(profileGroups[profileID], group)
			}
		}
		profileIDs := make([]string, 0, len(profileGroups))
		for profileID := range profileGroups {
			profileIDs = append(profileIDs, profileID)
		}
		sort.Strings(profileIDs)
		for _, profileID := range profileIDs {
			sort.Strings(profileGroups[profileID])
			pricing.Integrations = append(pricing.Integrations, ModelIntegration{ProfileID: profileID, Groups: profileGroups[profileID], Source: "inferred"})
		}

		// Only enabled models with a price are sold.
		meta, ok := metaMap[model]
		if !ok || meta.Status != 1 || meta.BillingMode == "" {
			continue
		}
		{
			pricing.Description = meta.Description
			pricing.Icon = meta.Icon
			pricing.Tags = meta.Tags
			pricing.VendorID = meta.VendorID
			pricing.DisplayName = meta.DisplayName
			pricing.ContextLength = meta.ContextLength
			pricing.MaxInputTokens = meta.MaxInputTokens
			pricing.MaxOutputTokens = meta.MaxOutputTokens
			pricing.KnowledgeCutoff = meta.KnowledgeCutoff
			pricing.ReleaseDate = meta.ReleaseDate
			pricing.LastUpdated = meta.LastUpdated
			pricing.ParameterCount = meta.ParameterCount
			pricing.UsageNotes = meta.UsageNotes
			pricing.SupportedReasoning = meta.SupportedReasoning
			pricing.Temperature = meta.Temperature
			pricing.Attachment = meta.Attachment
			pricing.OpenWeights = meta.OpenWeights
			_ = common.Unmarshal([]byte(meta.InputModalities), &pricing.InputModalities)
			_ = common.Unmarshal([]byte(meta.OutputModalities), &pricing.OutputModalities)
			_ = common.Unmarshal([]byte(meta.Capabilities), &pricing.Capabilities)
			_ = common.Unmarshal([]byte(meta.ReasoningEfforts), &pricing.ReasoningEfforts)
			_ = common.Unmarshal([]byte(meta.ReasoningOptions), &pricing.ReasoningOptions)
			if strings.TrimSpace(meta.Interleaved) != "" {
				var interleaved any
				if common.Unmarshal([]byte(meta.Interleaved), &interleaved) == nil {
					pricing.Interleaved = interleaved
				}
			}
			if strings.TrimSpace(meta.Integrations) != "" {
				var explicit []ModelIntegration
				if common.Unmarshal([]byte(meta.Integrations), &explicit) == nil {
					enabled := make(map[string]struct{}, len(pricing.EnableGroup))
					for _, group := range pricing.EnableGroup {
						enabled[group] = struct{}{}
					}
					_, allEnabled := enabled["all"]
					pricing.Integrations = nil
					for _, integration := range explicit {
						groups := make([]string, 0, len(integration.Groups))
						for _, group := range integration.Groups {
							if _, ok := enabled[group]; ok || allEnabled {
								groups = append(groups, group)
							}
						}
						if len(groups) > 0 {
							pricing.Integrations = append(pricing.Integrations, ModelIntegration{ProfileID: integration.ProfileID, Groups: groups, Verified: true, Source: "explicit"})
						}
					}
				}
			}
		}
		pricing.ModelPrice = meta.ModelPrice
		if reference, _ := ResolveOfficialPricing(meta); reference != nil {
			pricing.Official = summarizeOfficialPrice(reference)
			pricing.SavingsPercent = officialSavingsPercent(meta.ModelPrice, pricing.Official)
		}
		pricingMap = append(pricingMap, pricing)
	}

	// Public facets only include canonical vendors used by the final public
	// catalog. Stale and duplicate admin vendor rows must not leak into pricing.
	usedVendorIDs := make(map[int]struct{})
	for _, pricing := range pricingMap {
		if pricing.VendorID != 0 {
			usedVendorIDs[pricing.VendorID] = struct{}{}
		}
	}
	vendorsList = make([]PricingVendor, 0, len(usedVendorIDs))
	for vendorID := range usedVendorIDs {
		vendor := vendorMap[vendorID]
		if vendor == nil {
			continue
		}
		description := vendor.Description
		if description == "" {
			description = defaultVendorDescriptions[vendor.Name]
		}
		icon := vendor.Icon
		if icon == "" {
			icon = getDefaultVendorIcon(vendor.Name)
		}
		vendorsList = append(vendorsList, PricingVendor{
			ID: vendor.Id, Name: vendor.Name, Description: description, Icon: icon,
		})
	}
	sort.Slice(vendorsList, func(i, j int) bool {
		return vendorsList[i].Name < vendorsList[j].Name
	})

	// 刷新缓存映射，供高并发快速查询
	modelEnableGroupsLock.Lock()
	modelEnableGroups = make(map[string][]string)
	for _, p := range pricingMap {
		modelEnableGroups[p.ModelName] = p.EnableGroup
	}
	modelEnableGroupsLock.Unlock()

	lastGetPricingTime = time.Now()
}

// GetSupportedEndpointMap 返回全局端点到路径的映射
func GetSupportedEndpointMap() map[string]common.EndpointInfo {
	return supportedEndpointMap
}
