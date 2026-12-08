package controller

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/model"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/service/storage"
	"github.com/dev-fan-sophon/boxai/types"
)

// BoxAI MCP is a Streamable HTTP endpoint at /mcp. Any MCP client (Claude Code,
// Codex, Cursor, …) reaches BoxAI image, video and audio generation through
// tools. Auth is the same sk- relay key used for /v1, so billing, channel
// routing and token model limits are identical to direct API calls.
//
// Tool results carry links, never media bytes: every output is stored in the
// user's library and returned as a signed URL.

const (
	connectMCPProtocolVersion = "2025-03-26"
	connectMCPServerName      = "boxai"
	connectMCPServerVersion   = "2.0.0"

	connectMCPToolListModels    = "list_media_models"
	connectMCPToolGenerateImage = "generate_image"
	connectMCPToolGenerateVideo = "generate_video"
	connectMCPToolGetTask       = "get_task"
	connectMCPToolSpeech        = "generate_speech"
	connectMCPToolMusic         = "generate_music"
	connectMCPToolSoundEffect   = "generate_sound_effect"
	connectMCPToolTranscribe    = "transcribe_audio"
	connectMCPToolBalance       = "get_balance"
	// Older Connect builds and saved agent prompts call this name.
	connectMCPToolGetVideoStatusAlias = "get_video_status"

	connectMCPMaxBodyBytes      = 1 << 20
	connectMCPMaxBatch          = 16
	connectMCPMaxImages         = 4
	connectMCPMaxReferences     = 8
	connectMCPDefaultVideoWait  = 100 * time.Second
	connectMCPTaskPollInterval  = 3 * time.Second
	connectMCPMaxTranscribeSize = 25 << 20
)

var connectMCPSupportedVersions = []string{"2025-06-18", "2025-03-26", "2024-11-05"}

type mcpJSONRPC struct {
	JSONRPC string         `json:"jsonrpc"`
	ID      any            `json:"id,omitempty"`
	Method  string         `json:"method,omitempty"`
	Params  map[string]any `json:"params,omitempty"`
	Result  any            `json:"result,omitempty"`
	Error   *mcpRPCError   `json:"error,omitempty"`
}

type mcpRPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// mcpMedia is one stored output as a tool returns it.
type mcpMedia struct {
	MediaID   int    `json:"media_id"`
	Kind      string `json:"kind"`
	Mime      string `json:"mime"`
	URL       string `json:"url"`
	ExpiresAt int64  `json:"expires_at"`
}

// mcpMediaCatalog is the account's media models by capability, limited to
// models an enabled channel in the account's groups actually serves.
type mcpMediaCatalog struct {
	Image         []string `json:"image"`
	Video         []string `json:"video"`
	Speech        []string `json:"speech"`
	Music         []string `json:"music"`
	SoundEffect   []string `json:"sound_effect"`
	Transcription []string `json:"transcription"`
}

// HandleConnectMCP serves the BoxAI MCP endpoint (Streamable HTTP, stateless).
func HandleConnectMCP(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		// No server-push stream and no session to tear down.
		c.Header("Allow", "POST")
		c.AbortWithStatus(http.StatusMethodNotAllowed)
		return
	}
	// Read through the shared body storage: the keepalive middleware has
	// already buffered the body there to check its stream flag.
	bodyStore, err := common.GetBodyStorage(c)
	if err != nil {
		writeMCPHTTPError(c, http.StatusBadRequest, -32700, "request body is unreadable")
		return
	}
	if bodyStore.Size() > connectMCPMaxBodyBytes {
		writeMCPHTTPError(c, http.StatusRequestEntityTooLarge, -32600, "request body is too large")
		return
	}
	body, err := bodyStore.Bytes()
	if err != nil {
		writeMCPHTTPError(c, http.StatusBadRequest, -32700, "request body is unreadable")
		return
	}
	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		writeMCPHTTPError(c, http.StatusBadRequest, -32700, "empty body")
		return
	}

	if body[0] == '[' {
		var batch []mcpJSONRPC
		if err := common.Unmarshal(body, &batch); err != nil {
			writeMCPHTTPError(c, http.StatusBadRequest, -32700, "parse error")
			return
		}
		if len(batch) == 0 || len(batch) > connectMCPMaxBatch {
			writeMCPHTTPError(c, http.StatusBadRequest, -32600, fmt.Sprintf("batch must contain 1 to %d messages", connectMCPMaxBatch))
			return
		}
		responses := make([]mcpJSONRPC, 0, len(batch))
		for _, msg := range batch {
			if response, ok := handleConnectMCPMessage(c, msg); ok {
				responses = append(responses, response)
			}
		}
		if len(responses) == 0 {
			c.AbortWithStatus(http.StatusAccepted)
			return
		}
		c.JSON(http.StatusOK, responses)
		return
	}

	var msg mcpJSONRPC
	if err := common.Unmarshal(body, &msg); err != nil {
		writeMCPHTTPError(c, http.StatusBadRequest, -32700, "parse error")
		return
	}
	response, ok := handleConnectMCPMessage(c, msg)
	if !ok {
		c.AbortWithStatus(http.StatusAccepted)
		return
	}
	c.JSON(http.StatusOK, response)
}

// handleConnectMCPMessage answers one JSON-RPC message. Notifications and
// client responses (no method) produce no reply.
func handleConnectMCPMessage(c *gin.Context, msg mcpJSONRPC) (mcpJSONRPC, bool) {
	if msg.ID == nil {
		return mcpJSONRPC{}, false
	}
	if msg.JSONRPC != "2.0" {
		return mcpErrorResult(msg.ID, -32600, `jsonrpc must be "2.0"`), true
	}
	if strings.TrimSpace(msg.Method) == "" {
		return mcpErrorResult(msg.ID, -32600, "method is required"), true
	}
	result, rpcErr := dispatchConnectMCP(c, msg.Method, msg.Params)
	if rpcErr != nil {
		return mcpJSONRPC{JSONRPC: "2.0", ID: msg.ID, Error: rpcErr}, true
	}
	return mcpJSONRPC{JSONRPC: "2.0", ID: msg.ID, Result: result}, true
}

func dispatchConnectMCP(c *gin.Context, method string, params map[string]any) (any, *mcpRPCError) {
	switch method {
	case "initialize":
		version := connectMCPProtocolVersion
		if requested := anyString(params["protocolVersion"]); stringInList(connectMCPSupportedVersions, requested) {
			version = requested
		}
		return map[string]any{
			"protocolVersion": version,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo": map[string]any{
				"name":    connectMCPServerName,
				"title":   "BoxAI",
				"version": connectMCPServerVersion,
			},
			"instructions": "BoxAI multimedia tools: images, video, speech, music, sound effects and transcription, billed to the BoxAI account of this key. " +
				"Call list_media_models once to see which models this account can use. Every result is a link to a stored file (valid until expires_at); download it if you need it later. " +
				"Video is slow: generate_video waits up to about 100 seconds and then returns a task_id. Never start the same generation twice; call get_task with that task_id instead. " +
				"Generation costs money. Make one call per user request, and confirm before n > 1, long videos, or long music.",
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": connectMCPTools()}, nil
	case "tools/call":
		return callConnectMCPTool(c, params)
	case "resources/list":
		return map[string]any{"resources": []any{}}, nil
	case "resources/templates/list":
		return map[string]any{"resourceTemplates": []any{}}, nil
	case "prompts/list":
		return map[string]any{"prompts": []any{}}, nil
	default:
		return nil, &mcpRPCError{Code: -32601, Message: "method not found: " + method}
	}
}

func mcpObjectSchema(properties map[string]any, required ...string) map[string]any {
	schema := map[string]any{"type": "object", "properties": properties}
	if len(required) > 0 {
		schema["required"] = required
	}
	return schema
}

func mcpTool(name, title, description string, readOnly bool, schema map[string]any) map[string]any {
	return map[string]any{
		"name":        name,
		"title":       title,
		"description": description,
		"inputSchema": schema,
		"annotations": map[string]any{
			"title":          title,
			"readOnlyHint":   readOnly,
			"openWorldHint":  !readOnly,
			"idempotentHint": readOnly,
		},
	}
}

func connectMCPTools() []map[string]any {
	modelProp := func(kind string) map[string]any {
		return map[string]any{"type": "string", "description": "Model id from list_media_models (" + kind + "). Omit to use the account default."}
	}
	urlList := func(description string) map[string]any {
		return map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "maxItems": connectMCPMaxReferences, "description": description}
	}
	return []map[string]any{
		mcpTool(connectMCPToolListModels, "List media models",
			"List the image, video, speech, music, sound-effect and transcription models this BoxAI account can use, with the default for each. Call once before generating; it is free.",
			true, mcpObjectSchema(map[string]any{
				"kind": map[string]any{"type": "string", "enum": []string{"image", "video", "speech", "music", "sound_effect", "transcription"}, "description": "Only list one kind."},
			})),
		mcpTool(connectMCPToolGenerateImage, "Generate image",
			"Generate images from a prompt, or edit images when reference_images are given. Returns stored image URLs. Costs money per image; keep n at 1 unless the user asked for variations.",
			false, mcpObjectSchema(map[string]any{
				"prompt":           map[string]any{"type": "string", "description": "What to draw, or how to change the reference images."},
				"model":            modelProp("image"),
				"n":                map[string]any{"type": "integer", "minimum": 1, "maximum": connectMCPMaxImages, "description": "Number of images, default 1."},
				"size":             map[string]any{"type": "string", "description": "Optional size such as 1024x1024, 1536x1024 or 1024x1536."},
				"quality":          map[string]any{"type": "string", "description": "Optional quality hint when the model supports it, such as low, medium or high."},
				"reference_images": urlList("Public image URLs (https) to edit or use as references. Use URLs returned by earlier BoxAI tools as-is."),
			}, "prompt")),
		mcpTool(connectMCPToolGenerateVideo, "Generate video",
			"Generate a video from a prompt, optionally starting from first_frame or guided by reference_images. Waits up to about 100 seconds; if the video is not ready it returns a task_id. Then call get_task with that task_id and do not start the generation again. Video is the most expensive tool; confirm duration with the user.",
			false, mcpObjectSchema(map[string]any{
				"prompt":           map[string]any{"type": "string", "description": "Scene, motion and camera description."},
				"model":            modelProp("video"),
				"duration":         map[string]any{"type": "integer", "minimum": 1, "maximum": relaycommon.MaxTaskDurationSeconds, "description": "Length in seconds. Omit for the model default (usually 5)."},
				"size":             map[string]any{"type": "string", "description": "Optional resolution or aspect, such as 1280x720 or 720x1280."},
				"first_frame":      map[string]any{"type": "string", "description": "Image URL used as the first frame (image-to-video)."},
				"last_frame":       map[string]any{"type": "string", "description": "Image URL used as the last frame, when the model supports it."},
				"reference_images": urlList("Image URLs that guide subjects or style without pinning a frame."),
				"metadata":         map[string]any{"type": "object", "description": "Optional model-specific parameters."},
				"wait_seconds":     map[string]any{"type": "integer", "minimum": 0, "maximum": 110, "description": "How long to wait for the result, default 100."},
			}, "prompt")),
		mcpTool(connectMCPToolGetTask, "Get task",
			"Check a video task started by generate_video and return its video URL once finished. Waits up to wait_seconds (default 60) for it to finish. Free.",
			true, mcpObjectSchema(map[string]any{
				"task_id":      map[string]any{"type": "string", "description": "task_id returned by generate_video."},
				"wait_seconds": map[string]any{"type": "integer", "minimum": 0, "maximum": 110, "description": "How long to wait for completion, default 60."},
			}, "task_id")),
		mcpTool(connectMCPToolSpeech, "Generate speech",
			"Turn text into spoken audio (text-to-speech). Returns a stored audio URL. Billed per character.",
			false, mcpObjectSchema(map[string]any{
				"text":   map[string]any{"type": "string", "description": "Text to speak."},
				"model":  modelProp("speech"),
				"voice":  map[string]any{"type": "string", "description": "Voice name (alloy, echo, fable, nova, onyx, shimmer, …) or a provider voice id. Default alloy."},
				"format": map[string]any{"type": "string", "enum": []string{"mp3", "wav", "opus", "aac", "flac"}, "description": "Audio format, default mp3."},
			}, "text")),
		mcpTool(connectMCPToolMusic, "Generate music",
			"Compose music from a prompt (genre, mood, instruments, lyrics). Returns a stored audio URL. Billed by length; default 30 seconds.",
			false, mcpObjectSchema(map[string]any{
				"prompt":           map[string]any{"type": "string", "description": "Style, mood, instruments and optional lyrics."},
				"model":            modelProp("music"),
				"duration_seconds": map[string]any{"type": "integer", "minimum": 3, "maximum": 600, "description": "Length in seconds, default 30."},
			}, "prompt")),
		mcpTool(connectMCPToolSoundEffect, "Generate sound effect",
			"Create a sound effect from a description, such as \"glass shattering\". Returns a stored audio URL.",
			false, mcpObjectSchema(map[string]any{
				"prompt":           map[string]any{"type": "string", "description": "Describe the sound."},
				"model":            modelProp("sound_effect"),
				"duration_seconds": map[string]any{"type": "number", "minimum": 0.5, "maximum": 30, "description": "Length in seconds. Omit to let the model choose."},
			}, "prompt")),
		mcpTool(connectMCPToolTranscribe, "Transcribe audio",
			"Transcribe speech in an audio or video file to text. The file must be reachable at a public https URL, at most 25 MB.",
			false, mcpObjectSchema(map[string]any{
				"audio_url": map[string]any{"type": "string", "description": "Public URL of the audio or video file."},
				"model":     modelProp("transcription"),
				"language":  map[string]any{"type": "string", "description": "Optional ISO-639-1 language hint, such as en or vi."},
			}, "audio_url")),
		mcpTool(connectMCPToolBalance, "Get balance",
			"Show the remaining BoxAI balance and total usage of this account. Free.",
			true, mcpObjectSchema(map[string]any{})),
	}
}

func callConnectMCPTool(c *gin.Context, params map[string]any) (any, *mcpRPCError) {
	if params == nil {
		return nil, &mcpRPCError{Code: -32602, Message: "params are required"}
	}
	name := strings.TrimSpace(anyString(params["name"]))
	args, _ := params["arguments"].(map[string]any)
	if args == nil {
		args = map[string]any{}
	}

	switch name {
	case connectMCPToolListModels:
		return mcpListMediaModels(c, args)
	case connectMCPToolGenerateImage:
		return mcpGenerateImage(c, args)
	case connectMCPToolGenerateVideo:
		return mcpGenerateVideo(c, args)
	case connectMCPToolGetTask, connectMCPToolGetVideoStatusAlias:
		return mcpGetTask(c, args)
	case connectMCPToolSpeech:
		return mcpGenerateSpeech(c, args)
	case connectMCPToolMusic:
		return mcpGenerateMusic(c, args)
	case connectMCPToolSoundEffect:
		return mcpGenerateSoundEffect(c, args)
	case connectMCPToolTranscribe:
		return mcpTranscribe(c, args)
	case connectMCPToolBalance:
		return mcpGetBalance(c)
	default:
		return mcpToolResultError("unknown tool: " + name), nil
	}
}

// connectMediaCatalog classifies the account's callable models by the media
// endpoint they serve. A model without an enabled owning channel in the
// account's groups is left out, so every listed model can actually run.
func connectMediaCatalog(c *gin.Context) (mcpMediaCatalog, error) {
	catalog := mcpMediaCatalog{
		Image: []string{}, Video: []string{}, Speech: []string{},
		Music: []string{}, SoundEffect: []string{}, Transcription: []string{},
	}
	modelNames, groups, err := accountModelNames(c)
	if err != nil {
		return catalog, err
	}
	owners, err := model.GetPreferredModelOwnerChannelTypes(modelNames, groups.ownerGroups)
	if err != nil {
		return catalog, err
	}
	for _, name := range modelNames {
		if _, served := owners[name]; !served {
			continue
		}
		endpoints := model.GetModelSupportEndpointTypes(name)
		if hasEndpoint(endpoints, constant.EndpointTypeImageGeneration) {
			catalog.Image = append(catalog.Image, name)
		}
		if hasEndpoint(endpoints, constant.EndpointTypeOpenAIVideo) {
			catalog.Video = append(catalog.Video, name)
		}
		if hasEndpoint(endpoints, constant.EndpointTypeAudioTTS) {
			catalog.Speech = append(catalog.Speech, name)
		}
		if hasEndpoint(endpoints, constant.EndpointTypeAudioMusic) {
			catalog.Music = append(catalog.Music, name)
		}
		if hasEndpoint(endpoints, constant.EndpointTypeAudioSFX) {
			catalog.SoundEffect = append(catalog.SoundEffect, name)
		}
		if hasEndpoint(endpoints, constant.EndpointTypeAudioSTT) {
			catalog.Transcription = append(catalog.Transcription, name)
		}
		// OpenAI-compatible audio models (tts-1, whisper-1, speech-2.8-turbo)
		// share one generic endpoint type; the name tells the direction.
		if hasEndpoint(endpoints, constant.EndpointTypeAudio) {
			lower := strings.ToLower(name)
			if strings.Contains(lower, "whisper") || strings.Contains(lower, "transcribe") {
				catalog.Transcription = append(catalog.Transcription, name)
			} else {
				catalog.Speech = append(catalog.Speech, name)
			}
		}
	}
	for _, list := range [][]string{catalog.Image, catalog.Video, catalog.Speech, catalog.Music, catalog.SoundEffect, catalog.Transcription} {
		sort.Strings(list)
	}
	return catalog, nil
}

func (m mcpMediaCatalog) defaults() map[string]string {
	pick := func(list []string, preferred string) string {
		if preferred != "" {
			return preferred
		}
		if len(list) == 0 {
			return ""
		}
		return list[0]
	}
	return map[string]string{
		"image":         pick(m.Image, selectToolModel(m.Image, service.PlaygroundToolImage)),
		"video":         pick(m.Video, selectToolModel(m.Video, service.PlaygroundToolVideo)),
		"speech":        pick(m.Speech, firstPreferred(m.Speech, "eleven_v3", "eleven_multilingual_v2")),
		"music":         pick(m.Music, ""),
		"sound_effect":  pick(m.SoundEffect, lastOf(m.SoundEffect)),
		"transcription": pick(m.Transcription, lastOf(m.Transcription)),
	}
}

func (m mcpMediaCatalog) list(kind string) []string {
	switch kind {
	case "image":
		return m.Image
	case "video":
		return m.Video
	case "speech":
		return m.Speech
	case "music":
		return m.Music
	case "sound_effect":
		return m.SoundEffect
	case "transcription":
		return m.Transcription
	}
	return nil
}

func firstPreferred(list []string, preferred ...string) string {
	for _, want := range preferred {
		if stringInList(list, want) {
			return want
		}
	}
	return ""
}

func lastOf(list []string) string {
	if len(list) == 0 {
		return ""
	}
	return list[len(list)-1]
}

// resolveMCPModel picks the requested model or the kind's default and fails
// closed: a model outside the account's catalog for that kind is rejected.
func resolveMCPModel(c *gin.Context, kind string, requested string) (string, any) {
	catalog, err := connectMediaCatalog(c)
	if err != nil {
		return "", mcpToolResultError("could not load the models of this account; try again")
	}
	allowed := catalog.list(kind)
	label := strings.ReplaceAll(kind, "_", " ")
	if len(allowed) == 0 {
		return "", mcpToolResultError(fmt.Sprintf("this account has no %s model available", label))
	}
	modelName := strings.TrimSpace(requested)
	if modelName == "" {
		return catalog.defaults()[kind], nil
	}
	if !stringInList(allowed, modelName) {
		return "", mcpToolResultError(fmt.Sprintf("model %q is not a %s model this account can use. Available: %s", modelName, label, strings.Join(allowed, ", ")))
	}
	return modelName, nil
}

func mcpListMediaModels(c *gin.Context, args map[string]any) (any, *mcpRPCError) {
	catalog, err := connectMediaCatalog(c)
	if err != nil {
		return mcpToolResultError("could not load the models of this account; try again"), nil
	}
	defaults := catalog.defaults()
	kinds := []string{"image", "video", "speech", "music", "sound_effect", "transcription"}
	if kind := strings.TrimSpace(anyString(args["kind"])); kind != "" {
		if catalog.list(kind) == nil {
			return mcpToolResultError("kind must be one of: " + strings.Join(kinds, ", ")), nil
		}
		kinds = []string{kind}
	}
	models := map[string]any{}
	var summary strings.Builder
	for _, kind := range kinds {
		list := catalog.list(kind)
		models[kind] = map[string]any{"models": list, "default": defaults[kind]}
		if len(list) == 0 {
			fmt.Fprintf(&summary, "%s: none available\n", kind)
			continue
		}
		fmt.Fprintf(&summary, "%s (default %s): %s\n", kind, defaults[kind], strings.Join(list, ", "))
	}
	return mcpToolResult(strings.TrimSpace(summary.String()), map[string]any{"models": models}), nil
}

func mcpGenerateImage(c *gin.Context, args map[string]any) (any, *mcpRPCError) {
	prompt := strings.TrimSpace(anyString(args["prompt"]))
	if prompt == "" {
		return mcpToolResultError("prompt is required"), nil
	}
	n := anyInt(args["n"], 1)
	if n < 1 || n > connectMCPMaxImages {
		return mcpToolResultError(fmt.Sprintf("n must be between 1 and %d", connectMCPMaxImages)), nil
	}
	references, errResult := mcpURLList(args["reference_images"], "reference_images")
	if errResult != nil {
		return errResult, nil
	}
	modelName, errResult := resolveMCPModel(c, "image", anyString(args["model"]))
	if errResult != nil {
		return errResult, nil
	}

	body := map[string]any{"model": modelName, "prompt": prompt, "n": n}
	if size := strings.TrimSpace(anyString(args["size"])); size != "" {
		body["size"] = size
	}
	if quality := strings.TrimSpace(anyString(args["quality"])); quality != "" {
		body["quality"] = quality
	}
	endpoint := "/v1/images/generations"
	if len(references) > 0 {
		endpoint = "/v1/images/edits"
		body["image"] = references
	}

	status, respBody, _, err := relayJSON(c, http.MethodPost, endpoint, body, types.RelayFormatOpenAIImage, false)
	if err != nil {
		return mcpToolResultError(err.Error()), nil
	}
	if status >= 400 {
		return mcpRelayError("image generation", status, respBody), nil
	}
	var parsed struct {
		Data []struct {
			URL           string `json:"url"`
			B64JSON       string `json:"b64_json"`
			RevisedPrompt string `json:"revised_prompt"`
		} `json:"data"`
	}
	if err := common.Unmarshal(respBody, &parsed); err != nil || len(parsed.Data) == 0 {
		return mcpToolResultError("the image model returned no image; try again or choose another model"), nil
	}
	images := make([]mcpMedia, 0, len(parsed.Data))
	for _, item := range parsed.Data {
		ref := strings.TrimSpace(item.URL)
		if item.B64JSON != "" {
			ref = "data:image/png;base64," + item.B64JSON
		}
		media, err := storeMCPOutput(c, "image", ref)
		if err != nil {
			return mcpToolResultError("the image was generated but could not be stored: " + err.Error()), nil
		}
		images = append(images, media)
	}
	text := fmt.Sprintf("Generated %d image(s) with %s:\n%s", len(images), modelName, mcpMediaLines(images))
	return mcpToolResult(text, map[string]any{"model": modelName, "images": images}), nil
}

func mcpGenerateVideo(c *gin.Context, args map[string]any) (any, *mcpRPCError) {
	prompt := strings.TrimSpace(anyString(args["prompt"]))
	if prompt == "" {
		return mcpToolResultError("prompt is required"), nil
	}
	references, errResult := mcpURLList(args["reference_images"], "reference_images")
	if errResult != nil {
		return errResult, nil
	}
	body := map[string]any{"prompt": prompt}
	if duration := anyInt(args["duration"], 0); duration != 0 {
		if duration < 1 || duration > relaycommon.MaxTaskDurationSeconds {
			return mcpToolResultError(fmt.Sprintf("duration must be between 1 and %d seconds", relaycommon.MaxTaskDurationSeconds)), nil
		}
		body["duration"] = duration
	}
	for _, key := range []string{"first_frame", "last_frame"} {
		frame := strings.TrimSpace(anyString(args[key]))
		if frame == "" {
			continue
		}
		if !isPublicHTTPURL(frame) {
			return mcpToolResultError(key + " must be an http(s) URL"), nil
		}
		body[key] = frame
	}
	if len(references) > 0 {
		body["reference_images"] = references
	}
	if size := strings.TrimSpace(anyString(args["size"])); size != "" {
		body["size"] = size
	}
	if metadata, ok := args["metadata"].(map[string]any); ok && len(metadata) > 0 {
		body["metadata"] = metadata
	}
	modelName, errResult := resolveMCPModel(c, "video", anyString(args["model"]))
	if errResult != nil {
		return errResult, nil
	}
	body["model"] = modelName

	status, respBody, _, err := relayJSON(c, http.MethodPost, "/v1/videos", body, types.RelayFormatTask, true)
	if err != nil {
		return mcpToolResultError(err.Error()), nil
	}
	if status >= 400 {
		return mcpRelayError("video generation", status, respBody), nil
	}
	var submitted struct {
		ID     string `json:"id"`
		TaskID string `json:"task_id"`
	}
	_ = common.Unmarshal(respBody, &submitted)
	taskID := strings.TrimSpace(submitted.ID)
	if taskID == "" {
		taskID = strings.TrimSpace(submitted.TaskID)
	}
	if taskID == "" {
		return mcpToolResultError("the video job was accepted but returned no task id"), nil
	}
	return mcpTaskResult(c, taskID, mcpWait(args, connectMCPDefaultVideoWait))
}

func mcpGetTask(c *gin.Context, args map[string]any) (any, *mcpRPCError) {
	taskID := strings.TrimSpace(anyString(args["task_id"]))
	if taskID == "" {
		taskID = strings.TrimSpace(anyString(args["id"]))
	}
	if taskID == "" {
		return mcpToolResultError("task_id is required"), nil
	}
	return mcpTaskResult(c, taskID, mcpWait(args, 60*time.Second))
}

func mcpWait(args map[string]any, fallback time.Duration) time.Duration {
	seconds := anyInt(args["wait_seconds"], int(fallback/time.Second))
	return time.Duration(min(max(seconds, 0), 110)) * time.Second
}

// mcpTaskResult waits for a task the background poller keeps up to date and
// reports it. A finished video is returned once its stored copy exists.
func mcpTaskResult(c *gin.Context, taskID string, wait time.Duration) (any, *mcpRPCError) {
	userID := c.GetInt("id")
	ctx := c.Request.Context()
	deadline := time.Now().Add(wait)
	var task *model.Task
	for {
		found, exists, err := model.GetByTaskId(userID, taskID)
		if err != nil {
			return mcpToolResultError("could not read the task; try again"), nil
		}
		if !exists {
			return mcpToolResultError(fmt.Sprintf("task %q was not found for this account", taskID)), nil
		}
		task = found
		finished := task.Status == model.TaskStatusFailure || (task.Status == model.TaskStatusSuccess && task.OutputAssetID > 0)
		if finished || !time.Now().Before(deadline) {
			break
		}
		timer := time.NewTimer(min(connectMCPTaskPollInterval, time.Until(deadline)))
		select {
		case <-ctx.Done():
			timer.Stop()
			return mcpToolResultError("request cancelled; the task keeps running, call get_task with task_id " + taskID), nil
		case <-timer.C:
		}
	}

	result := map[string]any{
		"task_id":  taskID,
		"status":   task.Status.ToVideoStatus(),
		"progress": task.Progress,
		"model":    task.Properties.OriginModelName,
	}
	switch {
	case task.Status == model.TaskStatusFailure:
		result["error"] = task.FailReason
		return mcpToolResult(fmt.Sprintf("Video task %s failed: %s. Charges for failed tasks are refunded.", taskID, task.FailReason), result), nil
	case task.Status == model.TaskStatusSuccess && task.OutputAssetID > 0:
		asset, err := model.GetPlaygroundAsset(task.OutputAssetID, userID)
		if err != nil {
			return mcpToolResultError("the video finished but its file could not be read; call get_task again"), nil
		}
		media, err := mcpMediaFromAsset(c, asset)
		if err != nil {
			return mcpToolResultError("the video finished but a download link could not be created; call get_task again"), nil
		}
		result["video"] = media
		return mcpToolResult(fmt.Sprintf("Video ready (%s):\n%s", task.Properties.OriginModelName, mcpMediaLines([]mcpMedia{media})), result), nil
	case task.Status == model.TaskStatusSuccess:
		if direct := task.GetResultURL(); isPublicHTTPURL(direct) {
			result["video"] = map[string]any{"url": direct, "kind": "video"}
			return mcpToolResult("Video ready: "+direct+"\nThis is the provider link and may expire soon; download it now.", result), nil
		}
		result["next"] = "The video finished and is being saved. Call get_task again in a few seconds."
		return mcpToolResult(fmt.Sprintf("Video task %s finished and is being saved. Call get_task with this task_id again in a few seconds; do not generate again.", taskID), result), nil
	default:
		result["next"] = "Call get_task with this task_id to wait for the video. Do not start the generation again."
		return mcpToolResult(fmt.Sprintf("Video task %s is %s (progress %s). Call get_task with task_id %q to keep waiting; do not start the generation again.", taskID, task.Status.ToVideoStatus(), emptyAs(task.Progress, "0%"), taskID), result), nil
	}
}

func mcpGenerateSpeech(c *gin.Context, args map[string]any) (any, *mcpRPCError) {
	text := strings.TrimSpace(anyString(args["text"]))
	if text == "" {
		return mcpToolResultError("text is required"), nil
	}
	modelName, errResult := resolveMCPModel(c, "speech", anyString(args["model"]))
	if errResult != nil {
		return errResult, nil
	}
	body := map[string]any{
		"model":           modelName,
		"input":           text,
		"voice":           emptyAs(strings.TrimSpace(anyString(args["voice"])), "alloy"),
		"response_format": emptyAs(strings.TrimSpace(anyString(args["format"])), "mp3"),
	}
	return mcpAudioResult(c, "speech", modelName, "/v1/audio/speech", body, types.RelayFormatOpenAIAudio)
}

func mcpGenerateMusic(c *gin.Context, args map[string]any) (any, *mcpRPCError) {
	prompt := strings.TrimSpace(anyString(args["prompt"]))
	if prompt == "" {
		return mcpToolResultError("prompt is required"), nil
	}
	seconds := anyInt(args["duration_seconds"], 30)
	if seconds < 3 || seconds > 600 {
		return mcpToolResultError("duration_seconds must be between 3 and 600"), nil
	}
	modelName, errResult := resolveMCPModel(c, "music", anyString(args["model"]))
	if errResult != nil {
		return errResult, nil
	}
	body := map[string]any{"model_id": modelName, "prompt": prompt, "music_length_ms": seconds * 1000}
	return mcpAudioResult(c, "music", modelName, "/v1/music", body, "")
}

func mcpGenerateSoundEffect(c *gin.Context, args map[string]any) (any, *mcpRPCError) {
	prompt := strings.TrimSpace(anyString(args["prompt"]))
	if prompt == "" {
		return mcpToolResultError("prompt is required"), nil
	}
	modelName, errResult := resolveMCPModel(c, "sound_effect", anyString(args["model"]))
	if errResult != nil {
		return errResult, nil
	}
	body := map[string]any{"model_id": modelName, "text": prompt}
	if raw, ok := args["duration_seconds"]; ok && raw != nil {
		seconds, isNumber := raw.(float64)
		if !isNumber || seconds < 0.5 || seconds > 30 {
			return mcpToolResultError("duration_seconds must be between 0.5 and 30"), nil
		}
		body["duration_seconds"] = seconds
	}
	return mcpAudioResult(c, "sound effect", modelName, "/v1/sound-generation", body, "")
}

// mcpAudioResult relays a request whose response body is audio and stores it.
// An empty relayFormat sends the request to the ElevenLabs native relay.
func mcpAudioResult(c *gin.Context, label, modelName, endpoint string, body map[string]any, relayFormat types.RelayFormat) (any, *mcpRPCError) {
	status, respBody, contentType, err := relayJSON(c, http.MethodPost, endpoint, body, relayFormat, false)
	if err != nil {
		return mcpToolResultError(err.Error()), nil
	}
	if status >= 400 {
		return mcpRelayError(label, status, respBody), nil
	}
	asset, err := service.PersistPlaygroundOutputContent(c.Request.Context(), c.GetInt("id"), "audio", respBody, contentType)
	if err != nil {
		return mcpToolResultError(label + " was generated but could not be stored: " + err.Error()), nil
	}
	media, err := mcpMediaFromAsset(c, asset)
	if err != nil {
		return mcpToolResultError(label + " was generated but a download link could not be created"), nil
	}
	text := fmt.Sprintf("Generated %s with %s:\n%s", label, modelName, mcpMediaLines([]mcpMedia{media}))
	return mcpToolResult(text, map[string]any{"model": modelName, "audio": media}), nil
}

func mcpTranscribe(c *gin.Context, args map[string]any) (any, *mcpRPCError) {
	audioURL := strings.TrimSpace(anyString(args["audio_url"]))
	if !isPublicHTTPURL(audioURL) {
		return mcpToolResultError("audio_url must be an http(s) URL"), nil
	}
	modelName, errResult := resolveMCPModel(c, "transcription", anyString(args["model"]))
	if errResult != nil {
		return errResult, nil
	}

	req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, audioURL, nil)
	if err != nil {
		return mcpToolResultError("invalid audio_url"), nil
	}
	resp, err := service.GetStrictUntrustedMediaHTTPClient().Do(req)
	if err != nil {
		return mcpToolResultError("could not download audio_url"), nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return mcpToolResultError(fmt.Sprintf("could not download audio_url (HTTP %d)", resp.StatusCode)), nil
	}
	audio, err := io.ReadAll(io.LimitReader(resp.Body, connectMCPMaxTranscribeSize+1))
	if err != nil {
		return mcpToolResultError("could not download audio_url"), nil
	}
	if len(audio) > connectMCPMaxTranscribeSize {
		return mcpToolResultError("the audio file is larger than 25 MB"), nil
	}

	var form bytes.Buffer
	writer := multipart.NewWriter(&form)
	_ = writer.WriteField("model", modelName)
	if language := strings.TrimSpace(anyString(args["language"])); language != "" {
		_ = writer.WriteField("language", language)
	}
	fileName := path.Base(req.URL.Path)
	if fileName == "" || fileName == "/" || fileName == "." {
		fileName = "audio.mp3"
	}
	part, err := writer.CreateFormFile("file", fileName)
	if err == nil {
		_, err = part.Write(audio)
	}
	if err == nil {
		err = writer.Close()
	}
	if err != nil {
		return mcpToolResultError("could not prepare the audio upload"), nil
	}

	status, respBody, _, err := relayThroughToken(c, http.MethodPost, "/v1/audio/transcriptions", writer.FormDataContentType(), form.Bytes(), types.RelayFormatOpenAIAudio, false)
	if err != nil {
		return mcpToolResultError(err.Error()), nil
	}
	if status >= 400 {
		return mcpRelayError("transcription", status, respBody), nil
	}
	var parsed struct {
		Text     string `json:"text"`
		Language string `json:"language"`
	}
	if err := common.Unmarshal(respBody, &parsed); err != nil {
		parsed.Text = strings.TrimSpace(string(respBody))
	}
	return mcpToolResult(parsed.Text, map[string]any{"model": modelName, "text": parsed.Text, "language": parsed.Language}), nil
}

func mcpGetBalance(c *gin.Context) (any, *mcpRPCError) {
	userID := c.GetInt("id")
	quota, err := model.GetUserQuota(userID, false)
	if err != nil {
		return mcpToolResultError("could not read the balance; try again"), nil
	}
	used, _ := model.GetUserUsedQuota(userID)
	balance := float64(quota) / common.QuotaPerUnit
	usedUSD := float64(used) / common.QuotaPerUnit
	text := fmt.Sprintf("Balance: $%.2f. Used so far: $%.2f. Top up at %s/wallet", balance, usedUSD, publicOrigin(c))
	return mcpToolResult(text, map[string]any{"balance_usd": balance, "used_usd": usedUSD, "quota": quota}), nil
}

// storeMCPOutput copies a provider result (https URL or data URL) into the
// user's library so the returned link outlives provider URLs.
func storeMCPOutput(c *gin.Context, modality, ref string) (mcpMedia, error) {
	asset, err := service.PersistPlaygroundOutput(c.Request.Context(), c.GetInt("id"), modality, ref)
	if err != nil {
		return mcpMedia{}, err
	}
	if asset == nil {
		return mcpMedia{}, errors.New("unsupported output reference")
	}
	return mcpMediaFromAsset(c, asset)
}

// mcpMediaFromAsset links a stored asset: a presigned object URL when the
// storage backend supports it, otherwise a signed app media-fetch URL.
func mcpMediaFromAsset(c *gin.Context, asset *model.PlaygroundAsset) (mcpMedia, error) {
	media := mcpMedia{MediaID: asset.Id, Kind: asset.Kind, Mime: asset.Mime}
	store, err := storage.ForBackend(asset.Backend)
	if err != nil {
		return media, err
	}
	const presignTTL = 24 * time.Hour
	signed, err := store.PresignGet(c.Request.Context(), asset.StorageKey, presignTTL)
	if err == nil {
		media.URL = signed
		media.ExpiresAt = time.Now().Add(presignTTL).Unix()
		return media, nil
	}
	if !errors.Is(err, storage.ErrPresignUnsupported) {
		return media, err
	}
	grant, err := service.IssueMediaFetchGrant(asset.UserId, asset.Id)
	if err != nil {
		return media, err
	}
	media.URL = service.AbsoluteMediaFetchURL(publicOrigin(c), grant)
	media.ExpiresAt = time.Now().Add(service.MediaFetchGrantTTL).Unix()
	return media, nil
}

func mcpMediaLines(items []mcpMedia) string {
	var lines strings.Builder
	for i, item := range items {
		fmt.Fprintf(&lines, "%d. %s (media_id %d, link valid until %s)\n", i+1, item.URL, item.MediaID, time.Unix(item.ExpiresAt, 0).UTC().Format(time.RFC3339))
	}
	return strings.TrimSpace(lines.String())
}

func mcpURLList(value any, field string) ([]string, any) {
	if value == nil {
		return nil, nil
	}
	raw, ok := value.([]any)
	if !ok {
		if single := strings.TrimSpace(anyString(value)); single != "" {
			raw = []any{single}
		} else {
			return nil, mcpToolResultError(field + " must be a list of URLs")
		}
	}
	if len(raw) > connectMCPMaxReferences {
		return nil, mcpToolResultError(fmt.Sprintf("%s accepts at most %d URLs", field, connectMCPMaxReferences))
	}
	urls := make([]string, 0, len(raw))
	for _, item := range raw {
		link := strings.TrimSpace(anyString(item))
		if !isPublicHTTPURL(link) {
			return nil, mcpToolResultError(field + " must contain http(s) URLs")
		}
		urls = append(urls, link)
	}
	return urls, nil
}

func isPublicHTTPURL(raw string) bool {
	parsed, err := url.Parse(raw)
	return err == nil && (parsed.Scheme == "https" || parsed.Scheme == "http") && parsed.Host != ""
}

// mcpRelayError turns a relay error body into a short tool error. The OpenAI
// error message is kept; anything else is truncated.
func mcpRelayError(label string, status int, body []byte) any {
	var parsed struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	message := ""
	if common.Unmarshal(body, &parsed) == nil {
		message = emptyAs(parsed.Error.Message, parsed.Message)
	}
	if message == "" {
		message = truncateForMCP(strings.TrimSpace(string(body)), 500)
	}
	hint := ""
	switch {
	case status == http.StatusPaymentRequired || status == http.StatusForbidden && strings.Contains(strings.ToLower(message), "quota"):
		hint = " Top up the BoxAI balance and try again."
	case status == http.StatusTooManyRequests:
		hint = " Rate limited; wait a moment before retrying."
	case status >= 500:
		hint = " The provider failed; retry once or choose another model."
	}
	return mcpToolResultError(fmt.Sprintf("%s failed (HTTP %d): %s%s", label, status, message, hint))
}

func relayJSON(parent *gin.Context, method, endpoint string, body map[string]any, relayFormat types.RelayFormat, task bool) (int, []byte, string, error) {
	raw, err := common.Marshal(body)
	if err != nil {
		return 0, nil, "", fmt.Errorf("encode request: %w", err)
	}
	return relayThroughToken(parent, method, endpoint, "application/json", raw, relayFormat, task)
}

// relayThroughToken runs the normal token-authenticated relay pipeline on a
// synthetic request, reusing the caller's already-validated auth context so
// billing, channel selection and model limits stay identical to a direct
// /v1 call with the same sk- key. An empty relayFormat (non-task) routes to the
// ElevenLabs native relay.
func relayThroughToken(
	parent *gin.Context,
	method, endpoint, contentType string,
	body []byte,
	relayFormat types.RelayFormat,
	task bool,
	params ...gin.Param,
) (int, []byte, string, error) {
	var bodyReader io.Reader = http.NoBody
	if body != nil {
		bodyReader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(parent.Request.Context(), method, endpoint, bodyReader)
	if err != nil {
		return 0, nil, "", fmt.Errorf("could not build internal request: %w", err)
	}
	req.Header.Set("Content-Type", contentType)
	if auth := parent.GetHeader("Authorization"); auth != "" {
		req.Header.Set("Authorization", auth)
	}
	if reqID := parent.GetString(common.RequestIdKey); reqID != "" {
		req.Header.Set("X-Request-Id", reqID)
	} else {
		req.Header.Set("X-Request-Id", uuid.NewString())
	}

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = req
	if len(params) > 0 {
		ctx.Params = append(gin.Params{}, params...)
	}
	for key, value := range parent.Keys {
		// The body caches belong to the MCP request itself; the relay must
		// read the tool's own request body.
		if key == common.KeyBodyStorage || key == common.KeyRequestBody {
			continue
		}
		ctx.Set(key, value)
	}
	defer common.CleanupBodyStorage(ctx)

	// Distribute selects the upstream channel from the body model / path.
	// It aborts the context on failure and writes the OpenAI error itself.
	middleware.Distribute()(ctx)
	if !ctx.IsAborted() {
		switch {
		case task && method == http.MethodGet:
			RelayTaskFetch(ctx)
		case task:
			RelayTask(ctx)
		case relayFormat == "":
			RelayElevenLabs(ctx)
		default:
			Relay(ctx, relayFormat)
		}
	}
	return recorder.Code, recorder.Body.Bytes(), recorder.Header().Get("Content-Type"), nil
}

func writeMCPHTTPError(c *gin.Context, httpStatus int, code int, message string) {
	c.JSON(httpStatus, mcpJSONRPC{
		JSONRPC: "2.0",
		Error:   &mcpRPCError{Code: code, Message: message},
	})
}

func mcpErrorResult(id any, code int, message string) mcpJSONRPC {
	return mcpJSONRPC{
		JSONRPC: "2.0",
		ID:      id,
		Error:   &mcpRPCError{Code: code, Message: message},
	}
}

// mcpToolResult returns a readable summary for the model and the same facts
// as structuredContent for clients that consume it.
func mcpToolResult(text string, structured map[string]any) any {
	return map[string]any{
		"content":           []map[string]any{{"type": "text", "text": text}},
		"structuredContent": structured,
	}
}

func mcpToolResultError(message string) any {
	return map[string]any{
		"content": []map[string]any{{"type": "text", "text": message}},
		"isError": true,
	}
}

func truncateForMCP(s string, max int) string {
	if max <= 0 || len(s) <= max {
		return s
	}
	return s[:max] + "…"
}

func emptyAs(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

func anyString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return fmt.Sprintf("%v", t)
	case int:
		return fmt.Sprintf("%d", t)
	default:
		return ""
	}
}

func anyInt(v any, fallback int) int {
	switch t := v.(type) {
	case float64:
		if t != float64(int(t)) {
			return fallback
		}
		return int(t)
	case int:
		return t
	case string:
		var n int
		if _, err := fmt.Sscanf(strings.TrimSpace(t), "%d", &n); err == nil {
			return n
		}
	}
	return fallback
}

func stringInList(list []string, want string) bool {
	for _, item := range list {
		if item == want {
			return true
		}
	}
	return false
}
