package service

import (
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupAdminMCPTest(t *testing.T) (admin, member *model.User) {
	t.Helper()
	t.Setenv("CRYPTO_SECRET", "admin-mcp-test-secret")
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.OAuthAuthorization{}, &model.AdminMCPGrant{}, &model.AdminMCPSecret{}))
	old := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = old })
	admin = &model.User{Username: "admin", AffCode: "a1", Role: common.RoleAdminUser, Status: common.UserStatusEnabled}
	member = &model.User{Username: "member", AffCode: "m1", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(admin).Error)
	require.NoError(t, db.Create(member).Error)
	return admin, member
}

// Admin MCP grants only administrators, never mints a relay key, does not
// accept user MCP clients, and stops working once the admin is demoted.
func TestAdminMCPGrantIsAdminOnlyAndSeparateFromUserMCP(t *testing.T) {
	admin, member := setupAdminMCPTest(t)
	const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	const redirect = "http://localhost:51000/callback"

	userClientID, _, err := RegisterMCPClient("Claude Code", []string{redirect})
	require.NoError(t, err)
	_, err = CreateAdminMCPAuthorization(userClientID, redirect, challenge, "S256", "")
	require.ErrorIs(t, err, ErrMCPInvalidClient, "a user MCP client_id must not start admin OAuth")

	clientID, _, err := RegisterAdminMCPClient("Claude Code", []string{redirect})
	require.NoError(t, err)
	_, err = CreateMCPAuthorization(clientID, redirect, challenge, "S256", "")
	require.ErrorIs(t, err, ErrMCPInvalidClient, "an admin MCP client_id must not start user OAuth")

	denied, err := CreateAdminMCPAuthorization(clientID, redirect, challenge, "S256", "")
	require.NoError(t, err)
	_, _, err = DecideOAuthAuthorization(OAuthAudienceAdminMCP, denied.ID, member.Id, true)
	require.ErrorIs(t, err, ErrOAuthInsufficientRole)

	a, err := CreateAdminMCPAuthorization(clientID, redirect, challenge, "S256", "")
	require.NoError(t, err)
	code, _, err := DecideOAuthAuthorization(OAuthAudienceAdminMCP, a.ID, admin.Id, true)
	require.NoError(t, err)
	token, err := ExchangeAdminMCPCode(clientID, code, verifier, redirect)
	require.NoError(t, err)

	var keys int64
	require.NoError(t, model.DB.Model(&model.Token{}).Count(&keys).Error)
	assert.Zero(t, keys, "admin MCP must not mint relay keys")

	_, user, err := AuthenticateAdminMCPToken(token)
	require.NoError(t, err)
	assert.Equal(t, admin.Id, user.Id)

	require.NoError(t, model.DB.Model(&model.User{}).Where("id = ?", admin.Id).Update("role", common.RoleCommonUser).Error)
	_, _, err = AuthenticateAdminMCPToken(token)
	require.ErrorIs(t, err, ErrAdminMCPNotAdmin, "a demoted admin loses access at once")
}

// A secret opens only for the admin who entered it, and is stored sealed.
func TestAdminMCPSecretIsSealedAndBoundToItsAdmin(t *testing.T) {
	admin, member := setupAdminMCPTest(t)
	request, err := CreateAdminMCPSecretRequest(admin.Id, 1, "Claude Code", "OpenAI key")
	require.NoError(t, err)

	_, err = ResolveAdminMCPSecret(request.ID, admin.Id, 1)
	require.ErrorIs(t, err, ErrAdminMCPSecretPending)
	require.Error(t, StoreAdminMCPSecret(request.ID, member.Id, "sk-other"), "another user cannot fill the request")

	require.NoError(t, StoreAdminMCPSecret(request.ID, admin.Id, "sk-live-123"))
	var stored model.AdminMCPSecret
	require.NoError(t, model.DB.First(&stored, "id = ?", request.ID).Error)
	assert.NotContains(t, stored.Sealed, "sk-live-123")

	_, err = ResolveAdminMCPSecret(request.ID, admin.Id, 2)
	require.ErrorIs(t, err, ErrAdminMCPSecretNotFound)
	value, err := ResolveAdminMCPSecret(request.ID, admin.Id, 1)
	require.NoError(t, err)
	assert.Equal(t, "sk-live-123", value)
	_, err = ResolveAdminMCPSecret(request.ID, member.Id, 1)
	require.ErrorIs(t, err, ErrAdminMCPSecretNotFound)
}

// A confirmation code approves exactly one grant, operation and argument set.
func TestAdminMCPConfirmationCodeBindsGrantOperationAndArgs(t *testing.T) {
	t.Setenv("CRYPTO_SECRET", "admin-mcp-test-secret")
	expiresAt := time.Now().Add(time.Minute).Unix()
	code, err := AdminMCPConfirmationCode(7, "DeleteChannel", `{"path":{"id":2}}`, expiresAt)
	require.NoError(t, err)

	assert.True(t, VerifyAdminMCPConfirmationCode(code, 7, "DeleteChannel", `{"path":{"id":2}}`))
	assert.False(t, VerifyAdminMCPConfirmationCode(code, 7, "DeleteChannel", `{"path":{"id":1}}`))
	assert.False(t, VerifyAdminMCPConfirmationCode(code, 8, "DeleteChannel", `{"path":{"id":2}}`))
	assert.False(t, VerifyAdminMCPConfirmationCode(code, 7, "DeleteUser", `{"path":{"id":2}}`))

	expired, err := AdminMCPConfirmationCode(7, "DeleteChannel", `{"path":{"id":2}}`, time.Now().Add(-time.Second).Unix())
	require.NoError(t, err)
	assert.False(t, VerifyAdminMCPConfirmationCode(expired, 7, "DeleteChannel", `{"path":{"id":2}}`))
}

// A request or code of one audience is invisible to every other audience, so
// an admin approval can never be decided or redeemed through the user MCP.
func TestOAuthAuthorizationAudiencesAreIsolated(t *testing.T) {
	admin, _ := setupAdminMCPTest(t)
	const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	const redirect = "http://localhost:51000/callback"

	clientID, _, err := RegisterAdminMCPClient("Claude Code", []string{redirect})
	require.NoError(t, err)
	a, err := CreateAdminMCPAuthorization(clientID, redirect, challenge, "S256", "")
	require.NoError(t, err)

	_, err = GetOAuthAuthorization(OAuthAudienceMCP, a.ID)
	require.ErrorIs(t, err, ErrOAuthInvalidGrant)
	_, _, err = DecideOAuthAuthorization(OAuthAudienceMCP, a.ID, admin.Id, true)
	require.ErrorIs(t, err, ErrOAuthInvalidGrant)

	code, _, err := DecideOAuthAuthorization(OAuthAudienceAdminMCP, a.ID, admin.Id, true)
	require.NoError(t, err)
	_, err = ExchangeMCPCode(clientID, code, verifier, redirect)
	require.ErrorIs(t, err, ErrOAuthInvalidGrant, "an admin code must not mint a user MCP key")
	_, err = ExchangeAdminMCPCode(clientID, code, verifier, redirect)
	require.NoError(t, err, "the failed cross-audience attempt must not consume the code")
}

// A disabled account can neither approve nor redeem in any audience.
func TestOAuthDecisionRequiresEnabledUser(t *testing.T) {
	admin, _ := setupAdminMCPTest(t)
	const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	const redirect = "http://localhost:51000/callback"
	clientID, _, err := RegisterAdminMCPClient("Claude Code", []string{redirect})
	require.NoError(t, err)
	a, err := CreateAdminMCPAuthorization(clientID, redirect, challenge, "S256", "")
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(admin).Update("status", common.UserStatusDisabled).Error)
	_, _, err = DecideOAuthAuthorization(OAuthAudienceAdminMCP, a.ID, admin.Id, true)
	require.ErrorIs(t, err, ErrOAuthInvalidGrant)
}
