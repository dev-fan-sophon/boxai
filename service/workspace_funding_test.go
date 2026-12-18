package service

import (
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func seedWorkspaceBilling(t *testing.T, userID int, teamQuota int64) int {
	t.Helper()
	require.NoError(t, model.DB.AutoMigrate(&model.Workspace{}, &model.WorkspaceMember{}, &model.WorkspaceUsage{}, &model.WorkspaceAuditEvent{}))
	t.Cleanup(func() {
		model.DB.Exec("DELETE FROM workspaces")
		model.DB.Exec("DELETE FROM workspace_members")
		model.DB.Exec("DELETE FROM workspace_usages")
		model.DB.Exec("DELETE FROM workspace_audit_events")
	})
	workspace := &model.Workspace{Name: "Acme", ShortName: "acme", Status: model.WorkspaceStatusActive, Quota: teamQuota}
	require.NoError(t, model.DB.Create(workspace).Error)
	require.NoError(t, model.DB.Create(&model.WorkspaceMember{WorkspaceId: workspace.Id, UserId: userID, Role: model.WorkspaceRoleMember}).Error)
	return workspace.Id
}

func TestEboxRequestsChargeTheTeamNotTheMember(t *testing.T) {
	truncate(t)
	const userID, tokenID = 7401, 7402
	seedUser(t, userID, 500)
	seedToken(t, tokenID, userID, "team-token", 10_000)
	workspaceID := seedWorkspaceBilling(t, userID, 1000)

	team := func() model.Workspace {
		var w model.Workspace
		require.NoError(t, model.DB.First(&w, workspaceID).Error)
		return w
	}
	wallet := func() int {
		var u model.User
		require.NoError(t, model.DB.First(&u, userID).Error)
		return u.Quota
	}
	info := func() *relaycommon.RelayInfo {
		return &relaycommon.RelayInfo{UserId: userID, TokenId: tokenID, TokenKey: "team-token", OriginModelName: "gpt-x"}
	}
	ebox, _ := gin.CreateTestContext(httptest.NewRecorder())
	ebox.Set(string(constant.ContextKeyWorkspaceFunding), true)

	session, apiErr := NewBillingSession(ebox, info(), 300)
	require.Nil(t, apiErr)
	assert.Equal(t, int64(700), team().Quota)
	require.NoError(t, model.DB.Model(&model.Workspace{}).Where("id = ?", workspaceID).Update("monthly_budget", 350).Error)
	require.Error(t, session.Reserve(351))
	require.NoError(t, session.Reserve(350))
	assert.Equal(t, int64(650), team().Quota)
	require.NoError(t, model.DB.Model(&model.Workspace{}).Where("id = ?", workspaceID).Update("monthly_budget", 0).Error)
	require.NoError(t, session.Settle(120))
	assert.Equal(t, int64(880), team().Quota)
	assert.Equal(t, int64(120), team().UsedQuota)
	assert.Equal(t, 500, wallet(), "the member's own wallet is untouched")

	var usage model.WorkspaceUsage
	require.NoError(t, model.DB.Where("workspace_id = ? AND user_id = ? AND model_name = ?", workspaceID, userID, "gpt-x").First(&usage).Error)
	assert.Equal(t, int64(120), usage.Quota)
	assert.Equal(t, int64(1), usage.Requests)

	// The same member's personal token on the main site uses their wallet.
	site, _ := gin.CreateTestContext(httptest.NewRecorder())
	session, apiErr = NewBillingSession(site, info(), 50)
	require.Nil(t, apiErr)
	require.NoError(t, session.Settle(50))
	assert.Equal(t, 450, wallet())
	assert.Equal(t, int64(880), team().Quota)

	// A monthly limit caps the member: the estimate runs on what is left of
	// the limit, then the next request is refused.
	require.NoError(t, model.DB.Model(&model.WorkspaceMember{}).Where("user_id = ?", userID).Update("monthly_limit", 200).Error)
	session, apiErr = NewBillingSession(ebox, info(), 1000)
	require.Nil(t, apiErr)
	assert.Equal(t, 80, session.GetPreConsumedQuota())
	require.NoError(t, session.Settle(80))
	_, apiErr = NewBillingSession(ebox, info(), 10)
	require.NotNil(t, apiErr)
	assert.Equal(t, types.ErrorCodeTeamMemberLimitExceeded, apiErr.GetErrorCode())
	assert.Equal(t, int64(800), team().Quota)

	// A disabled team pays for nothing.
	require.NoError(t, model.DB.Model(&model.WorkspaceMember{}).Where("user_id = ?", userID).Update("monthly_limit", 0).Error)
	require.NoError(t, model.DB.Model(&model.Workspace{}).Where("id = ?", workspaceID).Update("status", model.WorkspaceStatusDisabled).Error)
	_, apiErr = NewBillingSession(ebox, info(), 10)
	require.NotNil(t, apiErr)
	assert.Equal(t, types.ErrorCodeTeamFundingUnavailable, apiErr.GetErrorCode())
	assert.Equal(t, int64(800), team().Quota)

	// An empty team says so, rather than pointing at the member's wallet.
	require.NoError(t, model.DB.Model(&model.Workspace{}).Where("id = ?", workspaceID).
		Updates(map[string]any{"status": model.WorkspaceStatusActive, "quota": 0}).Error)
	_, apiErr = NewBillingSession(ebox, info(), 10)
	require.NotNil(t, apiErr)
	assert.Equal(t, types.ErrorCodeInsufficientTeamQuota, apiErr.GetErrorCode())
}

func TestTeamAsyncTaskReservesInFullAndRefunds(t *testing.T) {
	truncate(t)
	const userID, tokenID = 7411, 7412
	seedUser(t, userID, 0)
	seedToken(t, tokenID, userID, "team-task-token", 10_000)
	workspaceID := seedWorkspaceBilling(t, userID, 100)
	teamQuota := func() int64 {
		var w model.Workspace
		require.NoError(t, model.DB.First(&w, workspaceID).Error)
		return w.Quota
	}
	ebox, _ := gin.CreateTestContext(httptest.NewRecorder())
	ebox.Set(string(constant.ContextKeyWorkspaceFunding), true)
	task := func(id string) *relaycommon.RelayInfo {
		return &relaycommon.RelayInfo{UserId: userID, TokenId: tokenID, TokenKey: "team-task-token",
			OriginModelName: "video-x", RequestId: id, ForcePreConsume: true}
	}

	_, apiErr := NewBillingSession(ebox, task("too-big"), 150)
	require.NotNil(t, apiErr, "a task must reserve its full price")
	assert.Equal(t, types.ErrorCodeInsufficientTeamQuota, apiErr.GetErrorCode())
	assert.Equal(t, int64(100), teamQuota())

	session, apiErr := NewBillingSession(ebox, task("fits"), 60)
	require.Nil(t, apiErr)
	assert.Equal(t, int64(40), teamQuota())
	session.Refund(ebox)
	assert.Equal(t, int64(100), teamQuota())
}

func TestWorkspacePolicyAtJournalReservationAndSettlement(t *testing.T) {
	truncate(t)
	const userID = 7415
	seedUser(t, userID, 0)
	id := seedWorkspaceBilling(t, userID, 100)
	require.NoError(t, model.DB.Model(&model.Workspace{}).Where("id = ?", id).Update("allowed_models", `["allowed"]`).Error)
	in := model.BillingOperationInput{UserID: userID, BillingSource: model.WorkspaceBillingSource(id), ModelName: "other", IdempotencyKey: "initial-policy", Kind: model.BillingOperationInitial}
	_, _, err := model.ApplyBillingOperation(in)
	require.ErrorIs(t, err, model.ErrWorkspaceDisabled)
	in.ModelName = "allowed"
	_, _, err = model.ApplyBillingOperation(in)
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(&model.Workspace{}).Where("id = ?", id).Update("expires_at", 1).Error)
	in.Kind, in.IdempotencyKey, in.Delta = model.BillingOperationSettle, "settle-policy", 35
	_, _, err = model.ApplyBillingOperation(in)
	require.NoError(t, err)
	var team model.Workspace
	require.NoError(t, model.DB.First(&team, id).Error)
	assert.Equal(t, int64(65), team.Quota)
}

func TestServiceAccountRequestsChargeItsTeamUntilDeleted(t *testing.T) {
	truncate(t)
	const adminID = 7421
	seedUser(t, adminID, 0)
	workspaceID := seedWorkspaceBilling(t, adminID, 500)
	require.NoError(t, model.DB.Model(&model.WorkspaceMember{}).Where("user_id = ?", adminID).Update("role", model.WorkspaceRoleAdmin).Error)

	account, key, err := model.CreateWorkspaceServiceAccount(adminID, "ERP sync", "")
	require.NoError(t, err)
	require.NotEmpty(t, key)

	var svc model.User
	require.NoError(t, model.DB.First(&svc, account.UserId).Error)
	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ?", svc.Id).First(&token).Error)
	assert.Equal(t, "sk-"+token.Key, key)

	// A plain gateway request with the account's key: no Ebox flag at all.
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &relaycommon.RelayInfo{UserId: svc.Id, TokenId: token.Id, TokenKey: token.Key,
		OriginModelName: "gpt-x", UserSetting: svc.GetSetting()}
	session, apiErr := NewBillingSession(ctx, info, 40)
	require.Nil(t, apiErr)
	require.NoError(t, session.Settle(30))
	var w model.Workspace
	require.NoError(t, model.DB.First(&w, workspaceID).Error)
	assert.Equal(t, int64(470), w.Quota)

	usage, err := model.ListWorkspaceUsage(workspaceID, "2000-01-01")
	require.NoError(t, err)
	require.Len(t, usage, 1)
	assert.Equal(t, "ERP sync", usage[0].Username, "team views name a service account by its given name")

	members, err := model.ListWorkspaceMembers(workspaceID)
	require.NoError(t, err)
	for _, m := range members {
		assert.NotEqual(t, svc.Id, m.UserId, "service accounts are not listed as people")
	}
	assert.ErrorIs(t, model.RemoveWorkspaceMember(adminID, svc.Id, ""), model.ErrWorkspaceMemberNotFound)

	require.NoError(t, model.DeleteWorkspaceServiceAccount(adminID, svc.Id, ""))
	var count int64
	require.NoError(t, model.DB.Model(&model.Token{}).Where("user_id = ?", svc.Id).Count(&count).Error)
	assert.Zero(t, count, "the account's key no longer exists")
	require.NoError(t, model.DB.First(&svc, svc.Id).Error)
	assert.NotEqual(t, 1, svc.Status)
}
