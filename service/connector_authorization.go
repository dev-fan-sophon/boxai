package service

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"gorm.io/gorm"
)

// ConnectClientID is BoxAI Connect, the AI-client configurator under connect/.
// Legacy connector sessions carry it so ConnectorAuth accepts only them.
const ConnectClientID = "boxai-connect"

const (
	connectorAccessTokenTTL = time.Hour
	connectorSessionTTL     = 30 * 24 * time.Hour
)

var ErrConnectorInvalidGrant = errors.New("invalid connector grant")

func validPKCEValue(value string, minLength, maxLength int) bool {
	if len(value) < minLength || len(value) > maxLength {
		return false
	}
	for _, char := range value {
		if (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') ||
			(char >= '0' && char <= '9') || char == '-' || char == '.' || char == '_' || char == '~' {
			continue
		}
		return false
	}
	return true
}

func opaque(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
func secretHash(s string) string {
	h := sha256.Sum256([]byte(s))
	return base64.RawURLEncoding.EncodeToString(h[:])
}

// validateConnectorRedirect accepts only a loopback callback on an explicit
// port, at either the RFC 8252 /callback path or the older /auth/callback.
func validateConnectorRedirect(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return errors.New("invalid redirect_uri")
	}
	validPath := u.Path == "/auth/callback" || u.Path == "/callback"
	if u.Scheme != "http" || u.Hostname() != "127.0.0.1" || !validPath || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return errors.New("invalid redirect_uri")
	}
	_, p, err := net.SplitHostPort(u.Host)
	if err != nil {
		return errors.New("redirect_uri requires a port")
	}
	port, err := strconv.Atoi(p)
	if err != nil || port < 1 || port > 65535 {
		return errors.New("invalid redirect_uri port")
	}
	return nil
}

func CreateConnectorAuthorization(redirect, challenge, method, state, name string) (*model.ConnectorAuthorization, error) {
	if method != "S256" || len(challenge) != 43 || !validPKCEValue(state, 22, 128) {
		return nil, errors.New("invalid authorization request")
	}
	if _, err := base64.RawURLEncoding.DecodeString(challenge); err != nil {
		return nil, errors.New("invalid code_challenge")
	}
	if err := validateConnectorRedirect(redirect); err != nil {
		return nil, err
	}
	id, err := opaque(24)
	if err != nil {
		return nil, err
	}
	now := time.Now().Unix()
	a := &model.ConnectorAuthorization{ID: id, ClientID: ConnectClientID, RedirectURI: redirect, CodeChallenge: challenge, State: state, ClientName: strings.TrimSpace(name), Status: "pending", CreatedAt: now, ExpiresAt: now + 600}
	if a.ClientName == "" {
		a.ClientName = "BoxAI Connect"
	}
	if len(a.ClientName) > 100 {
		a.ClientName = a.ClientName[:100]
	}
	return a, model.DB.Create(a).Error
}

func GetConnectorAuthorization(id string) (*model.ConnectorAuthorization, error) {
	var a model.ConnectorAuthorization
	err := model.DB.Where("id = ?", id).First(&a).Error
	if err != nil || a.ExpiresAt <= time.Now().Unix() || a.ClientID != ConnectClientID {
		return nil, ErrConnectorInvalidGrant
	}
	return &a, nil
}

func DecideConnectorAuthorization(id string, userID int, approve bool) (string, *model.ConnectorAuthorization, error) {
	a, err := GetConnectorAuthorization(id)
	if err != nil {
		return "", nil, err
	}
	status := "denied"
	code := ""
	hash := ""
	if approve {
		status = "approved"
		code, err = opaque(32)
		if err != nil {
			return "", nil, err
		}
		hash = secretHash(code)
	}
	updates := map[string]any{"status": status, "user_id": userID}
	if approve {
		updates["code_hash"] = hash
	}
	r := model.DB.Model(&model.ConnectorAuthorization{}).Where("id = ? AND status = ? AND expires_at > ?", id, "pending", time.Now().Unix()).Updates(updates)
	if r.Error != nil {
		return "", nil, r.Error
	}
	if r.RowsAffected != 1 {
		return "", nil, ErrConnectorInvalidGrant
	}
	a.Status = status
	a.UserID = userID
	return code, a, nil
}

func ExchangeConnectorCode(code, verifier, redirect string) (access, refresh, apiKey string, expires int, err error) {
	if validateConnectorRedirect(redirect) != nil || !validPKCEValue(verifier, 43, 128) {
		return "", "", "", 0, ErrConnectorInvalidGrant
	}
	if _, err = loadConnectorSigningKey(); err != nil {
		return "", "", "", 0, err
	}
	challenge := secretHash(verifier)
	codeHash := secretHash(code)
	var user model.User
	var session model.ConnectorSession
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var a model.ConnectorAuthorization
		if e := tx.Where("code_hash = ? AND status = ? AND expires_at > ?", codeHash, "approved", time.Now().Unix()).First(&a).Error; e != nil {
			return ErrConnectorInvalidGrant
		}
		if a.RedirectURI != redirect || a.ClientID != ConnectClientID || subtle.ConstantTimeCompare([]byte(a.CodeChallenge), []byte(challenge)) != 1 {
			return ErrConnectorInvalidGrant
		}
		if e := tx.First(&user, a.UserID).Error; e != nil {
			return e
		}
		if user.Status != common.UserStatusEnabled {
			return ErrConnectorInvalidGrant
		}
		key, e := common.GenerateKey()
		if e != nil {
			return e
		}
		apiKey = key
		token := model.Token{UserId: a.UserID, Name: a.ClientName, Key: key, Status: common.TokenStatusEnabled, CreatedTime: common.GetTimestamp(), AccessedTime: common.GetTimestamp(), ExpiredTime: -1, UnlimitedQuota: true}
		if e = tx.Create(&token).Error; e != nil {
			return e
		}
		sid, e := opaque(24)
		if e != nil {
			return e
		}
		refresh, e = opaque(32)
		if e != nil {
			return e
		}
		now := time.Now().Unix()
		session = model.ConnectorSession{ID: sid, UserID: a.UserID, RelayTokenID: token.Id, ClientID: a.ClientID, ClientName: a.ClientName, RefreshHash: secretHash(refresh), CreatedAt: now, LastRefreshedAt: now, ExpiresAt: now + int64(connectorSessionTTL.Seconds())}
		if e = tx.Create(&session).Error; e != nil {
			return e
		}
		r := tx.Model(&model.ConnectorAuthorization{}).Where("id = ? AND status = ?", a.ID, "approved").Update("status", "consumed")
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected != 1 {
			return ErrConnectorInvalidGrant
		}
		return nil
	})
	if err != nil {
		return "", "", "", 0, err
	}
	access, err = issueConnectorToken(&user, session.RelayTokenID, connectorAccessTokenTTL, session.ID)
	return access, refresh, "sk-" + apiKey, int(connectorAccessTokenTTL.Seconds()), err
}

func ListConnectorSessions(userID int) ([]model.ConnectorSession, error) {
	var s []model.ConnectorSession
	err := model.DB.Where("user_id = ? AND revoked_at = 0", userID).Order("created_at desc").Find(&s).Error
	return s, err
}
func RevokeConnectorSession(userID int, id string) error {
	var relayKey string
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		var s model.ConnectorSession
		if e := tx.Where("id = ? AND user_id = ?", id, userID).First(&s).Error; e != nil {
			return e
		}
		var e error
		relayKey, e = revokeConnectorSessionInTx(tx, &s, time.Now().Unix())
		return e
	})
	if err == nil {
		err = model.InvalidateTokenCache(relayKey)
	}
	return err
}

// RevokeConnectorSessionByRelayToken lets a connector revoke itself using the
// durable relay credential already authenticated by middleware. Both ownership
// columns are matched, so an ordinary user token cannot name or revoke another
// user's connector session.
func RevokeConnectorSessionByRelayToken(userID, relayTokenID int) error {
	var relayKey string
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		var session model.ConnectorSession
		if err := tx.Where("user_id = ? AND relay_token_id = ? AND revoked_at = 0", userID, relayTokenID).First(&session).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrConnectorInvalidGrant
			}
			return err
		}
		var err error
		relayKey, err = revokeConnectorSessionInTx(tx, &session, time.Now().Unix())
		return err
	})
	if err == nil {
		err = model.InvalidateTokenCache(relayKey)
	}
	return err
}

func revokeConnectorSessionInTx(tx *gorm.DB, session *model.ConnectorSession, now int64) (string, error) {
	if err := tx.Model(&model.ConnectorSession{}).Where("id = ? AND user_id = ?", session.ID, session.UserID).Update("revoked_at", now).Error; err != nil {
		return "", err
	}
	var relay model.Token
	if err := tx.Where("id = ? AND user_id = ?", session.RelayTokenID, session.UserID).First(&relay).Error; err != nil {
		return "", err
	}
	if err := tx.Model(&model.Token{}).Where("id = ? AND user_id = ?", session.RelayTokenID, session.UserID).Update("status", common.TokenStatusDisabled).Error; err != nil {
		return "", err
	}
	return relay.Key, nil
}
