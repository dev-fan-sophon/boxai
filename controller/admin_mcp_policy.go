package controller

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
)

func UpdateAdminMCPGrant(c *gin.Context) {
	var p struct {
		Scope     string `json:"scope"`
		ExpiresAt *int64 `json:"expires_at"`
		MaxQuota  *int64 `json:"max_quota"`
		PerMinute *int   `json:"per_minute"`
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 || c.ShouldBindJSON(&p) != nil || p.ExpiresAt == nil || p.MaxQuota == nil || p.PerMinute == nil {
		common.ApiErrorMsg(c, "provide scope, expires_at, max_quota and per_minute")
		return
	}
	if *p.MaxQuota < 0 || *p.MaxQuota > common.MaxWalletQuota || *p.PerMinute < 0 || *p.PerMinute > 2147483647 || (*p.ExpiresAt != 0 && *p.ExpiresAt <= time.Now().Unix()) {
		common.ApiErrorMsg(c, "invalid grant policy")
		return
	}
	switch p.Scope {
	case "all", "readonly", "channels", "ebox":
	default:
		common.ApiErrorMsg(c, "invalid grant scope")
		return
	}
	owner := c.GetInt("id")
	if c.GetInt("role") >= common.RoleRootUser {
		owner = 0
	}
	if err := model.UpdateAdminMCPPolicy(owner, id, model.AdminMCPGrant{Scope: p.Scope, ExpiresAt: *p.ExpiresAt, MaxQuota: *p.MaxQuota, PerMinute: *p.PerMinute}); err != nil {
		common.ApiError(c, err)
		return
	}
	recordAdminMCPEvent(c, "console", "grant.update", fmt.Sprintf("grant=%d scope=%s expires_at=%d max_quota=%d per_minute=%d", id, p.Scope, *p.ExpiresAt, *p.MaxQuota, *p.PerMinute))
	common.ApiSuccess(c, nil)
}

func GetAdminMCPApprovals(c *gin.Context) {
	page := common.GetPageQuery(c)
	items, total, err := model.ListAdminMCPApprovals(c.GetInt("id"), page.GetStartIdx(), page.GetPageSize(), c.Query("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": total})
}

func DecideAdminMCPApproval(c *gin.Context) {
	var req struct {
		Approve *bool `json:"approve"`
	}
	if c.ShouldBindJSON(&req) != nil || req.Approve == nil {
		common.ApiErrorMsg(c, "approve is required")
		return
	}
	if err := model.DecideAdminMCPApproval(c.GetInt("id"), c.Param("id"), *req.Approve); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func adminMCPConfirm(c *gin.Context, op adminMCPOperation, args, arguments map[string]any) map[string]any {
	key, _ := arguments["idempotency_key"].(string)
	key = strings.TrimSpace(key)
	if len(key) > 128 {
		return adminMCPToolResult("idempotency_key exceeds 128 bytes", true)
	}
	grantID := c.GetInt("admin_mcp_grant_id")
	preview := gin.H{"args": redactAdminMCPValue("", args), "method": op.Method, "path": op.Path}
	if err := adminMCPBalancePreview(op, args, preview, c.GetInt64("admin_mcp_max_quota")); err != nil {
		return adminMCPToolResult(err.Error(), true)
	}
	if key == "" && (preview["balance"] != nil || op.Name == "ApproveTopUpReview" || op.Name == "AdminCompleteTopUp") {
		return adminMCPToolResult("provide a stable idempotency_key for this financial request", true)
	}
	canonical, err := common.Marshal(gin.H{"args": args, "key": key, "preview": preview})
	if err != nil {
		return adminMCPToolResult("invalid arguments", true)
	}
	if code := anyString(arguments["confirmation_code"]); code != "" {
		if !service.VerifyAdminMCPConfirmationCode(code, grantID, op.Name, string(canonical)) {
			return adminMCPToolResult("invalid or expired confirmation, or balance changed; request a new preview", true)
		}
		return runAdminMCPOperation(c, adminMCPToolConfirmed, op, args, service.AdminMCPSecretHash(code))
	}
	now := time.Now()
	expires := now.Add(adminMCPConfirmTTL).Unix()
	code, err := service.AdminMCPConfirmationCode(grantID, op.Name, string(canonical), expires)
	if err != nil {
		return adminMCPToolResult(err.Error(), true)
	}
	data, err := common.Marshal(preview)
	if err != nil || len(data) > 60000 {
		return adminMCPToolResult("preview too large; split the change", true)
	}
	a := &model.AdminMCPApproval{ID: service.AdminMCPSecretHash(code), UserID: c.GetInt("id"), GrantID: grantID, ClientName: c.GetString("admin_mcp_client_name"), Operation: op.Name, Preview: string(data), Status: "pending", CreatedAt: now.Unix(), ExpiresAt: expires}
	if key != "" {
		hash := service.AdminMCPSecretHash(fmt.Sprintf("%d:%s:%s", a.UserID, op.Name, key))
		a.RequestHash = &hash
	}
	if err := model.RequestAdminMCPApproval(a); err != nil {
		if errors.Is(err, model.ErrAdminMCPConfirmationUsed) {
			return adminMCPToolResult("idempotency_key already recorded; check audit log", true)
		}
		return adminMCPToolResult("cannot save approval", true)
	}
	return adminMCPToolResult(gin.H{"requires_confirmation": true, "operation": op, "preview": preview, "approval_url": publicOrigin(c) + "/admin/mcp?approval=" + a.ID, "confirmation_code": code, "expires_at": expires, "status": a.Status, "next": "The administrator must approve in the console. Then repeat this request with the same arguments, key and confirmation_code."}, false)
}

func adminMCPBalancePreview(op adminMCPOperation, args map[string]any, preview gin.H, limit int64) error {
	var before, delta int64
	body, err := common.Marshal(args["body"])
	if err != nil {
		return err
	}
	switch op.Name {
	case "BulkUserAction":
		var req bulkUserActionRequest
		if common.Unmarshal(body, &req) != nil {
			return errors.New("invalid bulk action")
		}
		if req.Action != "quota_grant" {
			return nil
		}
		if req.Quota <= 0 || req.Quota > maxBulkQuotaPerUser || len(req.UserIds) == 0 || len(req.UserIds) > maxBulkTargets {
			return errors.New("bulk grants require explicit user_ids and a valid quota")
		}
		seen := map[int]bool{}
		for _, id := range req.UserIds {
			if id <= 0 || seen[id] {
				return errors.New("invalid or duplicate recipient")
			}
			seen[id] = true
		}
		total := int64(req.Quota) * int64(len(req.UserIds))
		if total > common.MaxWalletQuota || limit > 0 && total > limit {
			return errors.New("total amount exceeds grant limit")
		}
		preview["balance"] = gin.H{"recipients": len(req.UserIds), "delta": total, "quota_per_unit": common.QuotaPerUnit}
		return nil
	case "AdminAddWorkspaceQuota":
		var req struct {
			Quota int64 `json:"quota"`
		}
		path, _ := args["path"].(map[string]any)
		rawID, _ := adminMCPParameter(path["id"])
		id, err := strconv.Atoi(rawID)
		if err != nil || id <= 0 || common.Unmarshal(body, &req) != nil || req.Quota == 0 {
			return errors.New("invalid workspace or quota")
		}
		var w model.Workspace
		if model.DB.Select("quota").First(&w, id).Error != nil {
			return errors.New("workspace unavailable")
		}
		before, delta = w.Quota, req.Quota
	case "ManageUser", "AdjustRewardQuota":
		var req ManageRequest
		if op.Name == "AdjustRewardQuota" {
			var reward rewardAdjustRequest
			if common.Unmarshal(body, &reward) != nil || reward.Delta == 0 {
				return errors.New("invalid reward adjustment")
			}
			req.Id = reward.UserId
			delta = int64(reward.Delta)
		} else {
			if common.Unmarshal(body, &req) != nil {
				return errors.New("invalid user operation")
			}
			if req.Action != "add_quota" {
				return nil
			}
		}
		var user model.User
		if req.Id <= 0 || model.DB.Select("quota", "reward_quota").First(&user, req.Id).Error != nil {
			return errors.New("user unavailable")
		}
		before = int64(user.Quota)
		if op.Name == "AdjustRewardQuota" {
			before = int64(user.RewardQuota)
		} else {
			if req.Value < 0 || req.Value > common.MaxWalletQuota {
				return errors.New("invalid amount")
			}
			delta = int64(req.Value)
			switch req.Mode {
			case "subtract":
				delta = -delta
			case "override":
				delta -= before
			case "add":
			default:
				return errors.New("invalid adjustment mode")
			}
		}
	case "ApproveTopUpReview", "AdminCompleteTopUp":
		if limit > 0 {
			return errors.New("use the console to settle an order under an amount limit")
		}
		return nil
	default:
		return nil
	}
	if delta > common.MaxWalletQuota || delta < -common.MaxWalletQuota || before+delta > common.MaxWalletQuota || before+delta < -common.MaxWalletQuota {
		return errors.New("balance out of range")
	}
	if limit > 0 && (delta > limit || delta < -limit) {
		return errors.New("amount exceeds grant limit")
	}
	preview["balance"] = gin.H{"before": before, "delta": delta, "after": before + delta, "quota_per_unit": common.QuotaPerUnit}
	return nil
}
