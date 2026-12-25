package model

import (
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWorkspaceEnterpriseMembership(t *testing.T) {
	resetWorkspaceTables(t)
	_, err := AdminCreateWorkspace(9104, 0, "Missing", "missing", "")
	require.ErrorIs(t, err, ErrWorkspaceInvalidUser)
	team, err := AdminCreateWorkspace(9104, 9101, "Acme", "acme", "")
	require.NoError(t, err)
	assert.Equal(t, 9101, team.CreatedBy)
	other, err := CreateWorkspace(9103, "Other", "other", "")
	require.NoError(t, err)
	assert.ErrorIs(t, AdminAddWorkspaceMember(9104, team.Id, 9103, WorkspaceRoleMember, ""), ErrWorkspaceAlreadyMember)
	assert.ErrorIs(t, AdminRemoveWorkspaceMember(9104, other.Id, 9101, ""), ErrWorkspaceMemberNotFound)
	assert.ErrorIs(t, AdminRemoveWorkspaceMember(9104, team.Id, 9101, ""), ErrWorkspaceLastAdmin)
	assert.ErrorIs(t, AdminAddWorkspaceMember(9104, team.Id, 9102, WorkspaceRoleService, ""), ErrWorkspaceRoleInvalid)
	require.NoError(t, AdminAddWorkspaceMember(9104, team.Id, 9102, WorkspaceRoleAdmin, ""))
	require.NoError(t, DB.Model(&User{}).Where("id = ?", 9102).Update("status", common.UserStatusDisabled).Error)
	assert.ErrorIs(t, AdminRemoveWorkspaceMember(9104, team.Id, 9101, ""), ErrWorkspaceLastAdmin)
	assert.ErrorIs(t, AdminUpdateWorkspaceMember(9104, team.Id, 9101, WorkspaceRoleMember, nil, ""), ErrWorkspaceLastAdmin)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", 9102).Update("status", common.UserStatusEnabled).Error)
	limit := int64(123)
	item := WorkspaceMemberLimit{UserID: 9101, MonthlyLimit: &limit}
	for _, batch := range [][]WorkspaceMemberLimit{nil, {item, item}, {{UserID: 9101}}, make([]WorkspaceMemberLimit, 101)} {
		assert.ErrorIs(t, AdminSetWorkspaceMemberLimits(9104, team.Id, batch, ""), ErrWorkspaceInvalidLimits)
	}
	batch := []WorkspaceMemberLimit{item, {UserID: 9103, MonthlyLimit: &limit}}
	assert.ErrorIs(t, AdminSetWorkspaceMemberLimits(9104, team.Id, batch, ""), ErrWorkspaceMemberNotFound)
	_, owner, err := GetUserWorkspace(9101)
	require.NoError(t, err)
	require.NotNil(t, owner)
	assert.Zero(t, owner.MonthlyLimit)
	batch[1].UserID = 9102
	require.NoError(t, AdminSetWorkspaceMemberLimits(9104, team.Id, batch, ""))
	require.NoError(t, AdminRemoveWorkspaceMember(9104, team.Id, 9101, ""))
	members, err := ListWorkspaceMembers(team.Id)
	require.NoError(t, err)
	require.Len(t, members, 1)
	assert.Equal(t, 9102, members[0].UserId)
	assert.Equal(t, limit, members[0].MonthlyLimit)
	events, _, err := ListWorkspaceAuditEvents(team.Id, 0, 10)
	require.NoError(t, err)
	require.Len(t, events, 5)
	for i, action := range []string{"member.remove", "member.limit", "member.limit", "member.add", "workspace.create"} {
		assert.Equal(t, 9104, events[i].ActorUserId)
		assert.Equal(t, action, events[i].Action)
	}
}

func TestWorkspaceEnterpriseBilling(t *testing.T) {
	resetWorkspaceTables(t)
	require.NoError(t, DB.AutoMigrate(&WorkspaceUsage{}))
	team, err := AdminCreateWorkspace(9104, 9101, "Acme", "acme", "")
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, DB.Where("workspace_id = ?", team.Id).Delete(&WorkspaceUsage{}).Error) })
	require.NoError(t, AdminAddWorkspaceMember(9104, team.Id, 9102, WorkspaceRoleMember, ""))
	require.NoError(t, AddWorkspaceQuota(9104, team.Id, 500, "", ""))
	require.NoError(t, ReserveWorkspaceQuota(team.Id, 9102, "before", 80))
	require.NoError(t, AdminRemoveWorkspaceMember(9104, team.Id, 9102, ""))
	budget, threshold, plan := int64(100), int64(400), "Enterprise"
	policy := WorkspacePolicyUpdate{Plan: &plan, MonthlyBudget: &budget, LowBalanceThreshold: &threshold, AllowedModels: &[]string{"chat"}}
	require.NoError(t, AdminSetWorkspacePolicy(9104, team.Id, policy, ""))
	for _, invalid := range []WorkspacePolicyUpdate{{}, {AllowedModels: &[]string{"", "chat"}}, {MonthlyBudget: new(int64(common.MaxWalletQuota + 1))}} {
		assert.ErrorIs(t, AdminSetWorkspacePolicy(9104, team.Id, invalid, ""), ErrWorkspaceInvalidPolicy)
	}
	available, err := WorkspaceAvailableQuota(team.Id, 9101)
	require.NoError(t, err)
	assert.Equal(t, int64(20), available)
	assert.ErrorIs(t, ReserveWorkspaceQuota(team.Id, 9101, "before", 0), ErrWorkspaceDisabled)
	// Ebox's background models pass the allowlist, but not the budget.
	for _, small := range []string{"glm-5.3-flash", "deepseek-v4.1-flash"} {
		assert.ErrorIs(t, ReserveWorkspaceQuota(team.Id, 9101, small, 21), ErrWorkspaceQuotaInsufficient)
	}
	assert.ErrorIs(t, ReserveWorkspaceQuota(team.Id, 9101, "chat", 21), ErrWorkspaceQuotaInsufficient)
	require.NoError(t, ReserveWorkspaceQuota(team.Id, 9101, "chat", 20))
	_, err = WorkspaceAvailableQuota(team.Id, 9101)
	assert.ErrorIs(t, err, ErrWorkspaceQuotaInsufficient)
	now := time.Now().UTC()
	overview, err := GetWorkspaceOverview(now)
	require.NoError(t, err)
	assert.Equal(t, WorkspaceOverview{Total: 1, Active: 1, Members: 1, Quota: 400, MonthUsed: 100, MonthRequests: 2, Alerts: 1}, *overview)
	rows, total, err := ListWorkspaceAlerts(now, 0, 10)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, []string{"low_balance", "budget_exhausted"}, rows[0].Alerts)
	assert.Equal(t, []string{"chat"}, rows[0].AllowedModels)
	nextMonth := time.Date(now.Year(), now.Month()+1, 1, 0, 0, 0, 0, time.UTC)
	available, err = rows[0].Workspace.availableBalance(DB, nextMonth.Add(-time.Second).In(time.FixedZone("ICT", 7*3600)))
	assert.ErrorIs(t, err, ErrWorkspaceQuotaInsufficient)
	assert.Zero(t, available)
	available, err = rows[0].Workspace.availableBalance(DB, nextMonth)
	require.NoError(t, err)
	assert.Equal(t, budget, available)
	require.NoError(t, AdminSetWorkspacePolicy(9104, team.Id, WorkspacePolicyUpdate{ExpiresAt: new(int64(1))}, ""))
	ws, _, err := GetUserWorkspace(9101)
	require.NoError(t, err)
	require.NotNil(t, ws)
	assert.Equal(t, WorkspaceStatusDisabled, ws.Status)
	assert.ErrorIs(t, ReserveWorkspaceQuota(team.Id, 9101, "chat", 1), ErrWorkspaceDisabled)
	require.NoError(t, AdjustWorkspaceQuota(team.Id, 9102, "before", 5))
	require.NoError(t, AdjustWorkspaceQuota(team.Id, 9102, "before", -15))
	detail, err := GetWorkspaceAdminDetail(team.Id)
	require.NoError(t, err)
	assert.Equal(t, plan, detail.Workspace.Plan)
	assert.Equal(t, []string{"expired"}, detail.Alerts)
	assert.Equal(t, int64(90), detail.MonthUsed)
	day := now.Format(time.DateOnly)
	daily, err := ListWorkspaceDailyUsage(team.Id, day, day)
	require.NoError(t, err)
	assert.Equal(t, []WorkspaceDailyUsage{{Day: day, Quota: 90, Requests: 2}}, daily)
	require.NoError(t, AdminSetWorkspacePolicy(9104, team.Id, WorkspacePolicyUpdate{ExpiresAt: new(int64), AllowedModels: &[]string{}}, ""))
	require.NoError(t, ReserveWorkspaceQuota(team.Id, 9101, "before", 10))
}
