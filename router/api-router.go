package router

import (
	"github.com/dev-fan-sophon/boxai/controller"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/service/authz"

	// Import oauth package to register providers via init()
	_ "github.com/dev-fan-sophon/boxai/oauth"

	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
)

func SetApiRouter(router *gin.Engine) {
	apiRouter := router.Group("/api")
	apiRouter.Use(middleware.RouteTag("api"))
	// Compressing an event stream buffers it until the connection closes.
	apiRouter.Use(gzip.Gzip(gzip.DefaultCompression, gzip.WithExcludedPaths([]string{"/api/monitor/stream"})))
	apiRouter.Use(middleware.BodyStorageCleanup()) // 清理请求体存储
	apiRouter.Use(middleware.GlobalAPIRateLimit())
	anonymousRequestBodyLimit := middleware.AnonymousRequestBodyLimit()

	// Gateway-internal API for trusted sibling services (boxai-chat). Guarded
	// by the shared INTERNAL_SERVICE_SECRET; disabled when the secret is unset.
	internalRouter := apiRouter.Group("/internal")
	internalRouter.Use(middleware.InternalServiceSecretAuth())
	{
		internalRouter.GET("/session", controller.ValidateInternalSession)
	}
	// Act-as endpoints: the sibling service names the user it works for, and
	// ownership checks and billing run in that user's context.
	internalActAsRouter := apiRouter.Group("/internal")
	internalActAsRouter.Use(middleware.InternalServiceAuth())
	{
		internalActAsRouter.POST("/playground/documents/prompt", controller.InternalPrepareDocumentBuild)
		internalActAsRouter.POST("/playground/documents/build", controller.InternalBuildDocument)
		internalActAsRouter.POST("/playground/documents/sandbox/release", controller.ReleasePlaygroundDocumentSandbox)
		internalActAsRouter.GET("/playground/assets/:id", controller.GetInternalPlaygroundAsset)
		internalActAsRouter.DELETE("/playground/assets/:id", controller.DeletePlaygroundAsset)
		internalActAsRouter.GET("/playground/assets/:id/content", controller.GetPlaygroundAssetContent)
		internalActAsRouter.GET("/playground/assets/:id/parse", controller.GetInternalPlaygroundAssetParse)
		internalActAsRouter.POST("/playground/assets/:id/ensure-parse", controller.EnsureInternalPlaygroundAssetParse)
		internalActAsRouter.GET("/playground/assets/:id/parse/pages/:page", controller.GetPlaygroundAssetParsePage)
		internalActAsRouter.POST("/playground/assets/:id/parse/import", controller.ImportPlaygroundAssetParse)
		internalActAsRouter.POST("/playground/assets/import", controller.ImportPlaygroundAsset)
		internalActAsRouter.POST("/playground/assets/upload", controller.UploadPlaygroundAsset)
		internalActAsRouter.GET("/playground/tool-models", controller.InternalPlaygroundToolModels)
		internalActAsRouter.GET("/playground/tasks/:taskId", controller.InternalPlaygroundTaskStatus)
	}

	{
		apiRouter.GET("/setup", controller.GetSetup)
		apiRouter.POST("/setup", anonymousRequestBodyLimit, controller.PostSetup)
		apiRouter.GET("/status", controller.GetStatus)
		apiRouter.GET("/integration-profiles", controller.GetIntegrationProfiles)
		apiRouter.GET("/uptime/status", controller.GetUptimeKumaStatus)
		apiRouter.GET("/models", middleware.UserAuth(), controller.DashboardListModels)
		apiRouter.GET("/status/test", middleware.AdminAuth(), controller.TestStatus)
		apiRouter.GET("/notices", controller.GetNotices)
		apiRouter.GET("/user-agreement", controller.GetUserAgreement)
		apiRouter.GET("/privacy-policy", controller.GetPrivacyPolicy)
		apiRouter.GET("/about", controller.GetAbout)
		apiRouter.GET("/reward/public/:slug", middleware.CriticalRateLimit(), controller.GetPublicRewardCampaign)
		apiRouter.GET("/home_page_content", controller.GetHomePageContent)
		apiRouter.GET("/home/stats", middleware.HeaderNavModuleAuth("pricing"), middleware.HeaderNavModuleAuth("rankings"), controller.GetHomeStats)
		apiRouter.GET("/pricing", middleware.HeaderNavModuleAuth("pricing"), controller.GetPricing)
		apiRouter.GET("/playground/catalog", middleware.HeaderNavModuleAuth("playground"), controller.GetPricing)
		// Media creation pages have their own nav switch, so their catalog is gated separately.
		apiRouter.GET("/create/catalog", middleware.HeaderNavModuleAuth("create"), controller.GetPricing)
		apiRouter.GET("/playground/video-capabilities", middleware.UserAuth(), controller.GetPlaygroundVideoCapabilities)
		apiRouter.GET("/playground/image-capabilities", middleware.UserAuth(), controller.GetPlaygroundImageCapabilities)
		apiRouter.GET("/playground/audio-capabilities", middleware.UserAuth(), controller.GetPlaygroundAudioCapabilities)
		apiRouter.GET("/share/canvas/:token", controller.GetPublicPlaygroundCanvas)
		apiRouter.GET("/share/canvas/:token/assets/:assetId", controller.GetPublicPlaygroundCanvasAsset)
		apiRouter.GET("/model-health", middleware.HeaderNavModulePublicOrUserAuth("pricing"), controller.GetModelHealth)
		apiRouter.GET("/rankings", middleware.HeaderNavModuleAuth("rankings"), controller.GetRankings)
		apiRouter.POST("/docs/feedback", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.SubmitDocsFeedback)
		apiRouter.GET("/verification", middleware.EmailVerificationRateLimit(), middleware.TurnstileCheck(), middleware.EmailRiskLimit(), controller.SendEmailVerification)
		apiRouter.GET("/reset_password", middleware.CriticalRateLimit(), middleware.TurnstileCheck(), middleware.EmailRiskLimit(), controller.SendPasswordResetEmail)
		apiRouter.POST("/user/reset", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.ResetPassword)
		// OAuth routes - specific routes must come before :provider wildcard
		apiRouter.GET("/oauth/state", middleware.CriticalRateLimit(), controller.GenerateOAuthCode)
		apiRouter.POST("/oauth/email/bind", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.EmailBind)
		// Non-standard OAuth (WeChat, Telegram) - keep original routes
		apiRouter.GET("/oauth/wechat", middleware.CriticalRateLimit(), controller.WeChatAuth)
		apiRouter.POST("/oauth/wechat/bind", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.WeChatBind)
		apiRouter.GET("/oauth/telegram/login", middleware.CriticalRateLimit(), controller.TelegramLogin)
		apiRouter.GET("/oauth/telegram/bind", middleware.CriticalRateLimit(), controller.TelegramBind)
		// Standard OAuth providers (GitHub, Discord, OIDC, LinuxDO) - unified route
		apiRouter.GET("/oauth/:provider", middleware.CriticalRateLimit(), controller.HandleOAuth)

		apiRouter.POST("/stripe/webhook", anonymousRequestBodyLimit, controller.StripeWebhook)
		apiRouter.POST("/creem/webhook", anonymousRequestBodyLimit, controller.CreemWebhook)
		apiRouter.POST("/sepay/webhook", anonymousRequestBodyLimit, controller.SePayWebhook)
		apiRouter.GET("/sepay/settings", middleware.RootAuth(), controller.GetSePaySettings)
		apiRouter.PUT("/sepay/settings", middleware.RootAuth(), controller.UpdateSePaySettings)
		apiRouter.POST("/sepay/accounts", middleware.RootAuth(), middleware.CriticalRateLimit(), controller.ListSePayAccounts)
		apiRouter.GET("/sepay/events", middleware.RootAuth(), controller.GetSePayEvents)
		apiRouter.POST("/waffo/webhook", anonymousRequestBodyLimit, controller.WaffoWebhook)
		// :env separates test vs prod URLs so the operator can register each
		// in Pancake's matching webhook slot; handler enforces env match.
		apiRouter.POST("/waffo-pancake/webhook/:env", anonymousRequestBodyLimit, controller.WaffoPancakeWebhook)

		// Universal secure verification routes
		apiRouter.POST("/verify", middleware.UserAuth(), middleware.CriticalRateLimit(), controller.UniversalVerify)

		connectRoute := apiRouter.Group("/connect")
		{
			connectRoute.GET("/authorize", middleware.CriticalRateLimit(), controller.StartConnectAuthorization)
			connectRoute.POST("/token", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.ExchangeConnectToken)
			connectRoute.GET("/authorization-requests/:id", middleware.UserSessionAuth(), controller.GetConnectAuthorization)
			connectRoute.POST("/authorization-requests/:id/decision", middleware.UserSessionAuth(), middleware.CriticalRateLimit(), controller.DecideConnectAuthorization)
		}

		// OAuth 2.1 for MCP clients: they register and exchange codes without a
		// session; the user approves on /mcp/authorize while signed in.
		mcpOAuthRoute := apiRouter.Group("/mcp/oauth")
		{
			mcpOAuthRoute.OPTIONS("/register", middleware.CORS())
			mcpOAuthRoute.OPTIONS("/token", middleware.CORS())
			mcpOAuthRoute.POST("/register", middleware.CORS(), middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.RegisterMCPOAuthClient)
			mcpOAuthRoute.GET("/authorize", middleware.CriticalRateLimit(), controller.StartMCPOAuthAuthorization)
			mcpOAuthRoute.POST("/token", middleware.CORS(), middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.ExchangeMCPOAuthToken)
			mcpOAuthRoute.GET("/authorization-requests/:id", middleware.UserSessionAuth(), controller.GetMCPOAuthAuthorization)
			mcpOAuthRoute.POST("/authorization-requests/:id/decision", middleware.UserSessionAuth(), middleware.CriticalRateLimit(), controller.DecideMCPOAuthAuthorization)
		}

		// Admin MCP has its own OAuth server; approval needs an admin session.
		adminMCPOAuthRoute := apiRouter.Group("/admin-mcp/oauth")
		{
			adminMCPOAuthRoute.OPTIONS("/register", middleware.CORS())
			adminMCPOAuthRoute.OPTIONS("/token", middleware.CORS())
			adminMCPOAuthRoute.POST("/register", middleware.CORS(), middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.RegisterAdminMCPOAuthClient)
			adminMCPOAuthRoute.GET("/authorize", middleware.CriticalRateLimit(), controller.StartAdminMCPOAuthAuthorization)
			adminMCPOAuthRoute.POST("/token", middleware.CORS(), middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.ExchangeAdminMCPOAuthToken)
			adminMCPOAuthRoute.GET("/authorization-requests/:id", middleware.UserSessionAuth(), controller.GetAdminMCPOAuthAuthorization)
			adminMCPOAuthRoute.POST("/authorization-requests/:id/decision", middleware.UserSessionAuth(), middleware.CriticalRateLimit(), controller.DecideAdminMCPOAuthAuthorization)
		}
		registerAdminDiagnosticsRoutes(apiRouter)
		apiRouter.GET("/admin-mcp/files/:id", middleware.UserSessionAuth(), controller.GetAdminMCPFile)
		adminMCPConsoleRoute := apiRouter.Group("/admin-mcp")
		adminMCPConsoleRoute.Use(middleware.AdminAuth())
		{
			adminMCPConsoleRoute.GET("/grants", controller.GetAdminMCPGrants)
			adminMCPConsoleRoute.PUT("/grants/:id", middleware.UserSessionAuth(), controller.UpdateAdminMCPGrant)
			adminMCPConsoleRoute.DELETE("/grants/:id", controller.RevokeAdminMCPGrant)
			adminMCPConsoleRoute.GET("/approvals", middleware.UserSessionAuth(), controller.GetAdminMCPApprovals)
			adminMCPConsoleRoute.POST("/approvals/:id/decision", middleware.UserSessionAuth(), middleware.CriticalRateLimit(), controller.DecideAdminMCPApproval)
			adminMCPConsoleRoute.GET("/calls", controller.GetAdminMCPCalls)
			adminMCPConsoleRoute.GET("/secrets/:id", controller.GetAdminMCPSecretRequest)
			adminMCPConsoleRoute.POST("/secrets/:id", middleware.CriticalRateLimit(), controller.SubmitAdminMCPSecret)
		}

		// TokenAuth, not UserSessionAuth: a BoxAI Connect install holds the sk-
		// relay key its Connect authorization minted, never a portal session.
		apiRouter.GET("/connect/provisioning", middleware.TokenAuthReadOnly(), controller.GetConnectProvisioning)

		// Released native Connect builds (1.0.x) still sign in here. These are
		// aliases of the /api/connect flow above, not a second implementation.
		connectorRoute := apiRouter.Group("/v1/connector")
		{
			connectorRoute.GET("/manifest", controller.GetConnectorManifest)
			connectorRoute.GET("/authorize", middleware.CriticalRateLimit(), controller.StartConnectAuthorization)
			connectorRoute.POST("/token", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.ExchangeConnectToken)
			connectorRoute.GET("/provisioning", middleware.TokenAuthReadOnly(), controller.GetConnectorProvisioning)
			connectorRoute.POST("/revoke", middleware.TokenAuthReadOnly(), controller.RevokeConnectorSession)
		}

		connectorAdminRoute := apiRouter.Group("/admin/connector")
		connectorAdminRoute.Use(middleware.RootAuth())
		{
			connectorAdminRoute.PUT("/catalog", controller.AdminSyncConnectorCatalog)
			connectorAdminRoute.GET("/mcp-servers", controller.AdminListConnectorMCPServers)
			connectorAdminRoute.POST("/mcp-servers", controller.AdminCreateConnectorMCPServer)
			connectorAdminRoute.PUT("/mcp-servers/:id", controller.AdminUpdateConnectorMCPServer)
			connectorAdminRoute.DELETE("/mcp-servers/:id", controller.AdminDeleteConnectorMCPServer)
			connectorAdminRoute.GET("/skill-releases", controller.AdminListConnectorSkillReleases)
			connectorAdminRoute.POST("/skill-releases", controller.AdminCreateConnectorSkillRelease)
			connectorAdminRoute.PUT("/skill-releases/:id/:version", controller.AdminUpdateConnectorSkillRelease)
			connectorAdminRoute.DELETE("/skill-releases/:id/:version", controller.AdminDeleteConnectorSkillRelease)
		}

		topUpAdminRoute := apiRouter.Group("/topup")
		// Discount configuration changes payment rates, matching the root-only
		// payment settings UI and /option endpoints. Review remains admin-level.
		topUpAdminRoute.Use(middleware.RootAuth())
		{
			topUpAdminRoute.GET("/promotion", controller.GetTopUpPromotion)
			topUpAdminRoute.PUT("/promotion", controller.UpdateTopUpPromotion)
			topUpAdminRoute.GET("/coupons", controller.ListTopUpCoupons)
			topUpAdminRoute.POST("/coupons", controller.SaveTopUpCoupon)
			topUpAdminRoute.PUT("/coupons/:id", controller.SaveTopUpCoupon)
		}

		userRoute := apiRouter.Group("/user")
		{
			userRoute.POST("/register", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, middleware.TurnstileCheck(), controller.Register)
			userRoute.POST("/login", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, middleware.TurnstileCheck(), controller.Login)
			userRoute.POST("/login/2fa", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.Verify2FALogin)
			userRoute.POST("/passkey/login/begin", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.PasskeyLoginBegin)
			userRoute.POST("/passkey/login/finish", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.PasskeyLoginFinish)
			//userRoute.POST("/tokenlog", middleware.CriticalRateLimit(), controller.TokenLog)
			userRoute.GET("/logout", controller.Logout)
			userRoute.POST("/epay/notify", anonymousRequestBodyLimit, controller.EpayNotify)
			userRoute.GET("/epay/notify", controller.EpayNotify)
			userRoute.GET("/groups", controller.GetUserGroups)

			selfRoute := userRoute.Group("/")
			selfRoute.Use(middleware.UserAuth())
			{
				selfRoute.GET("/self/groups", controller.GetUserGroups)
				selfRoute.GET("/self/group-status", controller.GetUserGroupStatus)
				selfRoute.GET("/self", controller.GetSelf)
				selfRoute.GET("/self/quota-forecast", controller.GetSelfQuotaForecast)
				selfRoute.GET("/models", controller.GetUserModels)
				selfRoute.PUT("/self", middleware.CriticalRateLimit(), controller.UpdateSelf)
				selfRoute.DELETE("/self", controller.DeleteSelf)
				// POST is the canonical state-changing route. GET remains for
				// compatibility with older clients and shares the same user budget.
				selfRoute.POST("/token", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("access-token"), middleware.DisableCache(), controller.GenerateAccessToken)
				selfRoute.GET("/token", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("access-token"), middleware.DisableCache(), controller.GenerateAccessToken)
				selfRoute.GET("/passkey", controller.PasskeyStatus)
				selfRoute.POST("/passkey/register/begin", controller.PasskeyRegisterBegin)
				selfRoute.POST("/passkey/register/finish", controller.PasskeyRegisterFinish)
				selfRoute.POST("/passkey/verify/begin", controller.PasskeyVerifyBegin)
				selfRoute.POST("/passkey/verify/finish", controller.PasskeyVerifyFinish)
				selfRoute.DELETE("/passkey", controller.PasskeyDelete)
				selfRoute.GET("/aff", controller.GetAffCode)
				selfRoute.GET("/topup/info", controller.GetTopUpInfo)
				selfRoute.GET("/topup/self", controller.GetUserTopUps)
				selfRoute.GET("/topup/promotion", controller.GetSelfTopUpPromotion)
				selfRoute.POST("/topup/:trade_no/cancel", middleware.CriticalRateLimit(), controller.CancelBankQRTopUp)
				selfRoute.POST("/topup", middleware.CriticalRateLimit(), controller.TopUp)
				selfRoute.POST("/pay", middleware.CriticalRateLimit(), controller.RequestEpay)
				selfRoute.POST("/amount", controller.RequestAmount)
				selfRoute.POST("/bank-qr/amount", controller.RequestBankQRAmount)
				selfRoute.POST("/sepay/amount", middleware.CriticalRateLimit(), controller.RequestSePayAmount)
				selfRoute.POST("/sepay/pay", middleware.CriticalRateLimit(), controller.RequestSePayPay)
				selfRoute.GET("/sepay/:trade_no", controller.SePayInvoice)
				selfRoute.POST("/sepay/:trade_no/cancel", middleware.CriticalRateLimit(), controller.SePayInvoice)
				selfRoute.POST("/bank-qr/pay", middleware.CriticalRateLimit(), controller.RequestBankQRPay)
				selfRoute.GET("/bank-qr/:trade_no/status", controller.BankQRPaymentStatus)
				selfRoute.GET("/topup/submissions/:id/proof", controller.GetUserTopUpProof)
				selfRoute.POST("/topup/:trade_no/submissions", middleware.UploadRateLimit(), controller.SubmitTopUpProof)
				selfRoute.GET("/topup/:trade_no/submissions", controller.ListUserTopUpSubmissions)
				selfRoute.POST("/stripe/pay", middleware.CriticalRateLimit(), controller.RequestStripePay)
				selfRoute.POST("/stripe/amount", controller.RequestStripeAmount)
				selfRoute.POST("/creem/pay", middleware.CriticalRateLimit(), controller.RequestCreemPay)
				selfRoute.POST("/waffo/amount", controller.RequestWaffoAmount)
				selfRoute.POST("/waffo/pay", middleware.CriticalRateLimit(), controller.RequestWaffoPay)
				selfRoute.POST("/waffo-pancake/amount", controller.RequestWaffoPancakeAmount)
				selfRoute.POST("/waffo-pancake/pay", middleware.CriticalRateLimit(), controller.RequestWaffoPancakePay)
				selfRoute.POST("/aff_transfer", middleware.UserCriticalRateLimit("aff-transfer"), controller.TransferAffQuota)
				selfRoute.PUT("/setting", controller.UpdateUserSetting)

				// 2FA routes
				selfRoute.GET("/2fa/status", controller.Get2FAStatus)
				selfRoute.POST("/2fa/setup", controller.Setup2FA)
				selfRoute.POST("/2fa/enable", controller.Enable2FA)
				selfRoute.POST("/2fa/disable", controller.Disable2FA)
				selfRoute.POST("/2fa/backup_codes", controller.RegenerateBackupCodes)

				// Check-in routes
				selfRoute.GET("/checkin", controller.GetCheckinStatus)
				selfRoute.POST("/checkin", middleware.TurnstileCheck(), controller.DoCheckin)

				selfRoute.GET("/rewards", controller.GetSelfRewards)
				selfRoute.POST("/rewards/claim", middleware.UserCriticalRateLimit("reward-claim"), controller.ClaimSelfReward)
				selfRoute.POST("/rewards/redeem", middleware.UserCriticalRateLimit("reward-redeem"), controller.RedeemSelfReward)

				// Custom OAuth bindings
				selfRoute.GET("/oauth/bindings", controller.GetUserOAuthBindings)
				selfRoute.DELETE("/oauth/bindings/:provider_id", controller.UnbindCustomOAuth)
			}

			adminRoute := userRoute.Group("/")
			adminRoute.Use(middleware.AdminAuth())
			{
				adminRoute.GET("/", controller.GetAllUsers)
				adminRoute.GET("/topup", controller.GetAllTopUps)
				adminRoute.POST("/topup/complete", controller.AdminCompleteTopUp)
				adminRoute.GET("/topup/reviews", controller.ListTopUpReviews)
				adminRoute.GET("/topup/reviews/:id", controller.GetTopUpReview)
				adminRoute.GET("/topup/reviews/:id/proof", controller.GetAdminTopUpProof)
				adminRoute.POST("/topup/reviews/:id/approve", controller.ApproveTopUpReview)
				adminRoute.POST("/topup/reviews/:id/reject", controller.RejectTopUpReview)
				adminRoute.GET("/search", controller.SearchUsers)
				adminRoute.GET("/:id/oauth/bindings", controller.GetUserOAuthBindingsByAdmin)
				adminRoute.DELETE("/:id/oauth/bindings/:provider_id", controller.UnbindCustomOAuthByAdmin)
				adminRoute.DELETE("/:id/bindings/:binding_type", controller.AdminClearUserBinding)
				adminRoute.GET("/:id", controller.GetUser)
				adminRoute.POST("/", controller.CreateUser)
				adminRoute.POST("/manage", controller.ManageUser)
				adminRoute.PUT("/", controller.UpdateUser)
				adminRoute.DELETE("/:id", controller.DeleteUser)
				adminRoute.DELETE("/:id/reset_passkey", controller.AdminResetPasskey)

				// Admin 2FA routes
				adminRoute.GET("/2fa/stats", controller.Admin2FAStats)
				adminRoute.DELETE("/:id/2fa", controller.AdminDisable2FA)
			}
		}

		// Ebox workspaces: the caller's own team, its members, invites, and audit log.
		workspaceRoute := apiRouter.Group("/workspace")
		workspaceRoute.Use(middleware.UserAuth())
		{
			workspaceRoute.GET("", controller.GetSelfWorkspace)
			workspaceRoute.POST("", middleware.CriticalRateLimit(), controller.CreateSelfWorkspace)
			workspaceRoute.PUT("", controller.UpdateSelfWorkspace)
			workspaceRoute.DELETE("", controller.DeleteSelfWorkspace)
			workspaceRoute.GET("/members", controller.ListSelfWorkspaceMembers)
			workspaceRoute.PUT("/members/:user_id", controller.UpdateSelfWorkspaceMember)
			workspaceRoute.DELETE("/members/:user_id", controller.RemoveSelfWorkspaceMember)
			workspaceRoute.GET("/invites", controller.ListSelfWorkspaceInvites)
			workspaceRoute.POST("/invites", controller.CreateSelfWorkspaceInvite)
			workspaceRoute.DELETE("/invites/:id", controller.RevokeSelfWorkspaceInvite)
			workspaceRoute.POST("/invites/preview", middleware.CriticalRateLimit(), controller.PreviewWorkspaceInvite)
			workspaceRoute.POST("/join", middleware.CriticalRateLimit(), controller.JoinWorkspace)
			workspaceRoute.GET("/audit", controller.ListSelfWorkspaceAudit)
			workspaceRoute.PUT("/members/:user_id/limit", controller.SetSelfWorkspaceMemberLimit)
			workspaceRoute.GET("/usage", controller.GetSelfWorkspaceUsage)
			workspaceRoute.GET("/service-accounts", controller.ListSelfWorkspaceServiceAccounts)
			workspaceRoute.POST("/service-accounts", middleware.CriticalRateLimit(), controller.CreateSelfWorkspaceServiceAccount)
			workspaceRoute.DELETE("/service-accounts/:user_id", controller.DeleteSelfWorkspaceServiceAccount)
		}
		workspaceAdminRoute := apiRouter.Group("/workspace-admin")
		workspaceAdminRoute.Use(middleware.AdminAuth())
		{
			registerWorkspaceEnterpriseRoutes(workspaceAdminRoute)
			workspaceAdminRoute.GET("/workspaces/:id/health", controller.GetEboxWorkspaceHealth)
			workspaceAdminRoute.GET("/workspaces", controller.AdminListWorkspaces)
			workspaceAdminRoute.GET("/workspaces/:id", controller.AdminWorkspaceDetail)
			workspaceAdminRoute.PUT("/workspaces/:id/members/:user_id", controller.AdminUpdateWorkspaceMember)
			workspaceAdminRoute.PUT("/workspaces/:id/status", controller.AdminSetWorkspaceStatus)
			workspaceAdminRoute.POST("/workspaces/:id/quota", controller.AdminAddWorkspaceQuota)
		}

		// Subscription billing (plans, purchase, admin management)
		subscriptionRoute := apiRouter.Group("/subscription")
		subscriptionRoute.Use(middleware.UserAuth())
		{
			subscriptionRoute.GET("/plans", controller.GetSubscriptionPlans)
			subscriptionRoute.GET("/self", controller.GetSubscriptionSelf)
			subscriptionRoute.PUT("/self/overage", controller.UpdateSubscriptionOverage)
			subscriptionRoute.POST("/self/renewal", middleware.CriticalRateLimit(), controller.SubscriptionUpdateRenewal)
			subscriptionRoute.POST("/balance/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestBalancePay)
			subscriptionRoute.POST("/bank-qr/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestBankQRPay)
			subscriptionRoute.POST("/sepay/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestSePayPay)
			subscriptionRoute.POST("/epay/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestEpay)
			subscriptionRoute.POST("/stripe/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestStripePay)
			subscriptionRoute.POST("/creem/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestCreemPay)
			subscriptionRoute.POST("/waffo-pancake/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestWaffoPancakePay)
		}
		subscriptionAdminRoute := apiRouter.Group("/subscription/admin")
		subscriptionAdminRoute.Use(middleware.AdminAuth())
		{
			subscriptionAdminRoute.GET("/plans", controller.AdminListSubscriptionPlans)
			subscriptionAdminRoute.POST("/plans", controller.AdminCreateSubscriptionPlan)
			subscriptionAdminRoute.PUT("/plans/:id", controller.AdminUpdateSubscriptionPlan)
			subscriptionAdminRoute.PATCH("/plans/:id", controller.AdminUpdateSubscriptionPlanStatus)
			subscriptionAdminRoute.POST("/bind", controller.AdminBindSubscription)
			subscriptionAdminRoute.POST("/plans/:id/subscriptions/reset", controller.AdminResetPlanSubscriptions)

			// User subscription management (admin)
			subscriptionAdminRoute.GET("/users/:id/subscriptions", controller.AdminListUserSubscriptions)
			subscriptionAdminRoute.POST("/users/:id/subscriptions", controller.AdminCreateUserSubscription)
			subscriptionAdminRoute.POST("/users/:id/subscriptions/reset", controller.AdminResetUserSubscriptionsByPlan)
			subscriptionAdminRoute.POST("/user_subscriptions/:id/invalidate", controller.AdminInvalidateUserSubscription)
			subscriptionAdminRoute.DELETE("/user_subscriptions/:id", controller.AdminDeleteUserSubscription)
		}

		// Subscription payment callbacks (no auth)
		apiRouter.POST("/subscription/epay/notify", anonymousRequestBodyLimit, controller.SubscriptionEpayNotify)
		apiRouter.GET("/subscription/epay/notify", controller.SubscriptionEpayNotify)
		apiRouter.GET("/subscription/epay/return", controller.SubscriptionEpayReturn)
		apiRouter.POST("/subscription/epay/return", anonymousRequestBodyLimit, controller.SubscriptionEpayReturn)
		optionRoute := apiRouter.Group("/option")
		optionRoute.Use(middleware.RootAuth())
		{
			optionRoute.GET("/", controller.GetOptions)
			optionRoute.PUT("/", controller.UpdateOption)
			optionRoute.POST("/notices", controller.PublishNotice)
			optionRoute.DELETE("/notices/:id", controller.DeleteNotice)
			optionRoute.POST("/exchange-rate/sync", controller.SyncExchangeRate)
			optionRoute.PUT("/bank-qr", controller.UpdateBankQRSetting)
			optionRoute.POST("/payment_compliance", controller.ConfirmPaymentCompliance)
			optionRoute.GET("/channel_affinity_cache", controller.GetChannelAffinityCacheStats)
			optionRoute.DELETE("/channel_affinity_cache", controller.ClearChannelAffinityCache)
			optionRoute.POST("/waffo-pancake/catalog", controller.ListWaffoPancakeCatalog)
			optionRoute.POST("/waffo-pancake/pair", controller.CreateWaffoPancakePair)
			optionRoute.POST("/waffo-pancake/save", controller.SaveWaffoPancake)
			optionRoute.POST("/waffo-pancake/subscription-product", controller.CreateWaffoPancakeSubscriptionProduct)
			optionRoute.GET("/waffo-pancake/subscription-product-options", controller.ListWaffoPancakeSubscriptionProductOptions)
		}

		// Cloudflare edge protection management (root only)
		cloudflareRoute := apiRouter.Group("/cloudflare")
		cloudflareRoute.Use(middleware.RootAuth())
		{
			cloudflareRoute.GET("/status", controller.GetCloudflareStatus)
			cloudflareRoute.POST("/verify", controller.TestCloudflareCredentials)
			cloudflareRoute.PUT("/dns-proxy", controller.UpdateCloudflareDNSProxy)
			cloudflareRoute.PUT("/zone-setting", controller.UpdateCloudflareZoneSetting)
			cloudflareRoute.PUT("/bot", controller.UpdateCloudflareBotFightMode)
			cloudflareRoute.PUT("/protection", controller.ApplyCloudflareProtection)
		}

		// Custom OAuth provider management (root only)
		customOAuthRoute := apiRouter.Group("/custom-oauth-provider")
		customOAuthRoute.Use(middleware.RootAuth())
		{
			customOAuthRoute.POST("/discovery", controller.FetchCustomOAuthDiscovery)
			customOAuthRoute.GET("/", controller.GetCustomOAuthProviders)
			customOAuthRoute.GET("/:id", controller.GetCustomOAuthProvider)
			customOAuthRoute.POST("/", controller.CreateCustomOAuthProvider)
			customOAuthRoute.PUT("/:id", controller.UpdateCustomOAuthProvider)
			customOAuthRoute.DELETE("/:id", controller.DeleteCustomOAuthProvider)
		}
		performanceRoute := apiRouter.Group("/performance")
		performanceRoute.Use(middleware.RootAuth())
		{
			performanceRoute.GET("/stats", controller.GetPerformanceStats)
			performanceRoute.DELETE("/disk_cache", controller.ClearDiskCache)
			performanceRoute.POST("/reset_stats", controller.ResetPerformanceStats)
			performanceRoute.POST("/gc", controller.ForceGC)
			performanceRoute.GET("/logs", controller.GetLogFiles)
			performanceRoute.DELETE("/logs", controller.CleanupLogFiles)
		}
		registerChannelRoutes(apiRouter)
		registerRouteGroupRoutes(apiRouter)
		registerAuthzRoutes(apiRouter)
		tokenRoute := apiRouter.Group("/token")
		tokenRoute.Use(middleware.UserAuth())
		{
			tokenRoute.GET("/", controller.GetAllTokens)
			tokenRoute.GET("/search", middleware.SearchRateLimit(), controller.SearchTokens)
			tokenRoute.GET("/:id", controller.GetToken)
			tokenRoute.POST("/:id/key", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.GetTokenKey)
			tokenRoute.POST("/", controller.AddToken)
			tokenRoute.PUT("/", controller.UpdateToken)
			tokenRoute.DELETE("/:id", controller.DeleteToken)
			tokenRoute.POST("/batch", controller.DeleteTokenBatch)
			tokenRoute.POST("/batch/keys", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.GetTokenKeysBatch)
		}

		usageRoute := apiRouter.Group("/usage")
		usageRoute.Use(middleware.CORS(), middleware.CriticalRateLimit())
		{
			usageRoute.GET("/account", middleware.TokenAuthReadOnly(), controller.GetAccountUsage)
			tokenUsageRoute := usageRoute.Group("/token")
			tokenUsageRoute.Use(middleware.TokenAuthReadOnly())
			{
				tokenUsageRoute.GET("/", controller.GetTokenUsage)
			}
		}

		redemptionRoute := apiRouter.Group("/redemption")
		redemptionRoute.Use(middleware.AdminAuth())
		{
			redemptionRoute.GET("/", controller.GetAllRedemptions)
			redemptionRoute.GET("/search", controller.SearchRedemptions)
			redemptionRoute.GET("/:id", controller.GetRedemption)
			redemptionRoute.POST("/", controller.AddRedemption)
			redemptionRoute.PUT("/", controller.UpdateRedemption)
			redemptionRoute.DELETE("/invalid", controller.DeleteInvalidRedemption)
			redemptionRoute.DELETE("/:id", controller.DeleteRedemption)
		}

		rewardAdminRoute := apiRouter.Group("/reward")
		rewardAdminRoute.Use(middleware.AdminAuth())
		{
			rewardAdminRoute.GET("/campaign/", controller.GetRewardCampaigns)
			rewardAdminRoute.GET("/campaign/:id", controller.GetRewardCampaign)
			rewardAdminRoute.POST("/campaign/", controller.AddRewardCampaign)
			rewardAdminRoute.PUT("/campaign/:id", controller.UpdateRewardCampaign)
			rewardAdminRoute.GET("/claim/", controller.GetRewardClaims)
			rewardAdminRoute.GET("/ledger/", controller.GetRewardLedgers)
			rewardAdminRoute.POST("/adjust", controller.AdjustRewardQuota)
		}
		logRoute := apiRouter.Group("/log")
		logRoute.GET("/", middleware.AdminAuth(), controller.GetAllLogs)
		// Legacy synchronous direct-delete route used only by the classic frontend.
		logRoute.GET("/stat", middleware.AdminAuth(), controller.GetLogsStat)
		logRoute.GET("/self/stat", middleware.UserAuth(), controller.GetLogsSelfStat)
		logRoute.GET("/channel_affinity_usage_cache", middleware.AdminAuth(), controller.GetChannelAffinityUsageCacheStats)
		logRoute.GET("/search", middleware.AdminAuth(), controller.SearchAllLogs)
		logRoute.GET("/self", middleware.UserAuth(), controller.GetUserLogs)
		logRoute.GET("/self/search", middleware.UserAuth(), middleware.SearchRateLimit(), controller.SearchUserLogs)

		systemTaskRoute := apiRouter.Group("/system-task")
		systemTaskRoute.Use(middleware.RootAuth())
		{
			systemTaskRoute.POST("/log-cleanup", controller.CreateLogCleanupSystemTask)
			systemTaskRoute.GET("/list", controller.ListSystemTasks)
			systemTaskRoute.GET("/current", controller.GetCurrentSystemTask)
			systemTaskRoute.GET("/:task_id", controller.GetSystemTask)
		}
		systemInfoRoute := apiRouter.Group("/system-info")
		systemInfoRoute.Use(middleware.RootAuth())
		{
			systemInfoRoute.GET("/instances", controller.ListSystemInstances)
			systemInfoRoute.DELETE("/stale-instances", controller.DeleteStaleSystemInstances)
			systemInfoRoute.DELETE("/instances/:node_name", controller.DeleteStaleSystemInstance)
		}

		// User operations console: growth analytics, directory, segments, campaigns.
		apiRouter.POST("/acquisition/track", anonymousRequestBodyLimit, controller.TrackAcquisition)
		userOpsRoute := apiRouter.Group("/admin/users")
		userOpsRoute.Use(middleware.AdminAuth())
		{
			analyticsRoute := userOpsRoute.Group("/stats")
			analyticsRoute.Use(middleware.RequirePermission(authz.UserOperationsAnalytics))
			{
				analyticsRoute.GET("/overview", controller.GetUserGrowthOverview)
				analyticsRoute.GET("/funnel", controller.GetUserFunnelAnalytics)
				analyticsRoute.GET("/retention", controller.GetUserRetentionAnalytics)
				analyticsRoute.GET("/revenue", controller.GetUserRevenueAnalytics)
				analyticsRoute.GET("/acquisition", controller.GetUserAcquisitionAnalytics)
			}
			userOpsRoute.POST("/query", controller.QueryAdminUsers)
			userOpsRoute.GET("/tags", controller.ListUserTags)
			userOpsRoute.GET("/:id/profile", controller.GetAdminUserProfile)
			userOpsRoute.GET("/:id/tokens", controller.GetAdminUserTokens)
			userOpsRoute.POST("/:id/tokens/:tokenId/status", controller.UpdateAdminUserTokenStatus)
			userOpsRoute.DELETE("/:id/tokens/:tokenId", controller.DeleteAdminUserToken)
			userOpsRoute.GET("/:id/held-quota", controller.GetAdminUserHeldQuota)
			userOpsRoute.GET("/:id/requests/summary", controller.GetAdminUserRequestSummary)
			userOpsRoute.POST("/bulk", middleware.RequirePermission(authz.UserOperationsBulk), controller.BulkUserAction)
			userOpsRoute.POST("/export", middleware.RequirePermission(authz.UserOperationsExport), controller.ExportAdminUsers)
		}
		segmentRoute := apiRouter.Group("/admin/segments")
		segmentRoute.Use(middleware.AdminAuth())
		{
			segmentRoute.GET("", controller.ListUserSegments)
			segmentRoute.POST("", controller.CreateUserSegment)
			segmentRoute.POST("/preview", controller.PreviewUserSegment)
			segmentRoute.PUT("/:id", controller.UpdateUserSegment)
			segmentRoute.DELETE("/:id", controller.DeleteUserSegment)
			segmentRoute.GET("/campaigns", controller.ListUserCampaigns)
			segmentRoute.POST("/campaigns/audience", controller.PreviewCampaignAudience)
			segmentRoute.GET("/campaigns/:id/recipients", controller.ListUserCampaignRecipients)
			campaignWriteRoute := segmentRoute.Group("/campaigns")
			campaignWriteRoute.Use(middleware.RequirePermission(authz.UserOperationsCampaign))
			{
				campaignWriteRoute.POST("", controller.SendUserCampaign)
				campaignWriteRoute.POST("/:id/cancel", controller.CancelUserCampaign)
				campaignWriteRoute.POST("/:id/resume", controller.ResumeUserCampaign)
			}
		}
		// Branded email templates, previews, and the suppression list behind campaigns.
		emailAdminRoute := apiRouter.Group("/admin/email")
		emailAdminRoute.Use(middleware.AdminAuth())
		{
			emailAdminRoute.GET("/templates", controller.ListEmailTemplates)
			emailAdminRoute.GET("/templates/presets", controller.ListEmailTemplatePresets)
			emailAdminRoute.POST("/preview", controller.PreviewEmail)
			emailAdminRoute.GET("/suppressions", controller.ListEmailSuppressions)
			emailWriteRoute := emailAdminRoute.Group("")
			emailWriteRoute.Use(middleware.RequirePermission(authz.UserOperationsCampaign))
			{
				emailWriteRoute.POST("/templates", controller.CreateEmailTemplate)
				emailWriteRoute.PUT("/templates/:id", controller.UpdateEmailTemplate)
				emailWriteRoute.DELETE("/templates/:id", controller.DeleteEmailTemplate)
				emailWriteRoute.POST("/test", middleware.CriticalRateLimit(), controller.SendTestEmail)
				emailWriteRoute.POST("/suppressions", controller.AddEmailSuppression)
				emailWriteRoute.DELETE("/suppressions", controller.RemoveEmailSuppression)
			}
		}
		// Signed-link unsubscribe for campaign recipients; no sign-in required.
		apiRouter.GET("/email/unsubscribe", controller.GetUnsubscribeStatus)
		apiRouter.POST("/email/unsubscribe", anonymousRequestBodyLimit, controller.Unsubscribe)
		apiRouter.POST("/email/resubscribe", anonymousRequestBodyLimit, controller.Resubscribe)

		monitorRoute := apiRouter.Group("/monitor")
		monitorRoute.Use(middleware.AdminAuth())
		{
			monitorRoute.GET("/overview", controller.GetMonitorOverview)
			monitorRoute.GET("/models/*model", controller.GetMonitorModel)
			monitorRoute.GET("/channels/summary", controller.GetMonitorChannelSummaries)
			monitorRoute.GET("/channels/:id", controller.GetMonitorChannel)
			monitorRoute.GET("/attempts", controller.GetMonitorAttempts)
			monitorRoute.GET("/errors", controller.GetMonitorErrors)
			monitorRoute.GET("/stream", controller.GetMonitorStream)
			monitorRoute.GET("/sla_report", controller.GetMonitorSLAReport)
			monitorRoute.GET("/slo", controller.GetMonitorSLO)
			monitorRoute.PUT("/slo", middleware.RootAuth(), controller.UpdateMonitorSLO)
		}

		dataRoute := apiRouter.Group("/data")
		dataRoute.GET("/", middleware.AdminAuth(), controller.GetAllQuotaDates)
		dataRoute.GET("/users", middleware.AdminAuth(), controller.GetQuotaDatesByUser)
		dataRoute.GET("/self", middleware.UserAuth(), controller.GetUserQuotaDates)
		dataRoute.GET("/flow", middleware.AdminAuth(), controller.GetAllFlowQuotaDates)
		dataRoute.GET("/flow/self", middleware.UserAuth(), controller.GetUserFlowQuotaDates)

		logRoute.Use(middleware.CORS(), middleware.CriticalRateLimit())
		{
			logRoute.GET("/token", middleware.TokenAuthReadOnly(), controller.GetLogByKey)
		}
		groupRoute := apiRouter.Group("/group")
		groupRoute.Use(middleware.AdminAuth())
		{
			groupRoute.GET("/", controller.GetGroups)
		}

		prefillGroupRoute := apiRouter.Group("/prefill_group")
		prefillGroupRoute.Use(middleware.AdminAuth())
		{
			prefillGroupRoute.GET("/", controller.GetPrefillGroups)
			prefillGroupRoute.POST("/", controller.CreatePrefillGroup)
			prefillGroupRoute.PUT("/", controller.UpdatePrefillGroup)
			prefillGroupRoute.DELETE("/:id", controller.DeletePrefillGroup)
		}

		taskRoute := apiRouter.Group("/task")
		{
			taskRoute.GET("/self", middleware.UserAuth(), controller.GetUserTask)
			taskRoute.GET("/self/billing", middleware.UserAuth(), controller.GetUserTaskBilling)
			taskRoute.GET("/self/held", middleware.UserAuth(), controller.GetUserHeldTaskQuota)
			taskRoute.GET("/", middleware.AdminAuth(), controller.GetAllTask)
		}

		// Storage-free downloads support the same session/API credentials as video.
		apiRouter.GET("/playground/media-proxy", middleware.TokenOrUserAuth(), middleware.CriticalRateLimit(), controller.GetPlaygroundMediaProxy)

		// Playground media streams: session cookie only (no New-Api-User header).
		// Browser <img>/<video>/<audio> cannot set custom headers, so UserAuth
		// would 401 every same-origin content URL even when the user is logged in.
		playgroundMediaRoute := apiRouter.Group("/playground")
		playgroundMediaRoute.Use(middleware.UserSessionAuth())
		{
			playgroundMediaRoute.GET("/assets/:id/content", controller.GetPlaygroundAssetContent)
			playgroundMediaRoute.GET("/assets/:id/parse/pages/:page", controller.GetPlaygroundAssetParsePage)
		}

		// Playground data APIs (assets, estimate, conversations, personas, etc.)
		playgroundDataRoute := apiRouter.Group("/playground")
		playgroundDataRoute.Use(middleware.UserAuth())
		{
			playgroundDataRoute.POST("/estimate", controller.PlaygroundEstimate)
			playgroundDataRoute.POST("/chat/multi", controller.PlaygroundMultiChat)

			playgroundDataRoute.GET("/assets", controller.ListPlaygroundAssets)
			playgroundDataRoute.POST("/assets", middleware.UploadRateLimit(), controller.UploadPlaygroundAsset)
			playgroundDataRoute.POST("/assets/upload-intent", controller.CreatePlaygroundUploadIntent)
			playgroundDataRoute.POST("/assets/:id/reference", controller.CreatePlaygroundReferenceURL)
			playgroundDataRoute.POST("/assets/:id/finalize", middleware.UploadRateLimit(), controller.FinalizePlaygroundUpload)
			playgroundDataRoute.POST("/assets/import", middleware.UploadRateLimit(), controller.ImportPlaygroundAsset)
			playgroundDataRoute.POST("/assets/:id/publish", controller.PublishPlaygroundAsset)
			playgroundDataRoute.POST("/assets/:id/unpublish", controller.UnpublishPlaygroundAsset)
			playgroundDataRoute.PATCH("/assets/:id", controller.UpdatePlaygroundAsset)
			playgroundDataRoute.DELETE("/assets/:id", controller.DeletePlaygroundAsset)
			playgroundDataRoute.POST("/assets/:id/parse", controller.StartPlaygroundAssetParse)
			playgroundDataRoute.GET("/assets/:id/parse", controller.GetPlaygroundAssetParse)
			playgroundDataRoute.POST("/assets/backfill-r2", middleware.AdminAuth(), controller.BackfillPlaygroundAssetsToR2)

			playgroundDataRoute.POST("/upload-sessions", controller.CreatePlaygroundUploadSession)
			playgroundDataRoute.GET("/upload-sessions/:token", controller.GetPlaygroundUploadSession)

			playgroundDataRoute.GET("/projects", controller.ListPlaygroundProjects)
			playgroundDataRoute.POST("/projects", controller.CreatePlaygroundProject)
			playgroundDataRoute.GET("/projects/:id", controller.GetPlaygroundProject)
			playgroundDataRoute.PATCH("/projects/:id", controller.UpdatePlaygroundProject)
			playgroundDataRoute.PUT("/projects/:id", controller.UpdatePlaygroundProject)
			playgroundDataRoute.DELETE("/projects/:id", controller.DeletePlaygroundProject)

			playgroundDataRoute.GET("/canvas/projects", controller.ListPlaygroundCanvasProjects)
			playgroundDataRoute.POST("/canvas/projects", controller.CreatePlaygroundCanvasProject)
			playgroundDataRoute.GET("/canvas/projects/:id", controller.GetPlaygroundCanvasProject)
			playgroundDataRoute.PUT("/canvas/projects/:id", controller.UpdatePlaygroundCanvasProject)
			playgroundDataRoute.PATCH("/canvas/projects/:id", controller.UpdatePlaygroundCanvasProject)
			playgroundDataRoute.DELETE("/canvas/projects/:id", controller.DeletePlaygroundCanvasProject)
			playgroundDataRoute.GET("/canvas/projects/:id/versions", controller.ListPlaygroundCanvasVersions)
			playgroundDataRoute.GET("/canvas/projects/:id/versions/:versionId", controller.GetPlaygroundCanvasVersion)
			playgroundDataRoute.POST("/canvas/projects/:id/share", controller.CreatePlaygroundCanvasShare)
			playgroundDataRoute.POST("/canvas/projects/:id/share/rotate", controller.RotatePlaygroundCanvasShare)
			playgroundDataRoute.GET("/canvas/projects/:id/share", controller.GetPlaygroundCanvasShareStatus)
			playgroundDataRoute.DELETE("/canvas/projects/:id/share", controller.RevokePlaygroundCanvasShare)

			playgroundDataRoute.GET("/tasks", controller.ListPlaygroundTasks)
			playgroundDataRoute.GET("/runs", controller.ListPlaygroundRuns)
			playgroundDataRoute.POST("/runs", controller.CreatePlaygroundRun)
			playgroundDataRoute.PATCH("/runs/:id", controller.UpdatePlaygroundRun)
			playgroundDataRoute.DELETE("/runs/:id", controller.DeletePlaygroundRun)
			playgroundDataRoute.POST("/runs/batch-delete", controller.BatchDeletePlaygroundRuns)

			playgroundDataRoute.GET("/voices", controller.ListPlaygroundVoices)
			playgroundDataRoute.POST("/voices", middleware.UploadRateLimit(), controller.CreatePlaygroundVoice)
			playgroundDataRoute.DELETE("/voices/:id", controller.DeletePlaygroundVoice)

			playgroundDataRoute.GET("/skill", controller.GetPlaygroundSkill)
		}
		playgroundPublic := apiRouter.Group("/playground")
		{
			// upload-session file accepts session token (no user auth cookie on phone)
			playgroundPublic.POST("/upload-sessions/:token/file", middleware.UploadRateLimit(), controller.UploadPlaygroundUploadSessionFile)
			playgroundPublic.GET("/media-fetch/:token", controller.GetPlaygroundMediaFetch)
			playgroundPublic.POST("/task/volcengine/callback", controller.VolcengineTaskCallback)
			// skill download also available without auth for docs convenience
			playgroundPublic.GET("/skill.md", controller.GetPlaygroundSkill)
		}

		vendorRoute := apiRouter.Group("/vendors")
		vendorRoute.Use(middleware.AdminAuth())
		{
			vendorRoute.GET("/", controller.GetAllVendors)
			vendorRoute.GET("/search", controller.SearchVendors)
			vendorRoute.GET("/:id", controller.GetVendorMeta)
			vendorRoute.POST("/", controller.CreateVendorMeta)
			vendorRoute.PUT("/", controller.UpdateVendorMeta)
			vendorRoute.DELETE("/:id", controller.DeleteVendorMeta)
		}

		modelsRoute := apiRouter.Group("/models")
		modelsRoute.Use(middleware.AdminAuth())
		{
			modelsRoute.GET("/sync_upstream/preview", controller.SyncUpstreamPreview)
			modelsRoute.POST("/sync_upstream", controller.SyncUpstreamModels)
			modelsRoute.GET("/missing", controller.GetMissingModels)
			modelsRoute.GET("/", controller.GetAllModelsMeta)
			modelsRoute.GET("/search", controller.SearchModelsMeta)
			modelsRoute.GET("/:id", controller.GetModelMeta)
			modelsRoute.GET("/:id/official-pricing", controller.GetModelOfficialPricing)
			modelsRoute.PUT("/:id/pricing", middleware.RootAuth(), controller.UpdateModelPricing)
			modelsRoute.POST("/", controller.CreateModelMeta)
			modelsRoute.PUT("/", controller.UpdateModelMeta)
			modelsRoute.DELETE("/:id", controller.DeleteModelMeta)
		}

		// Deployments (model deployment management)
		deploymentsRoute := apiRouter.Group("/deployments")
		deploymentsRoute.Use(middleware.AdminAuth())
		{
			deploymentsRoute.GET("/settings", controller.GetModelDeploymentSettings)
			deploymentsRoute.POST("/settings/test-connection", controller.TestIoNetConnection)
			deploymentsRoute.GET("/", controller.GetAllDeployments)
			deploymentsRoute.GET("/search", controller.SearchDeployments)
			deploymentsRoute.POST("/test-connection", controller.TestIoNetConnection)
			deploymentsRoute.GET("/hardware-types", controller.GetHardwareTypes)
			deploymentsRoute.GET("/locations", controller.GetLocations)
			deploymentsRoute.GET("/available-replicas", controller.GetAvailableReplicas)
			deploymentsRoute.POST("/price-estimation", controller.GetPriceEstimation)
			deploymentsRoute.GET("/check-name", controller.CheckClusterNameAvailability)
			deploymentsRoute.POST("/", controller.CreateDeployment)

			deploymentsRoute.GET("/:id", controller.GetDeployment)
			deploymentsRoute.GET("/:id/logs", controller.GetDeploymentLogs)
			deploymentsRoute.GET("/:id/containers", controller.ListDeploymentContainers)
			deploymentsRoute.GET("/:id/containers/:container_id", controller.GetContainerDetails)
			deploymentsRoute.PUT("/:id", controller.UpdateDeployment)
			deploymentsRoute.PUT("/:id/name", controller.UpdateDeploymentName)
			deploymentsRoute.POST("/:id/extend", controller.ExtendDeployment)
			deploymentsRoute.DELETE("/:id", controller.DeleteDeployment)
		}
	}
}
