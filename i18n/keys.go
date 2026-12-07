package i18n

// Message keys for i18n translations
// Use these constants instead of hardcoded strings

// Common error messages
const (
	MsgInvalidParams   = "common.invalid_params"
	MsgDatabaseError   = "common.database_error"
	MsgGenerateFailed  = "common.generate_failed"
	MsgNotFound        = "common.not_found"
	MsgOperationFailed = "common.operation_failed"
	MsgUpdateSuccess   = "common.update_success"
	MsgUpdateFailed    = "common.update_failed"
	MsgBatchTooMany    = "common.batch_too_many"
)

// Auth middleware messages
const (
	MsgAuthNotLoggedIn           = "auth.not_logged_in"
	MsgAuthAccessTokenInvalid    = "auth.access_token_invalid"
	MsgAuthUserInfoInvalid       = "auth.user_info_invalid"
	MsgAuthUserIdNotProvided     = "auth.user_id_not_provided"
	MsgAuthUserIdFormatError     = "auth.user_id_format_error"
	MsgAuthUserIdMismatch        = "auth.user_id_mismatch"
	MsgAuthUserBanned            = "auth.user_banned"
	MsgAuthInsufficientPrivilege = "auth.insufficient_privilege"
)

// Token related messages
const (
	MsgTokenNameTooLong          = "token.name_too_long"
	MsgTokenQuotaNegative        = "token.quota_negative"
	MsgTokenQuotaExceedMax       = "token.quota_exceed_max"
	MsgTokenGenerateFailed       = "token.generate_failed"
	MsgTokenGetInfoFailed        = "token.get_info_failed"
	MsgTokenExpiredCannotEnable  = "token.expired_cannot_enable"
	MsgTokenExhaustedCannotEable = "token.exhausted_cannot_enable"
	MsgTokenInvalid              = "token.invalid"
	MsgTokenNotProvided          = "token.not_provided"
	MsgTokenExpired              = "token.expired"
	MsgTokenExhausted            = "token.exhausted"
	MsgTokenStatusUnavailable    = "token.status_unavailable"
)

// Redemption related messages
const (
	MsgRedemptionNameLength        = "redemption.name_length"
	MsgRedemptionCountPositive     = "redemption.count_positive"
	MsgRedemptionCountMax          = "redemption.count_max"
	MsgRedemptionCreateFailed      = "redemption.create_failed"
	MsgRedemptionExpireTimeInvalid = "redemption.expire_time_invalid"
)

// User related messages
const (
	MsgUserPasswordLoginDisabled     = "user.password_login_disabled"
	MsgUserRegisterDisabled          = "user.register_disabled"
	MsgUserPasswordRegisterDisabled  = "user.password_register_disabled"
	MsgUserUsernameOrPasswordError   = "user.username_or_password_error"
	MsgUserExists                    = "user.exists"
	MsgUserNotExists                 = "user.not_exists"
	MsgUserSessionSaveFailed         = "user.session_save_failed"
	MsgUserRequire2FA                = "user.require_2fa"
	MsgUserEmailVerificationRequired = "user.email_verification_required"
	MsgUserVerificationCodeError     = "user.verification_code_error"
	MsgUserEmailAlreadyTaken         = "user.email_already_taken"
	MsgUserPasswordUnset             = "user.password_unset"
	MsgUserPasswordResetLinkInvalid  = "user.password_reset_link_invalid"
	MsgUserInputInvalid              = "user.input_invalid"
	MsgUserNoPermissionSameLevel     = "user.no_permission_same_level"
	MsgUserNoPermissionHigherLevel   = "user.no_permission_higher_level"
	MsgUserCannotCreateHigherLevel   = "user.cannot_create_higher_level"
	MsgUserCannotDeleteRootUser      = "user.cannot_delete_root_user"
	MsgUserCannotDisableRootUser     = "user.cannot_disable_root_user"
	MsgUserCannotDemoteRootUser      = "user.cannot_demote_root_user"
	MsgUserAlreadyAdmin              = "user.already_admin"
	MsgUserAlreadyCommon             = "user.already_common"
	MsgUserAdminCannotPromote        = "user.admin_cannot_promote"
	MsgUserOriginalPasswordError     = "user.original_password_error"
	MsgUserTransferSuccess           = "user.transfer_success"
	MsgUserTransferFailed            = "user.transfer_failed"
	MsgUserTopUpProcessing           = "user.topup_processing"
	MsgUserRegisterFailed            = "user.register_failed"
	MsgUserDefaultTokenFailed        = "user.default_token_failed"
)

// Quota related messages
const (
	MsgQuotaNegative        = "quota.negative"
	MsgQuotaExceedMax       = "quota.exceed_max"
	MsgQuotaThresholdGtZero = "quota.threshold_gt_zero"
)

// Subscription related messages
const (
	MsgSubscriptionPurchaseMax = "subscription.purchase_max"
)

// Payment related messages
const (
	MsgPaymentComplianceRequired   = "payment.compliance_required"
	MsgPaymentBankQRTopUpDisabled  = "payment.bank_qr_topup_disabled"
	MsgPaymentBankQRDisabled       = "payment.bank_qr_disabled"
	MsgPaymentInvalidAmount        = "payment.invalid_amount"
	MsgPaymentTopUpAmountRange     = "payment.topup_amount_range"
	MsgPaymentTopUpNotCreditable   = "payment.topup_not_creditable"
	MsgPaymentBankQRRateInvalid    = "payment.bank_qr_rate_invalid"
	MsgPaymentBankQRAmountLimit    = "payment.bank_qr_amount_limit"
	MsgPaymentTransferRefFailed    = "payment.transfer_reference_failed"
	MsgPaymentPlanInvalid          = "payment.plan_invalid"
	MsgPaymentPlanDisabled         = "payment.plan_disabled"
	MsgPaymentBankQRUSDPlanOnly    = "payment.bank_qr_usd_plan_only"
	MsgPaymentUSDExchangeInvalid   = "payment.usd_exchange_invalid"
	MsgPaymentBankQRSettingInvalid = "payment.bank_qr_setting_invalid"
)

// Topup related messages
const (
	MsgTopupOrderNotExists              = "topup.order_not_exists"
	MsgTopupSubmissionMetadataLong      = "topup.submission_metadata_too_long"
	MsgTopupProofTooLarge               = "topup.proof_too_large"
	MsgTopupProofTypeInvalid            = "topup.proof_type_invalid"
	MsgTopupProofRequired               = "topup.proof_required"
	MsgTopupSubmissionInvalid           = "topup.submission_invalid"
	MsgTopupSubmissionAttemptLimit      = "topup.submission_attempt_limit"
	MsgTopupProofStorageLimit           = "topup.proof_storage_limit"
	MsgTopupSubmissionActive            = "topup.submission_active"
	MsgTopupBankTransactionDuplicate    = "topup.bank_transaction_duplicate"
	MsgTopupPendingOrderLimit           = "topup.pending_order_limit"
	MsgTopupOrderOwnerInvalid           = "topup.order_owner_invalid"
	MsgTopupOrderNotPending             = "topup.order_not_pending"
	MsgTopupSubmissionNotFound          = "topup.submission_not_found"
	MsgTopupSubmissionNotSubmitted      = "topup.submission_not_submitted"
	MsgTopupReviewIdInvalid             = "topup.review_id_invalid"
	MsgTopupReviewReasonRequired        = "topup.review_reason_required"
	MsgTopupReviewReasonTooLong         = "topup.review_reason_too_long"
	MsgTopupCreditExceedsMaximum        = "topup.credit_exceeds_maximum"
	MsgTopupSubscriptionSnapshotInvalid = "topup.subscription_snapshot_invalid"
	MsgTopupBankQRProofReviewRequired   = "topup.bank_qr_proof_review_required"
)

// Reward related messages
const (
	MsgRewardDisabled             = "reward.disabled"
	MsgRewardCampaignNotFound     = "reward.campaign_not_found"
	MsgRewardCampaignDisabled     = "reward.campaign_disabled"
	MsgRewardCampaignNotStarted   = "reward.campaign_not_started"
	MsgRewardCampaignEnded        = "reward.campaign_ended"
	MsgRewardSoldOut              = "reward.sold_out"
	MsgRewardAlreadyClaimed       = "reward.already_claimed"
	MsgRewardNewUsersOnly         = "reward.new_users_only"
	MsgRewardVerificationRequired = "reward.verification_required"
	MsgRewardInvalidQuota         = "reward.invalid_quota"
	MsgRewardInsufficient         = "reward.insufficient"
	MsgRewardBelowMinimum         = "reward.below_minimum"
	MsgRewardQuotaOverflow        = "reward.quota_overflow"
	MsgRewardInvalidSlug          = "reward.invalid_slug"
	MsgRewardSlugTaken            = "reward.slug_taken"
	MsgRewardInvalidName          = "reward.invalid_name"
	MsgRewardClaimSuccess         = "reward.claim_success"
	MsgRewardRedeemSuccess        = "reward.redeem_success"
)

// Rate limit related messages
const (
	MsgRateLimitReached = "rate_limit.reached"
)

// Setting related messages
const (
	MsgSettingInvalidType      = "setting.invalid_type"
	MsgSettingWebhookEmpty     = "setting.webhook_empty"
	MsgSettingWebhookInvalid   = "setting.webhook_invalid"
	MsgSettingEmailInvalid     = "setting.email_invalid"
	MsgSettingBarkUrlEmpty     = "setting.bark_url_empty"
	MsgSettingBarkUrlInvalid   = "setting.bark_url_invalid"
	MsgSettingGotifyUrlEmpty   = "setting.gotify_url_empty"
	MsgSettingGotifyTokenEmpty = "setting.gotify_token_empty"
	MsgSettingGotifyUrlInvalid = "setting.gotify_url_invalid"
	MsgSettingUrlMustHttp      = "setting.url_must_http"
	MsgSettingSaved            = "setting.saved"
)

// Administrator option validation messages
const (
	MsgOptionInvalidParams                = "option.invalid_params"
	MsgOptionGitHubOAuthConfigRequired    = "option.github_oauth_config_required"
	MsgOptionDiscordOAuthConfigRequired   = "option.discord_oauth_config_required"
	MsgOptionGoogleOAuthConfigRequired    = "option.google_oauth_config_required"
	MsgOptionFacebookOAuthConfigRequired  = "option.facebook_oauth_config_required"
	MsgOptionZaloOAuthConfigRequired      = "option.zalo_oauth_config_required"
	MsgOptionOIDCConfigRequired           = "option.oidc_config_required"
	MsgOptionLinuxDOOAuthConfigRequired   = "option.linuxdo_oauth_config_required"
	MsgOptionEmailDomainRequired          = "option.email_domain_required"
	MsgOptionWeChatConfigRequired         = "option.wechat_config_required"
	MsgOptionTurnstileConfigRequired      = "option.turnstile_config_required"
	MsgOptionTelegramConfigRequired       = "option.telegram_config_required"
	MsgOptionInvalidFaviconURL            = "option.invalid_favicon_url"
	MsgOptionInvalidBrandPrimaryColor     = "option.invalid_brand_primary_color"
	MsgOptionInvalidBrandPrimaryColorDark = "option.invalid_brand_primary_color_dark"
	MsgOptionInvalidBusinessTimezone      = "option.invalid_business_timezone"
	MsgOptionImageRatioFailed             = "option.image_ratio_failed"
	MsgOptionAudioRatioFailed             = "option.audio_ratio_failed"
	MsgOptionAudioCompletionRatioFailed   = "option.audio_completion_ratio_failed"
	MsgOptionCreateCacheRatioFailed       = "option.create_cache_ratio_failed"
	MsgOptionBankQRDedicatedEndpoint      = "option.bank_qr_dedicated_endpoint"
)

// OAuth related messages
const (
	MsgOAuthInvalidCode     = "oauth.invalid_code"
	MsgOAuthGetUserErr      = "oauth.get_user_error"
	MsgOAuthUnknownProvider = "oauth.unknown_provider"
	MsgOAuthStateInvalid    = "oauth.state_invalid"
	MsgOAuthNotEnabled      = "oauth.not_enabled"
	MsgOAuthUserDeleted     = "oauth.user_deleted"
	MsgOAuthUserBanned      = "oauth.user_banned"
	MsgOAuthBindSuccess     = "oauth.bind_success"
	MsgOAuthAlreadyBound    = "oauth.already_bound"
	MsgOAuthConnectFailed   = "oauth.connect_failed"
	MsgOAuthTokenFailed     = "oauth.token_failed"
	MsgOAuthUserInfoEmpty   = "oauth.user_info_empty"
	MsgOAuthTrustLevelLow   = "oauth.trust_level_low"
)

// Model layer error messages (for translation in controller)
const (
	MsgRedeemFailed          = "redeem.failed"
	MsgCreateDefaultTokenErr = "user.create_default_token_error"
	MsgUuidDuplicate         = "common.uuid_duplicate"
	MsgInvalidInput          = "common.invalid_input"
)

// Distributor related messages
const (
	MsgDistributorInvalidRequest      = "distributor.invalid_request"
	MsgDistributorInvalidChannelId    = "distributor.invalid_channel_id"
	MsgDistributorChannelDisabled     = "distributor.channel_disabled"
	MsgDistributorTokenNoModelAccess  = "distributor.token_no_model_access"
	MsgDistributorTokenModelForbidden = "distributor.token_model_forbidden"
	MsgDistributorModelNameRequired   = "distributor.model_name_required"
	MsgDistributorInvalidPlayground   = "distributor.invalid_playground_request"
	MsgDistributorGroupAccessDenied   = "distributor.group_access_denied"
	MsgDistributorGetChannelFailed    = "distributor.get_channel_failed"
	MsgDistributorModelNotFound       = "distributor.model_not_found"
	MsgDistributorNoAvailableChannel  = "distributor.no_available_channel"
	MsgDistributorInvalidMidjourney   = "distributor.invalid_midjourney_request"
	MsgDistributorInvalidParseModel   = "distributor.invalid_request_parse_model"
)
