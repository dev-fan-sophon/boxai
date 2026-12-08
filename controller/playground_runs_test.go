package controller

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newPlaygroundRunsTestRouter(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		uid := 42
		if raw := strings.TrimSpace(c.GetHeader("X-Test-User")); raw != "" {
			if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
				uid = parsed
			}
		}
		c.Set("id", uid)
		c.Next()
	})
	pg := r.Group("/api/playground")
	pg.GET("/assets", ListPlaygroundAssets)
	pg.PATCH("/assets/:id", UpdatePlaygroundAsset)
	pg.GET("/projects", ListPlaygroundProjects)
	pg.POST("/projects", CreatePlaygroundProject)
	pg.PATCH("/projects/:id", UpdatePlaygroundProject)
	pg.GET("/runs", ListPlaygroundRuns)
	pg.POST("/runs", CreatePlaygroundRun)
	pg.PATCH("/runs/:id", UpdatePlaygroundRun)
	pg.DELETE("/runs/:id", DeletePlaygroundRun)
	pg.POST("/runs/batch-delete", BatchDeletePlaygroundRuns)
	return r
}

func doTestJSONRequest(t *testing.T, r http.Handler, method, path string, userID int, body string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body != "" {
		req = httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
	} else {
		req = httptest.NewRequest(method, path, nil)
	}
	if userID > 0 {
		req.Header.Set("X-Test-User", strconv.Itoa(userID))
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestPlaygroundRunLifecycleFilteringAndOwnership(t *testing.T) {
	setupPlaygroundSessionTestDB(t)
	r := newPlaygroundRunsTestRouter(t)

	// Create image and video projects for ownership & modality checks.
	imgProj := &model.PlaygroundProject{UserId: 42, Modality: "image", Title: "Image Board"}
	vidProj := &model.PlaygroundProject{UserId: 42, Modality: "video", Title: "Video Board"}
	require.NoError(t, model.CreatePlaygroundProject(imgProj))
	require.NoError(t, model.CreatePlaygroundProject(vidProj))

	// Invalid params_json must be rejected.
	badParams := doTestJSONRequest(t, r, http.MethodPost, "/api/playground/runs", 42, `{
		"modality":"image","model":"gpt-image-2.6-flare","prompt":"bad","params_json":"[1,2,3]"
	}`)
	var badResp struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	require.NoError(t, common.Unmarshal(badParams.Body.Bytes(), &badResp))
	assert.False(t, badResp.Success)
	assert.Contains(t, badResp.Message, "params_json")

	// Oversized params_json (> 8192 bytes) must be rejected.
	oversized := `{"note":"` + strings.Repeat("a", 8200) + `"}`
	overBody, err := common.Marshal(map[string]any{
		"modality":    "image",
		"model":       "gpt-image-2.6-flare",
		"prompt":      "too big",
		"params_json": oversized,
	})
	require.NoError(t, err)
	overRespRecorder := doTestJSONRequest(t, r, http.MethodPost, "/api/playground/runs", 42, string(overBody))
	require.NoError(t, common.Unmarshal(overRespRecorder.Body.Bytes(), &badResp))
	assert.False(t, badResp.Success)
	assert.Contains(t, badResp.Message, "8192")

	// Create run with params_json, tags, folder, favorite, and untrusted quota (must clamp to 0).
	rec1 := doTestJSONRequest(t, r, http.MethodPost, "/api/playground/runs", 42, `{
		"modality":"image",
		"model":"gpt-image-2.6-flare",
		"prompt":"cyberpunk neon dragon",
		"result_url":"https://cdn.example.com/1.png",
		"project_id":`+strconv.Itoa(imgProj.Id)+`,
		"quota":999999,
		"batch_id":"batch_alpha",
		"params_json":"{\"aspect_ratio\":\"16:9\",\"seed\":42}",
		"favorite":true,
		"tags":["Cyber","Neon","cyber"],
		"folder":"heroes"
	}`)
	var runResp1 struct {
		Success bool                `json:"success"`
		Data    model.PlaygroundRun `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec1.Body.Bytes(), &runResp1))
	require.True(t, runResp1.Success)
	assert.Zero(t, runResp1.Data.Quota, "client quota must never be trusted")
	assert.True(t, runResp1.Data.Favorite)
	assert.Equal(t, "heroes", runResp1.Data.Folder)
	assert.Equal(t, `["Cyber","Neon"]`, runResp1.Data.Tags)
	assert.Contains(t, runResp1.Data.ParamsJson, `"aspect_ratio":"16:9"`)

	// Create second run using `params` fallback, different folder/user.
	rec2 := doTestJSONRequest(t, r, http.MethodPost, "/api/playground/runs", 42, `{
		"modality":"audio",
		"model":"eleven_v4",
		"prompt":"narration script",
		"params":{"voice":"alloy","speed":1.1},
		"tags":["voiceover"],
		"folder":"audio-takes"
	}`)
	var runResp2 struct {
		Success bool                `json:"success"`
		Data    model.PlaygroundRun `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec2.Body.Bytes(), &runResp2))
	require.True(t, runResp2.Success)
	assert.Contains(t, runResp2.Data.ParamsJson, `"voice":"alloy"`)

	otherRun := &model.PlaygroundRun{UserId: 99, Modality: "image", Model: "gpt-image-2.6-flare", Prompt: "other user"}
	require.NoError(t, model.CreatePlaygroundRun(otherRun))

	// ListPlaygroundRuns filters.
	for _, tc := range []struct {
		query     string
		wantCount int
		wantFirst int
	}{
		{"modality=image&favorite=1", 1, runResp1.Data.Id},
		{"tag=neon", 1, runResp1.Data.Id},
		{"folder=heroes", 1, runResp1.Data.Id},
		{"q=dragon", 1, runResp1.Data.Id},
		{"batch_id=batch_alpha", 1, runResp1.Data.Id},
		{"project_id=" + strconv.Itoa(imgProj.Id), 1, runResp1.Data.Id},
	} {
		rec := doTestJSONRequest(t, r, http.MethodGet, "/api/playground/runs?"+tc.query, 42, "")
		var listResp struct {
			Success bool `json:"success"`
			Data    struct {
				Items []model.PlaygroundRun `json:"items"`
				Total int                   `json:"total"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &listResp))
		require.True(t, listResp.Success)
		require.Equal(t, tc.wantCount, listResp.Data.Total)
		require.Len(t, listResp.Data.Items, tc.wantCount)
		assert.Equal(t, tc.wantFirst, listResp.Data.Items[0].Id)
	}

	// UpdatePlaygroundRun: reject cross-user access & mismatched project modality.
	crossPatch := doTestJSONRequest(t, r, http.MethodPatch, "/api/playground/runs/"+strconv.Itoa(runResp1.Data.Id), 99, `{"favorite":false}`)
	require.NoError(t, common.Unmarshal(crossPatch.Body.Bytes(), &badResp))
	assert.False(t, badResp.Success)
	assert.Contains(t, badResp.Message, "not found")

	mismatchPatch := doTestJSONRequest(t, r, http.MethodPatch, "/api/playground/runs/"+strconv.Itoa(runResp1.Data.Id), 42, `{
		"project_id":`+strconv.Itoa(vidProj.Id)+`
	}`)
	require.NoError(t, common.Unmarshal(mismatchPatch.Body.Bytes(), &badResp))
	assert.False(t, badResp.Success)
	assert.Contains(t, badResp.Message, "modality")

	okPatch := doTestJSONRequest(t, r, http.MethodPatch, "/api/playground/runs/"+strconv.Itoa(runResp1.Data.Id), 42, `{
		"favorite":false,"tags":["final"],"folder":"approved","project_id":0
	}`)
	require.NoError(t, common.Unmarshal(okPatch.Body.Bytes(), &runResp1))
	require.True(t, runResp1.Success)
	assert.False(t, runResp1.Data.Favorite)
	assert.Equal(t, `["final"]`, runResp1.Data.Tags)
	assert.Equal(t, "approved", runResp1.Data.Folder)
	assert.Zero(t, runResp1.Data.ProjectId)

	// DeletePlaygroundRun rejects cross-user and succeeds for owner.
	crossDel := doTestJSONRequest(t, r, http.MethodDelete, "/api/playground/runs/"+strconv.Itoa(runResp1.Data.Id), 99, "")
	require.NoError(t, common.Unmarshal(crossDel.Body.Bytes(), &badResp))
	assert.False(t, badResp.Success)

	okDel := doTestJSONRequest(t, r, http.MethodDelete, "/api/playground/runs/"+strconv.Itoa(runResp1.Data.Id), 42, "")
	require.NoError(t, common.Unmarshal(okDel.Body.Bytes(), &badResp))
	assert.True(t, badResp.Success)

	// BatchDeletePlaygroundRuns deletes user 42's remaining run while sparing user 99's run.
	batchDel := doTestJSONRequest(t, r, http.MethodPost, "/api/playground/runs/batch-delete", 42, `{
		"ids":[`+strconv.Itoa(runResp2.Data.Id)+`,`+strconv.Itoa(otherRun.Id)+`]
	}`)
	var batchResp struct {
		Success bool `json:"success"`
		Data    struct {
			Deleted int64 `json:"deleted"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(batchDel.Body.Bytes(), &batchResp))
	require.True(t, batchResp.Success)
	assert.Equal(t, int64(1), batchResp.Data.Deleted)

	stillThere, err := model.GetPlaygroundRun(otherRun.Id, 99)
	require.NoError(t, err)
	assert.Equal(t, otherRun.Id, stillThere.Id)
}

func TestPlaygroundAssetPatchAndFilters(t *testing.T) {
	setupPlaygroundSessionTestDB(t)
	r := newPlaygroundRunsTestRouter(t)

	a1 := &model.PlaygroundAsset{
		UserId:     42,
		Kind:       "image",
		Source:     model.PlaygroundAssetSourceLibrary,
		Name:       "hero-portrait.png",
		StorageKey: "uploads/42/hero.png",
		Category:   "character",
		Tags:       `["Hero","Anime"]`,
		Favorite:   true,
	}
	a2 := &model.PlaygroundAsset{
		UserId:     42,
		Kind:       "audio",
		Source:     model.PlaygroundAssetSourceLibrary,
		Name:       "rain-loop.wav",
		StorageKey: "uploads/42/rain.wav",
		Category:   "audio",
		Tags:       `["SFX"]`,
		Favorite:   false,
	}
	require.NoError(t, model.CreatePlaygroundAsset(a1))
	require.NoError(t, model.CreatePlaygroundAsset(a2))

	// Invalid category and empty name rejected.
	var errResp struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	badCat := doTestJSONRequest(t, r, http.MethodPatch, "/api/playground/assets/"+strconv.Itoa(a1.Id), 42, `{"category":"invalid-cat"}`)
	require.NoError(t, common.Unmarshal(badCat.Body.Bytes(), &errResp))
	assert.False(t, errResp.Success)

	emptyName := doTestJSONRequest(t, r, http.MethodPatch, "/api/playground/assets/"+strconv.Itoa(a1.Id), 42, `{"name":"   "}`)
	require.NoError(t, common.Unmarshal(emptyName.Body.Bytes(), &errResp))
	assert.False(t, errResp.Success)

	// Valid update sets name, category, tags, favorite, width, height, duration.
	okPatch := doTestJSONRequest(t, r, http.MethodPatch, "/api/playground/assets/"+strconv.Itoa(a1.Id), 42, `{
		"name":"hero-v2.png",
		"category":"Style",
		"tags":["Watercolor","Portrait"],
		"favorite":true,
		"width":1920,
		"height":1080,
		"duration":4.5
	}`)
	var assetResp struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(okPatch.Body.Bytes(), &assetResp))
	require.True(t, assetResp.Success)
	assert.Equal(t, "hero-v2.png", assetResp.Data["name"])
	assert.Equal(t, "style", assetResp.Data["category"])
	assert.Equal(t, true, assetResp.Data["favorite"])
	assert.Equal(t, float64(1920), assetResp.Data["width"])
	assert.Equal(t, float64(1080), assetResp.Data["height"])
	assert.Equal(t, 4.5, assetResp.Data["duration"])
	assert.ElementsMatch(t, []any{"Watercolor", "Portrait"}, assetResp.Data["tags"])

	// Filter by category, favorite, tag, search q, and sort.
	listRec := doTestJSONRequest(t, r, http.MethodGet, "/api/playground/assets?category=style&favorite=1&tag=portrait&q=hero-v2", 42, "")
	var listResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []map[string]any `json:"items"`
			Total int              `json:"total"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(listRec.Body.Bytes(), &listResp))
	require.True(t, listResp.Success)
	require.Equal(t, 1, listResp.Data.Total)
	assert.Equal(t, "hero-v2.png", listResp.Data.Items[0]["name"])
}

func TestPlaygroundProjectsSyncAndStoryboard(t *testing.T) {
	setupPlaygroundSessionTestDB(t)
	r := newPlaygroundRunsTestRouter(t)

	// Invalid JSON storyboard rejected.
	var errResp struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	badSB := doTestJSONRequest(t, r, http.MethodPost, "/api/playground/projects", 42, `{
		"modality":"video","title":"Bad SB","storyboard_json":"{not-json"
	}`)
	require.NoError(t, common.Unmarshal(badSB.Body.Bytes(), &errResp))
	assert.False(t, errResp.Success)

	// Older project (unpinned) created with explicit timestamps so updated_after & pinned sorting are deterministic.
	oldProj := &model.PlaygroundProject{
		UserId:    42,
		Modality:  "video",
		Title:     "Older Project",
		Pinned:    false,
		CreatedAt: 1000,
		UpdatedAt: 1000,
	}
	require.NoError(t, model.CreatePlaygroundProject(oldProj))
	require.NoError(t, model.DB.Model(oldProj).UpdateColumn("updated_at", 1000).Error)

	// Create newer pinned project via API with valid storyboard_json.
	createRec := doTestJSONRequest(t, r, http.MethodPost, "/api/playground/projects", 42, `{
		"modality":"video",
		"title":"Commercial Ad",
		"pinned":true,
		"storyboard_json":"{\"scenes\":[{\"id\":\"s1\",\"prompt\":\"Wide shot\"}]}"
	}`)
	var createResp struct {
		Success bool                    `json:"success"`
		Data    model.PlaygroundProject `json:"data"`
	}
	require.NoError(t, common.Unmarshal(createRec.Body.Bytes(), &createResp))
	require.True(t, createResp.Success)
	assert.True(t, createResp.Data.Pinned)
	assert.Contains(t, createResp.Data.StoryboardJson, "Wide shot")

	run := &model.PlaygroundRun{UserId: 42, ProjectId: createResp.Data.Id, Modality: "video", Model: "seedance-2-0", Prompt: "Scene 1"}
	require.NoError(t, model.CreatePlaygroundRun(run))

	// Update storyboard & unpin, then re-pin.
	patchRec := doTestJSONRequest(t, r, http.MethodPatch, "/api/playground/projects/"+strconv.Itoa(createResp.Data.Id), 42, `{
		"pinned":true,
		"storyboard_json":"{\"scenes\":[{\"id\":\"s1\",\"prompt\":\"Updated shot\"}]}"
	}`)
	require.NoError(t, common.Unmarshal(patchRec.Body.Bytes(), &createResp))
	require.True(t, createResp.Success)
	assert.Contains(t, createResp.Data.StoryboardJson, "Updated shot")

	// List with include_runs=1 and updated_after=2000 returns only newer project + its run, pinned first.
	syncRec := doTestJSONRequest(t, r, http.MethodGet, "/api/playground/projects?updated_after=2000&include_runs=1", 42, "")
	var syncResp struct {
		Success bool `json:"success"`
		Data    struct {
			Total int `json:"total"`
			Items []struct {
				model.PlaygroundProject
				Runs []model.PlaygroundRun `json:"runs"`
			} `json:"items"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(syncRec.Body.Bytes(), &syncResp))
	require.True(t, syncResp.Success)
	require.Equal(t, 1, syncResp.Data.Total)
	require.Len(t, syncResp.Data.Items, 1)
	assert.Equal(t, createResp.Data.Id, syncResp.Data.Items[0].Id)
	require.Len(t, syncResp.Data.Items[0].Runs, 1)
	assert.Equal(t, run.Id, syncResp.Data.Items[0].Runs[0].Id)
}
