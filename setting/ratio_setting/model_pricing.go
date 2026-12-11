package ratio_setting

// ModelRatios is one model's billing ratios. Models store prices in USD; the
// model package converts them to these ratios in one place, and billing reads
// them through the getters in this package.
type ModelRatios struct {
	Price           *float64 // USD per call, or per second for video tasks
	Ratio           *float64 // 1 = $2 per 1M input tokens
	Completion      *float64
	Cache           *float64
	CreateCache     *float64
	Image           *float64
	Audio           *float64
	AudioCompletion *float64
}

// ReplaceModelRatios makes entries the complete set of priced models.
func ReplaceModelRatios(entries map[string]ModelRatios) {
	maps := map[*float64Map]map[string]float64{}
	targets := []*float64Map{modelPriceMap, modelRatioMap, completionRatioMap, cacheRatioMap, createCacheRatioMap, imageRatioMap, audioRatioMap, audioCompletionRatioMap}
	for _, target := range targets {
		maps[target] = make(map[string]float64)
	}
	for name, entry := range entries {
		for target, value := range map[*float64Map]*float64{
			modelPriceMap:           entry.Price,
			modelRatioMap:           entry.Ratio,
			completionRatioMap:      entry.Completion,
			cacheRatioMap:           entry.Cache,
			createCacheRatioMap:     entry.CreateCache,
			imageRatioMap:           entry.Image,
			audioRatioMap:           entry.Audio,
			audioCompletionRatioMap: entry.AudioCompletion,
		} {
			if value != nil {
				maps[target][name] = *value
			}
		}
	}
	for _, target := range targets {
		target.Replace(maps[target])
	}
}
