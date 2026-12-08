package router

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-contrib/sessions"
	"github.com/gin-contrib/sessions/cookie"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// TestUserOperationsRoutesRegister guards the user operations API surface, where
// a static segment (`/stats/...`) and a parameter segment (`/:id/profile`) are
// siblings. A conflicting registration panics at process start, so this failure
// mode has to be caught before deployment rather than at boot.
func TestUserOperationsRoutesRegister(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	require.NotPanics(t, func() { SetApiRouter(engine) })

	registered := map[string]bool{}
	for _, route := range engine.Routes() {
		registered[route.Method+" "+route.Path] = true
	}

	for _, path := range []string{
		"GET /api/playground/video-capabilities",
		"GET /api/playground/image-capabilities",
		"GET /api/v1/connector/manifest",
		"GET /api/v1/connector/authorize",
		"POST /api/v1/connector/token",
		"GET /api/v1/connector/provisioning",
		"POST /api/v1/connector/revoke",
		"GET /api/admin/connector/mcp-servers",
		"POST /api/admin/connector/mcp-servers",
		"PUT /api/admin/connector/mcp-servers/:id",
		"DELETE /api/admin/connector/mcp-servers/:id",
		"GET /api/admin/connector/skill-releases",
		"PUT /api/admin/connector/catalog",
		"POST /api/admin/connector/skill-releases",
		"PUT /api/admin/connector/skill-releases/:id/:version",
		"DELETE /api/admin/connector/skill-releases/:id/:version",
		"GET /api/admin/users/stats/overview",
		"GET /api/admin/users/stats/funnel",
		"GET /api/admin/users/stats/retention",
		"GET /api/admin/users/stats/revenue",
		"GET /api/admin/users/stats/acquisition",
		"POST /api/admin/users/query",
		"GET /api/admin/users/tags",
		"GET /api/admin/users/:id/profile",
		"POST /api/admin/users/bulk",
		"POST /api/admin/users/export",
		"GET /api/admin/segments",
		"POST /api/admin/segments",
		"POST /api/admin/segments/preview",
		"PUT /api/admin/segments/:id",
		"DELETE /api/admin/segments/:id",
		"GET /api/admin/segments/campaigns",
		"POST /api/admin/segments/campaigns",
		"POST /api/acquisition/track",
		"GET /api/reward/public/:slug",
		"GET /api/user/rewards",
		"POST /api/user/rewards/claim",
		"POST /api/user/rewards/redeem",
		"GET /api/reward/campaign/",
		"GET /api/reward/campaign/:id",
		"POST /api/reward/campaign/",
		"PUT /api/reward/campaign/:id",
		"GET /api/reward/claim/",
		"GET /api/reward/ledger/",
		"POST /api/reward/adjust",
	} {
		assert.True(t, registered[path], "missing route %s", path)
	}
}

func TestVideoCapabilitiesRouteDoesNotLeakWithoutAuthentication(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	engine.Use(sessions.Sessions("session", cookie.NewStore([]byte("video-capability-test"))))
	SetApiRouter(engine)
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/playground/video-capabilities?model=secret-model&group=secret-group", nil)
	engine.ServeHTTP(recorder, request)
	assert.NotEqual(t, http.StatusOK, recorder.Code)
	assert.NotContains(t, recorder.Body.String(), "secret-model")
	assert.NotContains(t, recorder.Body.String(), "secret-group")
}

func TestTopUpDiscountConfigurationRequiresRoot(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.TopUpPromotion{}, &model.TopUpCoupon{}))
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = oldDB })
	credential := "local-topup-admin-test-credential"
	user := model.User{Id: 1, Username: "reviewer", AffCode: "reviewer", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AccessToken: &credential}
	require.NoError(t, db.Create(&user).Error)
	engine := gin.New()
	engine.Use(sessions.Sessions("session", cookie.NewStore([]byte("local-test-session-key"))))
	SetApiRouter(engine)
	for _, request := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/sepay/settings", ""},
		{http.MethodPut, "/api/sepay/settings", `{"enabled":true}`},
		{http.MethodPost, "/api/sepay/accounts", `{}`},
		{http.MethodGet, "/api/sepay/events", ""},
		{http.MethodGet, "/api/topup/promotion", ""},
		{http.MethodPut, "/api/topup/promotion", `{"enabled":true,"percent_off":30,"min_amount":100000,"max_discount":100000}`},
		{http.MethodGet, "/api/topup/coupons", ""},
		{http.MethodPost, "/api/topup/coupons", `{"code":"FORBIDDEN","enabled":true,"discount_type":"fixed","discount_value":1000}`},
		{http.MethodPut, "/api/topup/coupons/1", `{"code":"FORBIDDEN","enabled":true,"discount_type":"fixed","discount_value":1000}`},
	} {
		t.Run(request.method+request.path, func(t *testing.T) {
			req := httptest.NewRequest(request.method, request.path, strings.NewReader(request.body))
			req.Header.Set("Authorization", "Bearer "+credential)
			req.Header.Set("New-Api-User", "1")
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			engine.ServeHTTP(w, req)
			require.Equal(t, http.StatusOK, w.Code)
			var response map[string]any
			require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
			assert.Equal(t, false, response["success"], "review-only administrators cannot change payment discounts")
		})
	}
}

// The /api/v1/connector routes that native Connect 1.0.x builds call are
// aliases of the Connect flow: they take the ordinary Connect key, refuse a
// missing, disabled or banned-owner key, and self-revoke disables only the
// presenting key.
func TestConnectorAliasRoutesUseTheConnectKey(t *testing.T) {
	// InitDB also sets the dialect-specific column names token lookups use.
	oldDB, oldPath := model.DB, common.SQLitePath
	oldMaster, oldRedis := common.IsMasterNode, common.RedisEnabled
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	t.Setenv("SQL_DSN", "local")
	common.SQLitePath = ":memory:"
	common.IsMasterNode = false
	common.RedisEnabled = false
	require.NoError(t, model.InitDB())
	db := model.DB
	t.Cleanup(func() {
		model.DB, common.SQLitePath = oldDB, oldPath
		common.IsMasterNode, common.RedisEnabled = oldMaster, oldRedis
		common.SetDatabaseTypes(oldMainType, oldLogType)
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}))

	user := model.User{Username: "connector-auth", AffCode: "c1", Status: common.UserStatusEnabled, Group: "default"}
	banned := model.User{Username: "connector-banned", AffCode: "c2", Status: common.UserStatusDisabled, Group: "default"}
	require.NoError(t, db.Create(&user).Error)
	require.NoError(t, db.Create(&banned).Error)
	key := func(owner int, value string, status int) model.Token {
		token := model.Token{UserId: owner, Key: value, Name: "BoxAI Connect", Status: status, ExpiredTime: -1, UnlimitedQuota: true}
		require.NoError(t, db.Create(&token).Error)
		return token
	}
	active := key(user.Id, "connectactive", common.TokenStatusEnabled)
	other := key(user.Id, "connectother", common.TokenStatusEnabled)
	key(user.Id, "connectdisabled", common.TokenStatusDisabled)
	key(banned.Id, "connectbanned", common.TokenStatusEnabled)

	gin.SetMode(gin.TestMode)
	engine := gin.New()
	SetApiRouter(engine)
	call := func(method, path, bearer string) int {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(method, path, nil)
		if bearer != "" {
			request.Header.Set("Authorization", "Bearer "+bearer)
		}
		engine.ServeHTTP(recorder, request)
		return recorder.Code
	}

	for _, bearer := range []string{"", "sk-unknown", "sk-connectdisabled", "sk-connectbanned"} {
		code := call(http.MethodGet, "/api/v1/connector/provisioning", bearer)
		assert.Contains(t, []int{http.StatusUnauthorized, http.StatusForbidden}, code, bearer)
	}
	assert.Equal(t, http.StatusNoContent, call(http.MethodPost, "/api/v1/connector/revoke", "sk-connectactive"))
	require.NoError(t, db.First(&active, active.Id).Error)
	assert.Equal(t, common.TokenStatusDisabled, active.Status)
	require.NoError(t, db.First(&other, other.Id).Error)
	assert.Equal(t, common.TokenStatusEnabled, other.Status, "revoke touches only the presenting key")
}
