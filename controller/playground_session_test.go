package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupPlaygroundSessionTestDB(t *testing.T) {
	t.Helper()
	db := setupVideoProxyTestDB(t)
	require.NoError(t, db.AutoMigrate(
		&model.PlaygroundProject{},
		&model.PlaygroundRun{},
		&model.PlaygroundAsset{},
	))
}

func TestCreateProjectAndLinkRun(t *testing.T) {
	setupPlaygroundSessionTestDB(t)
	gin.SetMode(gin.TestMode)

	// Create project
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(
		http.MethodPost,
		"/api/playground/projects",
		strings.NewReader(`{"modality":"image","title":"Cat shots","model":"gpt-image-1","group":"default","client_key":"s_local1","last_prompt":"a cat"}`),
	)
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Set("id", 11)
	CreatePlaygroundProject(ctx)
	require.Contains(t, recorder.Body.String(), `"success":true`)

	var created struct {
		Data model.PlaygroundProject `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &created))
	require.NotZero(t, created.Data.Id)
	assert.Equal(t, "image", created.Data.Modality)
	assert.Equal(t, "s_local1", created.Data.ClientKey)

	// Idempotent re-create by client_key
	recorder2 := httptest.NewRecorder()
	ctx2, _ := gin.CreateTestContext(recorder2)
	ctx2.Request = httptest.NewRequest(
		http.MethodPost,
		"/api/playground/projects",
		strings.NewReader(`{"modality":"image","title":"Other","client_key":"s_local1"}`),
	)
	ctx2.Request.Header.Set("Content-Type", "application/json")
	ctx2.Set("id", 11)
	CreatePlaygroundProject(ctx2)
	var again struct {
		Data model.PlaygroundProject `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder2.Body.Bytes(), &again))
	assert.Equal(t, created.Data.Id, again.Data.Id)

	// Owned asset + run linked to project
	require.NoError(t, model.DB.Create(&model.PlaygroundAsset{
		UserId: 11,
		Kind:   "image",
		Name:   "out.png",
		URL:    "/api/playground/assets/1/content",
	}).Error)

	runRecorder := httptest.NewRecorder()
	runCtx, _ := gin.CreateTestContext(runRecorder)
	runBody, err := json.Marshal(map[string]any{
		"modality":   "image",
		"model":      "gpt-image-1",
		"prompt":     "a cat",
		"asset_id":   1,
		"project_id": created.Data.Id,
	})
	require.NoError(t, err)
	runCtx.Request = httptest.NewRequest(http.MethodPost, "/api/playground/runs", strings.NewReader(string(runBody)))
	runCtx.Request.Header.Set("Content-Type", "application/json")
	runCtx.Set("id", 11)
	CreatePlaygroundRun(runCtx)
	require.Contains(t, runRecorder.Body.String(), `"success":true`)

	var runPayload struct {
		Data model.PlaygroundRun `json:"data"`
	}
	require.NoError(t, json.Unmarshal(runRecorder.Body.Bytes(), &runPayload))
	assert.Equal(t, created.Data.Id, runPayload.Data.ProjectId)

	// Project last_prompt touched
	project, err := model.GetPlaygroundProject(created.Data.Id, 11)
	require.NoError(t, err)
	assert.Equal(t, "a cat", project.LastPrompt)
}

func TestCreateProjectRejectsInvalidModality(t *testing.T) {
	setupPlaygroundSessionTestDB(t)
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(
		http.MethodPost,
		"/api/playground/projects",
		strings.NewReader(`{"modality":"chat","title":"nope"}`),
	)
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Set("id", 1)
	CreatePlaygroundProject(ctx)
	assert.Contains(t, recorder.Body.String(), `"success":false`)
	assert.Contains(t, recorder.Body.String(), "invalid modality")
}

func TestCreatePlaygroundRunBatchId(t *testing.T) {
	setupPlaygroundSessionTestDB(t)
	gin.SetMode(gin.TestMode)

	tests := []struct {
		name      string
		batchId   string
		wantOK    bool
		wantBatch string
	}{
		{name: "keeps a valid batch key", batchId: "b_Xy-12", wantOK: true, wantBatch: "b_Xy-12"},
		{name: "absent batch key stays empty", batchId: "", wantOK: true, wantBatch: ""},
		{name: "rejects characters outside the key alphabet", batchId: "b/../1", wantOK: false},
		{name: "rejects keys over 64 characters", batchId: strings.Repeat("a", 65), wantOK: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			body, err := json.Marshal(map[string]any{
				"modality": "audio",
				"model":    "tts-1",
				"prompt":   "hello",
				"batch_id": tt.batchId,
			})
			require.NoError(t, err)
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/api/playground/runs", strings.NewReader(string(body)))
			ctx.Request.Header.Set("Content-Type", "application/json")
			ctx.Set("id", 21)

			CreatePlaygroundRun(ctx)

			if !tt.wantOK {
				assert.Contains(t, recorder.Body.String(), "invalid batch id")
				return
			}
			var payload struct {
				Success bool                `json:"success"`
				Data    model.PlaygroundRun `json:"data"`
			}
			require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &payload))
			require.True(t, payload.Success)
			assert.Equal(t, tt.wantBatch, payload.Data.BatchId)
		})
	}
}
