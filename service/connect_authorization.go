package service

import (
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"gorm.io/gorm"
)

// BoxAI Connect signs in through the Connect audience of the authorization
// code server: a loopback redirect, PKCE, and an ordinary relay key in return.

// connectOAuthClientID is the fixed public client BoxAI Connect signs in as.
const connectOAuthClientID = "boxai-connect"

func CreateConnectAuthorization(redirect, challenge, method, state, name string) (*model.OAuthAuthorization, error) {
	if len(challenge) != 43 || !validPKCEValue(state, 22, 128) || validateConnectorRedirect(redirect) != nil {
		return nil, ErrOAuthInvalidGrant
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = "BoxAI Connect"
	}
	if len(name) > 100 {
		return nil, ErrOAuthInvalidGrant
	}
	return createOAuthAuthorization(OAuthAudienceConnect, connectOAuthClientID, name, redirect, challenge, method, state)
}

// ExchangeConnectCode redeems an approved code once for a new relay key.
func ExchangeConnectCode(code, verifier, redirect string) (string, error) {
	var key string
	err := redeemOAuthCode(OAuthAudienceConnect, connectOAuthClientID, code, verifier, redirect, func(tx *gorm.DB, user *model.User, _ *model.OAuthAuthorization) error {
		var err error
		key, err = common.GenerateKey()
		if err != nil {
			return err
		}
		now := common.GetTimestamp()
		return tx.Create(&model.Token{UserId: user.Id, Name: "BoxAI Connect", Key: key, Status: common.TokenStatusEnabled, CreatedTime: now, AccessedTime: now, ExpiredTime: -1, UnlimitedQuota: true}).Error
	})
	if err != nil {
		return "", err
	}
	return "sk-" + key, nil
}
