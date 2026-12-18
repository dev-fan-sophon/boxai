package controller

import (
	"maps"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
)

func adminMCPEnum(values ...string) map[string]any {
	return map[string]any{"type": "string", "enum": values}
}

// Return required keys relative to args. Conditions are separate so an agent
// never treats both branches of a mutually exclusive request as mandatory.
func adminMCPConstraints(name string, query, body, doc map[string]any) []string {
	type field = map[string]any
	id := field{"type": "integer", "minimum": 1}
	text := field{"type": "string"}
	boolean := field{"type": "boolean"}
	integer := field{"type": "integer"}
	quota := field{"type": "integer", "unit": "quota", "minimum": 0, "maximum": common.MaxWalletQuota}
	delta := field{"type": "integer", "unit": "quota", "minimum": -common.MaxWalletQuota, "maximum": common.MaxWalletQuota, "not": field{"const": 0}}
	role := adminMCPEnum("admin", "member")
	monthly := field{"type": "integer", "minimum": 0, "maximum": common.MaxWalletQuota, "unit": "quota per UTC month", "description": "0 removes the cap"}
	models := field{"type": "array", "items": text}
	if query["p"] != nil {
		query["page_size"] = field{"type": "integer", "minimum": 1, "maximum": 100}
	}
	if doc["domain"] == "ebox" {
		doc["verification"] = "Read AdminWorkspaceDetail for the workspace ID. Compare detail and the latest audit entries with the intended change."
	}
	switch name {
	case "AdminListWorkspaces":
		query["keyword"] = field{"type": "string", "description": "Workspace ID, name, short name, or member ID, username, display name or email"}
		doc["example_args"] = field{"query": field{"keyword": "example-team", "p": 1, "page_size": 10}}
	case "AdminWorkspaceDetail":
		doc["verification"] = "response.data.detail describes the workspace. p and page_size page response.data.audit only."
		doc["example_args"] = field{"path": field{"id": 42}, "query": field{"p": 1, "page_size": 10}}
	case "GetEboxWorkspaceHealth":
		doc["verification"] = "Check runtime_status and metrics. An unavailable runtime does not prove the workspace was deleted."
	case "AdminWorkspaceUsage":
		query["days"] = field{"type": "integer", "minimum": 1, "maximum": 90, "default": 30, "unit": "UTC days including today"}
	case "AdminCreateWorkspace":
		body["owner_user_id"] = id
		body["name"] = field{"type": "string", "minLength": 1, "maxLength": 64}
		body["short_name"] = field{"type": "string", "pattern": "^[a-z0-9](?:[a-z0-9]|-[a-z0-9]){2,31}$"}
		doc["constraints"] = "Use an existing non-service user outside any workspace and an available, non-reserved short name."
		doc["example_args"] = field{"body": field{"owner_user_id": 101, "name": "Example Team", "short_name": "example-team"}}
		return []string{"body.owner_user_id", "body.name", "body.short_name"}
	case "AdminWorkspacePolicy":
		body["plan"] = field{"type": "string", "maxLength": 64}
		body["expires_at"] = field{"type": "integer", "unit": "Unix seconds", "minimum": 0, "maximum": 253402300799}
		body["monthly_budget"], body["low_balance_threshold"] = quota, quota
		body["allowed_models"] = field{"type": "array", "maxItems": 256, "uniqueItems": true, "items": field{"type": "string", "minLength": 1, "maxLength": 128}}
		doc["at_least_one"] = []string{"body.plan", "body.expires_at", "body.monthly_budget", "body.low_balance_threshold", "body.allowed_models"}
		doc["example_args"] = field{"path": field{"id": 42}, "body": field{"low_balance_threshold": 50000}}
	case "AdminAddWorkspaceMember":
		body["user_id"], body["role"] = id, role
		doc["constraints"] = "Workspace must be active. User must not already belong to a workspace."
		return []string{"body.user_id", "body.role"}
	case "AdminUpdateWorkspaceMember":
		body["role"], body["monthly_limit"] = role, monthly
		doc["exactly_one"] = []string{"body.role", "body.monthly_limit"}
		doc["example_args"] = field{"path": field{"id": 42, "user_id": 101}, "body": field{"monthly_limit": 500000}}
	case "AdminWorkspaceMemberLimits":
		body["limits"] = field{"type": "array", "minItems": 1, "maxItems": 100, "description": "One entry per distinct user ID", "items": field{"type": "object", "properties": field{"user_id": id, "monthly_limit": monthly}, "required": []string{"user_id", "monthly_limit"}}}
		doc["example_args"] = field{"path": field{"id": 42}, "body": field{"limits": []field{{"user_id": 101, "monthly_limit": 500000}}}}
		return []string{"body.limits"}
	case "AdminSetWorkspaceStatus":
		body["status"] = field{"type": "integer", "enum": []int{1, 2}, "description": "1 active, 2 disabled"}
		return []string{"body.status"}
	case "AdminAddWorkspaceQuota":
		body["quota"], body["note"] = delta, text
		doc["constraints"] = "Signed change, not the final balance. Positive adds credit, negative corrects it. Zero and balances outside the wallet range fail."
		doc["example_args"] = field{"path": field{"id": 42}, "body": field{"quota": 500000, "note": "Example adjustment"}}
		doc["verification"] = "Read AdminWorkspaceDetail before and after. Check the billing.topup audit event and quota delta before considering a retry."
		return []string{"body.quota"}
	case "GetAllChannels", "SearchChannels":
		query["status"] = adminMCPEnum("enabled", "disabled", "1", "0")
		query["type"] = integer
		doc["example_args"] = field{"query": field{"status": "enabled", "p": 1, "page_size": 10}}
	case "GetChannelKeyHealthSummary", "GetMonitorChannelSummaries":
		query["ids"] = field{"type": "string", "description": "Comma-separated positive channel IDs (up to 500)"}
		if name == "GetChannelKeyHealthSummary" {
			return []string{"query.ids"}
		}
	case "TestChannel":
		query["stream"] = adminMCPEnum("true", "false")
		doc["constraints"] = "Sends a real upstream request."
		doc["example_args"] = field{"path": field{"id": 42}, "query": field{"model": "example-model", "stream": "true"}}
	case "AddChannel", "UpdateChannel", "TestDraftChannel":
		channel := field{
			"type": integer, "name": text, "base_url": text,
			"key":    field{"type": "string", "description": "Use a secret_input reference instead of plaintext"},
			"models": field{"type": "string", "description": "comma-separated model names"},
			"group":  text, "priority": integer, "weight": integer, "test_model": text,
			"other": text, "remark": text, "setting": text, "settings": text,
			"model_mapping": text, "header_override": text, "param_override": text,
		}
		if name == "TestDraftChannel" {
			body["channel"] = field{"type": "object", "properties": channel}
			body["channel_id"], body["model"], body["endpoint_type"], body["stream"] = id, text, text, boolean
			doc["constraints"] = "Use channel_id to reuse the saved key. Sends a real test request."
			return []string{"body.channel"}
		}
		body["route_position"] = adminMCPEnum("none", "backup", "parallel", "primary")
		body["multi_key_mode"] = adminMCPEnum("random", "polling")
		if name == "UpdateChannel" {
			maps.Copy(body, channel)
			body["id"], body["key_mode"] = id, adminMCPEnum("append", "replace")
			doc["constraints"] = "Flat body. Omit status (use UpdateChannelStatus) and omit key unless rotating credentials. Sensitive changes require extra permission."
			doc["verification"] = "Read GetChannel using the same ID. Check route changes for partial failures."
			doc["example_args"] = field{"body": field{"id": 42, "remark": "Example"}}
			return []string{"body.id"}
		}
		body["mode"] = adminMCPEnum("single", "batch", "multi_to_single")
		body["batch_add_set_key_prefix_2_name"] = boolean
		body["channel"] = field{"type": "object", "properties": channel, "required": []string{"key"}}
		doc["constraints"] = "Provide the provider type, name, models and group. NewAPI, Sub2API and CodexProxy require a base URL. Vertex requires region JSON in other."
		doc["example_args"] = field{"body": field{"mode": "single", "channel": field{"type": 1, "name": "example", "models": "example-model", "group": "default", "key": field{"$secret": "<secret_ref>"}}}}
		doc["verification"] = "SearchChannels by name, then check GetChannel and GetModelRoutes before sending traffic."
		return []string{"body.mode", "body.channel", "body.channel.key"}
	case "UpdateChannelStatus", "BatchUpdateChannelStatus", "UpdateAdminUserTokenStatus":
		body["status"] = field{"type": "integer", "enum": []int{1, 2}, "description": "1 enabled, 2 manually disabled"}
		if name == "BatchUpdateChannelStatus" {
			return []string{"body.ids", "body.status"}
		}
		return []string{"body.status"}
	case "DeleteChannelBatch":
		return []string{"body.ids"}
	case "ClearChannelKeyRest", "ProbeChannelKey":
		body["key_index"] = field{"type": "integer", "minimum": 0}
		doc["constraints"] = "Omitting key_index clears rest for all keys."
		if name == "ProbeChannelKey" {
			doc["constraints"] = "Defaults to key 0. A successful probe may re-enable the key."
		}
		doc["verification"] = "Read GetChannelKeyHealth for the same channel and key index."
	case "ManageMultiKeys":
		body["action"] = adminMCPEnum("get_key_status", "refresh_quota", "disable_key", "enable_key", "delete_key", "enable_all_keys", "disable_all_keys", "delete_disabled_keys")
		doc["constraints"] = "Single-key enable, disable or delete actions require zero-based key_index. Only get_key_status and refresh_quota work on non-multi-key channels."
		doc["example_args"] = field{"body": field{"channel_id": 42, "action": "get_key_status", "page": 1, "page_size": 10}}
		return []string{"body.channel_id", "body.action"}
	case "OllamaPullModel", "OllamaDeleteModel":
		body["channel_id"], body["model_name"] = id, text
		return []string{"body.channel_id", "body.model_name"}
	case "DetectChannelUpstreamModelUpdates", "ApplyChannelUpstreamModelUpdates":
		body["id"] = id
		return []string{"body.id"}
	case "CreateRouteGroup", "UpdateRouteGroup", "PreviewRouteGroup":
		body["first_token_timeout_seconds"] = field{"type": "integer", "unit": "seconds", "minimum": 0, "maximum": 600}
		body["models"] = field{"type": "array", "items": text, "minItems": 1, "maxItems": 1}
		doc["constraints"] = "Exactly one model per route. Supply at least one tier, each with members; no channel may appear twice."
		doc["verification"] = "Check PreviewRouteGroup for validation problems before saving, then read GetModelRoutes."
		return []string{"body.name", "body.models", "body.tiers"}
	case "RollbackRouteGroup":
		body["revision"] = id
		return []string{"body.revision"}
	case "InitModelRoutes", "AddChannelToModelRoutes":
		body["models"] = models
		doc["verification"] = "Check failed per model even on success, then read GetModelRoutes."
		if name == "InitModelRoutes" {
			doc["constraints"] = "Omitted or empty models initializes routes for ALL live models without one. Specify model names to limit the change."
			return []string{"body"}
		}
		body["channel_id"], body["position"] = id, adminMCPEnum("backup", "parallel", "primary")
		return []string{"body.channel_id", "body.models", "body.position"}
	case "AdminCompleteTopUp":
		doc["example_args"] = field{"body": field{"trade_no": "<verified trade number>"}}
		doc["verification"] = "Check the order using GetAllTopUps with keyword=trade_no. Bank QR proof review may be required instead."
		return []string{"body.trade_no"}
	case "RejectTopUpReview", "ApproveTopUpReview":
		doc["verification"] = "Check the same submission in GetTopUpReview and verify the order status."
		if name == "RejectTopUpReview" {
			body["reason"] = field{"type": "string", "description": "Nonblank, at most 1000 bytes"}
			return []string{"body.reason"}
		}
	case "SaveTopUpCoupon", "UpdateTopUpPromotion":
		doc["units"] = "Amounts in VND; starts_at and ends_at in Unix seconds. Percentages use 1–100."
		if name == "SaveTopUpCoupon" {
			body["discount_type"] = adminMCPEnum("fixed", "percent")
			return []string{"body.code", "body.discount_type", "body.discount_value"}
		}
		doc["constraints"] = "Tier thresholds must strictly increase; percent_off must not decrease."
	case "AdminCreateSubscriptionPlan", "AdminUpdateSubscriptionPlan":
		plan := body["plan"].(field)["properties"].(field)
		for _, k := range []string{"id", "created_at", "updated_at", "currency"} {
			delete(plan, k)
		}
		plan["price_amount"] = field{"type": "number", "unit": "USD", "minimum": 0, "maximum": 9999}
		plan["duration_unit"] = adminMCPEnum("year", "month", "day", "hour", "custom")
		plan["quota_reset_period"] = adminMCPEnum("never", "daily", "weekly", "monthly", "custom")
		plan["total_amount"] = field{"type": "integer", "minimum": 0, "unit": "quota"}
		doc["constraints"] = "Payment compliance required. Send the full plan on update, including enabled. Group names must exist."
		doc["verification"] = "Check AdminListSubscriptionPlans by ID including price, duration, quota and reset policy."
		return []string{"body.plan", "body.plan.title"}
	case "AdminUpdateSubscriptionPlanStatus":
		return []string{"body.enabled"}
	case "AdminBindSubscription", "AdminCreateUserSubscription", "AdminResetUserSubscriptionsByPlan":
		doc["verification"] = "Read AdminListUserSubscriptions with path.id equal to the user ID and check plan_id and remaining quota."
		if name == "AdminBindSubscription" {
			return []string{"body.user_id", "body.plan_id"}
		}
		if name == "AdminResetUserSubscriptionsByPlan" {
			body["advance_reset_time"] = field{"type": "boolean", "default": true}
		}
		return []string{"body.plan_id"}
	case "AdminResetPlanSubscriptions":
		body["advance_reset_time"] = field{"type": "boolean", "default": true}
		doc["constraints"] = "Applies across users. path.id is the plan ID. Send body:{} to use the default."
		return []string{"body"}
	case "AddRedemption", "UpdateRedemption":
		body["name"], body["quota"] = field{"type": "string", "minLength": 1, "maxLength": 20}, quota
		body["expired_time"] = field{"type": "integer", "unit": "Unix seconds", "description": "0 for no expiry, otherwise a future time"}
		if name == "UpdateRedemption" {
			body["id"], body["status"] = id, integer
			doc["constraints"] = "Any nonempty status_only changes only status. Otherwise send name, quota and expired_time."
			return []string{"body.id"}
		}
		body["count"] = field{"type": "integer", "minimum": 1, "maximum": 100}
		return []string{"body.name", "body.count", "body.quota"}
	case "AdjustRewardQuota":
		body["delta"] = delta
		return []string{"body.user_id", "body.delta"}
	case "ListSePayAccounts", "UpdateSePaySettings":
		body["api_token"] = text
		if name == "UpdateSePaySettings" {
			body["enabled"], body["bank_account_id"], body["webhook_secret"], body["clear_webhook_secret"] = boolean, text, text, boolean
		}
		return []string{"body"}
	case "CreateUser", "UpdateUser":
		body["username"], body["display_name"] = text, text
		body["password"] = field{"type": "string", "minLength": 8, "maxLength": 20, "description": "Use secret_input"}
		if name == "CreateUser" {
			body["role"] = field{"type": "integer", "description": "1 user, 10 admin; must be below your role"}
			return []string{"body.username", "body.password"}
		}
		body["id"], body["group"] = id, text
		doc["constraints"] = "Read GetUser first and preserve unchanged fields. Use ManageUser for role or balance changes."
		return []string{"body.id", "body.username"}
	case "ManageUser":
		body["action"] = adminMCPEnum("disable", "enable", "delete", "promote", "demote", "add_quota")
		body["mode"], body["value"] = adminMCPEnum("add", "subtract", "override"), quota
		doc["constraints"] = "add_quota requires mode and value. override sets the absolute wallet balance."
		doc["verification"] = "Compare GetUser before and after, including wallet balance for quota changes."
		return []string{"body.id", "body.action"}
	case "BulkUserAction":
		doc["constraints"] = "quota_grant requires explicit unique user_ids, quota per user, and an idempotency_key. The client amount cap applies to the total."
		body["action"] = adminMCPEnum("quota_grant", "group_set", "tag_add", "tag_remove", "enable", "disable")
		body["quota"] = quota
		return []string{"body.action"}
	case "UpdateModelPricing":
		body["billing_mode"] = adminMCPEnum("per_token", "per_request", "tiered", "")
		doc["units"] = "USD per million tokens or USD per request. An empty billing mode removes pricing."
	case "UpdateOption":
		return []string{"body.key", "body.value"}
	case "ConfirmPaymentCompliance":
		return []string{"body.confirmed"}
	case "PublishNotice":
		return []string{"body.content"}
	case "UpdateCloudflareDNSProxy":
		body["record_id"], body["proxied"] = text, boolean
		return []string{"body.record_id", "body.proxied"}
	case "UpdateCloudflareZoneSetting":
		body["name"], body["value"] = text, text
		return []string{"body.name", "body.value"}
	case "UpdateCloudflareBotFightMode":
		body["fight_mode"] = boolean
		return []string{"body.fight_mode"}
	case "CreateModelMeta", "UpdateModelMeta", "CreateVendorMeta", "UpdateVendorMeta", "CreatePrefillGroup", "UpdatePrefillGroup":
		body["description"] = text
		switch {
		case strings.Contains(name, "Model"):
			body["model_name"], body["vendor_id"], body["status"], body["display_name"] = text, integer, integer, text
		case strings.Contains(name, "Vendor"):
			body["name"], body["status"], body["icon"] = text, integer, text
		default:
			body["name"], body["type"], body["items"] = text, text, field{}
		}
		if strings.HasPrefix(name, "Update") {
			body["id"] = id
			return []string{"body.id"}
		}
	case "TestIoNetConnection":
		body["api_key"] = text
	case "UpdateDeploymentName":
		body["name"] = text
		return []string{"body.name"}
	case "GetAvailableReplicas":
		query["hardware_id"] = id
		return []string{"query.hardware_id"}
	case "CheckClusterNameAvailability":
		return []string{"query.name"}
	case "GetAllFlowQuotaDates":
		return []string{"query.start_timestamp", "query.end_timestamp"}
	case "CleanupLogFiles":
		query["mode"], query["value"] = adminMCPEnum("by_count", "by_days"), id
		return []string{"query.mode", "query.value"}
	case "ClearChannelAffinityCache":
		doc["constraints"] = "Specify rule_name to clear one rule. all=true clears every rule."
	case "GetChannelAffinityUsageCacheStats":
		return []string{"query.rule_name", "query.key_fp"}
	case "SearchAllLogs":
		doc["deprecated"] = true
		doc["errors"] = "This handler always returns success=false. Use GetAllLogs instead."
	case "CreateLogCleanupSystemTask":
		return []string{"query.target_timestamp"}
	case "DiagnoseUserRequests", "ReconcileFailedCharges":
		query["limit"] = field{"type": "integer", "minimum": 1, "maximum": 100, "default": 20}
		doc["example_args"] = field{"query": field{"user_id": 101, "window": "24h", "limit": 20}}
		return []string{"query.user_id"}
	case "PreviewBillingCompensation":
		doc["verification"] = "This is a preview only. Verify the user and task against the charge evidence; no refund is issued."
		return []string{"query.user_id", "query.task_id"}
	case "GetChannelHealthReport":
		return []string{"query.channel_id"}
	case "DiagnoseModelAvailability", "GetModelProfitability":
		return []string{"query.model"}
	}
	return nil
}
