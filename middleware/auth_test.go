package middleware

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/service/authz"
	"github.com/gin-contrib/sessions"
	"github.com/gin-contrib/sessions/cookie"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupSessionAuthTestDB(t *testing.T) *gorm.DB {
	t.Helper()

	previousDB := model.DB
	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}))
	model.DB = db

	t.Cleanup(func() {
		model.DB = previousDB
		sqlDB, dbErr := db.DB()
		if dbErr == nil {
			require.NoError(t, sqlDB.Close())
		}
	})
	return db
}

func TestTokenAuthDistinguishesQuotaFromInvalidCredentials(t *testing.T) {
	previousDB, previousPath := model.DB, common.SQLitePath
	previousMaster, previousRedis := common.IsMasterNode, common.RedisEnabled
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	t.Setenv("SQL_DSN", "local")
	common.SQLitePath = ":memory:"
	common.IsMasterNode = false
	common.RedisEnabled = false
	require.NoError(t, model.InitDB())
	db := model.DB
	t.Cleanup(func() {
		model.DB, common.SQLitePath = previousDB, previousPath
		common.IsMasterNode, common.RedisEnabled = previousMaster, previousRedis
		common.SetDatabaseTypes(previousMainType, previousLogType)
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&model.Token{}))
	for i, tc := range []struct {
		name                      string
		status, quota, wantStatus int
	}{
		{"empty", common.TokenStatusEnabled, 0, 403},
		{"exhausted", common.TokenStatusExhausted, 0, 403},
		{"disabled", common.TokenStatusDisabled, 0, 401},
		{"expired", common.TokenStatusExpired, 0, 401},
	} {
		t.Run(tc.name, func(t *testing.T) {
			key := fmt.Sprintf("fundingauth%d", i)
			require.NoError(t, db.Create(&model.Token{UserId: 1, Key: key, Status: tc.status, RemainQuota: tc.quota, ExpiredTime: -1}).Error)
			router := gin.New()
			router.GET("/v1/models", TokenAuth(), func(c *gin.Context) { t.Error("rejected token reached handler") })
			request := httptest.NewRequest("GET", "/v1/models", nil)
			request.Header.Set("Authorization", "Bearer sk-"+key)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, request)
			assert.Equal(t, tc.wantStatus, w.Code)
			if tc.wantStatus == 403 {
				assert.Contains(t, w.Body.String(), `"code":"pre_consume_token_quota_failed"`)
				assert.Contains(t, w.Body.String(), "API token settings")
			} else {
				assert.NotContains(t, w.Body.String(), "pre_consume_token_quota_failed")
			}
			assert.NotContains(t, w.Body.String(), "top up")
		})
	}
}

func performStaleRoleRequest(t *testing.T, dbRole int, status int) (*httptest.ResponseRecorder, bool) {
	t.Helper()

	db := setupSessionAuthTestDB(t)
	require.NoError(t, db.Create(&model.User{
		Id:       2,
		Username: "root@example.com",
		Password: "password",
		Role:     dbRole,
		Status:   status,
		Group:    "current-group",
	}).Error)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(sessions.Sessions("session", cookie.NewStore([]byte("session-auth-test"))))
	router.GET("/login", func(c *gin.Context) {
		session := sessions.Default(c)
		session.Set("id", 2)
		session.Set("username", "root@example.com")
		session.Set("role", common.RoleAdminUser)
		session.Set("status", common.UserStatusEnabled)
		session.Set("group", "stale-group")
		require.NoError(t, session.Save())
		c.Status(http.StatusNoContent)
	})

	handlerCalled := false
	router.GET(
		"/protected",
		AdminAuth(),
		RequirePermission(authz.ChannelSensitiveWrite),
		func(c *gin.Context) {
			handlerCalled = true
			c.JSON(http.StatusOK, gin.H{
				"role":       c.GetInt("role"),
				"group":      c.GetString("group"),
				"user_group": c.GetString("user_group"),
			})
		},
	)

	loginRecorder := httptest.NewRecorder()
	router.ServeHTTP(loginRecorder, httptest.NewRequest(http.MethodGet, "/login", nil))
	require.Equal(t, http.StatusNoContent, loginRecorder.Code)

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/protected", nil)
	request.Header.Set("New-Api-User", "2")
	for _, sessionCookie := range loginRecorder.Result().Cookies() {
		request.AddCookie(sessionCookie)
	}
	router.ServeHTTP(recorder, request)
	return recorder, handlerCalled
}

func TestSessionAuthUsesPromotedDatabaseRole(t *testing.T) {
	recorder, handlerCalled := performStaleRoleRequest(
		t,
		common.RoleRootUser,
		common.UserStatusEnabled,
	)

	require.True(t, handlerCalled)
	require.Equal(t, http.StatusOK, recorder.Code)
	assert.JSONEq(t, `{"role":100,"group":"current-group","user_group":"current-group"}`, recorder.Body.String())
}

func TestSessionAuthRejectsSensitiveWriteAfterDemotion(t *testing.T) {
	recorder, handlerCalled := performStaleRoleRequest(
		t,
		common.RoleAdminUser,
		common.UserStatusEnabled,
	)

	assert.False(t, handlerCalled)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestSessionAuthRejectsUserDisabledAfterLogin(t *testing.T) {
	recorder, handlerCalled := performStaleRoleRequest(
		t,
		common.RoleRootUser,
		common.UserStatusDisabled,
	)

	assert.False(t, handlerCalled)
	assert.Equal(t, http.StatusOK, recorder.Code)
}

func TestUserSessionAuthAllowsCookieWithoutNewApiUserHeader(t *testing.T) {
	db := setupSessionAuthTestDB(t)
	require.NoError(t, db.Create(&model.User{
		Id:       7,
		Username: "media@example.com",
		Password: "password",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(sessions.Sessions("session", cookie.NewStore([]byte("session-auth-test"))))
	router.GET("/login", func(c *gin.Context) {
		session := sessions.Default(c)
		session.Set("id", 7)
		session.Set("username", "media@example.com")
		session.Set("role", common.RoleCommonUser)
		session.Set("status", common.UserStatusEnabled)
		session.Set("group", "default")
		require.NoError(t, session.Save())
		c.Status(http.StatusNoContent)
	})

	handlerCalled := false
	router.GET("/media", UserSessionAuth(), func(c *gin.Context) {
		handlerCalled = true
		c.JSON(http.StatusOK, gin.H{"id": c.GetInt("id")})
	})

	loginRecorder := httptest.NewRecorder()
	router.ServeHTTP(loginRecorder, httptest.NewRequest(http.MethodGet, "/login", nil))
	require.Equal(t, http.StatusNoContent, loginRecorder.Code)

	// No New-Api-User header — mirrors browser <img src=".../content">.
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/media", nil)
	for _, sessionCookie := range loginRecorder.Result().Cookies() {
		request.AddCookie(sessionCookie)
	}
	router.ServeHTTP(recorder, request)

	require.True(t, handlerCalled)
	require.Equal(t, http.StatusOK, recorder.Code)
	assert.JSONEq(t, `{"id":7}`, recorder.Body.String())
}

func TestUserSessionAuthRejectsMissingSession(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(sessions.Sessions("session", cookie.NewStore([]byte("session-auth-test"))))
	handlerCalled := false
	router.GET("/media", UserSessionAuth(), func(c *gin.Context) {
		handlerCalled = true
		c.Status(http.StatusOK)
	})

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/media", nil))

	assert.False(t, handlerCalled)
	assert.Equal(t, http.StatusUnauthorized, recorder.Code)
}

// setupTokenAuthTestDB opens an in-memory main database with users and tokens.
func setupTokenAuthTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB, previousPath := model.DB, common.SQLitePath
	previousMaster, previousRedis := common.IsMasterNode, common.RedisEnabled
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	t.Setenv("SQL_DSN", "local")
	common.SQLitePath = ":memory:"
	common.IsMasterNode = false
	common.RedisEnabled = false
	require.NoError(t, model.InitDB())
	db := model.DB
	t.Cleanup(func() {
		model.DB, common.SQLitePath = previousDB, previousPath
		common.IsMasterNode, common.RedisEnabled = previousMaster, previousRedis
		common.SetDatabaseTypes(previousMainType, previousLogType)
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}))
	return db
}

// Deleting an account soft-deletes the user but leaves its API keys in place;
// those keys must be rejected as invalid, not reported as a database failure.
func TestTokenAuthRejectsKeysOfDeletedUser(t *testing.T) {
	db := setupTokenAuthTestDB(t)
	user := model.User{Username: "deleted-key-owner", Password: "password123", Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, db.Create(&user).Error)
	key := "deletedownerkey0123456789abcdefghijklmnopqrstuvwx"
	require.NoError(t, db.Create(&model.Token{
		UserId: user.Id, Key: key, Name: "owner key", Status: common.TokenStatusEnabled,
		ExpiredTime: -1, UnlimitedQuota: true,
	}).Error)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.GET("/v1/models", TokenAuth(), func(c *gin.Context) { c.Status(http.StatusOK) })
	router.GET("/api/usage/token", TokenAuthReadOnly(), func(c *gin.Context) { c.Status(http.StatusOK) })
	request := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer sk-"+key)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}

	paths := []string{"/v1/models", "/api/usage/token"}
	for _, path := range paths {
		assert.Equal(t, http.StatusOK, request(path).Code, path)
	}
	require.NoError(t, model.DeleteUserById(user.Id))
	for _, path := range paths {
		assert.Equal(t, http.StatusUnauthorized, request(path).Code, path)
	}
}

// Read-only key queries (usage, logs) must honour the key's IP allow-list
// exactly like relay requests do.
func TestTokenAuthReadOnlyEnforcesTokenIPAllowList(t *testing.T) {
	db := setupTokenAuthTestDB(t)
	user := model.User{Username: "ip-limited-owner", Password: "password123", Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, db.Create(&user).Error)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.GET("/v1/models", TokenAuth(), func(c *gin.Context) { c.Status(http.StatusOK) })
	router.GET("/api/usage/token", TokenAuthReadOnly(), func(c *gin.Context) { c.Status(http.StatusOK) })

	for i, tc := range []struct {
		allowIps   string
		wantStatus int
	}{
		{"10.0.0.0/8", http.StatusForbidden},
		{"192.0.2.1", http.StatusOK}, // httptest's default RemoteAddr
	} {
		allowIps := tc.allowIps
		key := fmt.Sprintf("iplimitedkey%d", i)
		require.NoError(t, db.Create(&model.Token{
			UserId: user.Id, Key: key, Name: "ip key", Status: common.TokenStatusEnabled,
			ExpiredTime: -1, UnlimitedQuota: true, AllowIps: &allowIps,
		}).Error)
		for _, path := range []string{"/v1/models", "/api/usage/token"} {
			req := httptest.NewRequest(http.MethodGet, path, nil)
			req.Header.Set("Authorization", "Bearer sk-"+key)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)
			assert.Equal(t, tc.wantStatus, w.Code, "%s allow=%s", path, allowIps)
		}
	}
}

func TestUserAuthAcceptsBoxAIUserAndLegacyFallback(t *testing.T) {
	db := setupTokenAuthTestDB(t)
	require.NoError(t, db.Create(&model.User{
		Id:       2,
		Username: "regular@example.com",
		Password: "password123",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)
	gin.SetMode(gin.TestMode)

	for _, tc := range []struct {
		name       string
		boxaiUser  string
		legacyUser string
		wantCode   int
	}{
		{name: "BoxAI-User only", boxaiUser: "2", wantCode: http.StatusOK},
		{name: "New-Api-User fallback", legacyUser: "2", wantCode: http.StatusOK},
		{name: "BoxAI-User takes precedence over mismatched legacy header", boxaiUser: "2", legacyUser: "999", wantCode: http.StatusOK},
		{name: "neither header returns 401", wantCode: http.StatusUnauthorized},
		{name: "mismatched BoxAI-User returns 401", boxaiUser: "999", legacyUser: "2", wantCode: http.StatusUnauthorized},
	} {
		t.Run(tc.name, func(t *testing.T) {
			router := gin.New()
			router.Use(sessions.Sessions("session", cookie.NewStore([]byte("user-auth-header-test"))))
			router.GET("/login", func(c *gin.Context) {
				session := sessions.Default(c)
				session.Set("id", 2)
				session.Set("username", "regular@example.com")
				session.Set("role", common.RoleCommonUser)
				session.Set("status", common.UserStatusEnabled)
				session.Set("group", "default")
				require.NoError(t, session.Save())
				c.Status(http.StatusNoContent)
			})
			router.GET("/self", UserAuth(), func(c *gin.Context) {
				c.Status(http.StatusOK)
			})

			loginRec := httptest.NewRecorder()
			router.ServeHTTP(loginRec, httptest.NewRequest(http.MethodGet, "/login", nil))
			require.Equal(t, http.StatusNoContent, loginRec.Code)

			req := httptest.NewRequest(http.MethodGet, "/self", nil)
			for _, sessionCookie := range loginRec.Result().Cookies() {
				req.AddCookie(sessionCookie)
			}
			if tc.boxaiUser != "" {
				req.Header.Set("BoxAI-User", tc.boxaiUser)
			}
			if tc.legacyUser != "" {
				req.Header.Set("New-Api-User", tc.legacyUser)
			}
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			assert.Equal(t, tc.wantCode, rec.Code)
		})
	}
}


// A session keeps the status the user had at login; TokenOrUserAuth (video
// content, media proxy) must read the live account so a ban applies at once.
func TestTokenOrUserAuthRejectsSessionOfUserBannedAfterLogin(t *testing.T) {
	db := setupSessionAuthTestDB(t)
	require.NoError(t, db.Create(&model.User{
		Id:       9,
		Username: "viewer@example.com",
		Password: "password",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(sessions.Sessions("session", cookie.NewStore([]byte("session-auth-test"))))
	router.GET("/login", func(c *gin.Context) {
		session := sessions.Default(c)
		session.Set("id", 9)
		session.Set("username", "viewer@example.com")
		session.Set("status", common.UserStatusEnabled)
		require.NoError(t, session.Save())
		c.Status(http.StatusNoContent)
	})
	handlerCalled := false
	router.GET("/v1/videos/1/content", TokenOrUserAuth(), func(c *gin.Context) {
		handlerCalled = true
		c.JSON(http.StatusOK, gin.H{"id": c.GetInt("id")})
	})

	loginRecorder := httptest.NewRecorder()
	router.ServeHTTP(loginRecorder, httptest.NewRequest(http.MethodGet, "/login", nil))
	require.Equal(t, http.StatusNoContent, loginRecorder.Code)
	request := func() *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/v1/videos/1/content", nil)
		for _, sessionCookie := range loginRecorder.Result().Cookies() {
			req.AddCookie(sessionCookie)
		}
		router.ServeHTTP(recorder, req)
		return recorder
	}

	enabled := request()
	require.True(t, handlerCalled)
	assert.JSONEq(t, `{"id":9}`, enabled.Body.String())

	require.NoError(t, db.Model(&model.User{}).Where("id = ?", 9).Update("status", common.UserStatusDisabled).Error)
	handlerCalled = false
	banned := request()
	assert.False(t, handlerCalled)
	assert.Contains(t, banned.Body.String(), `"success":false`)
}

// Admin MCP and user MCP credentials never cross: an admin grant token is not
// a relay key for /mcp, and a relay key is not accepted at /admin-mcp.
func TestAdminMCPAndUserMCPCredentialsAreNotInterchangeable(t *testing.T) {
	t.Setenv("CRYPTO_SECRET", "admin-mcp-middleware-test")
	db := setupTokenAuthTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.OAuthAuthorization{}, &model.AdminMCPGrant{}))
	admin := model.User{Id: 5, Username: "admin", AffCode: "a5", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&model.Token{UserId: admin.Id, Name: "MCP · x", Key: "relaykey0123456789abcdefghijklmn", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}).Error)

	const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	const redirect = "http://localhost:51000/callback"
	clientID, _, err := service.RegisterAdminMCPClient("Claude Code", []string{redirect})
	require.NoError(t, err)
	a, err := service.CreateAdminMCPAuthorization(clientID, redirect, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", "S256", "")
	require.NoError(t, err)
	code, _, err := service.DecideOAuthAuthorization(service.OAuthAudienceAdminMCP, a.ID, admin.Id, true)
	require.NoError(t, err)
	adminToken, err := service.ExchangeAdminMCPCode(clientID, code, verifier, redirect)
	require.NoError(t, err)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.POST("/mcp", TokenAuth(), func(c *gin.Context) { c.Status(http.StatusOK) })
	router.POST("/admin-mcp", AdminMCPAuth(func(*gin.Context) string { return "meta" }), func(c *gin.Context) { c.Status(http.StatusOK) })
	call := func(path, bearer string) int {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, path, nil)
		request.Header.Set("Authorization", "Bearer "+bearer)
		router.ServeHTTP(recorder, request)
		return recorder.Code
	}

	assert.Equal(t, http.StatusOK, call("/admin-mcp", adminToken))
	assert.Equal(t, http.StatusUnauthorized, call("/mcp", adminToken))
	assert.Equal(t, http.StatusOK, call("/mcp", "sk-relaykey0123456789abcdefghijklmn"))
	assert.Equal(t, http.StatusUnauthorized, call("/admin-mcp", "sk-relaykey0123456789abcdefghijklmn"))
}
