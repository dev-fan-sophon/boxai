package service

import (
	"crypto/sha256"
	"encoding/base64"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupConnectorAuthorizationTest(t *testing.T) *model.User {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Option{}, &model.ConnectorAuthorization{}, &model.ConnectorSession{}))
	old := model.DB
	model.DB = db
	connectorKeyCache = nil
	t.Cleanup(func() { model.DB = old; connectorKeyCache = nil })
	u := &model.User{Username: "connector", Email: "connector@example.com", Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(u).Error)
	return u
}

func pkce(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

const connectorTestState = "0123456789012345678901"

func TestConnectorRedirectValidation(t *testing.T) {
	valid := []string{"http://127.0.0.1:1/auth/callback", "http://127.0.0.1:65535/auth/callback", "http://127.0.0.1:1234/callback"}
	for _, redirect := range valid {
		assert.NoError(t, validateConnectorRedirect(redirect), redirect)
	}
	invalid := []string{"https://127.0.0.1:1234/auth/callback", "http://localhost:1234/auth/callback", "http://127.0.0.1/auth/callback", "http://127.0.0.1:0/auth/callback", "http://127.0.0.1:1234/other", "http://127.0.0.1:1234/auth/callback?x=1"}
	for _, redirect := range invalid {
		assert.Error(t, validateConnectorRedirect(redirect), redirect)
	}
}

func TestConnectorAuthorizationPKCEReplayAndLinkage(t *testing.T) {
	u := setupConnectorAuthorizationTest(t)
	verifier := "0123456789012345678901234567890123456789012"
	redirect := "http://127.0.0.1:49152/callback"
	a, err := CreateConnectorAuthorization(redirect, pkce(verifier), "S256", connectorTestState, "Laptop")
	require.NoError(t, err)
	var before int64
	require.NoError(t, model.DB.Model(&model.Token{}).Count(&before).Error)
	assert.Zero(t, before, "approval request must not create a relay token")
	code, _, err := DecideConnectorAuthorization(a.ID, u.Id, true)
	require.NoError(t, err)
	require.NotEmpty(t, code)
	_, _, _, _, err = ExchangeConnectorCode(code, verifier+"x", redirect)
	assert.ErrorIs(t, err, ErrConnectorInvalidGrant, "wrong verifier must not consume the code")
	access, refresh, apiKey, _, err := ExchangeConnectorCode(code, verifier, redirect)
	require.NoError(t, err)
	assert.NotEmpty(t, access)
	assert.NotEmpty(t, refresh)
	assert.Contains(t, apiKey, "sk-")
	_, _, _, _, err = ExchangeConnectorCode(code, verifier, redirect)
	assert.ErrorIs(t, err, ErrConnectorInvalidGrant)
	var session model.ConnectorSession
	require.NoError(t, model.DB.First(&session).Error)
	assert.NotZero(t, session.RelayTokenID)
	assert.NotEqual(t, refresh, session.RefreshHash)
}

func TestConnectorAuthorizationDenial(t *testing.T) {
	u := setupConnectorAuthorizationTest(t)
	verifier := "0123456789012345678901234567890123456789012"
	a, err := CreateConnectorAuthorization("http://127.0.0.1:9000/callback", pkce(verifier), "S256", connectorTestState, "Laptop")
	require.NoError(t, err)
	code, decided, err := DecideConnectorAuthorization(a.ID, u.Id, false)
	require.NoError(t, err)
	assert.Empty(t, code)
	assert.Equal(t, "denied", decided.Status)
	_, _, _, _, err = ExchangeConnectorCode(code, verifier, a.RedirectURI)
	assert.ErrorIs(t, err, ErrConnectorInvalidGrant)
}

func TestConnectorCodeExchangeRejectsUserDisabledAfterApproval(t *testing.T) {
	user := setupConnectorAuthorizationTest(t)
	verifier := "0123456789012345678901234567890123456789012"
	redirect := "http://127.0.0.1:49152/callback"
	authorization, err := CreateConnectorAuthorization(redirect, pkce(verifier), "S256", connectorTestState, "Laptop")
	require.NoError(t, err)
	code, _, err := DecideConnectorAuthorization(authorization.ID, user.Id, true)
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(user).Update("status", common.UserStatusDisabled).Error)

	access, refresh, apiKey, _, err := ExchangeConnectorCode(code, verifier, redirect)
	assert.ErrorIs(t, err, ErrConnectorInvalidGrant)
	assert.Empty(t, access)
	assert.Empty(t, refresh)
	assert.Empty(t, apiKey)
	var tokens, sessions int64
	require.NoError(t, model.DB.Model(&model.Token{}).Count(&tokens).Error)
	require.NoError(t, model.DB.Model(&model.ConnectorSession{}).Count(&sessions).Error)
	assert.Zero(t, tokens, "disabled accounts must not receive relay credentials")
	assert.Zero(t, sessions)
}

// Authorization requests left over from the retired Desktop client must not be
// approvable or redeemable through the connector flow.
func TestConnectorAuthorizationRejectsOtherClientRequests(t *testing.T) {
	u := setupConnectorAuthorizationTest(t)
	verifier := "0123456789012345678901234567890123456789012"
	redirect := "http://127.0.0.1:9100/auth/callback"
	retired := model.ConnectorAuthorization{ID: "retired-request", ClientID: "boxai-desktop", RedirectURI: redirect, CodeChallenge: pkce(verifier), State: connectorTestState, Status: "pending", ExpiresAt: common.GetTimestamp() + 600}
	require.NoError(t, model.DB.Create(&retired).Error)

	_, err := GetConnectorAuthorization(retired.ID)
	assert.ErrorIs(t, err, ErrConnectorInvalidGrant)
	_, _, err = DecideConnectorAuthorization(retired.ID, u.Id, true)
	assert.ErrorIs(t, err, ErrConnectorInvalidGrant)

	code := "approved-retired-code"
	codeHash := secretHash(code)
	approved := model.ConnectorAuthorization{ID: "retired-approved", ClientID: "boxai-desktop", RedirectURI: redirect, CodeChallenge: pkce(verifier), State: connectorTestState, Status: "approved", UserID: u.Id, CodeHash: &codeHash, ExpiresAt: common.GetTimestamp() + 600}
	require.NoError(t, model.DB.Create(&approved).Error)
	_, _, _, _, err = ExchangeConnectorCode(code, verifier, redirect)
	assert.ErrorIs(t, err, ErrConnectorInvalidGrant)
}

func TestConnectorAuthorizationIssuesDurableRelayKeyLinkedToRevocableSession(t *testing.T) {
	u := setupConnectorAuthorizationTest(t)
	verifier := "0123456789012345678901234567890123456789012"
	redirect := "http://127.0.0.1:9200/callback"

	a, err := CreateConnectorAuthorization(redirect, pkce(verifier), "S256", connectorTestState, "")
	require.NoError(t, err)
	assert.Equal(t, "BoxAI Connect", a.ClientName)
	code, _, err := DecideConnectorAuthorization(a.ID, u.Id, true)
	require.NoError(t, err)
	_, refresh, apiKey, _, err := ExchangeConnectorCode(code, verifier, redirect)
	require.NoError(t, err)
	require.NotEmpty(t, refresh)
	require.Contains(t, apiKey, "sk-")

	var session model.ConnectorSession
	require.NoError(t, model.DB.First(&session).Error)
	assert.Equal(t, ConnectClientID, session.ClientID)
	var relay model.Token
	require.NoError(t, model.DB.First(&relay, session.RelayTokenID).Error)
	assert.Equal(t, int64(-1), relay.ExpiredTime)
	assert.Equal(t, common.TokenStatusEnabled, relay.Status)
	assert.Equal(t, "BoxAI Connect", relay.Name)

	assert.ErrorIs(t, RevokeConnectorSessionByRelayToken(u.Id+1, session.RelayTokenID), ErrConnectorInvalidGrant)
	require.NoError(t, RevokeConnectorSessionByRelayToken(u.Id, session.RelayTokenID))
	require.NoError(t, model.DB.First(&session, "id = ?", session.ID).Error)
	assert.NotZero(t, session.RevokedAt)
	require.NoError(t, model.DB.First(&relay, session.RelayTokenID).Error)
	assert.Equal(t, common.TokenStatusDisabled, relay.Status)
}

func TestConnectorAuthorizationAllowsMultiplePendingAndDeniedRequests(t *testing.T) {
	u := setupConnectorAuthorizationTest(t)
	verifier := "0123456789012345678901234567890123456789012"
	redirect := "http://127.0.0.1:9001/callback"

	first, err := CreateConnectorAuthorization(redirect, pkce(verifier), "S256", connectorTestState, "First")
	require.NoError(t, err)
	second, err := CreateConnectorAuthorization(redirect, pkce(verifier), "S256", connectorTestState+"x", "Second")
	require.NoError(t, err)
	_, _, err = DecideConnectorAuthorization(first.ID, u.Id, false)
	require.NoError(t, err)
	_, _, err = DecideConnectorAuthorization(second.ID, u.Id, false)
	require.NoError(t, err)
	_, err = CreateConnectorAuthorization(redirect, pkce(verifier), "S256", connectorTestState+"y", "Third")
	require.NoError(t, err)
}
