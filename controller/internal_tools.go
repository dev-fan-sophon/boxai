package controller

import (
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
)

// Internal tool endpoints for the boxai-chat service. The public managed-run
// machinery (run rows, execution tokens, claim CAS) exists to constrain an
// untrusted browser; a trusted sibling gets direct request/response endpoints
// that still run the full relay pipeline, so channel selection, quota, and
// billing behave exactly as they do for a browser call.

func internalAbilityGroups(c *gin.Context, requested string) ([]string, bool) {
	userGroup := c.GetString("group")
	group := strings.TrimSpace(requested)
	if group == "" {
		group = userGroup
	} else if !service.GroupInUserUsableGroups(userGroup, group) {
		common.ApiErrorMsg(c, "group is not available to this user")
		return nil, false
	}
	if group == "auto" {
		return service.GetUserAutoGroup(userGroup), true
	}
	return []string{group}, true
}

// InternalPlaygroundToolModels reports which model the platform would pick for
// each tool action in a group, so the chat service can parameterize direct
// /pg relay calls without porting ability data.
func InternalPlaygroundToolModels(c *gin.Context) {
	abilityGroups, ok := internalAbilityGroups(c, c.Query("group"))
	if !ok {
		return
	}
	modelSet := map[string]struct{}{}
	for _, group := range abilityGroups {
		for _, enabledModel := range model.GetGroupEnabledModels(group) {
			modelSet[enabledModel] = struct{}{}
		}
	}
	models := make([]string, 0, len(modelSet))
	for enabledModel := range modelSet {
		models = append(models, enabledModel)
	}
	documentAvailable := false
	for _, group := range abilityGroups {
		if service.DocumentBuilderAvailable(group) {
			documentAvailable = true
			break
		}
	}
	common.ApiSuccess(c, gin.H{
		"image_model": selectToolModel(models, service.PlaygroundToolImage),
		"video_model": selectToolModel(models, service.PlaygroundToolVideo),
		"document":    documentAvailable,
	})
}

// InternalPlaygroundTaskStatus lets the chat service poll an async media task
// (video) it submitted through the relay on a user's behalf.
func InternalPlaygroundTaskStatus(c *gin.Context) {
	userId := c.GetInt("id")
	taskId := strings.TrimSpace(c.Param("taskId"))
	if taskId == "" {
		common.ApiErrorMsg(c, "invalid task")
		return
	}
	task, ok, err := model.GetByTaskId(userId, taskId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !ok {
		common.ApiErrorMsg(c, "task not found")
		return
	}
	response := gin.H{
		"task_id":     taskId,
		"status":      string(task.Status),
		"progress":    task.Progress,
		"fail_reason": task.FailReason,
	}
	if task.Status == model.TaskStatusSuccess {
		response["video_url"] = "/v1/videos/" + url.PathEscape(taskId) + "/content"
	}
	common.ApiSuccess(c, response)
}

var gptImageModel = regexp.MustCompile(`^gpt-image-(\d{1,3})(?:\.(\d{1,3}))?(?:-(.+))?$`)

// imageToolRank orders image models: family, then newer versions, then variant.
type imageToolRank struct {
	family, major, minor, variant int
}

func (r imageToolRank) before(other imageToolRank) bool {
	if r.family != other.family {
		return r.family < other.family
	}
	if r.major != other.major {
		return r.major > other.major
	}
	if r.minor != other.minor {
		return r.minor > other.minor
	}
	return r.variant < other.variant
}

func rankImageToolModel(name string) (imageToolRank, bool) {
	bare := strings.ToLower(strings.TrimSpace(name[strings.LastIndex(name, "/")+1:]))
	if match := gptImageModel.FindStringSubmatch(bare); match != nil {
		major, _ := strconv.Atoi(match[1])
		minor, _ := strconv.Atoi(match[2])
		if major < 2 {
			return imageToolRank{}, false
		}
		variant := 3
		switch match[3] {
		case "":
			variant = 0
		case "flare":
			variant = 1
		case "sunburst":
			variant = 2
		}
		return imageToolRank{major: major, minor: minor, variant: variant}, true
	}
	switch {
	case bare == "grok-imagine-image-pro":
		return imageToolRank{family: 1}, true
	case bare == "grok-imagine-image" || strings.HasPrefix(bare, "grok-imagine-image-"):
		return imageToolRank{family: 2}, true
	case strings.HasPrefix(bare, "grok-2-image"):
		return imageToolRank{family: 3}, true
	}
	return imageToolRank{}, false
}

func selectToolModel(models []string, action string) string {
	// Image tools only pick models that speak the OpenAI Images request shape
	// used by the playground: GPT Image from version 2 on, newest version first,
	// then grok-imagine-image*.
	if action == service.PlaygroundToolImage {
		best, bestRank := "", imageToolRank{}
		for _, enabled := range models {
			rank, ok := rankImageToolModel(enabled)
			if !ok {
				continue
			}
			if best == "" || rank.before(bestRank) || rank == bestRank && strings.ToLower(enabled) < strings.ToLower(best) {
				best, bestRank = enabled, rank
			}
		}
		return best
	}

	priorities := []string{}
	need := []string{}
	if action == service.PlaygroundToolVideo {
		priorities = []string{"grok-imagine-video"}
		need = []string{"video", "sora", "veo", "kling", "wan", "seedance"}
	} else {
		return ""
	}
	for _, preferred := range priorities {
		for _, enabled := range models {
			if strings.EqualFold(enabled, preferred) {
				return enabled
			}
		}
	}
	fallbacks := append([]string(nil), models...)
	sort.Slice(fallbacks, func(i, j int) bool {
		return strings.ToLower(fallbacks[i]) < strings.ToLower(fallbacks[j])
	})
	for _, candidate := range fallbacks {
		lower := strings.ToLower(candidate)
		bare := lower
		if i := strings.LastIndex(bare, "/"); i >= 0 {
			bare = bare[i+1:]
		}
		// The chat video tool is text-to-video. xAI 1.5 is image-only in
		// the task adapter, so selecting it guarantees a 400 before relay.
		if action == service.PlaygroundToolVideo && bare == "grok-imagine-video-1.5" {
			continue
		}
		for _, keyword := range need {
			if strings.Contains(lower, keyword) {
				return candidate
			}
		}
	}
	return ""
}
