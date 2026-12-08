package service

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"math/big"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting/system_setting"
	"github.com/golang-jwt/jwt/v5"
)

// connectorSigningKeyOption is the persisted option name of the existing
// signing key; it is kept so the published JWKS key does not change.
const connectorSigningKeyOption = "DesktopSigningPrivateKey"

// ConnectorClaims is the payload of the session access token the legacy
// connector exchange returns as a compatibility field. Its signature can be
// verified through the public JWKS endpoint.
type ConnectorClaims struct {
	jwt.RegisteredClaims
	Email     string `json:"email,omitempty"`
	Username  string `json:"username,omitempty"`
	TokenType string `json:"typ"`
	// RelayTokenId ties the session to the relay API key issued alongside it.
	RelayTokenId int    `json:"tid"`
	SessionID    string `json:"sid,omitempty"`
}

type connectorSigningKey struct {
	private *rsa.PrivateKey
	kid     string
}

var (
	connectorKeyOnce  sync.Mutex
	connectorKeyCache *connectorSigningKey
)

func loadConnectorSigningKey() (*connectorSigningKey, error) {
	connectorKeyOnce.Lock()
	defer connectorKeyOnce.Unlock()
	if connectorKeyCache != nil {
		return connectorKeyCache, nil
	}
	stored, err := model.GetOrCreatePrivateOption(connectorSigningKeyOption, generateConnectorSigningKeyPEM)
	if err != nil {
		return nil, err
	}
	if stored == "" {
		return nil, errors.New("connector signing key is unavailable")
	}
	block, _ := pem.Decode([]byte(stored))
	if block == nil {
		return nil, errors.New("connector signing key is not valid PEM")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	private, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return nil, errors.New("connector signing key is not an RSA key")
	}
	kid, err := connectorKeyID(&private.PublicKey)
	if err != nil {
		return nil, err
	}
	connectorKeyCache = &connectorSigningKey{private: private, kid: kid}
	return connectorKeyCache, nil
}

func generateConnectorSigningKeyPEM() (string, error) {
	private, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return "", err
	}
	der, err := x509.MarshalPKCS8PrivateKey(private)
	if err != nil {
		return "", err
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})), nil
}

func connectorKeyID(public *rsa.PublicKey) (string, error) {
	der, err := x509.MarshalPKIXPublicKey(public)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(der)
	return base64.RawURLEncoding.EncodeToString(sum[:])[:16], nil
}

func connectorIssuer() string {
	addr := strings.TrimSpace(system_setting.ServerAddress)
	if addr == "" {
		return "boxai"
	}
	return strings.TrimSuffix(addr, "/")
}

func issueConnectorToken(user *model.User, relayTokenId int, ttl time.Duration, sessionID string) (string, error) {
	key, err := loadConnectorSigningKey()
	if err != nil {
		return "", err
	}
	now := time.Now()
	claims := ConnectorClaims{
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    connectorIssuer(),
			Subject:   strconv.Itoa(user.Id),
			Audience:  jwt.ClaimStrings{connectorIssuer() + "/connector"},
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
		Email:        user.Email,
		Username:     user.Username,
		TokenType:    "access",
		RelayTokenId: relayTokenId,
		SessionID:    sessionID,
	}
	claims.ID = randomJWTID()
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	token.Header["kid"] = key.kid
	return token.SignedString(key.private)
}

func randomJWTID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return strconv.FormatInt(time.Now().UnixNano(), 36)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

type jsonWebKey struct {
	Kty string `json:"kty"`
	Use string `json:"use"`
	Alg string `json:"alg"`
	Kid string `json:"kid"`
	N   string `json:"n"`
	E   string `json:"e"`
}

type jsonWebKeySet struct {
	Keys []jsonWebKey `json:"keys"`
}

// ConnectorJWKS exposes the public half of the signing key so connector
// session access tokens can be verified without calling back here.
func ConnectorJWKS() (any, error) {
	key, err := loadConnectorSigningKey()
	if err != nil {
		return nil, err
	}
	public := key.private.PublicKey
	return jsonWebKeySet{Keys: []jsonWebKey{{
		Kty: "RSA",
		Use: "sig",
		Alg: "RS256",
		Kid: key.kid,
		N:   base64.RawURLEncoding.EncodeToString(public.N.Bytes()),
		E:   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(public.E)).Bytes()),
	}}}, nil
}
