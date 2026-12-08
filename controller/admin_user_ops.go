package controller

import (
	"strconv"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/i18n"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"

	"github.com/gin-gonic/gin"
)

type adminUserTokenItem struct {
	Id                 int    `json:"id"`
	UserId             int    `json:"user_id"`
	Name               string `json:"name"`
	MaskedKey          string `json:"masked_key"`
	Status             int    `json:"status"`
	CreatedTime        int64  `json:"created_time"`
	AccessedTime       int64  `json:"accessed_time"`
	ExpiredTime        int64  `json:"expired_time"`
	RemainQuota        int    `json:"remain_quota"`
	UsedQuota          int    `json:"used_quota"`
	UnlimitedQuota     bool   `json:"unlimited_quota"`
	Group              string `json:"group"`
	ModelLimitsEnabled bool   `json:"model_limits_enabled"`
	ModelLimits        string `json:"model_limits"`
}

func resolveManagedUser(c *gin.Context) (*model.User, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return nil, false
	}
	target, err := model.GetUserById(id, false)
	if err != nil {
		common.ApiError(c, err)
		return nil, false
	}
	myRole := c.GetInt("role")
	myID := c.GetInt("id")
	if target.Id != myID && myRole <= target.Role {
		common.ApiErrorI18n(c, i18n.MsgUserNoPermissionHigherLevel)
		return nil, false
	}
	return target, true
}

func GetAdminUserTokens(c *gin.Context) {
	target, ok := resolveManagedUser(c)
	if !ok {
		return
	}
	tokens, err := model.GetAllUserTokens(target.Id, 0, 100)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]adminUserTokenItem, 0, len(tokens))
	for _, token := range tokens {
		masked := token.GetMaskedKey()
		if masked != "" {
			masked = "sk-" + masked
		}
		items = append(items, adminUserTokenItem{
			Id:                 token.Id,
			UserId:             token.UserId,
			Name:               token.Name,
			MaskedKey:          masked,
			Status:             token.Status,
			CreatedTime:        token.CreatedTime,
			AccessedTime:       token.AccessedTime,
			ExpiredTime:        token.ExpiredTime,
			RemainQuota:        token.RemainQuota,
			UsedQuota:          token.UsedQuota,
			UnlimitedQuota:     token.UnlimitedQuota,
			Group:              token.Group,
			ModelLimitsEnabled: token.ModelLimitsEnabled,
			ModelLimits:        token.ModelLimits,
		})
	}
	common.ApiSuccess(c, items)
}

type updateAdminUserTokenStatusRequest struct {
	Status int `json:"status"`
}

func UpdateAdminUserTokenStatus(c *gin.Context) {
	target, ok := resolveManagedUser(c)
	if !ok {
		return
	}
	tokenID, err := strconv.Atoi(c.Param("tokenId"))
	if err != nil || tokenID <= 0 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	var req updateAdminUserTokenStatusRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if req.Status != common.TokenStatusEnabled && req.Status != common.TokenStatusDisabled {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	token, err := model.GetTokenByIds(tokenID, target.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if req.Status == common.TokenStatusEnabled {
		if token.ExpiredTime != -1 && token.ExpiredTime < common.GetTimestamp() {
			common.ApiErrorI18n(c, i18n.MsgTokenExpiredCannotEnable)
			return
		}
		if !token.UnlimitedQuota && token.RemainQuota <= 0 {
			common.ApiErrorI18n(c, i18n.MsgTokenExhaustedCannotEable)
			return
		}
	}
	token.Status = req.Status
	if err := token.SelectUpdate(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, target.Id, "user.token.status", map[string]interface{}{
		"token_id":   token.Id,
		"token_name": token.Name,
		"status":     token.Status,
	})
	common.ApiSuccess(c, gin.H{
		"id":     token.Id,
		"status": token.Status,
	})
}

func DeleteAdminUserToken(c *gin.Context) {
	target, ok := resolveManagedUser(c)
	if !ok {
		return
	}
	tokenID, err := strconv.Atoi(c.Param("tokenId"))
	if err != nil || tokenID <= 0 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	token, err := model.GetTokenByIds(tokenID, target.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := token.Delete(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, target.Id, "user.token.delete", map[string]interface{}{
		"token_id":   token.Id,
		"token_name": token.Name,
	})
	common.ApiSuccess(c, nil)
}

func GetAdminUserHeldQuota(c *gin.Context) {
	target, ok := resolveManagedUser(c)
	if !ok {
		return
	}
	held, err := model.GetUserUnsettledTaskQuota(target.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, held)
}

func GetAdminUserSessions(c *gin.Context) {
	target, ok := resolveManagedUser(c)
	if !ok {
		return
	}
	sessions, err := service.ListConnectorSessions(target.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, sessions)
}

func RevokeAdminUserSession(c *gin.Context) {
	target, ok := resolveManagedUser(c)
	if !ok {
		return
	}
	sessionID := strings.TrimSpace(c.Param("sessionId"))
	if sessionID == "" {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if err := service.RevokeConnectorSession(target.Id, sessionID); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, target.Id, "user.session.revoke", map[string]interface{}{
		"session_id": sessionID,
	})
	common.ApiSuccess(c, nil)
}
