package router

import (
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/controller"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/relay"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/gin-gonic/gin"
)

// Cloudflare Free closes an origin connection after 125 seconds without a
// byte. Non-streaming JSON relays start keepalive pings once they have been
// silent for relayKeepaliveIdle, which nearly every request finishes within.
const (
	relayKeepaliveIdle     = 90 * time.Second
	relayKeepaliveInterval = 20 * time.Second
)

func SetRelayRouter(router *gin.Engine) {
	router.Use(middleware.CORS())
	router.Use(middleware.DecompressRequestMiddleware())
	router.Use(middleware.BodyStorageCleanup()) // 清理请求体存储
	router.Use(middleware.StatsMiddleware())

	// BoxAI MCP (Streamable HTTP). Same sk- key as /v1; tools wrap image, video
	// and audio generation so any agent gets media without media models in chat config.
	mcpRouter := router.Group("/mcp")
	mcpRouter.Use(middleware.RouteTag("mcp"))
	// A browser opening the server URL lands on the install page instead of a 401.
	mcpRouter.Use(func(c *gin.Context) {
		if c.Request.Method == "GET" && strings.Contains(c.GetHeader("Accept"), "text/html") {
			c.Redirect(302, "/mcp-server")
			c.Abort()
		}
	})
	mcpRouter.Use(middleware.SystemPerformanceCheck())
	// An unauthenticated client is told where to sign in (MCP authorization,
	// RFC 9728); the hint is dropped once the key is accepted.
	mcpRouter.Use(func(c *gin.Context) {
		c.Header("WWW-Authenticate", `Bearer resource_metadata="`+controller.MCPResourceMetadataURL(c)+`", scope="mcp"`)
	})
	mcpRouter.Use(middleware.TokenAuth())
	mcpRouter.Use(func(c *gin.Context) { c.Writer.Header().Del("WWW-Authenticate") })
	// Video tools wait up to ~100s; keep the edge connection alive meanwhile.
	mcpRouter.Use(middleware.ResponseKeepalive(relayKeepaliveIdle, relayKeepaliveInterval))
	{
		mcpRouter.Any("", controller.HandleConnectMCP)
		mcpRouter.Any("/", controller.HandleConnectMCP)
	}

	// https://platform.openai.com/docs/api-reference/introduction
	modelsRouter := router.Group("/v1/models")
	modelsRouter.Use(middleware.RouteTag("relay"))
	modelsRouter.Use(middleware.TokenAuth())
	{
		modelsRouter.GET("", func(c *gin.Context) {
			switch {
			case c.GetHeader("x-api-key") != "" && c.GetHeader("anthropic-version") != "":
				controller.ListModels(c, constant.ChannelTypeAnthropic)
			case c.GetHeader("x-goog-api-key") != "" || c.Query("key") != "": // 单独的适配
				controller.ListModels(c, constant.ChannelTypeGemini)
			default:
				controller.ListModels(c, constant.ChannelTypeOpenAI)
			}
		})

		modelsRouter.GET("/:model", func(c *gin.Context) {
			switch {
			case c.GetHeader("x-api-key") != "" && c.GetHeader("anthropic-version") != "":
				controller.RetrieveModel(c, constant.ChannelTypeAnthropic)
			case c.GetHeader("x-goog-api-key") != "" || c.Query("key") != "":
				controller.RetrieveModel(c, constant.ChannelTypeGemini)
			default:
				controller.RetrieveModel(c, constant.ChannelTypeOpenAI)
			}
		})
	}

	geminiRouter := router.Group("/v1beta/models")
	geminiRouter.Use(middleware.RouteTag("relay"))
	geminiRouter.Use(middleware.TokenAuth())
	{
		geminiRouter.GET("", func(c *gin.Context) {
			controller.ListModels(c, constant.ChannelTypeGemini)
		})
		geminiRouter.GET("/:model", func(c *gin.Context) {
			controller.RetrieveModel(c, constant.ChannelTypeGemini)
		})
	}

	geminiCompatibleRouter := router.Group("/v1beta/openai/models")
	geminiCompatibleRouter.Use(middleware.RouteTag("relay"))
	geminiCompatibleRouter.Use(middleware.TokenAuth())
	{
		geminiCompatibleRouter.GET("", func(c *gin.Context) {
			controller.ListModels(c, constant.ChannelTypeOpenAI)
		})
	}

	playgroundRouter := router.Group("/pg")
	playgroundRouter.Use(middleware.RouteTag("relay"))
	playgroundRouter.Use(middleware.SystemPerformanceCheck())
	playgroundRouter.Use(middleware.UserOrInternalServiceAuth())
	{
		playgroundRouter.POST("/chat/completions", middleware.Distribute(), controller.Playground)
		// Studio opts in to early pings; internal callers keep plain responses.
		studioKeepalive := middleware.ResponseKeepalive(0, relayKeepaliveInterval)
		playgroundRouter.POST("/images/generations", studioKeepalive, middleware.Distribute(), controller.PlaygroundImage)
		playgroundRouter.POST("/images/edits", studioKeepalive, middleware.Distribute(), controller.PlaygroundImageEdit)
		playgroundRouter.POST("/audio/speech", middleware.Distribute(), controller.PlaygroundAudio)
		playgroundRouter.POST("/audio/transcriptions", middleware.Distribute(), controller.PlaygroundAudioTranscription)
		playgroundRouter.POST("/video/generations", middleware.Distribute(), controller.PlaygroundVideo)
		playgroundRouter.POST("/videos/:video_id/remix", middleware.Distribute(), controller.PlaygroundVideoRemix)
		// Native ElevenLabs tools for the audio studio; same allow-list and
		// billing as /elevenlabs/*path, authenticated by the user session.
		playgroundRouter.Any("/elevenlabs/*path", middleware.Distribute(), controller.PlaygroundElevenLabs)
	}
	relayV1Router := router.Group("/v1")
	relayV1Router.Use(rejectGeminiCountTokens)
	relayV1Router.Use(middleware.RouteTag("relay"))
	relayV1Router.Use(middleware.SystemPerformanceCheck())
	relayV1Router.Use(middleware.TokenAuth())
	{
		// Responses WebSocket route. The handshake only authenticates; channel
		// selection, billing and the request limiter run per response.create
		// so a long-lived connection never holds a rate-limit lease.
		relayV1Router.GET("/responses", controller.ResponsesWebSocket)
	}
	{
		// Files API: client-supplied media for generation requests. No channel
		// selection and no model rate limit — uploads are bounded by their own
		// limit and the per-kind size caps.
		filesRouter := relayV1Router.Group("/files")
		filesRouter.POST("", middleware.UploadRateLimit(), controller.UploadFile)
		filesRouter.GET("", controller.ListFiles)
		filesRouter.GET("/:id", controller.GetFile)
		filesRouter.DELETE("/:id", controller.DeleteFile)
		filesRouter.GET("/:id/content", controller.DownloadFile)
	}
	relayV1Router.Use(middleware.ModelRequestRateLimit())
	{
		// WebSocket 路由（统一到 Relay）
		wsRouter := relayV1Router.Group("")
		wsRouter.Use(middleware.Distribute())
		wsRouter.GET("/realtime", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIRealtime)
		})
	}
	{
		//http router
		httpRouter := relayV1Router.Group("")
		httpRouter.Use(middleware.Distribute())
		keepalive := middleware.ResponseKeepalive(relayKeepaliveIdle, relayKeepaliveInterval)

		// claude related routes
		httpRouter.POST("/messages", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatClaude)
		})

		// chat related routes
		httpRouter.POST("/completions", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAI)
		})
		httpRouter.POST("/chat/completions", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAI)
		})

		// response related routes
		httpRouter.POST("/responses", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIResponses)
		})
		httpRouter.POST("/responses/compact", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIResponsesCompaction)
		})
		httpRouter.POST("/alpha/search", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIAlphaSearch)
		})
		// DeepSeek Search and Fetch API routes
		httpRouter.POST("/tools/search", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatDeepSeekTools)
		})
		httpRouter.POST("/tools/fetch", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatDeepSeekTools)
		})

		// image related routes
		httpRouter.POST("/edits", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIImage)
		})
		httpRouter.POST("/images/generations", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIImage)
		})
		httpRouter.POST("/images/edits", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIImage)
		})

		// embedding related routes
		httpRouter.POST("/embeddings", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatEmbedding)
		})

		// audio related routes
		httpRouter.POST("/audio/transcriptions", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIAudio)
		})
		httpRouter.POST("/audio/translations", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIAudio)
		})
		httpRouter.POST("/audio/speech", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIAudio)
		})

		// Short aliases are limited to ElevenLabs paths that cannot collide with
		// OpenAI-compatible APIs. The complete native surface is /elevenlabs/v1/....
		httpRouter.POST("/sound-generation", controller.RelayElevenLabs)
		httpRouter.POST("/music", controller.RelayElevenLabs)
		httpRouter.POST("/music/stream", controller.RelayElevenLabs)
		httpRouter.POST("/audio-isolation", controller.RelayElevenLabs)
		httpRouter.POST("/audio-isolation/stream", controller.RelayElevenLabs)
		httpRouter.POST("/forced-alignment", controller.RelayElevenLabs)
		httpRouter.POST("/speech-to-speech/*path", controller.RelayElevenLabs)

		// rerank related routes
		httpRouter.POST("/rerank", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatRerank)
		})

		// gemini relay routes
		httpRouter.POST("/engines/:model/embeddings", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatGemini)
		})
		httpRouter.POST("/models/*path", keepalive, func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatGemini)
		})

		// other relay routes
		httpRouter.POST("/moderations", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAI)
		})

		// not implemented
		httpRouter.POST("/images/variations", controller.RelayNotImplemented)
		httpRouter.POST("/fine-tunes", controller.RelayNotImplemented)
		httpRouter.GET("/fine-tunes", controller.RelayNotImplemented)
		httpRouter.GET("/fine-tunes/:id", controller.RelayNotImplemented)
		httpRouter.POST("/fine-tunes/:id/cancel", controller.RelayNotImplemented)
		httpRouter.GET("/fine-tunes/:id/events", controller.RelayNotImplemented)
		httpRouter.DELETE("/models/:model", controller.RelayNotImplemented)
	}

	relayElevenLabsRouter := router.Group("/elevenlabs")
	relayElevenLabsRouter.Use(middleware.RouteTag("relay"))
	relayElevenLabsRouter.Use(middleware.SystemPerformanceCheck())
	relayElevenLabsRouter.Use(middleware.TokenAuth())
	relayElevenLabsRouter.Use(middleware.ModelRequestRateLimit())
	relayElevenLabsRouter.Use(middleware.Distribute())
	{
		relayElevenLabsRouter.Any("/*path", controller.RelayElevenLabs)
	}

	relayMjRouter := router.Group("/mj")
	relayMjRouter.Use(middleware.RouteTag("relay"))
	relayMjRouter.Use(middleware.SystemPerformanceCheck())
	registerMjRouterGroup(relayMjRouter)

	relayMjModeRouter := router.Group("/:mode/mj")
	relayMjModeRouter.Use(middleware.RouteTag("relay"))
	relayMjModeRouter.Use(middleware.SystemPerformanceCheck())
	registerMjRouterGroup(relayMjModeRouter)
	//relayMjRouter.Use()

	relaySunoRouter := router.Group("/suno")
	relaySunoRouter.Use(middleware.RouteTag("relay"))
	relaySunoRouter.Use(middleware.SystemPerformanceCheck())
	relaySunoRouter.Use(middleware.TokenAuth(), middleware.Distribute())
	{
		relaySunoRouter.POST("/submit/:action", controller.RelayTask)
		relaySunoRouter.POST("/fetch", controller.RelayTaskFetch)
		relaySunoRouter.GET("/fetch/:id", controller.RelayTaskFetch)
	}

	relayGeminiRouter := router.Group("/v1beta")
	relayGeminiRouter.Use(rejectGeminiCountTokens)
	relayGeminiRouter.Use(middleware.RouteTag("relay"))
	relayGeminiRouter.Use(middleware.SystemPerformanceCheck())
	relayGeminiRouter.Use(middleware.TokenAuth())
	relayGeminiRouter.Use(middleware.ModelRequestRateLimit())
	relayGeminiRouter.Use(middleware.Distribute())
	{
		// Gemini API 路径格式: /v1beta/models/{model_name}:{action}
		relayGeminiRouter.POST("/models/*path", middleware.ResponseKeepalive(relayKeepaliveIdle, relayKeepaliveInterval), func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatGemini)
		})
	}
}

// rejectGeminiCountTokens answers Gemini :countTokens like an unregistered
// route before auth and channel selection. It is not implemented, and the
// /models/*path relay would otherwise bill and relay it as generateContent.
func rejectGeminiCountTokens(c *gin.Context) {
	if strings.HasSuffix(c.Request.URL.Path, ":countTokens") {
		controller.RelayNotFound(c)
		c.Abort()
	}
}

func registerMjRouterGroup(relayMjRouter *gin.RouterGroup) {
	relayMjRouter.GET("/image/:id", middleware.TokenAuth(), relay.RelayMidjourneyImage)
	relayMjRouter.Use(middleware.TokenAuth(), middleware.Distribute())
	{
		relayMjRouter.POST("/submit/action", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/shorten", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/modal", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/imagine", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/change", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/simple-change", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/describe", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/blend", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/edits", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/video", controller.RelayMidjourney)
		//relayMjRouter.POST("/notify", controller.RelayMidjourney)
		relayMjRouter.GET("/task/:id/fetch", controller.RelayMidjourney)
		relayMjRouter.GET("/task/:id/image-seed", controller.RelayMidjourney)
		relayMjRouter.POST("/task/list-by-condition", controller.RelayMidjourney)
		relayMjRouter.POST("/insight-face/swap", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/upload-discord-images", controller.RelayMidjourney)
	}
}
