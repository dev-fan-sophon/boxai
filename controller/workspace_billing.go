package controller

import (
	"errors"
	"strconv"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

var workspaceBillingUserErrors = []error{
	model.ErrWorkspaceServiceAccountName, model.ErrWorkspaceServiceAccountLimit,
}

func respondWorkspaceBillingError(c *gin.Context, err error) {
	for _, known := range workspaceBillingUserErrors {
		if errors.Is(err, known) {
			common.ApiErrorMsg(c, known.Error())
			return
		}
	}
	respondWorkspaceError(c, err)
}

// SetSelfWorkspaceMemberLimit sets a member's or service account's monthly
// spending limit in quota; 0 removes it.
func SetSelfWorkspaceMemberLimit(c *gin.Context) {
	userId, ok := workspaceUserIdParam(c)
	if !ok {
		return
	}
	var body struct {
		MonthlyLimit int64 `json:"monthly_limit"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	if body.MonthlyLimit < 0 || common.ValidateWalletQuota(int(body.MonthlyLimit)) != nil {
		common.ApiErrorMsg(c, "invalid monthly limit")
		return
	}
	if err := model.SetWorkspaceMemberLimit(c.GetInt("id"), userId, body.MonthlyLimit, c.ClientIP()); err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// GetSelfWorkspaceUsage returns the team's daily usage per member and model
// for the last `days` days (default 30, at most 90).
func GetSelfWorkspaceUsage(c *gin.Context) {
	workspace, _, ok := requireWorkspace(c, true)
	if !ok {
		return
	}
	days, _ := strconv.Atoi(c.DefaultQuery("days", "30"))
	if days < 1 || days > 90 {
		days = 30
	}
	since := time.Now().UTC().AddDate(0, 0, -(days - 1)).Format("2006-01-02")
	rows, err := model.ListWorkspaceUsage(workspace.Id, since)
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"since": since, "rows": rows})
}

func ListSelfWorkspaceServiceAccounts(c *gin.Context) {
	workspace, _, ok := requireWorkspace(c, true)
	if !ok {
		return
	}
	accounts, err := model.ListWorkspaceServiceAccounts(workspace.Id)
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, accounts)
}

func CreateSelfWorkspaceServiceAccount(c *gin.Context) {
	var body struct {
		Name string `json:"name"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	account, key, err := model.CreateWorkspaceServiceAccount(c.GetInt("id"), body.Name, c.ClientIP())
	if err != nil {
		respondWorkspaceBillingError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"account": account, "key": key})
}

func DeleteSelfWorkspaceServiceAccount(c *gin.Context) {
	userId, ok := workspaceUserIdParam(c)
	if !ok {
		return
	}
	if err := model.DeleteWorkspaceServiceAccount(c.GetInt("id"), userId, c.ClientIP()); err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// AdminAddWorkspaceQuota tops up (or, negative, corrects) a team's balance.
func AdminAddWorkspaceQuota(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid workspace id")
		return
	}
	var body struct {
		Quota int64  `json:"quota"`
		Note  string `json:"note"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	if err := model.AddWorkspaceQuota(c.GetInt("id"), id, body.Quota, body.Note, c.ClientIP()); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "workspace not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}
