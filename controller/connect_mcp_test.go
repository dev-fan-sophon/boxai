package controller

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service/storage"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func requestConnectMCP(t *testing.T, userID int, body string) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "http://you-box.test/mcp", bytes.NewBufferString(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Request.Header.Set("Accept", "application/json, text/event-stream")
	ctx.Set("id", userID)
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyUsingGroup, "default")
	HandleConnectMCP(ctx)
	return recorder
}

// callConnectMCPTool returns the tool result and its first text block.
func callConnectMCPToolForTest(t *testing.T, userID int, body string) (map[string]any, string) {
	t.Helper()
	rec := requestConnectMCP(t, userID, body)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var payload map[string]any
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &payload))
	require.Nil(t, payload["error"], "tool failures are tool results, not RPC errors")
	result, _ := payload["result"].(map[string]any)
	require.NotNil(t, result)
	content, _ := result["content"].([]any)
	require.NotEmpty(t, content)
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	return result, text
}

func TestConnectMCPInitializeNegotiatesVersionAndListsTools(t *testing.T) {
	withSelfUseModeEnabled(t)
	setupModelListControllerTestDB(t)

	for requested, want := range map[string]string{"2025-06-18": "2025-06-18", "1999-01-01": connectMCPProtocolVersion} {
		rec := requestConnectMCP(t, 1, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"`+requested+`","capabilities":{},"clientInfo":{"name":"test","version":"0"}}}`)
		require.Equal(t, http.StatusOK, rec.Code)
		var payload map[string]any
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &payload))
		result, _ := payload["result"].(map[string]any)
		require.NotNil(t, result)
		assert.Equal(t, want, result["protocolVersion"])
	}

	notif := requestConnectMCP(t, 1, `{"jsonrpc":"2.0","method":"notifications/initialized"}`)
	assert.Equal(t, http.StatusAccepted, notif.Code)

	listRec := requestConnectMCP(t, 1, `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	require.Equal(t, http.StatusOK, listRec.Code)
	var listPayload struct {
		Result struct {
			Tools []struct {
				Name string `json:"name"`
			} `json:"tools"`
		} `json:"result"`
	}
	require.NoError(t, common.Unmarshal(listRec.Body.Bytes(), &listPayload))
	names := make([]string, 0, len(listPayload.Result.Tools))
	for _, tool := range listPayload.Result.Tools {
		names = append(names, tool.Name)
	}
	assert.ElementsMatch(t, []string{
		connectMCPToolListModels, connectMCPToolGenerateImage, connectMCPToolGenerateVideo,
		connectMCPToolGetTask, connectMCPToolSpeech, connectMCPToolMusic,
		connectMCPToolSoundEffect, connectMCPToolTranscribe, connectMCPToolBalance,
	}, names)
}

func TestConnectMCPBatchAnswersRequestsAndSkipsNotifications(t *testing.T) {
	withSelfUseModeEnabled(t)
	setupModelListControllerTestDB(t)

	rec := requestConnectMCP(t, 1, `[{"jsonrpc":"2.0","id":7,"method":"ping"},{"jsonrpc":"2.0","method":"notifications/initialized"},{"jsonrpc":"2.0","id":8,"method":"nope"}]`)
	require.Equal(t, http.StatusOK, rec.Code)
	var responses []mcpJSONRPC
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &responses))
	require.Len(t, responses, 2)
	assert.EqualValues(t, 7, responses[0].ID)
	assert.Nil(t, responses[0].Error)
	assert.EqualValues(t, 8, responses[1].ID)
	require.NotNil(t, responses[1].Error)
	assert.Equal(t, -32601, responses[1].Error.Code)

	onlyNotifications := requestConnectMCP(t, 1, `[{"jsonrpc":"2.0","method":"notifications/initialized"}]`)
	assert.Equal(t, http.StatusAccepted, onlyNotifications.Code)
}

// Only models an enabled channel serves are offered, each under the tool
// that can run it, and a model outside the catalog is refused before any
// upstream call.
func TestConnectMCPMediaCatalogFailsClosed(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)

	require.NoError(t, db.Create(&model.User{
		Id: 3101, Username: "mcp-user", Password: "password",
		Group: "default", Status: common.UserStatusEnabled,
	}).Error)
	require.NoError(t, db.Create(&[]model.Channel{
		{Id: 901, Type: constant.ChannelTypeOpenAI, Key: "k", Status: common.ChannelStatusEnabled, Name: "openai", Group: "default", Models: "gpt-4o,gpt-image-1,tts-1,whisper-1"},
		{Id: 902, Type: constant.ChannelTypeElevenLabs, Key: "k", Status: common.ChannelStatusEnabled, Name: "eleven", Group: "default", Models: "eleven_v3,music_v2,eleven_text_to_sound_v2"},
		{Id: 903, Type: constant.ChannelTypeSora, Key: "k", Status: common.ChannelStatusManuallyDisabled, Name: "sora", Group: "default", Models: "sora-2"},
	}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: "gpt-4o", ChannelId: 901, Enabled: true},
		{Group: "default", Model: "gpt-image-1", ChannelId: 901, Enabled: true},
		{Group: "default", Model: "tts-1", ChannelId: 901, Enabled: true},
		{Group: "default", Model: "whisper-1", ChannelId: 901, Enabled: true},
		{Group: "default", Model: "eleven_v3", ChannelId: 902, Enabled: true},
		{Group: "default", Model: "music_v2", ChannelId: 902, Enabled: true},
		{Group: "default", Model: "eleven_text_to_sound_v2", ChannelId: 902, Enabled: true},
		{Group: "default", Model: "sora-2", ChannelId: 903, Enabled: false},
	}).Error)
	withPricingCache(t)

	result, text := callConnectMCPToolForTest(t, 3101, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_media_models","arguments":{}}}`)
	assert.NotEqual(t, true, result["isError"], text)
	var structured struct {
		Models map[string]struct {
			Models  []string `json:"models"`
			Default string   `json:"default"`
		} `json:"models"`
	}
	raw, err := common.Marshal(result["structuredContent"])
	require.NoError(t, err)
	require.NoError(t, common.Unmarshal(raw, &structured))
	assert.Equal(t, []string{"gpt-image-1"}, structured.Models["image"].Models)
	assert.Empty(t, structured.Models["video"].Models, "a disabled channel's model must not be offered")
	assert.Equal(t, []string{"eleven_v3", "tts-1"}, structured.Models["speech"].Models)
	assert.Equal(t, "eleven_v3", structured.Models["speech"].Default)
	assert.Equal(t, []string{"music_v2"}, structured.Models["music"].Models)
	assert.Equal(t, []string{"eleven_text_to_sound_v2"}, structured.Models["sound_effect"].Models)
	assert.Equal(t, []string{"whisper-1"}, structured.Models["transcription"].Models)
	assert.Contains(t, text, "video: none available")

	result, text = callConnectMCPToolForTest(t, 3101, `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"generate_image","arguments":{"prompt":"a cat","model":"gpt-4o"}}}`)
	assert.Equal(t, true, result["isError"])
	assert.Contains(t, text, `"gpt-4o" is not a image model`)

	result, text = callConnectMCPToolForTest(t, 3101, `{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"generate_video","arguments":{"prompt":"a cat"}}}`)
	assert.Equal(t, true, result["isError"])
	assert.Contains(t, text, "no video model")
}

func TestConnectMCPValidatesArgumentsBeforeRelaying(t *testing.T) {
	withSelfUseModeEnabled(t)
	setupModelListControllerTestDB(t)

	cases := map[string]string{
		`{"name":"generate_image","arguments":{"prompt":"  "}}`:                                          "prompt is required",
		`{"name":"generate_image","arguments":{"prompt":"x","n":5}}`:                                     "n must be between 1 and 4",
		`{"name":"generate_image","arguments":{"prompt":"x","reference_images":["file:///etc/passwd"]}}`: "http(s) URLs",
		`{"name":"generate_video","arguments":{"prompt":"x","duration":0.5}}`:                            "",
		`{"name":"generate_video","arguments":{"prompt":"x","first_frame":"ftp://a/b.png"}}`:             "first_frame must be an http(s) URL",
		`{"name":"generate_music","arguments":{"prompt":"x","duration_seconds":601}}`:                    "between 3 and 600",
		`{"name":"transcribe_audio","arguments":{"audio_url":"not a url"}}`:                              "audio_url must be an http(s) URL",
		`{"name":"get_task","arguments":{}}`:                                                             "task_id is required",
		`{"name":"nope","arguments":{}}`:                                                                 "unknown tool",
	}
	for params, want := range cases {
		result, text := callConnectMCPToolForTest(t, 1, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":`+params+`}`)
		assert.Equal(t, true, result["isError"], params)
		if want != "" {
			assert.Contains(t, text, want, params)
		}
	}
}

// A finished video task is answered with a link to its stored copy; a task
// that is still running tells the agent to wait instead of generating again.
func TestConnectMCPGetTaskReturnsStoredVideoLink(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}, &model.PlaygroundAsset{}))
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("PLAYGROUND_ASSETS_DIR", t.TempDir())
	t.Setenv("CRYPTO_SECRET", "mcp-test-secret")
	storage.Reset()
	t.Cleanup(storage.Reset)

	asset := &model.PlaygroundAsset{UserId: 42, Kind: "video", Mime: "video/mp4", Backend: "local", StorageKey: "outputs/42/v.mp4"}
	require.NoError(t, model.CreatePlaygroundAsset(asset))
	require.NoError(t, db.Create(&[]model.Task{
		{TaskID: "task_done", UserId: 42, Status: model.TaskStatusSuccess, Progress: "100%", OutputAssetID: asset.Id},
		{TaskID: "task_running", UserId: 42, Status: model.TaskStatusInProgress, Progress: "40%"},
		{TaskID: "task_failed", UserId: 42, Status: model.TaskStatusFailure, FailReason: "content policy"},
		{TaskID: "task_other_user", UserId: 7, Status: model.TaskStatusSuccess},
	}).Error)

	result, text := callConnectMCPToolForTest(t, 42, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_task","arguments":{"task_id":"task_done","wait_seconds":0}}}`)
	assert.NotEqual(t, true, result["isError"], text)
	structured, _ := result["structuredContent"].(map[string]any)
	assert.Equal(t, "completed", structured["status"])
	video, _ := structured["video"].(map[string]any)
	require.NotNil(t, video)
	link, _ := video["url"].(string)
	assert.Contains(t, link, "/api/playground/media-fetch/")
	assert.EqualValues(t, asset.Id, video["media_id"])
	assert.Contains(t, text, link)

	result, text = callConnectMCPToolForTest(t, 42, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_video_status","arguments":{"task_id":"task_running","wait_seconds":0}}}`)
	assert.NotEqual(t, true, result["isError"])
	assert.Contains(t, text, "do not start the generation again")
	structured, _ = result["structuredContent"].(map[string]any)
	assert.Equal(t, "in_progress", structured["status"])

	_, text = callConnectMCPToolForTest(t, 42, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_task","arguments":{"task_id":"task_failed","wait_seconds":0}}}`)
	assert.Contains(t, text, "content policy")

	result, text = callConnectMCPToolForTest(t, 42, `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_task","arguments":{"task_id":"task_other_user","wait_seconds":0}}}`)
	assert.Equal(t, true, result["isError"])
	assert.Contains(t, text, "not found")
}

func TestConnectMCPGetBalance(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.Create(&model.User{
		Id: 3102, Username: "mcp-balance", Password: "password", Group: "default",
		Status: common.UserStatusEnabled, Quota: int(common.QuotaPerUnit * 12.5), UsedQuota: int(common.QuotaPerUnit * 2),
	}).Error)
	result, text := callConnectMCPToolForTest(t, 3102, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_balance","arguments":{}}}`)
	assert.NotEqual(t, true, result["isError"])
	assert.Contains(t, text, "Balance: $12.50")
	assert.Contains(t, text, "Used so far: $2.00")
}

func TestPublicOriginIgnoresForwardedHeadersFromUntrustedPeer(t *testing.T) {
	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodGet, "http://127.0.0.1:3000/api/connect/provisioning", nil)
	ctx.Request.Header.Set("X-Forwarded-Proto", "https")
	ctx.Request.Header.Set("X-Forwarded-Host", "you-box.com")
	assert.Equal(t, "http://localhost:3000", publicOrigin(ctx))
}

// The tool's own request must reach the relay: the MCP call's cached body
// (a JSON-RPC envelope) must not be mistaken for the image request.
func TestConnectMCPGenerateImageRelaysToolRequestAndStoresResult(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.PlaygroundAsset{}, &model.Log{}, &model.Token{}, &model.UserSubscription{}))
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("PLAYGROUND_ASSETS_DIR", t.TempDir())
	t.Setenv("CRYPTO_SECRET", "mcp-test-secret")
	storage.Reset()
	t.Cleanup(storage.Reset)

	var gotModel, gotPrompt string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = common.DecodeJson(r.Body, &body)
		gotModel, _ = body["model"].(string)
		gotPrompt, _ = body["prompt"].(string)
		w.Header().Set("Content-Type", "application/json")
		// 1x1 PNG
		_, _ = w.Write([]byte(`{"created":1,"data":[{"b64_json":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"}]}`))
	}))
	t.Cleanup(upstream.Close)

	require.NoError(t, db.Create(&model.User{
		Id: 3103, Username: "mcp-image", Password: "password", Group: "default",
		Status: common.UserStatusEnabled, Quota: int(common.QuotaPerUnit * 10),
	}).Error)
	baseURL := upstream.URL
	require.NoError(t, db.Create(&model.Channel{
		Id: 931, Type: constant.ChannelTypeOpenAI, Key: "k", Status: common.ChannelStatusEnabled,
		Name: "openai", Group: "default", Models: "gpt-image-1", BaseURL: &baseURL,
	}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "default", Model: "gpt-image-1", ChannelId: 931, Enabled: true}).Error)
	require.NoError(t, db.AutoMigrate(&model.RouteGroup{}, &model.RouteGroupRevision{}))
	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"gpt-image-1"}, Enabled: true, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 931, Weight: 1}}}}}, 1))
	t.Cleanup(func() {
		require.NoError(t, db.Exec("DELETE FROM route_groups").Error)
		require.NoError(t, model.InitRouteGroupCache())
	})
	withPricingCache(t)

	token := &model.Token{Id: 51, UserId: 3103, Key: "mcptestkey", Name: "mcp", Status: common.TokenStatusEnabled, UnlimitedQuota: true, ExpiredTime: -1}
	require.NoError(t, db.Create(token).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "http://you-box.test/mcp", bytes.NewBufferString(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"generate_image","arguments":{"prompt":"a red square"}}}`))
	ctx.Request.Header.Set("Content-Type", "application/json")
	require.NoError(t, middleware.SetupContextForToken(ctx, token))
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyUsingGroup, "default")
	HandleConnectMCP(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)
	var payload struct {
		Result map[string]any `json:"result"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	result := payload.Result
	content, _ := result["content"].([]any)
	require.NotEmpty(t, content)
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	require.NotEqual(t, true, result["isError"], text)
	assert.Equal(t, "gpt-image-1", gotModel)
	assert.Equal(t, "a red square", gotPrompt)
	structured, _ := result["structuredContent"].(map[string]any)
	images, _ := structured["images"].([]any)
	require.Len(t, images, 1)
	image, _ := images[0].(map[string]any)
	assert.Equal(t, "image/png", image["mime"])
	assert.Contains(t, image["url"], "/api/playground/media-fetch/")
	assert.NotContains(t, text, "iVBOR", "tool results carry links, never media bytes")
}
