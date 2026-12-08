package service

import (
	"crypto/sha256"
	"encoding/base64"
	"testing"

	"github.com/stretchr/testify/assert"
)

func pkce(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

const testOAuthState = "0123456789012345678901"

func TestConnectRedirectValidation(t *testing.T) {
	valid := []string{"http://127.0.0.1:1/auth/callback", "http://127.0.0.1:65535/auth/callback", "http://127.0.0.1:1234/callback"}
	for _, redirect := range valid {
		assert.NoError(t, validateConnectRedirect(redirect), redirect)
	}
	invalid := []string{"https://127.0.0.1:1234/auth/callback", "http://localhost:1234/auth/callback", "http://127.0.0.1/auth/callback", "http://127.0.0.1:0/auth/callback", "http://127.0.0.1:1234/other", "http://127.0.0.1:1234/auth/callback?x=1"}
	for _, redirect := range invalid {
		assert.Error(t, validateConnectRedirect(redirect), redirect)
	}
}
