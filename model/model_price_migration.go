package model

import (
	"fmt"
	"math"

	"github.com/dev-fan-sophon/boxai/common"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"gorm.io/gorm"
)

// modelPriceStorageKey marks that model prices were moved from the legacy
// pricing options onto model rows. The legacy option rows stay untouched so
// an older release can still start.
const modelPriceStorageKey = "ModelPriceStorage"

var legacyPricingOptionKeys = []string{"ModelPrice", "ModelRatio", "CompletionRatio", "CacheRatio", "CreateCacheRatio", "ImageRatio", "AudioRatio", "AudioCompletionRatio"}

const (
	legacyBillingModeKey = "billing_setting.billing_mode"
	legacyBillingExprKey = "billing_setting.billing_expr"
)

// migrateModelPricesFromOptions writes the price each model is charged today,
// including compiled defaults and aliases, onto its model row.
func migrateModelPricesFromOptions() error {
	var marker Option
	if err := DB.Where(commonKeyCol+" = ?", modelPriceStorageKey).Limit(1).Find(&marker).Error; err != nil {
		return err
	}
	if marker.Key != "" {
		return nil
	}
	var options []Option
	keys := append(append([]string{}, legacyPricingOptionKeys...), legacyBillingModeKey, legacyBillingExprKey)
	if err := DB.Where(commonKeyCol+" IN ?", keys).Find(&options).Error; err != nil {
		return err
	}
	values := make(map[string]string, len(options))
	for _, option := range options {
		values[option.Key] = option.Value
	}
	loaders := map[string]func(string) error{
		"ModelPrice":           ratio_setting.UpdateModelPriceByJSONString,
		"ModelRatio":           ratio_setting.UpdateModelRatioByJSONString,
		"CompletionRatio":      ratio_setting.UpdateCompletionRatioByJSONString,
		"CacheRatio":           ratio_setting.UpdateCacheRatioByJSONString,
		"CreateCacheRatio":     ratio_setting.UpdateCreateCacheRatioByJSONString,
		"ImageRatio":           ratio_setting.UpdateImageRatioByJSONString,
		"AudioRatio":           ratio_setting.UpdateAudioRatioByJSONString,
		"AudioCompletionRatio": ratio_setting.UpdateAudioCompletionRatioByJSONString,
	}
	for key, load := range loaders {
		if value, ok := values[key]; ok {
			if err := load(value); err != nil {
				return fmt.Errorf("invalid %s option: %w", key, err)
			}
		}
	}
	modes := map[string]string{}
	exprs := map[string]string{}
	if value := values[legacyBillingModeKey]; value != "" {
		if err := common.UnmarshalJsonStr(value, &modes); err != nil {
			return fmt.Errorf("invalid %s option: %w", legacyBillingModeKey, err)
		}
	}
	if value := values[legacyBillingExprKey]; value != "" {
		if err := common.UnmarshalJsonStr(value, &exprs); err != nil {
			return fmt.Errorf("invalid %s option: %w", legacyBillingExprKey, err)
		}
	}

	var names []string
	if err := DB.Model(&Ability{}).Distinct("model").Pluck("model", &names).Error; err != nil {
		return err
	}
	var modelNames []string
	if err := DB.Model(&Model{}).Pluck("model_name", &modelNames).Error; err != nil {
		return err
	}
	names = append(names, modelNames...)

	prices := map[string]ModelPrice{}
	for _, name := range names {
		if !IsConcretePricingModel(name) {
			continue
		}
		if _, done := prices[name]; done {
			continue
		}
		price, ok := legacyModelPrice(name, modes, exprs)
		if !ok {
			continue
		}
		if err := price.Normalize(); err != nil {
			common.SysError(fmt.Sprintf("model %s keeps no price: %v", name, err))
			continue
		}
		checkLegacyRatios(name, price)
		prices[name] = price
	}

	if err := migrateCatalogDefaultsOntoModels(DB); err != nil {
		return err
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		for name, price := range prices {
			var existing Model
			if err := tx.Where("model_name = ?", name).Limit(1).Find(&existing).Error; err != nil {
				return err
			}
			if existing.Id == 0 {
				now := common.GetTimestamp()
				row := Model{ModelName: name, ModelPrice: price, Status: 1, SyncOfficial: 1, CreatedTime: now, UpdatedTime: now}
				if err := tx.Create(&row).Error; err != nil {
					return err
				}
				continue
			}
			if err := tx.Model(&Model{}).Where("id = ?", existing.Id).Select(modelPriceColumns).Updates(&Model{ModelPrice: price}).Error; err != nil {
				return err
			}
		}
		return tx.Create(&Option{Key: modelPriceStorageKey, Value: "models"}).Error
	})
	if err != nil {
		return err
	}
	common.SysLog(fmt.Sprintf("moved prices of %d models onto model rows", len(prices)))
	return nil
}

// legacyModelPrice preserves the pricing precedence used before migration.
func legacyModelPrice(name string, modes, exprs map[string]string) (ModelPrice, bool) {
	if modes[name] == "tiered_expr" && exprs[name] != "" {
		return ModelPrice{BillingMode: BillingModeTiered, BillingExpr: exprs[name]}, true
	}
	ratio, native := relaycommon.NativeSeedanceTokenRatio(name)
	if !native {
		if price, ok := ratio_setting.GetModelPrice(name, false); ok {
			return ModelPrice{BillingMode: BillingModePerRequest, RequestPrice: &price}, true
		}
		var ok bool
		ratio, ok = ratio_setting.GetConfiguredModelRatio(name)
		if !ok {
			return ModelPrice{}, false
		}
	}
	input := ratio * 2
	price := ModelPrice{
		BillingMode: BillingModePerToken,
		InputPrice:  pricePointer(input),
		OutputPrice: pricePointer(input * ratio_setting.GetCompletionRatio(name)),
	}
	if cache, ok := ratio_setting.GetCacheRatio(name); ok {
		price.CacheReadPrice = pricePointer(input * cache)
	}
	if createCache, ok := ratio_setting.GetCreateCacheRatio(name); ok {
		price.CacheWritePrice = pricePointer(input * createCache)
	}
	if image, ok := ratio_setting.GetImageRatio(name); ok {
		price.ImageInputPrice = pricePointer(input * image)
	}
	audioInput := input
	if ratio_setting.ContainsAudioRatio(name) {
		audioInput = input * ratio_setting.GetAudioRatio(name)
		price.AudioInputPrice = pricePointer(audioInput)
	}
	if ratio_setting.ContainsAudioCompletionRatio(name) {
		price.AudioOutputPrice = pricePointer(audioInput * ratio_setting.GetAudioCompletionRatio(name))
	}
	return price, true
}

// checkLegacyRatios logs a model whose converted price would bill differently.
func checkLegacyRatios(name string, price ModelPrice) {
	if price.BillingMode != BillingModePerToken {
		return
	}
	ratios := price.ratios()
	legacyRatio, _, _ := ratio_setting.GetModelRatio(name)
	pairs := map[string][2]float64{
		"model":      {*ratios.Ratio, legacyRatio},
		"completion": {*ratios.Completion, ratio_setting.GetCompletionRatio(name)},
	}
	if ratios.Cache != nil {
		legacy, _ := ratio_setting.GetCacheRatio(name)
		pairs["cache"] = [2]float64{*ratios.Cache, legacy}
	}
	if ratios.CreateCache != nil {
		legacy, _ := ratio_setting.GetCreateCacheRatio(name)
		pairs["create_cache"] = [2]float64{*ratios.CreateCache, legacy}
	}
	for field, pair := range pairs {
		if math.Abs(pair[0]-pair[1]) > 1e-12*math.Max(1, math.Abs(pair[1])) {
			common.SysError(fmt.Sprintf("model %s %s ratio moves from %v to %v", name, field, pair[1], pair[0]))
		}
	}
}

// migrateCatalogDefaultsOntoModels stores the descriptions, tags, icons and
// vendors the pricing catalog used to apply on every read, so model rows show
// exactly what users saw and are the only source from now on.
func migrateCatalogDefaultsOntoModels(tx *gorm.DB) error {
	var abilities []AbilityWithChannel
	var names []string
	if err := tx.Model(&Ability{}).Distinct("model").Pluck("model", &names).Error; err != nil {
		return err
	}
	for _, name := range names {
		abilities = append(abilities, AbilityWithChannel{Ability: Ability{Model: name}})
	}
	var rows []Model
	if err := tx.Find(&rows).Error; err != nil {
		return err
	}
	metaMap := make(map[string]*Model, len(rows))
	for i := range rows {
		metaMap[rows[i].ModelName] = &rows[i]
	}
	var vendors []Vendor
	if err := tx.Find(&vendors).Error; err != nil {
		return err
	}
	vendorMap := make(map[int]*Vendor, len(vendors))
	for i := range vendors {
		vendorMap[vendors[i].Id] = &vendors[i]
	}
	initDefaultVendorMapping(metaMap, vendorMap, abilities)
	for _, vendor := range vendorMap {
		if err := tx.Model(&Vendor{}).Where("id = ?", vendor.Id).Updates(map[string]any{"description": vendor.Description, "icon": vendor.Icon}).Error; err != nil {
			return err
		}
	}
	now := common.GetTimestamp()
	for name, meta := range metaMap {
		_, curated := defaultModelCatalogMetadataByName[name]
		syncOfficial := meta.SyncOfficial
		if curated {
			// The curated description, tags and icon were what users saw;
			// keep the models.dev sync from replacing them.
			syncOfficial = 0
		}
		fields := map[string]any{
			"sync_official": syncOfficial,
			"description":   meta.Description, "tags": meta.Tags, "icon": meta.Icon, "vendor_id": meta.VendorID,
			"input_modalities": meta.InputModalities, "output_modalities": meta.OutputModalities, "capabilities": meta.Capabilities,
		}
		if meta.Id == 0 {
			row := Model{ModelName: name, Description: meta.Description, Tags: meta.Tags, Icon: meta.Icon, VendorID: meta.VendorID,
				InputModalities: meta.InputModalities, OutputModalities: meta.OutputModalities, Capabilities: meta.Capabilities,
				Status: 1, CreatedTime: now, UpdatedTime: now}
			if err := row.Insert(); err != nil {
				return err
			}
			if err := tx.Model(&Model{}).Where("id = ?", row.Id).Update("sync_official", syncOfficial).Error; err != nil {
				return err
			}
			continue
		}
		if err := tx.Model(&Model{}).Where("id = ?", meta.Id).Updates(fields).Error; err != nil {
			return err
		}
	}
	return nil
}
