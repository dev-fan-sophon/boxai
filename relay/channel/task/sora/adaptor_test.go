package sora

import (
	"bytes"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/service/storage"
	"github.com/dev-fan-sophon/boxai/setting/system_setting"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSuperGPTVideoWireContract(t *testing.T) {
	for _, tt := range []struct{ name, options, images, videos, audios string }{
		{"text", ``, ``, ``, ``},
		{"ordered frames", `,"first_frame":"https://media.test/first.png","last_frame":"https://media.test/last.png"`, `,"reference_images":["https://media.test/first.png","https://media.test/last.png"]`, ``, ``},
		{"typed references", `,"reference_images":["https://media.test/image.png"],"reference_videos":["https://media.test/video.mp4"],"reference_audios":["https://media.test/audio.mp3"]`, `,"reference_images":["https://media.test/image.png"]`, `,"reference_videos":["https://media.test/video.mp4"]`, `,"reference_audios":["https://media.test/audio.mp3"]`},
	} {
		t.Run(tt.name, func(t *testing.T) {
			modelName, seconds, size := "seedance2.5-V", 30, "720x1280"
			if tt.name == "ordered frames" {
				modelName, seconds, size = "minimax-h3-origin-quality", 10, "768x1344"
			}
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/pg/video/generations", strings.NewReader(fmt.Sprintf(`{"model":%q,"prompt":"A quiet lake","seconds":"%d","duration":%d,"size":%q,"group":"default"%s}`, modelName, seconds, seconds, size, tt.options)))
			c.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			info := &relaycommon.RelayInfo{OriginModelName: modelName, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: modelName}, TaskRelayInfo: &relaycommon.TaskRelayInfo{}}
			a := &TaskAdaptor{}
			require.Nil(t, a.ValidateRequestAndSetAction(c, info))
			require.Nil(t, a.ValidateMappedRequest(c, info))
			body, err := a.BuildRequestBody(c, info)
			require.NoError(t, err)
			data, err := io.ReadAll(body)
			require.NoError(t, err)
			assert.JSONEq(t, fmt.Sprintf(`{"model":%q,"prompt":"A quiet lake","seconds":%d,"size":%q%s%s%s}`, modelName, seconds, size, tt.images, tt.videos, tt.audios), string(data))
		})
	}
}

func TestSuperGPTProvenRequests(t *testing.T) {
	const prompt = "A red wooden toy boat gently floating on a calm blue pond in daylight, fixed camera, no text."
	for _, tt := range []struct {
		model, size, format string
		seconds             int
	}{
		{"video-ray", "1280x720", "numeric seconds", 10},
		{"muse-video", "1280x720", "numeric seconds", 10},
		{"seedance2.5-V", "1280x720", "numeric seconds", 30},
		{"JL-minimax-video-h3-2k", "2560x1440", "numeric seconds", 10},
		{"minimax-h3-origin-standard", "1344x768", "numeric seconds", 5},
		{"minimax-h3-origin-quality", "1344x768", "numeric seconds", 5},
		{"minimax-h3-origin-fast", "1344x768", "numeric seconds", 5},
		{"minimax-h3-origin-enhanced", "1344x768", "numeric seconds", 5},
		{"minimax-h3-cinematic-standard", "1344x768", "numeric seconds", 5},
		{"minimax-h3-cinematic-quality", "1344x768", "numeric seconds", 5},
		{"minimax-h3-cinematic-fast", "1344x768", "numeric seconds", 5},
		{"minimax-h3-cinematic-enhanced", "1344x768", "numeric seconds", 5},
		{"minimax-h3-base-standard", "1344x768", "numeric seconds", 5},
		{"minimax-h3-base-quality", "1344x768", "numeric seconds", 5},
		{"minimax-h3-base-fast", "1344x768", "numeric seconds", 5},
		{"minimax-h3-base-enhanced", "1344x768", "numeric seconds", 5},
		{"minimax-h3-cinematic-fast", "1344x768", "duration alias", 5},
		{"minimax-h3-cinematic-fast", "1344x768", "default size", 5},
		{"minimax-h3-cinematic-fast", "1344x768", "multipart duration", 5},
	} {
		t.Run(tt.model+"/"+tt.format, func(t *testing.T) {
			modelName, format := tt.model, tt.format
			want := fmt.Sprintf(`{"model":%q,"prompt":%q,"seconds":%d,"size":%q}`, modelName, prompt, tt.seconds, tt.size)
			var input io.Reader = strings.NewReader(want)
			contentType := "application/json"
			if format == "duration alias" {
				input = strings.NewReader(fmt.Sprintf(`{"model":%q,"prompt":%q,"duration":5,"size":"1344x768"}`, modelName, prompt))
			}
			if format == "default size" {
				input = strings.NewReader(fmt.Sprintf(`{"model":%q,"prompt":%q,"duration":5}`, modelName, prompt))
			}
			if format == "multipart duration" {
				var buffer bytes.Buffer
				writer := multipart.NewWriter(&buffer)
				for key, value := range map[string]string{"model": modelName, "prompt": prompt, "duration": "5", "size": "1344x768"} {
					require.NoError(t, writer.WriteField(key, value))
				}
				require.NoError(t, writer.Close())
				input, contentType = &buffer, writer.FormDataContentType()
			}
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, http.MethodPost, r.Method)
				assert.Equal(t, "/v1/videos", r.URL.Path)
				assert.Equal(t, "application/json", r.Header.Get("Content-Type"))
				assert.Equal(t, "Bearer test-key", r.Header.Get("Authorization"))
				data, err := io.ReadAll(r.Body)
				assert.NoError(t, err)
				assert.JSONEq(t, want, string(data))
				w.WriteHeader(http.StatusAccepted)
				_, _ = io.WriteString(w, `{"id":"upstream-video","status":"queued","seconds":5}`)
			}))
			defer upstream.Close()
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", input)
			c.Request.Header.Set("Content-Type", contentType)
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			info := &relaycommon.RelayInfo{OriginModelName: modelName, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: modelName, ChannelBaseUrl: upstream.URL, ApiKey: "test-key"}, TaskRelayInfo: &relaycommon.TaskRelayInfo{PublicTaskID: "task_public"}}
			a := &TaskAdaptor{}
			a.Init(info)
			require.Nil(t, a.ValidateRequestAndSetAction(c, info))
			require.Nil(t, a.ValidateMappedRequest(c, info))
			body, err := a.BuildRequestBody(c, info)
			require.NoError(t, err)
			response, err := a.DoRequest(c, info, body)
			require.NoError(t, err)
			id, _, taskErr := a.DoResponse(c, response, info)
			require.Nil(t, taskErr)
			assert.Equal(t, "upstream-video", id)
		})
	}
}

func TestWanVideoTransportAndBilling(t *testing.T) {
	for _, tt := range []struct {
		name, model, options, resolution string
		seconds, resolutionRatio         float64
		invalid                          bool
	}{
		{"standard 1080p", "wan-3.0-video", `"seconds":"7","size":"1080P"`, "1080P", 7, 1.3125, false},
		{"prime 1080p", "wan-3.0-video-prime", `"duration":9,"resolution":"1080p"`, "1080P", 9, 0.47 / 0.38, false},
		{"fixed standard", "wan3.0-video-1080p", `"seconds":"15"`, "1080P", 15, 1, false},
		{"fixed prime landscape", "wan3.0-video-prime-1080p", `"seconds":"30","size":"1920x1080"`, "1080P", 30, 1, false},
		{"fixed prime 720", "wan3.0-video-prime-720p", `"seconds":"15"`, "720P", 15, 1, false},
		{"nsfw 480", "wan3.0-video-nsfw", `"seconds":"2","size":"480P"`, "480P", 2, 1, false},
		{"nsfw metadata 1080", "wan3.0-video-nsfw", `"duration":3,"metadata":{"resolution":"1080p","ratio":"16:9"}`, "1080P", 3, 4, false},
		{"nsfw ignored portrait unavailable", "wan3.0-video-nsfw", `"duration":2,"aspect_ratio":"9:16"`, "", 0, 0, true},
		{"nsfw portrait size alias unavailable", "wan3.0-video-nsfw", `"duration":2,"size":"720x1280"`, "", 0, 0, true},
		{"nsfw 720", "wan3.0-video-nsfw", `"seconds":"5","size":"1280x720"`, "720P", 5, 2, false},
		{"fixed wrong duration", "wan3.0-video-1080p", `"seconds":"16"`, "", 0, 0, true},
		{"fixed wrong resolution", "wan3.0-video-prime-720p", `"seconds":"15","size":"1080P"`, "", 0, 0, true},
		{"conflicting aliases", "wan3.0-video-nsfw", `"seconds":"2","duration":3`, "", 0, 0, true},
		{"conflicting resolutions", "wan3.0-video-nsfw", `"seconds":"2","size":"480P","resolution":"1080p"`, "", 0, 0, true},
		{"huge seconds", "wan3.0-video-nsfw", `"seconds":"18446744073709551615"`, "", 0, 0, true},
		{"fractional seconds", "wan3.0-video-nsfw", `"duration":2.5`, "", 0, 0, true},
		{"zero seconds", "wan3.0-video-nsfw", `"seconds":"0"`, "", 0, 0, true},
		{"unmetered media bypass", "wan3.0-video-nsfw", `"seconds":"2","input":{"media":[{"url":"https://example.com/reference.mp4"}]}`, "", 0, 0, true},
		{"object frames", "wan3.0-video-prime-1080p", `"seconds":"15","reference_images":[{"url":"https://example.com/first.png","role":"first_frame"},{"url":"https://example.com/last.png","role":"last_frame"}]`, "1080P", 15, 1, false},
		{"playground fields", "wan-3.0-video", `"group":"default","duration":4,"seconds":"4","size":"1280x720"`, "720P", 4, 1, false},
		{"NSFW string video reference unavailable", "wan3.0-video-nsfw", `"seconds":"2","reference_videos":["https://example.com/reference.mp4"]`, "", 0, 0, true},
		{"NSFW object video reference unavailable", "wan3.0-video-nsfw", `"seconds":"2","reference_videos":[{"url":"https://example.com/reference.mp4","duration":0}]`, "", 0, 0, true},
		{"official input video is free", "wan3.0-video-1080p", `"seconds":"15","reference_videos":[{"url":"https://example.com/reference.mp4","duration":999999999}]`, "1080P", 15, 1, false},
		{"mixed frames and references", "wan3.0-video-prime-1080p", `"seconds":"15","first_frame":"https://example.com/first.png","reference_images":["https://example.com/reference.png"]`, "", 0, 0, true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(`{"model":"`+tt.model+`","prompt":"A quiet lake",`+tt.options+`}`))
			c.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			info := &relaycommon.RelayInfo{OriginModelName: tt.model, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: tt.model}, TaskRelayInfo: &relaycommon.TaskRelayInfo{}}
			a := &TaskAdaptor{}
			err := a.ValidateRequestAndSetAction(c, info)
			if tt.invalid {
				require.NotNil(t, err)
				assert.Equal(t, 400, err.StatusCode)
				return
			}
			require.Nil(t, err)
			require.Nil(t, a.ValidateMappedRequest(c, info))
			ratios := a.EstimateBilling(c, info)
			assert.InDelta(t, tt.seconds, ratios["seconds"], 1e-9)
			assert.InDelta(t, tt.resolutionRatio, ratios["resolution"], 1e-9)
			assert.NotContains(t, ratios, "size")
			body, bodyErr := a.BuildRequestBody(c, info)
			require.NoError(t, bodyErr)
			data, readErr := io.ReadAll(body)
			require.NoError(t, readErr)
			var upstream map[string]interface{}
			require.NoError(t, common.Unmarshal(data, &upstream))
			assert.Equal(t, tt.resolution, upstream["size"])
			assert.Equal(t, fmt.Sprintf("%.0f", tt.seconds), upstream["seconds"])
			assert.NotContains(t, upstream, "metadata")
			if tt.name == "object frames" {
				assert.Equal(t, []interface{}{
					map[string]interface{}{"url": "https://example.com/first.png", "role": "first_frame"},
					map[string]interface{}{"url": "https://example.com/last.png", "role": "last_frame"},
				}, upstream["reference_images"])
			}
			if tt.name == "official input video is free" {
				assert.Equal(t, []interface{}{"https://example.com/reference.mp4"}, upstream["reference_videos"])
			}
		})
	}
}

func TestWanObjectReferenceResolvesOnlyOwnedUploads(t *testing.T) {
	oldDB, oldAddress := model.DB, system_setting.ServerAddress
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.PlaygroundAsset{}))
	model.DB, system_setting.ServerAddress = db, "https://example.test"
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("PLAYGROUND_ASSETS_DIR", t.TempDir())
	t.Setenv("CRYPTO_SECRET", "wan-upload-reference-test")
	storage.Reset()
	t.Cleanup(func() {
		model.DB, system_setting.ServerAddress = oldDB, oldAddress
		storage.Reset()
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	asset := &model.PlaygroundAsset{UserId: 9, Kind: "image", Source: model.PlaygroundAssetSourceAttachment, Name: "frame.png", StorageKey: "uploads/9/frame.png", Backend: "local", Mime: "image/png", Size: 8}
	require.NoError(t, model.CreatePlaygroundAsset(asset))
	for _, userID := range []int{9, 10} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set("id", userID)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(fmt.Sprintf(`{"model":"wan-3.0-video","prompt":"Animate the image","reference_images":[{"url":"file-%d"}]}`, asset.Id)))
		c.Request.Header.Set("Content-Type", "application/json")
		t.Cleanup(func() { common.CleanupBodyStorage(c) })
		info := &relaycommon.RelayInfo{OriginModelName: "wan-3.0-video", ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "wan-3.0-video"}, TaskRelayInfo: &relaycommon.TaskRelayInfo{}}
		a := &TaskAdaptor{}
		taskErr := a.ValidateRequestAndSetAction(c, info)
		if userID != 9 {
			require.NotNil(t, taskErr)
			assert.Equal(t, 400, taskErr.StatusCode)
			continue
		}
		require.Nil(t, taskErr)
		body, err := a.BuildRequestBody(c, info)
		require.NoError(t, err)
		data, err := io.ReadAll(body)
		require.NoError(t, err)
		var request struct {
			References []struct{ URL string } `json:"reference_images"`
		}
		require.NoError(t, common.Unmarshal(data, &request))
		require.Len(t, request.References, 1)
		assert.Contains(t, request.References[0].URL, "https://example.test")
		assert.Contains(t, request.References[0].URL, "media-fetch")
	}
}

func TestParseTaskResultKeepsCompletedMediaURL(t *testing.T) {
	result, err := (&TaskAdaptor{}).ParseTaskResult([]byte(`{
		"id":"upstream-task",
		"status":"completed",
		"progress":100,
		"metadata":{"url":"https://media.example/result.mp4?signature=test"}
	}`))

	require.NoError(t, err)
	require.Equal(t, model.TaskStatusSuccess, result.Status)
	require.Equal(t, "https://media.example/result.mp4?signature=test", result.Url)
}

func TestSuperGPTVideoContentUsesPublicTaskID(t *testing.T) {
	for _, name := range []string{"video-ray", "muse-video", "seedance2.5-V", "JL-minimax-video-h3-2k", "minimax-h3-cinematic-fast"} {
		t.Run(name, func(t *testing.T) {
			task := &model.Task{
				TaskID: "task_public", Status: model.TaskStatusSuccess,
				Properties: model.Properties{UpstreamModelName: name},
			}
			task.SetData(map[string]any{"id": "supplier-id", "model": name, "status": "completed", "seconds": 5, "content_url": "/v1/videos/supplier-id/content"})
			data, err := (&TaskAdaptor{}).ConvertToOpenAIVideo(task)
			require.NoError(t, err)
			var response map[string]any
			require.NoError(t, common.Unmarshal(data, &response))
			assert.Equal(t, "task_public", response["id"])
			assert.Equal(t, "/v1/videos/task_public/content", response["content_url"])
			assert.Contains(t, string(task.Data), "supplier-id", "retain upstream data for polling and download")
		})
	}
}

func TestVideoResponseAcceptsNumericAndStringSeconds(t *testing.T) {
	for _, seconds := range []string{`10`, `"10"`} {
		t.Run(seconds, func(t *testing.T) {
			body := `{"id":"upstream-video","model":"video-ray","status":"completed","seconds":` + seconds + `,"size":"1280x720"}`
			adaptor := &TaskAdaptor{}
			result, err := adaptor.ParseTaskResult([]byte(body))
			require.NoError(t, err)
			assert.Equal(t, model.TaskStatusSuccess, result.Status)

			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			info := &relaycommon.RelayInfo{TaskRelayInfo: &relaycommon.TaskRelayInfo{PublicTaskID: "task_public"}}
			upstreamID, _, taskErr := adaptor.DoResponse(c, &http.Response{StatusCode: http.StatusAccepted, Body: io.NopCloser(strings.NewReader(body))}, info)
			require.Nil(t, taskErr)
			assert.Equal(t, "upstream-video", upstreamID)
			var response map[string]interface{}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			assert.Equal(t, "task_public", response["id"])
			assert.Equal(t, "10", response["seconds"], "keep the public OpenAI seconds field a string")
		})
	}
}

func TestSuperGPTVideoBillingUnits(t *testing.T) {
	for _, tt := range []struct {
		model   string
		seconds string
		size    string
		price   float64
		wantCNY float64
	}{
		{"JL-minimax-video-h3-2k", "10", "2560x1440", 3, 3},
		{"JL-minimax-video-h3-2k", "15", "1440x2560", 3, 3},
		{"muse-video", "20", "1280x720", 0.06, 1.2},
		{"minimax-h3-origin-standard", "15", "1344x768", 0.075, 1.125},
	} {
		t.Run(tt.model+tt.seconds, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Set("task_request", relaycommon.TaskSubmitReq{Seconds: tt.seconds, Size: tt.size})
			info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: tt.model}, TaskRelayInfo: &relaycommon.TaskRelayInfo{}}
			price := types.PriceData{}
			for name, ratio := range (&TaskAdaptor{}).EstimateBilling(c, info) {
				price.AddOtherRatio(name, ratio)
			}
			assert.InDelta(t, tt.wantCNY, price.ApplyOtherRatiosToFloat(tt.price), 1e-9)
		})
	}
}

func TestRemixIsRejectedOnVolcengineGateway(t *testing.T) {
	for _, tt := range []struct {
		baseURL string
		allowed bool
	}{
		{"https://www.volcengine-aigc.com.cn", false},
		{"https://api.openai.com", true},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos/task_1/remix", strings.NewReader(`{"prompt":"again"}`))
		c.Request.Header.Set("Content-Type", "application/json")
		info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelBaseUrl: tt.baseURL}, TaskRelayInfo: &relaycommon.TaskRelayInfo{Action: constant.TaskActionRemix}}
		adaptor := &TaskAdaptor{}
		adaptor.Init(info)
		taskErr := adaptor.ValidateRequestAndSetAction(c, info)
		if tt.allowed {
			assert.Nil(t, taskErr, tt.baseURL)
			continue
		}
		require.NotNil(t, taskErr, tt.baseURL)
		assert.Equal(t, http.StatusBadRequest, taskErr.StatusCode)
		assert.Equal(t, "unsupported_action", taskErr.Code)
	}
}
