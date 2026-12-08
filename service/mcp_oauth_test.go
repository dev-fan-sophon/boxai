package service

import (
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupMCPOAuthTest(t *testing.T) *model.User {
	t.Helper()
	t.Setenv("CRYPTO_SECRET", "mcp-oauth-test-secret")
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.OAuthAuthorization{}))
	old := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = old })
	user := &model.User{Username: "mcp", Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(user).Error)
	return user
}

// The whole flow an MCP client runs: register, user approves, the code is
// redeemed once with the PKCE verifier for a key named after the client.
func TestMCPOAuthFlowMintsOneKeyPerApproval(t *testing.T) {
	user := setupMCPOAuthTest(t)
	const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"

	clientID, client, err := RegisterMCPClient("Claude Code", []string{"http://localhost:33418/callback"})
	require.NoError(t, err)
	assert.Equal(t, "Claude Code", client.Name)

	// Loopback redirects may come back on another port (RFC 8252 §7.3).
	const redirect = "http://localhost:51000/callback"
	a, err := CreateMCPAuthorization(clientID, redirect, challenge, "S256", "st")
	require.NoError(t, err)
	_, err = CreateMCPAuthorization(clientID, "https://evil.example/callback", challenge, "S256", "st")
	require.ErrorIs(t, err, ErrMCPInvalidClient)
	_, err = CreateMCPAuthorization(clientID+"x", redirect, challenge, "S256", "st")
	require.ErrorIs(t, err, ErrMCPInvalidClient)

	code, _, err := DecideOAuthAuthorization(OAuthAudienceMCP, a.ID, user.Id, true)
	require.NoError(t, err)

	_, err = ExchangeMCPCode(clientID, code, strings.Repeat("a", 43), redirect)
	require.ErrorIs(t, err, ErrOAuthInvalidGrant, "a wrong verifier must not redeem the code")
	key, err := ExchangeMCPCode(clientID, code, verifier, redirect)
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(key, "sk-"))
	_, err = ExchangeMCPCode(clientID, code, verifier, redirect)
	require.ErrorIs(t, err, ErrOAuthInvalidGrant, "a code is single-use")

	var tokens []model.Token
	require.NoError(t, model.DB.Find(&tokens).Error)
	require.Len(t, tokens, 1)
	assert.Equal(t, user.Id, tokens[0].UserId)
	assert.Equal(t, "MCP · Claude Code", tokens[0].Name)
	assert.Equal(t, strings.TrimPrefix(key, "sk-"), tokens[0].Key)
}

func TestMCPOAuthDeniedCodeCannotBeRedeemed(t *testing.T) {
	user := setupMCPOAuthTest(t)
	clientID, _, err := RegisterMCPClient("Cursor", []string{"cursor://anysphere.cursor-retrieval/oauth/callback"})
	require.NoError(t, err)
	a, err := CreateMCPAuthorization(clientID, "cursor://anysphere.cursor-retrieval/oauth/callback", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", "S256", "")
	require.NoError(t, err)
	code, decided, err := DecideOAuthAuthorization(OAuthAudienceMCP, a.ID, user.Id, false)
	require.NoError(t, err)
	assert.Empty(t, code)
	assert.Equal(t, "denied", decided.Status)
	_, _, err = DecideOAuthAuthorization(OAuthAudienceMCP, a.ID, user.Id, true)
	require.ErrorIs(t, err, ErrOAuthInvalidGrant, "a decided request cannot be approved later")
}

func TestMCPOAuthRegistrationRejectsUnsafeRedirects(t *testing.T) {
	setupMCPOAuthTest(t)
	for _, redirect := range []string{
		"http://example.com/callback",
		"javascript:alert(1)",
		"data:text/html,x",
		"https://example.com/cb#frag",
		"",
	} {
		_, _, err := RegisterMCPClient("x", []string{redirect})
		assert.ErrorIs(t, err, ErrMCPInvalidClient, redirect)
	}
	for _, redirect := range []string{
		"https://vscode.dev/redirect",
		"http://127.0.0.1:33418/",
		"http://[::1]:8080/callback",
		"cursor://anysphere.cursor-retrieval/oauth/callback",
	} {
		_, _, err := RegisterMCPClient("x", []string{redirect})
		assert.NoError(t, err, redirect)
	}
}
