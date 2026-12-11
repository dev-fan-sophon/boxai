package controller

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"

	"github.com/gin-gonic/gin"
)

// GetAllModelsMeta 获取模型列表（分页）
func GetAllModelsMeta(c *gin.Context) {

	pageInfo := common.GetPageQuery(c)
	status := c.Query("status")
	syncOfficial := c.Query("sync_official")
	modelsMeta, total, err := model.SearchModels("", "", status, syncOfficial, pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// 批量填充附加字段，提升列表接口性能
	enrichModels(modelsMeta)

	// 统计供应商计数（全部数据，不受分页影响）
	vendorCounts, _ := model.GetVendorModelCounts()

	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(modelsMeta)
	common.ApiSuccess(c, gin.H{
		"items":         modelsMeta,
		"total":         total,
		"page":          pageInfo.GetPage(),
		"page_size":     pageInfo.GetPageSize(),
		"vendor_counts": vendorCounts,
	})
}

// SearchModelsMeta 搜索模型列表
func SearchModelsMeta(c *gin.Context) {

	keyword := c.Query("keyword")
	vendor := c.Query("vendor")
	status := c.Query("status")
	syncOfficial := c.Query("sync_official")
	pageInfo := common.GetPageQuery(c)

	modelsMeta, total, err := model.SearchModels(keyword, vendor, status, syncOfficial, pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// 批量填充附加字段，提升列表接口性能
	enrichModels(modelsMeta)
	vendorCounts, _ := model.GetVendorModelCounts()
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(modelsMeta)
	common.ApiSuccess(c, gin.H{
		"items":         modelsMeta,
		"total":         total,
		"page":          pageInfo.GetPage(),
		"page_size":     pageInfo.GetPageSize(),
		"vendor_counts": vendorCounts,
	})
}

// GetModelMeta 根据 ID 获取单条模型信息
func GetModelMeta(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.Atoi(idStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var m model.Model
	if err := model.DB.First(&m, id).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	persistedEndpoints := m.Endpoints
	enrichModels([]*model.Model{&m})
	m.Endpoints = persistedEndpoints
	common.ApiSuccess(c, &m)
}

// CreateModelMeta 新建模型
func CreateModelMeta(c *gin.Context) {
	var m model.Model
	if err := c.ShouldBindJSON(&m); err != nil {
		common.ApiError(c, err)
		return
	}
	if m.ModelName == "" {
		common.ApiErrorMsg(c, "模型名称不能为空")
		return
	}
	// Prices are set through the root-only pricing endpoint.
	m.ModelPrice = model.ModelPrice{}
	m.OfficialPricing = ""
	if err := normalizeModelMetadata(&m); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	// 名称冲突检查
	if dup, err := model.IsModelNameDuplicated(0, m.ModelName); err != nil {
		common.ApiError(c, err)
		return
	} else if dup {
		common.ApiErrorMsg(c, "模型名称已存在")
		return
	}

	if err := m.Insert(); err != nil {
		common.ApiError(c, err)
		return
	}
	model.RefreshPricing()
	common.ApiSuccess(c, &m)
}

// UpdateModelMeta 更新模型
func UpdateModelMeta(c *gin.Context) {
	statusOnly := c.Query("status_only") == "true"

	var m model.Model
	if err := c.ShouldBindJSON(&m); err != nil {
		common.ApiError(c, err)
		return
	}
	if m.Id == 0 {
		common.ApiErrorMsg(c, "缺少模型 ID")
		return
	}

	if statusOnly {
		// 只更新状态，防止误清空其他字段
		if err := model.DB.Model(&model.Model{}).Where("id = ?", m.Id).Update("status", m.Status).Error; err != nil {
			common.ApiError(c, err)
			return
		}
	} else {
		if err := normalizeModelMetadata(&m); err != nil {
			common.ApiErrorMsg(c, err.Error())
			return
		}
		// 名称冲突检查
		if dup, err := model.IsModelNameDuplicated(m.Id, m.ModelName); err != nil {
			common.ApiError(c, err)
			return
		} else if dup {
			common.ApiErrorMsg(c, "模型名称已存在")
			return
		}

		if err := m.Update(); err != nil {
			common.ApiError(c, err)
			return
		}
		if err := model.LoadModelPricing(); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	model.RefreshPricing()
	common.ApiSuccess(c, &m)
}

func normalizeModelMetadata(m *model.Model) error {
	var err error
	if m.Integrations, err = model.NormalizeModelIntegrations(m.Integrations); err != nil {
		return err
	}
	for name, value := range map[string]*string{
		"input_modalities": &m.InputModalities, "output_modalities": &m.OutputModalities, "capabilities": &m.Capabilities,
	} {
		if strings.TrimSpace(*value) == "" {
			continue
		}
		var items []string
		if err := common.Unmarshal([]byte(*value), &items); err != nil {
			return fmt.Errorf("invalid %s JSON: %w", name, err)
		}
		normalized, err := common.Marshal(items)
		if err != nil {
			return err
		}
		*value = string(normalized)
	}
	if strings.TrimSpace(m.ReasoningEfforts) == "" {
		m.ReasoningEfforts = ""
	} else {
		var efforts []string
		if err := common.Unmarshal([]byte(m.ReasoningEfforts), &efforts); err != nil {
			return fmt.Errorf("invalid reasoning_efforts JSON: %w", err)
		}
		if efforts == nil {
			return fmt.Errorf("invalid reasoning_efforts JSON: expected a string array")
		}
		valid := map[string]int{"none": 0, "minimal": 1, "low": 2, "medium": 3, "high": 4, "xhigh": 5, "max": 6}
		seen := make(map[string]struct{}, len(efforts))
		normalizedEfforts := make([]string, 0, len(efforts))
		for _, effort := range efforts {
			if _, ok := valid[effort]; !ok {
				return fmt.Errorf("invalid reasoning_efforts value %q", effort)
			}
			if _, ok := seen[effort]; ok {
				continue
			}
			seen[effort] = struct{}{}
			normalizedEfforts = append(normalizedEfforts, effort)
		}
		sort.Slice(normalizedEfforts, func(i, j int) bool {
			return valid[normalizedEfforts[i]] < valid[normalizedEfforts[j]]
		})
		normalized, err := common.Marshal(normalizedEfforts)
		if err != nil {
			return err
		}
		m.ReasoningEfforts = string(normalized)
	}
	if strings.TrimSpace(m.Endpoints) != "" {
		var endpoints interface{}
		if err := common.Unmarshal([]byte(m.Endpoints), &endpoints); err != nil {
			return fmt.Errorf("invalid endpoints JSON: %w", err)
		}
		switch value := endpoints.(type) {
		case map[string]interface{}:
		case []interface{}:
			for _, endpoint := range value {
				if _, ok := endpoint.(string); !ok {
					return fmt.Errorf("invalid endpoints JSON: legacy endpoint arrays must contain only strings")
				}
			}
		default:
			return fmt.Errorf("invalid endpoints JSON: expected an object or string array")
		}
		normalized, err := common.Marshal(endpoints)
		if err != nil {
			return err
		}
		m.Endpoints = string(normalized)
	}
	return nil
}

// DeleteModelMeta 删除模型
func DeleteModelMeta(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.Atoi(idStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.DB.Delete(&model.Model{}, id).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.LoadModelPricing(); err != nil {
		common.ApiError(c, err)
		return
	}
	model.RefreshPricing()
	common.ApiSuccess(c, nil)
}

// enrichModels fills each model's channels, endpoints and groups in one query.
func enrichModels(models []*model.Model) {
	names := make([]string, 0, len(models))
	for _, m := range models {
		if m != nil {
			names = append(names, m.ModelName)
		}
	}
	if len(names) == 0 {
		return
	}
	channelsByModel, _ := model.GetBoundChannelsByModelsMap(names)
	for _, mm := range models {
		if mm == nil {
			continue
		}
		if mm.Endpoints == "" {
			eps := model.GetModelSupportEndpointTypes(mm.ModelName)
			if b, err := common.Marshal(eps); err == nil {
				mm.Endpoints = string(b)
			}
		}
		mm.BoundChannels = channelsByModel[mm.ModelName]
		mm.EnableGroups = model.GetModelEnableGroups(mm.ModelName)
	}
}
