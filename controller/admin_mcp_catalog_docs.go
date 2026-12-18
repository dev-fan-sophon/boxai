package controller

import (
	"reflect"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/ionet"
	"github.com/dev-fan-sophon/boxai/service/cloudflare"
	"github.com/dev-fan-sophon/boxai/setting/operation_setting"
)

// Use handler names, not operation names: aliases can have distinct names.
// The public OpenAPI document predates workspace-admin and several channel
// mutations. Use the request DTOs here and annotate handler-level constraints.
var adminMCPRequests = map[string]any{
	"AdminSyncConnectorCatalog":     connectorCatalogSync{},
	"AdminCreateConnectorMCPServer": model.ConnectorMCPServer{}, "AdminUpdateConnectorMCPServer": model.ConnectorMCPServer{},
	"AdminCreateConnectorSkillRelease": model.ConnectorSkillRelease{}, "AdminUpdateConnectorSkillRelease": model.ConnectorSkillRelease{},
	"UpdateTopUpPromotion": model.TopUpPromotion{}, "SaveTopUpCoupon": model.TopUpCoupon{},
	"AdminCompleteTopUp": AdminCompleteTopupRequest{}, "ManageUser": ManageRequest{},
	"AdminCreateSubscriptionPlan": AdminUpsertSubscriptionPlanRequest{}, "AdminUpdateSubscriptionPlan": AdminUpsertSubscriptionPlanRequest{},
	"AdminUpdateSubscriptionPlanStatus": AdminUpdateSubscriptionPlanStatusRequest{},
	"AdminBindSubscription":             AdminBindSubscriptionRequest{}, "AdminCreateUserSubscription": AdminCreateUserSubscriptionRequest{},
	"AdminResetUserSubscriptionsByPlan": AdminResetSubscriptionRequest{},
	"UpdateOption":                      OptionUpdateRequest{}, "PublishNotice": publishNoticeRequest{},
	"UpdateBankQRSetting": operation_setting.BankQRSetting{}, "ConfirmPaymentCompliance": PaymentComplianceRequest{},
	"ListWaffoPancakeCatalog": listWaffoPancakeCatalogRequest{}, "CreateWaffoPancakePair": createWaffoPancakePairRequest{},
	"SaveWaffoPancake": saveWaffoPancakeRequest{}, "CreateWaffoPancakeSubscriptionProduct": createWaffoPancakeSubscriptionProductRequest{},
	"ApplyCloudflareProtection": cloudflare.ProtectionProfile{}, "FetchCustomOAuthDiscovery": FetchCustomOAuthDiscoveryRequest{},
	"CreateCustomOAuthProvider": CreateCustomOAuthProviderRequest{}, "UpdateCustomOAuthProvider": UpdateCustomOAuthProviderRequest{},
	"AddRewardCampaign": rewardCampaignRequest{}, "UpdateRewardCampaign": rewardCampaignRequest{}, "AdjustRewardQuota": rewardAdjustRequest{},
	"QueryAdminUsers": adminUserQueryRequest{}, "ExportAdminUsers": adminUserQueryRequest{}, "BulkUserAction": bulkUserActionRequest{},
	"UpdateAdminUserTokenStatus": updateAdminUserTokenStatusRequest{},
	"CreateUserSegment":          userSegmentRequest{}, "UpdateUserSegment": userSegmentRequest{}, "PreviewUserSegment": userSegmentRequest{},
	"PreviewCampaignAudience": campaignAudienceRequest{}, "SendUserCampaign": sendCampaignRequest{},
	"CreateEmailTemplate": emailTemplateRequest{}, "UpdateEmailTemplate": emailTemplateRequest{},
	"PreviewEmail": emailPreviewRequest{}, "SendTestEmail": emailPreviewRequest{}, "AddEmailSuppression": emailSuppressionRequest{},
	"UpdateMonitorSLO":   operation_setting.SLOSetting{},
	"SyncUpstreamModels": syncRequest{}, "UpdateModelPricing": modelPricingRequest{},
	"GetPriceEstimation": ionet.PriceEstimationRequest{}, "CreateDeployment": ionet.DeploymentRequest{},
	"UpdateDeployment": ionet.UpdateDeploymentRequest{}, "ExtendDeployment": ionet.ExtendDurationRequest{},
	"CreateRouteGroup": model.RouteGroup{}, "UpdateRouteGroup": model.RouteGroup{}, "PreviewRouteGroup": model.RouteGroup{},
	"ClearChannelKeyRest": keyHealthActionRequest{}, "ProbeChannelKey": keyHealthActionRequest{},
	"BatchUpdateChannelStatus": ChannelStatusBatchRequest{}, "UpdateChannelStatus": ChannelStatusRequest{},
	"DeleteChannelBatch": ChannelBatch{}, "FetchModels": fetchModelsRequest{}, "ManageMultiKeys": MultiKeyManageRequest{},
	"ApplyChannelUpstreamModelUpdates": applyChannelUpstreamModelUpdatesRequest{},
}

// Reflect only allowlisted request types. An omitted validation rule is not a
// guarantee that a field is optional, nor that the handler persists it.
func adminMCPField(t reflect.Type, depth int) map[string]any {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	switch t.Kind() {
	case reflect.Struct:
		fields := map[string]any{}
		for i := 0; depth < 5 && i < t.NumField(); i++ {
			f := t.Field(i)
			name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
			if name == "-" || !f.IsExported() && !f.Anonymous {
				continue
			}
			field := adminMCPField(f.Type, depth+1)
			if name != "" {
				fields[name] = field
			} else if f.Anonymous {
				embedded, _ := field["properties"].(map[string]any)
				for k, v := range embedded {
					fields[k] = v
				}
			}
		}
		return map[string]any{"type": "object", "properties": fields}
	case reflect.Slice, reflect.Array:
		if t.Elem().Kind() == reflect.Uint8 {
			return map[string]any{}
		}
		return map[string]any{"type": "array", "items": adminMCPField(t.Elem(), depth+1)}
	case reflect.Map:
		return map[string]any{"type": "object"}
	case reflect.String:
		return map[string]any{"type": "string"}
	case reflect.Bool:
		return map[string]any{"type": "boolean"}
	case reflect.Float32, reflect.Float64:
		return map[string]any{"type": "number"}
	case reflect.Interface:
		return map[string]any{}
	default:
		return map[string]any{"type": "integer"}
	}
}

// Query keys are taken from handler reads (including their pagination helpers).
var adminMCPQueries = map[string]string{
	"AdminWorkspaceAlerts": "p page_size", "AdminWorkspaceUsage": "days",
	"DiagnoseUserRequests": "user_id request_id window limit", "ReconcileFailedCharges": "user_id window limit",
	"PreviewBillingCompensation": "user_id task_id", "GetChannelHealthReport": "channel_id window",
	"DiagnoseModelAvailability": "model window", "GetModelProfitability": "model window",
	"AdminListWorkspaces": "p page_size keyword", "AdminWorkspaceDetail": "p page_size",
	"GetAllChannels": "p page_size group type status id_sort sort_by sort_order",
	"SearchChannels": "p page_size keyword model group type status id_sort sort_by sort_order",
	"TestChannel":    "model endpoint_type stream", "CopyChannel": "suffix reset_balance",
	"GetRouteGroupCandidates": "models", "GetChannelKeyHealthSummary": "ids",
	"GetSePayEvents": "page page_size", "ListTopUpCoupons": "page pagesize", "GetAllTopUps": "p page_size keyword",
	"ListTopUpReviews": "page page_size status keyword", "GetAllRedemptions": "p page_size",
	"SearchRedemptions": "p page_size keyword status", "UpdateRedemption": "status_only",
	"GetRewardCampaigns": "p page_size keyword status", "GetRewardClaims": "p page_size user_id campaign_id", "GetRewardLedgers": "p page_size user_id type",
	"GetAllUsers": "p page_size sort_by sort_order", "SearchUsers": "p page_size keyword group role status sort_by sort_order",
	"GetUserGrowthOverview": "start_timestamp end_timestamp", "GetUserFunnelAnalytics": "start_timestamp end_timestamp",
	"GetUserRetentionAnalytics": "start_timestamp end_timestamp offsets", "GetUserRevenueAnalytics": "start_timestamp end_timestamp",
	"GetUserAcquisitionAnalytics": "start_timestamp end_timestamp", "GetAdminUserRequestSummary": "hours",
	"ListUserCampaigns": "limit", "ListUserCampaignRecipients": "p page_size status keyword",
	"ListEmailSuppressions": "p page_size keyword", "RemoveEmailSuppression": "email",
	"GetMonitorOverview": "window", "GetMonitorModel": "window", "GetMonitorChannel": "window", "GetMonitorChannelSummaries": "ids",
	"GetMonitorAttempts": "p page_size channel_id from to status request_id model", "GetMonitorErrors": "hours", "GetMonitorSLAReport": "month format",
	"GetAllQuotaDates": "start_timestamp end_timestamp username", "GetQuotaDatesByUser": "start_timestamp end_timestamp",
	"GetAllFlowQuotaDates": "start_timestamp end_timestamp username", "GetPrefillGroups": "type",
	"GetAllTask":                   "p page_size start_timestamp end_timestamp user_id username platform task_id status action channel_id",
	"BackfillPlaygroundAssetsToR2": "limit dry_run", "GetAllVendors": "p page_size", "SearchVendors": "p page_size keyword",
	"SyncUpstreamPreview": "locale", "GetAllModelsMeta": "p page_size status sync_official",
	"SearchModelsMeta": "p page_size keyword vendor status sync_official", "UpdateModelMeta": "status_only",
	"GetAllDeployments": "p page_size status", "SearchDeployments": "p page_size status keyword",
	"GetAvailableReplicas": "hardware_id gpu_count", "CheckClusterNameAvailability": "name",
	"GetDeploymentLogs":         "container_id level stream cursor limit follow start_time end_time",
	"ClearChannelAffinityCache": "all rule_name", "CleanupLogFiles": "mode value",
	"GetAllLogs":                        "p page_size type start_timestamp end_timestamp username token_name model_name channel group request_id upstream_request_id quota_saturation audit_action admin_username audit_success status ip user_id token_id",
	"GetLogsStat":                       "type start_timestamp end_timestamp token_name username model_name channel group",
	"GetChannelAffinityUsageCacheStats": "rule_name using_group key_fp", "CreateLogCleanupSystemTask": "target_timestamp",
	"ListSystemTasks": "limit", "GetCurrentSystemTask": "type",
}

func adminMCPDocs(op adminMCPOperation) map[string]any {
	name := adminMCPHandlerName(op.Handler)
	if name == "" {
		name = op.Name
	}
	domain := adminMCPDomain(op)
	path, query, body := map[string]any{}, map[string]any{}, map[string]any{}
	required := []string{}
	for _, key := range op.PathParams {
		path[key] = map[string]any{"type": "string", "minLength": 1}
		if !strings.HasPrefix(op.Path, "/api/deployments/") && !strings.HasPrefix(op.Path, "/api/admin/connector/") && (key == "id" || key == "user_id" || key == "tokenId" || key == "provider_id") {
			path[key] = map[string]any{"type": "integer", "minimum": 1}
		}
		required = append(required, "path."+key)
	}
	for _, key := range strings.Fields(adminMCPQueries[name]) {
		field := map[string]any{"type": "string"}
		switch key {
		case "p", "page", "page_size", "pagesize", "limit", "hours", "channel_id", "user_id", "campaign_id", "token_id", "gpu_count":
			field = map[string]any{"type": "integer", "minimum": 1}
		case "start_timestamp", "end_timestamp", "target_timestamp", "from", "to":
			field = map[string]any{"type": "integer", "unit": "Unix seconds"}
		case "ids", "models":
			field["description"] = "comma-separated"
		case "window":
			field["enum"] = []string{"1h", "24h", "7d", "30d"}
			field["default"] = "24h"
		case "id_sort", "reset_balance", "dry_run", "quota_saturation":
			field["enum"] = []string{"true", "false"}
		}
		query[key] = field
	}
	if dto, ok := adminMCPRequests[name]; ok {
		body = adminMCPField(reflect.TypeOf(dto), 0)["properties"].(map[string]any)
	}
	doc := map[string]any{
		"operation": op, "domain": domain,
		"schema_status": "partial", "coverage": "Known args fields and constraints only. Empty sections may be undocumented. Use the console request for unlisted requirements; do not guess write arguments.",
		"errors":       "Check success and response.message even on HTTP 200. For an uncertain write, verify state before retrying.",
		"verification": "Check the returned identifiers and values against the target; for changes, read the updated resource or audit log.",
	}
	if domain == "billing" || domain == "ebox" || name == "ManageUser" || name == "BulkUserAction" {
		doc["quota_units_per_usd"] = common.QuotaPerUnit
	}
	if op.Permission != nil {
		doc["permission"] = map[string]string{"resource": op.Permission.Resource, "action": op.Permission.Action}
	}
	if len(body) > 0 {
		delete(body, "created_at")
		delete(body, "updated_at")
		if name != "ManageUser" && !strings.HasPrefix(name, "AdminCreateConnector") && name != "ApplyChannelUpstreamModelUpdates" {
			delete(body, "id")
		}
	}
	required = append(required, adminMCPConstraints(name, query, body, doc)...)
	doc["args"] = map[string]any{"path": path, "query": query, "body": body}
	doc["required"] = required
	// Only advertise an empty request for handlers reviewed as path-only or
	// parameterless. New routes must not inherit that assumption.
	switch name {
	case "AdminWorkspaceOverview", "AdminRemoveWorkspaceMember", "GetEboxWorkspaceHealth",
		"GetChannel", "GetChannelKeyHealth", "ChannelListModels", "EnabledListModels", "GetChannelOps",
		"GetRouteGroups", "GetRouteGroup", "GetRouteGroupRevisions", "GetModelRoutes", "DeleteRouteGroup",
		"TestAllChannels", "DeleteDisabledChannel", "DeleteChannel", "FixChannelsAbilities", "FetchUpstreamModels",
		"RefreshCodexChannelCredential", "GetCodexChannelUsage", "GetCodexChannelRateLimitResetCredits", "ResetCodexChannelUsage",
		"ApplyAllChannelUpstreamModelUpdates", "DetectAllChannelUpstreamModelUpdates",
		"GetSePaySettings", "GetTopUpPromotion", "GetTopUpReview", "GetAdminTopUpProof", "ApproveTopUpReview",
		"AdminListSubscriptionPlans", "AdminListUserSubscriptions", "AdminInvalidateUserSubscription", "AdminDeleteUserSubscription",
		"GetRedemption", "DeleteInvalidRedemption", "DeleteRedemption", "GetRewardCampaign", "SyncExchangeRate", "ListWaffoPancakeSubscriptionProductOptions",
		"GetUser", "GetUserOAuthBindingsByAdmin", "UnbindCustomOAuthByAdmin", "AdminClearUserBinding", "DeleteUser",
		"AdminResetPasskey", "Admin2FAStats", "AdminDisable2FA", "ListUserTags", "GetAdminUserProfile", "GetAdminUserTokens",
		"DeleteAdminUserToken", "GetAdminUserHeldQuota", "ListUserSegments", "DeleteUserSegment", "CancelUserCampaign", "ResumeUserCampaign",
		"ListEmailTemplates", "ListEmailTemplatePresets", "DeleteEmailTemplate", "GetGroups", "DeletePrefillGroup",
		"GetVendorMeta", "DeleteVendorMeta", "GetMissingModels", "GetModelMeta", "GetModelOfficialPricing", "DeleteModelMeta",
		"GetModelDeploymentSettings", "GetHardwareTypes", "GetLocations", "GetDeployment", "ListDeploymentContainers", "GetContainerDetails", "DeleteDeployment",
		"AdminListConnectorMCPServers", "AdminDeleteConnectorMCPServer", "AdminListConnectorSkillReleases", "AdminDeleteConnectorSkillRelease",
		"GetOptions", "DeleteNotice", "GetChannelAffinityCacheStats", "GetCloudflareStatus", "TestCloudflareCredentials",
		"GetCustomOAuthProviders", "GetCustomOAuthProvider", "DeleteCustomOAuthProvider", "GetPermissionCatalog", "TestStatus",
		"GetMonitorSLO", "GetPerformanceStats", "ClearDiskCache", "ResetPerformanceStats", "ForceGC", "GetLogFiles",
		"GetSystemTask", "ListSystemInstances", "DeleteStaleSystemInstances", "DeleteStaleSystemInstance":
		doc["schema_status"] = "path_only"
		doc["coverage"] = "Pass only the listed path parameters. No query or body."
		if len(path) == 0 {
			doc["schema_status"] = "no_args"
			doc["coverage"] = "No arguments required."
			doc["example_args"] = map[string]any{}
		}
	}
	return doc
}
