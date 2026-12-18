package controller

import (
	"errors"
	"strconv"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting/system_setting"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

var workspaceUserErrors = []error{
	model.ErrWorkspaceNameInvalid, model.ErrWorkspaceShortNameInvalid, model.ErrWorkspaceShortNameTaken,
	model.ErrWorkspaceAlreadyMember, model.ErrWorkspaceNotMember, model.ErrWorkspaceAdminRequired,
	model.ErrWorkspaceDisabled, model.ErrWorkspaceMemberNotFound, model.ErrWorkspaceLastAdmin,
	model.ErrWorkspaceRoleInvalid, model.ErrWorkspaceInviteInvalid, model.ErrWorkspaceInviteLimits,
}

// respondWorkspaceError shows the workspace rules' own messages, which the
// Ebox web app translates, and hides database errors behind a generic one.
func respondWorkspaceError(c *gin.Context, err error) {
	for _, known := range workspaceUserErrors {
		if errors.Is(err, known) {
			common.ApiErrorMsg(c, known.Error())
			return
		}
	}
	common.SysError("workspace request failed: " + err.Error())
	common.ApiErrorMsg(c, "workspace service is unavailable, try again")
}

func bindWorkspaceBody(c *gin.Context, body any) bool {
	if err := common.DecodeJson(c.Request.Body, body); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return false
	}
	return true
}

// requireWorkspace loads the caller's workspace and membership, answering
// the request itself when the caller has none.
func requireWorkspace(c *gin.Context, adminOnly bool) (*model.Workspace, *model.WorkspaceMember, bool) {
	workspace, member, err := model.GetUserWorkspace(c.GetInt("id"))
	if err != nil {
		respondWorkspaceError(c, err)
		return nil, nil, false
	}
	if workspace == nil {
		respondWorkspaceError(c, model.ErrWorkspaceNotMember)
		return nil, nil, false
	}
	if adminOnly && member.Role != model.WorkspaceRoleAdmin {
		respondWorkspaceError(c, model.ErrWorkspaceAdminRequired)
		return nil, nil, false
	}
	return workspace, member, true
}

func GetSelfWorkspace(c *gin.Context) {
	workspace, member, err := model.GetUserWorkspace(c.GetInt("id"))
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	if workspace == nil {
		common.ApiSuccess(c, gin.H{"workspace": nil, "role": ""})
		return
	}
	common.ApiSuccess(c, gin.H{"workspace": workspace, "role": member.Role, "quota_per_unit": common.QuotaPerUnit,
		"monthly_limit": member.MonthlyLimit, "month_used": workspaceMemberMonthUsed(member)})
}

// workspaceMemberMonthUsed is the member's spend this UTC month.
func workspaceMemberMonthUsed(member *model.WorkspaceMember) int64 {
	if member.MonthKey != time.Now().UTC().Format("2006-01") {
		return 0
	}
	return member.MonthUsed
}

func CreateSelfWorkspace(c *gin.Context) {
	// Creating a workspace opens Ebox to everyone it invites, so during the
	// pilot only users on the Ebox allowlist may create one.
	if !system_setting.AgentAllowed(c.GetInt("id"), c.GetInt("role")) {
		common.ApiErrorMsg(c, "Ebox is in a limited pilot; ask BoxAI to enable your account")
		return
	}
	var body struct {
		Name      string `json:"name"`
		ShortName string `json:"short_name"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	workspace, err := model.CreateWorkspace(c.GetInt("id"), body.Name, body.ShortName, c.ClientIP())
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"workspace": workspace, "role": model.WorkspaceRoleAdmin})
}

func UpdateSelfWorkspace(c *gin.Context) {
	var body struct {
		Name string `json:"name"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	workspace, err := model.RenameWorkspace(c.GetInt("id"), body.Name, c.ClientIP())
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"workspace": workspace, "role": model.WorkspaceRoleAdmin})
}

func DeleteSelfWorkspace(c *gin.Context) {
	if err := model.DeleteWorkspace(c.GetInt("id"), c.ClientIP()); err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func ListSelfWorkspaceMembers(c *gin.Context) {
	workspace, _, ok := requireWorkspace(c, false)
	if !ok {
		return
	}
	members, err := model.ListWorkspaceMembers(workspace.Id)
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, members)
}

func workspaceUserIdParam(c *gin.Context) (int, bool) {
	id, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid user id")
		return 0, false
	}
	return id, true
}

func UpdateSelfWorkspaceMember(c *gin.Context) {
	userId, ok := workspaceUserIdParam(c)
	if !ok {
		return
	}
	var body struct {
		Role string `json:"role"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	if err := model.SetWorkspaceMemberRole(c.GetInt("id"), userId, body.Role, c.ClientIP()); err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func RemoveSelfWorkspaceMember(c *gin.Context) {
	userId, ok := workspaceUserIdParam(c)
	if !ok {
		return
	}
	if err := model.RemoveWorkspaceMember(c.GetInt("id"), userId, c.ClientIP()); err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func ListSelfWorkspaceInvites(c *gin.Context) {
	workspace, _, ok := requireWorkspace(c, true)
	if !ok {
		return
	}
	invites, err := model.ListWorkspaceInvites(workspace.Id)
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, invites)
}

func CreateSelfWorkspaceInvite(c *gin.Context) {
	var body struct {
		Role    string `json:"role"`
		Days    int    `json:"days"`
		MaxUses int    `json:"max_uses"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	invite, code, err := model.CreateWorkspaceInvite(c.GetInt("id"), body.Role, body.Days, body.MaxUses, c.ClientIP())
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"invite": invite, "code": code})
}

func RevokeSelfWorkspaceInvite(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid invite id")
		return
	}
	if err := model.RevokeWorkspaceInvite(c.GetInt("id"), id, c.ClientIP()); err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// The invite code travels in request bodies, never in URLs the gateway logs.
type workspaceInviteCodeBody struct {
	Code string `json:"code"`
}

func PreviewWorkspaceInvite(c *gin.Context) {
	var body workspaceInviteCodeBody
	if !bindWorkspaceBody(c, &body) {
		return
	}
	workspace, invite, err := model.PreviewWorkspaceInvite(body.Code)
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	// The person who made the link, so an invitee knows who asked them in.
	invitedBy := ""
	if inviter, err := model.GetUserById(invite.CreatedBy, false); err == nil && inviter != nil {
		invitedBy = inviter.DisplayName
		if invitedBy == "" {
			invitedBy = inviter.Username
		}
	}
	common.ApiSuccess(c, gin.H{
		"name":       workspace.Name,
		"short_name": workspace.ShortName,
		"role":       invite.Role,
		"expires_at": invite.ExpiresAt,
		"invited_by": invitedBy,
	})
}

func JoinWorkspace(c *gin.Context) {
	var body workspaceInviteCodeBody
	if !bindWorkspaceBody(c, &body) {
		return
	}
	workspace, err := model.AcceptWorkspaceInvite(c.GetInt("id"), body.Code, c.ClientIP())
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	_, member, err := model.GetUserWorkspace(c.GetInt("id"))
	if err != nil || member == nil {
		respondWorkspaceError(c, errors.Join(errors.New("joined workspace not found"), err))
		return
	}
	common.ApiSuccess(c, gin.H{"workspace": workspace, "role": member.Role})
}

func ListSelfWorkspaceAudit(c *gin.Context) {
	workspace, _, ok := requireWorkspace(c, true)
	if !ok {
		return
	}
	page := common.GetPageQuery(c)
	events, total, err := model.ListWorkspaceAuditEvents(workspace.Id, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(events)
	common.ApiSuccess(c, page)
}

func AdminListWorkspaces(c *gin.Context) {
	page := common.GetPageQuery(c)
	workspaces, total, err := model.ListWorkspacesForAdmin(c.Query("keyword"), page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(workspaces)
	common.ApiSuccess(c, page)
}

func AdminWorkspaceDetail(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid workspace id")
		return
	}
	detail, err := model.GetWorkspaceAdminDetail(id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		common.ApiErrorMsg(c, "workspace not found")
		return
	}
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	page := common.GetPageQuery(c)
	events, total, err := model.ListWorkspaceAuditEvents(id, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(events)
	common.ApiSuccess(c, gin.H{"detail": detail, "audit": page})
}

func AdminUpdateWorkspaceMember(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid workspace id")
		return
	}
	userID, ok := workspaceUserIdParam(c)
	if !ok {
		return
	}
	var body struct {
		Role  string `json:"role"`
		Limit *int64 `json:"monthly_limit"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	if (body.Role != "") == (body.Limit != nil) {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	if body.Limit != nil && (*body.Limit < 0 || common.ValidateWalletQuota(int(*body.Limit)) != nil) {
		common.ApiErrorMsg(c, "invalid monthly limit")
		return
	}
	err = model.AdminUpdateWorkspaceMember(c.GetInt("id"), id, userID, body.Role, body.Limit, c.ClientIP())
	if errors.Is(err, gorm.ErrRecordNotFound) {
		common.ApiErrorMsg(c, "workspace not found")
		return
	}
	if err != nil {
		respondWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func AdminSetWorkspaceStatus(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid workspace id")
		return
	}
	var body struct {
		Status int `json:"status"`
	}
	if !bindWorkspaceBody(c, &body) {
		return
	}
	if err := model.SetWorkspaceStatus(c.GetInt("id"), id, body.Status, c.ClientIP()); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "workspace not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}
