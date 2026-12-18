package model

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func resetWorkspaceTables(t *testing.T) {
	t.Helper()
	tables := []any{&Workspace{}, &WorkspaceMember{}, &WorkspaceInvite{}, &WorkspaceAuditEvent{}}
	require.NoError(t, DB.AutoMigrate(tables...))
	clear := func() {
		for _, table := range tables {
			require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(table).Error)
		}
		require.NoError(t, DB.Unscoped().Where("id IN ?", []int{9101, 9102, 9103, 9104}).Delete(&User{}).Error)
	}
	clear()
	t.Cleanup(clear)
	for _, id := range []int{9101, 9102, 9103, 9104} {
		name := "ws" + string(rune('a'+id-9101))
		require.NoError(t, DB.Create(&User{Id: id, Username: name, Password: "x", Status: 1, AffCode: name}).Error)
	}
}

func TestWorkspacePlatformAdministration(t *testing.T) {
	resetWorkspaceTables(t)
	require.NoError(t, DB.AutoMigrate(&WorkspaceUsage{}))
	team, err := CreateWorkspace(9101, "Acme", "acme", "")
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, DB.Where("workspace_id = ?", team.Id).Delete(&WorkspaceUsage{}).Error) })
	_, code, err := CreateWorkspaceInvite(9101, WorkspaceRoleMember, 7, 1, "")
	require.NoError(t, err)
	_, err = AcceptWorkspaceInvite(9102, code, "")
	require.NoError(t, err)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", 9102).Update("email", "Lan@example.org").Error)
	other, err := CreateWorkspace(9103, "Other", "other", "")
	require.NoError(t, err)
	for _, keyword := range []string{"lan@EXAMPLE.org", "9102", "wsb"} {
		rows, total, err := ListWorkspacesForAdmin(keyword, 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		assert.Equal(t, int64(1), total)
		assert.Equal(t, team.Id, rows[0].Id)
		assert.Equal(t, "wsa", rows[0].Creator)
		assert.Equal(t, int64(2), rows[0].Members)
	}
	limit := int64(200)
	require.NoError(t, AddWorkspaceQuota(9104, team.Id, 800, "trial", ""))
	assert.ErrorIs(t, AdminUpdateWorkspaceMember(9104, other.Id, 9102, "", &limit, ""), ErrWorkspaceMemberNotFound)
	assert.ErrorIs(t, AdminUpdateWorkspaceMember(9104, team.Id, 9101, WorkspaceRoleMember, nil, ""), ErrWorkspaceLastAdmin)
	require.NoError(t, AdminUpdateWorkspaceMember(9104, team.Id, 9102, WorkspaceRoleAdmin, nil, ""))
	require.NoError(t, AdminUpdateWorkspaceMember(9104, team.Id, 9102, "", &limit, ""))
	require.NoError(t, ReserveWorkspaceQuota(team.Id, 9102, "test", 125))
	assert.ErrorIs(t, ReserveWorkspaceQuota(team.Id, 9102, "test", 76), ErrWorkspaceMemberLimit)
	detail, err := GetWorkspaceAdminDetail(team.Id)
	require.NoError(t, err)
	require.Len(t, detail.Usage, 1)
	assert.Equal(t, int64(125), detail.Usage[0].Quota)
	assert.Equal(t, int64(675), detail.Workspace.Quota)
	require.Len(t, detail.Members, 2)
	assert.Equal(t, WorkspaceRoleAdmin, detail.Members[1].Role)
	events, _, err := ListWorkspaceAuditEvents(team.Id, 0, 2)
	require.NoError(t, err)
	require.Len(t, events, 2)
	assert.Equal(t, "member.limit", events[0].Action)
	assert.Equal(t, 9104, events[0].ActorUserId)
	assert.Equal(t, 9102, events[0].TargetId)
	assert.Equal(t, "member.role", events[1].Action)
}

func TestWorkspaceShortNames(t *testing.T) {
	resetWorkspaceTables(t)

	for _, name := range []string{"ab", "-acme", "acme-", "ac--me", "xn--abc", "ac_me", "ạcme"} {
		_, err := CreateWorkspace(9101, "Acme", name, "")
		assert.ErrorIs(t, err, ErrWorkspaceShortNameInvalid, name)
	}
	for _, name := range []string{"www", "api", "console", "ebox", "doc-builder"} {
		_, err := CreateWorkspace(9101, "Acme", name, "")
		assert.ErrorIs(t, err, ErrWorkspaceShortNameTaken, name)
	}

	workspace, err := CreateWorkspace(9101, "  Acme Factory ", " Acme-VN ", "")
	require.NoError(t, err)
	assert.Equal(t, "acme-vn", workspace.ShortName, "short names are stored in lower case")
	assert.Equal(t, "Acme Factory", workspace.Name)

	_, err = CreateWorkspace(9102, "Other", "ACME-VN", "")
	assert.ErrorIs(t, err, ErrWorkspaceShortNameTaken, "names differing only in case collide")
}

func TestUserBelongsToOneWorkspace(t *testing.T) {
	resetWorkspaceTables(t)

	_, err := CreateWorkspace(9101, "Acme", "acme", "")
	require.NoError(t, err)
	_, err = CreateWorkspace(9101, "Second", "second", "")
	assert.ErrorIs(t, err, ErrWorkspaceAlreadyMember)

	_, err = CreateWorkspace(9102, "Beta", "beta", "")
	require.NoError(t, err)
	_, code, err := CreateWorkspaceInvite(9102, WorkspaceRoleMember, 7, 10, "")
	require.NoError(t, err)
	_, err = AcceptWorkspaceInvite(9101, code, "")
	assert.ErrorIs(t, err, ErrWorkspaceAlreadyMember, "a member of one workspace cannot join another")

	workspace, member, err := GetUserWorkspace(9101)
	require.NoError(t, err)
	assert.Equal(t, "acme", workspace.ShortName)
	assert.Equal(t, WorkspaceRoleAdmin, member.Role)
}

func TestWorkspaceKeepsOneAdmin(t *testing.T) {
	resetWorkspaceTables(t)

	_, err := CreateWorkspace(9101, "Acme", "acme", "")
	require.NoError(t, err)
	_, code, err := CreateWorkspaceInvite(9101, WorkspaceRoleMember, 7, 10, "")
	require.NoError(t, err)
	_, err = AcceptWorkspaceInvite(9102, code, "")
	require.NoError(t, err)

	assert.ErrorIs(t, RemoveWorkspaceMember(9101, 9101, ""), ErrWorkspaceLastAdmin)
	assert.ErrorIs(t, SetWorkspaceMemberRole(9101, 9101, WorkspaceRoleMember, ""), ErrWorkspaceLastAdmin)

	// A member cannot manage others, but can always leave.
	assert.ErrorIs(t, RemoveWorkspaceMember(9102, 9101, ""), ErrWorkspaceAdminRequired)
	assert.ErrorIs(t, SetWorkspaceMemberRole(9102, 9102, WorkspaceRoleAdmin, ""), ErrWorkspaceAdminRequired)
	_, _, err = CreateWorkspaceInvite(9102, WorkspaceRoleMember, 7, 10, "")
	assert.ErrorIs(t, err, ErrWorkspaceAdminRequired)

	require.NoError(t, SetWorkspaceMemberRole(9101, 9102, WorkspaceRoleAdmin, ""))
	events, _, err := ListWorkspaceAuditEvents(mustWorkspaceId(t, 9101), 0, 1)
	require.NoError(t, err)
	require.Len(t, events, 1)
	assert.Equal(t, "member → admin", events[0].Detail, "the audit log records the role before and after")
	assert.Equal(t, "wsb", events[0].TargetUsername)
	require.NoError(t, RemoveWorkspaceMember(9101, 9101, ""), "the first admin may leave once another admin exists")
	workspace, _, err := GetUserWorkspace(9101)
	require.NoError(t, err)
	assert.Nil(t, workspace)

	members, err := ListWorkspaceMembers(mustWorkspaceId(t, 9102))
	require.NoError(t, err)
	require.Len(t, members, 1)
	assert.Equal(t, 9102, members[0].UserId)
	assert.Equal(t, WorkspaceRoleAdmin, members[0].Role)
}

func mustWorkspaceId(t *testing.T, userId int) int {
	t.Helper()
	workspace, _, err := GetUserWorkspace(userId)
	require.NoError(t, err)
	require.NotNil(t, workspace)
	return workspace.Id
}

func TestWorkspaceInviteLimits(t *testing.T) {
	resetWorkspaceTables(t)

	_, err := CreateWorkspace(9101, "Acme", "acme", "")
	require.NoError(t, err)
	_, _, err = CreateWorkspaceInvite(9101, WorkspaceRoleMember, 31, 1, "")
	assert.ErrorIs(t, err, ErrWorkspaceInviteLimits)
	_, _, err = CreateWorkspaceInvite(9101, "owner", 7, 1, "")
	assert.ErrorIs(t, err, ErrWorkspaceRoleInvalid)

	// A one-use link admits one person and then stops working.
	_, once, err := CreateWorkspaceInvite(9101, WorkspaceRoleMember, 7, 1, "")
	require.NoError(t, err)
	_, err = AcceptWorkspaceInvite(9102, once, "")
	require.NoError(t, err)
	_, err = AcceptWorkspaceInvite(9103, once, "")
	assert.ErrorIs(t, err, ErrWorkspaceInviteInvalid)

	// A revoked link and an expired link admit no one.
	revoked, revokedCode, err := CreateWorkspaceInvite(9101, WorkspaceRoleMember, 7, 5, "")
	require.NoError(t, err)
	require.NoError(t, RevokeWorkspaceInvite(9101, revoked.Id, ""))
	_, err = AcceptWorkspaceInvite(9103, revokedCode, "")
	assert.ErrorIs(t, err, ErrWorkspaceInviteInvalid)

	expired, expiredCode, err := CreateWorkspaceInvite(9101, WorkspaceRoleMember, 7, 5, "")
	require.NoError(t, err)
	require.NoError(t, DB.Model(expired).Update("expires_at", time.Now().Add(-time.Minute).Unix()).Error)
	_, err = AcceptWorkspaceInvite(9103, expiredCode, "")
	assert.ErrorIs(t, err, ErrWorkspaceInviteInvalid)

	// A disabled workspace admits no one, even with a valid link.
	_, adminCode, err := CreateWorkspaceInvite(9101, WorkspaceRoleAdmin, 7, 5, "")
	require.NoError(t, err)
	workspaceId := mustWorkspaceId(t, 9101)
	require.NoError(t, SetWorkspaceStatus(1, workspaceId, WorkspaceStatusDisabled, ""))
	_, err = AcceptWorkspaceInvite(9103, adminCode, "")
	assert.ErrorIs(t, err, ErrWorkspaceDisabled)
	require.NoError(t, SetWorkspaceStatus(1, workspaceId, WorkspaceStatusActive, ""))
	_, err = AcceptWorkspaceInvite(9103, adminCode, "")
	require.NoError(t, err)
	_, member, err := GetUserWorkspace(9103)
	require.NoError(t, err)
	assert.Equal(t, WorkspaceRoleAdmin, member.Role, "the link's role is the joiner's role")

	invites, err := ListWorkspaceInvites(workspaceId)
	require.NoError(t, err)
	require.Len(t, invites, 1, "used-up, revoked, and expired links are not listed")
	assert.Equal(t, 1, invites[0].Uses)
}

func TestDeleteWorkspaceReleasesMembersAndName(t *testing.T) {
	resetWorkspaceTables(t)

	_, err := CreateWorkspace(9101, "Acme", "acme", "")
	require.NoError(t, err)
	_, code, err := CreateWorkspaceInvite(9101, WorkspaceRoleMember, 7, 5, "")
	require.NoError(t, err)
	_, err = AcceptWorkspaceInvite(9102, code, "")
	require.NoError(t, err)
	workspaceId := mustWorkspaceId(t, 9101)

	assert.ErrorIs(t, DeleteWorkspace(9102, ""), ErrWorkspaceAdminRequired)
	require.NoError(t, DeleteWorkspace(9101, ""))

	for _, userId := range []int{9101, 9102} {
		workspace, _, err := GetUserWorkspace(userId)
		require.NoError(t, err)
		assert.Nil(t, workspace)
	}
	_, err = CreateWorkspace(9102, "Acme again", "acme", "")
	require.NoError(t, err, "a deleted workspace's short name is free again")

	events, _, err := ListWorkspaceAuditEvents(workspaceId, 0, 50)
	require.NoError(t, err)
	actions := make([]string, 0, len(events))
	for _, event := range events {
		actions = append(actions, event.Action)
	}
	assert.Equal(t, []string{"workspace.delete", "member.join", "invite.create", "workspace.create"}, actions,
		"the audit log outlives the workspace")
}
