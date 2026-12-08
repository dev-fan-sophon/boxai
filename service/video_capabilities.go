package service

import (
	"fmt"
	"slices"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
)

var videoModes = []string{"text", "frames", "references"}

// ResolveVideoCapabilities computes the contract shared by every channel that
// routing may select. An unclassified candidate makes the result unavailable.
func ResolveVideoCapabilities(groups []string, publicModel string) (map[string]dto.VideoModelCapabilities, error) {
	var candidates []model.Channel
	for _, group := range groups {
		channels, err := model.GetEnabledChannelsForGroupModel(group, publicModel)
		if err != nil {
			return nil, err
		}
		candidates = append(candidates, model.PrimaryChannels(channels)...)
	}
	if len(candidates) == 0 {
		return map[string]dto.VideoModelCapabilities{}, nil
	}

	result := make(map[string]dto.VideoModelCapabilities)
	seenChannels := map[int]bool{}
	first := true
	for _, channel := range candidates {
		if seenChannels[channel.Id] {
			continue
		}
		seenChannels[channel.Id] = true
		mapped, err := mappedVideoModel(channel.GetModelMapping(), publicModel)
		if err != nil {
			return map[string]dto.VideoModelCapabilities{}, nil
		}
		profiles := profilesForChannel(&channel, mapped)
		for _, mode := range videoModes {
			profile, ok := profiles[mode]
			if !ok {
				delete(result, mode)
				continue
			}
			if first {
				result[mode] = profile
				continue
			}
			if current, exists := result[mode]; exists {
				if merged, compatible := intersectVideoProfile(current, profile); compatible {
					result[mode] = merged
				} else {
					delete(result, mode)
				}
			}
		}
		first = false
	}
	return result, nil
}

func mappedVideoModel(mappingJSON, name string) (string, error) {
	if mappingJSON == "" || mappingJSON == "{}" {
		return name, nil
	}
	mapping := map[string]string{}
	if err := common.UnmarshalJsonStr(mappingJSON, &mapping); err != nil {
		return "", err
	}
	seen := map[string]bool{name: true}
	for {
		next, ok := mapping[name]
		if !ok || strings.TrimSpace(next) == "" || next == name {
			return name, nil
		}
		if seen[next] {
			return "", fmt.Errorf("model mapping cycle")
		}
		seen[next], name = true, next
	}
}

func profilesForChannel(channel *model.Channel, mappedModel string) map[string]dto.VideoModelCapabilities {
	if configured := channel.GetSetting().VideoCapabilities[mappedModel]; configured != nil {
		for mode, profile := range configured {
			if profile.ImageOnlyResolutions == nil {
				profile.ImageOnlyResolutions = []string{}
			}
			configured[mode] = profile
		}
		return configured
	}
	if channel.Type == constant.ChannelTypeMiniMax && mappedModel == "MiniMax-H3" {
		// Only this text-only tuple has been verified against PPIO H3 V2.
		// Keep other H3 variants and reference modes unavailable until tested.
		return map[string]dto.VideoModelCapabilities{"text": {
			Family: "generic", AspectRatios: []string{"16:9"},
			Resolutions: []string{"768p"}, ImageOnlyResolutions: []string{},
			ResolutionAspectRatios: map[string][]string{"768p": {"16:9"}},
			Durations:              []int{4}, DiscreteDurations: true,
			DurationRange: dto.VideoDurationRange{Min: 4, Max: 4},
			Defaults:      dto.VideoDefaults{AspectRatio: "16:9", Resolution: "768p", Duration: 4},
		}}
	}
	if channel.Type == constant.ChannelTypeKling && mappedModel == "kling-3.0" && strings.HasSuffix(strings.TrimRight(channel.GetBaseURL(), "/"), "/v3/kling") {
		return map[string]dto.VideoModelCapabilities{"text": {
			Family: "generic", AspectRatios: []string{"16:9"},
			Resolutions: []string{"720p"}, ImageOnlyResolutions: []string{},
			ResolutionAspectRatios: map[string][]string{"720p": {"16:9"}},
			Durations:              []int{5}, DiscreteDurations: true,
			DurationRange: dto.VideoDurationRange{Min: 5, Max: 5},
			Defaults:      dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 5},
		}}
	}
	if channel.Type == constant.ChannelTypeSora {
		if profiles := SuperGPTVideoProfiles(mappedModel); profiles != nil {
			return profiles
		}
		if profiles := wanVideoProfiles(mappedModel); profiles != nil {
			return profiles
		}
	}
	if (channel.Type == constant.ChannelTypeSora || channel.Type == constant.ChannelTypeDoubaoVideo) && isModeledSeedanceModel(mappedModel) {
		return seedanceVideoProfiles(mappedModel)
	}
	// Relay dispatch recognizes this exact model on compatibility channels too.
	if mappedModel == "grok-imagine-video" || mappedModel == "grok-imagine-video-1.5" {
		return xaiVideoProfiles(mappedModel)
	}
	return extensibleVideoProfiles(channel, mappedModel)
}

func extensibleVideoProfiles(channel *model.Channel, mappedModel string) map[string]dto.VideoModelCapabilities {
	lower := strings.ToLower(strings.TrimSpace(mappedModel))
	switch channel.Type {
	case constant.ChannelTypeSora:
		if lower == "sora-2" || lower == "sora-2-pro" {
			res := []string{"720p"}
			if lower == "sora-2-pro" {
				res = []string{"720p", "1080p"}
			}
			p := dto.VideoModelCapabilities{
				Family: "sora", AspectRatios: []string{"16:9", "9:16"},
				Resolutions: res, ImageOnlyResolutions: []string{},
				Durations: []int{4, 8, 12}, DiscreteDurations: true,
				DurationRange: dto.VideoDurationRange{Min: 4, Max: 12},
				Defaults:      dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 4},
			}
			frames := p
			return map[string]dto.VideoModelCapabilities{"text": p, "frames": frames}
		}
	case constant.ChannelTypeGemini, constant.ChannelTypeVertexAi:
		if strings.HasPrefix(lower, "veo-") {
			p := dto.VideoModelCapabilities{
				Family: "veo", AspectRatios: []string{"16:9", "9:16"},
				Resolutions: []string{"720p", "1080p"}, ImageOnlyResolutions: []string{},
				Durations: []int{4, 6, 8}, DiscreteDurations: true,
				DurationRange:          dto.VideoDurationRange{Min: 4, Max: 8},
				Defaults:               dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 6},
				SupportsAudioToggle:    true,
				SupportsNegativePrompt: true,
				SupportsSeed:           true,
			}
			frames := p
			return map[string]dto.VideoModelCapabilities{"text": p, "frames": frames}
		}
	case constant.ChannelTypeKling:
		if !strings.HasSuffix(strings.TrimRight(channel.GetBaseURL(), "/"), "/v3/kling") && strings.HasPrefix(lower, "kling-v") {
			p := dto.VideoModelCapabilities{
				Family: "kling", AspectRatios: []string{"16:9", "9:16", "1:1"},
				Resolutions: []string{"720p", "1080p"}, ImageOnlyResolutions: []string{},
				Durations: []int{5, 10}, DiscreteDurations: true,
				DurationRange:          dto.VideoDurationRange{Min: 5, Max: 10},
				Defaults:               dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 5},
				SupportsNegativePrompt: true,
				SupportsCameraControl:  true,
			}
			frames := p
			frames.SupportsLastFrame = true
			return map[string]dto.VideoModelCapabilities{"text": p, "frames": frames}
		}
	case constant.ChannelTypeMiniMax:
		if strings.HasPrefix(mappedModel, "MiniMax-Hailuo-") || strings.HasPrefix(mappedModel, "T2V-01") || strings.HasPrefix(mappedModel, "I2V-01") || strings.HasPrefix(mappedModel, "S2V-01") {
			p := dto.VideoModelCapabilities{
				Family: "hailuo", AspectRatios: []string{"16:9", "9:16", "1:1"},
				Resolutions: []string{"768p", "1080p"}, ImageOnlyResolutions: []string{},
				Durations: []int{6, 10}, DiscreteDurations: true,
				DurationRange: dto.VideoDurationRange{Min: 6, Max: 10},
				Defaults:      dto.VideoDefaults{AspectRatio: "16:9", Resolution: "768p", Duration: 6},
			}
			frames := p
			frames.SupportsLastFrame = true
			return map[string]dto.VideoModelCapabilities{"text": p, "frames": frames}
		}
	case constant.ChannelTypeVidu:
		if strings.HasPrefix(lower, "vidu") {
			p := dto.VideoModelCapabilities{
				Family: "vidu", AspectRatios: []string{"16:9", "9:16", "1:1"},
				Resolutions: []string{"720p", "1080p"}, ImageOnlyResolutions: []string{},
				Durations: []int{4, 5, 8}, DiscreteDurations: true,
				DurationRange: dto.VideoDurationRange{Min: 4, Max: 8},
				Defaults:      dto.VideoDefaults{AspectRatio: "16:9", Resolution: "1080p", Duration: 5},
				SupportsSeed:  true,
			}
			frames := p
			frames.SupportsLastFrame = true
			refs := p
			refs.MaxReferenceImages = 7
			return map[string]dto.VideoModelCapabilities{"text": p, "frames": frames, "references": refs}
		}
	case constant.ChannelTypeAli:
		if strings.HasPrefix(lower, "wan2.") || strings.HasPrefix(lower, "wanx2.") {
			p := dto.VideoModelCapabilities{
				Family: "wan", AspectRatios: []string{"16:9", "9:16", "1:1"},
				Resolutions: []string{"480p", "720p", "1080p"}, ImageOnlyResolutions: []string{},
				Durations: []int{5, 10}, DiscreteDurations: true,
				DurationRange:          dto.VideoDurationRange{Min: 5, Max: 10},
				Defaults:               dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 5},
				SupportsNegativePrompt: true,
				SupportsSeed:           true,
				SupportsAudioToggle:    strings.HasPrefix(lower, "wan2.6") || strings.HasPrefix(lower, "wan2.7"),
			}
			frames := p
			frames.SupportsLastFrame = true
			return map[string]dto.VideoModelCapabilities{"text": p, "frames": frames}
		}
	}
	return nil
}

// SuperGPTVideoProfiles follows the supplier canvas's discrete SKU contracts,
// not the similarly named native Seedance or MiniMax APIs.
func SuperGPTVideoProfiles(name string) map[string]dto.VideoModelCapabilities {
	p := dto.VideoModelCapabilities{
		Family: "supergpt", AspectRatios: []string{"16:9", "9:16"},
		Resolutions: []string{"720p"}, ImageOnlyResolutions: []string{},
		DiscreteDurations: true, Durations: []int{10},
		Defaults:               dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 10},
		MaxReferenceImageBytes: 10 * 1024 * 1024, // BoxAI asset uploads are capped at 10 MiB.
		MaxReferenceVideoBytes: 64 * 1024 * 1024,
		MaxReferenceAudioBytes: 16 * 1024 * 1024,
	}
	mode, maxImages := "references", 0
	switch name {
	case "video-ray":
		mode = "frames"
	case "muse-video":
		p.Durations, maxImages = []int{10, 20, 30, 60}, 4
	case "seedance2.5-V":
		p.Durations, p.Defaults.Duration, maxImages = []int{30}, 30, 9
		p.MaxReferenceVideos, p.MaxReferenceAudios = 3, 3
	case "JL-minimax-video-h3-2k":
		p.Durations, maxImages = []int{10, 15}, 9
		p.Resolutions, p.Defaults.Resolution = []string{"1440p"}, "1440p"
	default:
		parts := strings.Split(name, "-")
		if len(parts) != 4 || parts[0] != "minimax" || parts[1] != "h3" ||
			!slices.Contains([]string{"origin", "cinematic", "base"}, parts[2]) ||
			!slices.Contains([]string{"standard", "quality", "fast", "enhanced"}, parts[3]) {
			return nil
		}
		mode = "frames"
		p.SupportsLastFrame = true
		p.Durations, p.Defaults.Duration = []int{5, 10, 15}, 5
		p.Resolutions, p.Defaults.Resolution = []string{"768p"}, "768p"
		p.AspectRatios, p.Defaults.AspectRatio = []string{"7:4", "4:7"}, "7:4"
		p.MaxReferenceImageBytes = 5 * 1024 * 1024
	}
	p.DurationRange = dto.VideoDurationRange{Min: p.Durations[0], Max: p.Durations[len(p.Durations)-1]}
	text := p
	text.SupportsLastFrame, text.MaxReferenceVideos, text.MaxReferenceAudios = false, 0, 0
	p.MaxReferenceImages = maxImages
	return map[string]dto.VideoModelCapabilities{"text": text, mode: p}
}

// wanVideoProfiles exposes text generation only; reference modes have not been
// verified end to end. Fixed-resolution IDs accept exactly 15 or 30 seconds.
func wanVideoProfiles(name string) map[string]dto.VideoModelCapabilities {
	p := dto.VideoModelCapabilities{
		Family: "wan", AspectRatios: []string{"16:9", "9:16", "1:1"},
		Resolutions: []string{"720p", "1080p"}, ImageOnlyResolutions: []string{},
		Durations: []int{4, 5, 10, 15, 20, 30}, DurationRange: dto.VideoDurationRange{Min: 4, Max: 30},
		Defaults: dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 4},
	}
	switch name {
	case "wan-3.0-video", "wan-3.0-video-prime":
	case "wan3.0-video-1080p", "wan3.0-video-prime-1080p", "wan3.0-video-prime-720p":
		resolution := "1080p"
		if name == "wan3.0-video-prime-720p" {
			resolution = "720p"
		}
		p.Resolutions, p.Defaults.Resolution = []string{resolution}, resolution
		p.Durations, p.DiscreteDurations = []int{15, 30}, true
		p.DurationRange, p.Defaults.Duration = dto.VideoDurationRange{Min: 15, Max: 30}, 15
	case "wan3.0-video-nsfw":
		// Live portrait requests produced landscape output; do not advertise
		// a ratio this upstream currently accepts but silently ignores.
		p.AspectRatios = []string{"16:9"}
		p.Resolutions = []string{"480p", "720p", "1080p"}
		p.Durations, p.DurationRange.Min = []int{2, 5, 10, 15, 20, 30}, 2
		p.Defaults.Resolution, p.Defaults.Duration = "480p", 2
	default:
		return nil
	}
	return map[string]dto.VideoModelCapabilities{"text": p}
}

// seedanceVideoProfiles describes Seedance 2.x on the Ark contents API.
// Multimodal reference limits (images / videos / audios): 9/3/3 for 2.0,
// fast and mini; 30/10/10 for 2.5. Reference audio needs a visual reference
// on 2.0. BoxAI serves Seedance at 720p and 1080p only (fast and mini at
// 720p): the production relay rejects 480p, so it is not offered anywhere.
func seedanceVideoProfiles(mappedModel string) map[string]dto.VideoModelCapabilities {
	family, maxDuration := "seedance-2", 15
	maxImages, maxVideos, maxAudios := 9, 3, 3
	resolutions := []string{"720p", "1080p"}
	lower := strings.ToLower(mappedModel)
	if strings.Contains(lower, "2-5") || strings.Contains(lower, "2.5") {
		family, maxDuration = "seedance-2.5", 30
		maxImages, maxVideos, maxAudios = 30, 10, 10
	} else if strings.Contains(lower, "fast") || strings.Contains(lower, "mini") {
		family, resolutions = "seedance-2-fast", []string{"720p"}
	}
	base := dto.VideoModelCapabilities{
		Family:                 family,
		AspectRatios:           []string{"16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"},
		Resolutions:            resolutions,
		ImageOnlyResolutions:   []string{},
		Durations:              []int{4, 5, 6, 8, 10, 12, 15},
		DurationRange:          dto.VideoDurationRange{Min: 4, Max: maxDuration},
		Defaults:               dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 5},
		SupportsAudioToggle:    true,
		UsesVolcengineMetadata: true,
		SupportsSeed:           true,
		SupportsWatermark:      true,
		// Off by default: some Seedance relays reject return_last_frame with a
		// 400, and the studio sends it on every run when advertised. Channels
		// that forward it opt in through their video_capabilities override.
		ReturnsLastFrame: false,
	}
	if maxDuration == 30 {
		base.Durations = append(base.Durations, 20, 25, 30)
	}
	frames := base
	frames.SupportsLastFrame = true
	references := base
	references.MaxReferenceImages = maxImages
	references.MaxReferenceVideos = maxVideos
	references.MaxReferenceAudios = maxAudios
	references.AudioReferenceRequiresVisual = family != "seedance-2.5"
	if family == "seedance-2.5" {
		frames.AspectRatios = []string{"adaptive"}
		frames.Defaults.AspectRatio = "adaptive"
	}
	return map[string]dto.VideoModelCapabilities{"text": base, "frames": frames, "references": references}
}

// xaiVideoProfiles follows https://docs.x.ai/developers/model-capabilities/video/generation:
// 480p/720p/1080p, seven aspect ratios, 1-15s. Version 1.5 adds last_frame,
// reference_images (capped at 720p, up to 7) and the generate_audio switch.
func xaiVideoProfiles(mappedModel string) map[string]dto.VideoModelCapabilities {
	p := dto.VideoModelCapabilities{
		Family:               "xai",
		AspectRatios:         []string{"16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"},
		Resolutions:          []string{"480p", "720p"},
		ImageOnlyResolutions: []string{},
		Durations:            []int{3, 5, 8, 10, 15},
		DurationRange:        dto.VideoDurationRange{Min: 1, Max: 15},
		Defaults:             dto.VideoDefaults{AspectRatio: "16:9", Resolution: "720p", Duration: 5},
	}
	if mappedModel != "grok-imagine-video-1.5" {
		return map[string]dto.VideoModelCapabilities{"text": p, "frames": p}
	}
	p.SupportsAudioToggle = true
	text := p
	text.Resolutions = []string{"480p", "720p", "1080p"}
	frames := text
	frames.SupportsLastFrame = true
	references := p
	references.MaxReferenceImages = 7
	return map[string]dto.VideoModelCapabilities{"text": text, "frames": frames, "references": references}
}

func isModeledSeedanceModel(name string) bool {
	for _, modeled := range []string{"seedance-2-0", "seedance-2-0-fast", "seedance-2-0-mini", "seedance-2-5", "dreamina-seedance-2-5", "doubao-seedance-2-0-260128", "doubao-seedance-2-0-fast-260128", "doubao-seedance-2-0-mini-260615", "doubao-seedance-2-5-260628", "cdance2.0-0611", "cdance2.0-fast-0611", "cdance2.0-mini-0611", "cdance2.5-0807"} {
		if strings.EqualFold(name, modeled) {
			return true
		}
	}
	return false
}

func intersectVideoProfile(a, b dto.VideoModelCapabilities) (dto.VideoModelCapabilities, bool) {
	if a.Family != b.Family || a.RequiresImage != b.RequiresImage || a.UsesVolcengineMetadata != b.UsesVolcengineMetadata {
		return dto.VideoModelCapabilities{}, false
	}
	a.AspectRatios = intersectStrings(a.AspectRatios, b.AspectRatios)
	a.Resolutions = intersectStrings(a.Resolutions, b.Resolutions)
	pairs := map[string][]string{}
	resolutions := []string{}
	ratios := []string{}
	for _, resolution := range a.Resolutions {
		left, right := a.AspectRatios, b.AspectRatios
		if limited, ok := a.ResolutionAspectRatios[resolution]; ok {
			left = intersectStrings(left, limited)
		}
		if limited, ok := b.ResolutionAspectRatios[resolution]; ok {
			right = intersectStrings(right, limited)
		}
		commonRatios := intersectStrings(left, right)
		if len(commonRatios) > 0 {
			pairs[resolution] = commonRatios
			resolutions = append(resolutions, resolution)
			ratios = unionStrings(ratios, commonRatios)
		}
	}
	a.Resolutions, a.AspectRatios = resolutions, intersectStrings(a.AspectRatios, ratios)
	a.ResolutionAspectRatios = pairs
	a.ImageOnlyResolutions = intersectStrings(unionStrings(a.ImageOnlyResolutions, b.ImageOnlyResolutions), a.Resolutions)
	switch {
	case a.DiscreteDurations && !b.DiscreteDurations:
		// A continuous candidate permits every discrete value in its range.
	case b.DiscreteDurations && !a.DiscreteDurations:
		a.Durations = b.Durations
	default:
		a.Durations = intersectInts(a.Durations, b.Durations)
	}
	a.DiscreteDurations = a.DiscreteDurations || b.DiscreteDurations
	a.DurationRange.Min = max(a.DurationRange.Min, b.DurationRange.Min)
	a.DurationRange.Max = min(a.DurationRange.Max, b.DurationRange.Max)
	a.Durations = filterDurationRange(a.Durations, a.DurationRange)
	a.MaxReferenceImages = min(a.MaxReferenceImages, b.MaxReferenceImages)
	a.MaxReferenceVideos = min(a.MaxReferenceVideos, b.MaxReferenceVideos)
	a.MaxReferenceAudios = min(a.MaxReferenceAudios, b.MaxReferenceAudios)
	a.MaxReferenceImageBytes = intersectReferenceBytes(a.MaxReferenceImageBytes, b.MaxReferenceImageBytes)
	a.MaxReferenceVideoBytes = intersectReferenceBytes(a.MaxReferenceVideoBytes, b.MaxReferenceVideoBytes)
	a.MaxReferenceAudioBytes = intersectReferenceBytes(a.MaxReferenceAudioBytes, b.MaxReferenceAudioBytes)
	a.AudioReferenceRequiresVisual = a.AudioReferenceRequiresVisual || b.AudioReferenceRequiresVisual
	a.SupportsLastFrame = a.SupportsLastFrame && b.SupportsLastFrame
	a.SupportsAudioToggle = a.SupportsAudioToggle && b.SupportsAudioToggle
	a.SupportsSeed = a.SupportsSeed && b.SupportsSeed
	a.SupportsWatermark = a.SupportsWatermark && b.SupportsWatermark
	a.ReturnsLastFrame = a.ReturnsLastFrame && b.ReturnsLastFrame
	a.SupportsNegativePrompt = a.SupportsNegativePrompt && b.SupportsNegativePrompt
	a.SupportsCameraControl = a.SupportsCameraControl && b.SupportsCameraControl
	if len(a.AspectRatios) == 0 || len(a.Resolutions) == 0 || a.DurationRange.Min > a.DurationRange.Max {
		return dto.VideoModelCapabilities{}, false
	}
	if len(a.Durations) == 0 {
		if a.DiscreteDurations {
			return dto.VideoModelCapabilities{}, false
		}
		a.Durations = []int{a.DurationRange.Min}
	}
	if !stringIn(a.Defaults.AspectRatio, a.AspectRatios) {
		a.Defaults.AspectRatio = a.AspectRatios[0]
	}
	if !stringIn(a.Defaults.Resolution, a.Resolutions) {
		a.Defaults.Resolution = a.Resolutions[0]
	}
	if !stringIn(a.Defaults.AspectRatio, pairs[a.Defaults.Resolution]) {
		a.Defaults.AspectRatio = pairs[a.Defaults.Resolution][0]
	}
	if a.Defaults.Duration < a.DurationRange.Min || a.Defaults.Duration > a.DurationRange.Max {
		a.Defaults.Duration = a.DurationRange.Min
	}
	if a.DiscreteDurations && !slices.Contains(a.Durations, a.Defaults.Duration) {
		a.Defaults.Duration = a.Durations[0]
	}
	return a, true
}

func intersectReferenceBytes(a, b int64) int64 {
	if a == 0 {
		return b
	}
	if b == 0 {
		return a
	}
	return min(a, b)
}

func unionStrings(a, b []string) []string {
	out := append([]string{}, a...)
	for _, v := range b {
		if !stringIn(v, out) {
			out = append(out, v)
		}
	}
	return out
}
func filterDurationRange(values []int, r dto.VideoDurationRange) []int {
	out := []int{}
	for _, v := range values {
		if v >= r.Min && v <= r.Max {
			out = append(out, v)
		}
	}
	return out
}

func intersectStrings(a, b []string) []string {
	out := []string{}
	for _, v := range a {
		if stringIn(v, b) {
			out = append(out, v)
		}
	}
	return out
}
func stringIn(v string, values []string) bool {
	for _, x := range values {
		if x == v {
			return true
		}
	}
	return false
}
func intersectInts(a, b []int) []int {
	out := []int{}
	for _, v := range a {
		for _, x := range b {
			if x == v {
				out = append(out, v)
				break
			}
		}
	}
	return out
}

// VideoProfileForSelectedChannel is used after mapping on every UI retry.
func VideoProfileForSelectedChannel(channelType int, setting dto.ChannelSettings, mappedModel, mode, baseURL string) (dto.VideoModelCapabilities, bool) {
	ch := &model.Channel{Type: channelType, BaseURL: &baseURL}
	ch.SetSetting(setting)
	p, ok := profilesForChannel(ch, mappedModel)[mode]
	if ok {
		if p.AspectRatios == nil {
			p.AspectRatios = []string{}
		}
		if p.Resolutions == nil {
			p.Resolutions = []string{}
		}
		if p.ImageOnlyResolutions == nil {
			p.ImageOnlyResolutions = []string{}
		}
		if p.Durations == nil {
			p.Durations = []int{}
		}
	}
	return p, ok
}
