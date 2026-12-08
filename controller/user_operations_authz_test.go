package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// setupUserOperationsAuthzTest seeds a root, an admin and a member, and loads
// the built-in permission policies, in which admins lack the export permission.
func setupUserOperationsAuthzTest(t *testing.T) *gorm.DB {
	t.Helper()
	setupEmailCampaignControllerTestDB(t)
	db := model.DB
	require.NoError(t, db.AutoMigrate(&model.CasbinRule{}, &model.AuthzRole{}))
	wasMaster := common.IsMasterNode
	common.IsMasterNode = true
	t.Cleanup(func() { common.IsMasterNode = wasMaster })
	require.NoError(t, authz.Init(db))
	for _, user := range []model.User{
		{Id: 1, Username: "root", Email: "root@example.com", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "r1", Quota: 100},
		{Id: 2, Username: "admin", Email: "admin@example.com", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "a1", Quota: 100},
		{Id: 3, Username: "member", Email: "member@example.com", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "m1", Quota: 100},
	} {
		require.NoError(t, db.Create(&user).Error)
	}
	return db
}

func callAdminUserEndpoint(handler gin.HandlerFunc, actorID, actorRole int, method, target, body string, params gin.Params) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(method, target, strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Params = params
	c.Set("id", actorID)
	c.Set("role", actorRole)
	handler(c)
	return recorder
}

func TestQueryAdminUsersMasksEmailsWithoutExportPermission(t *testing.T) {
	setupUserOperationsAuthzTest(t)

	admin := callAdminUserEndpoint(QueryAdminUsers, 2, common.RoleAdminUser, http.MethodPost, "/api/admin/users/query", `{"page":1,"page_size":10}`, nil)
	require.Equal(t, http.StatusOK, admin.Code)
	assert.Contains(t, admin.Body.String(), `"success":true`)
	assert.NotContains(t, admin.Body.String(), "member@example.com")
	assert.Contains(t, admin.Body.String(), "***@example.com")

	root := callAdminUserEndpoint(QueryAdminUsers, 1, common.RoleRootUser, http.MethodPost, "/api/admin/users/query", `{"page":1,"page_size":10}`, nil)
	require.Equal(t, http.StatusOK, root.Code)
	assert.Contains(t, root.Body.String(), "member@example.com")
}

func TestBulkUserActionRefusesTargetsOutsideTheOperatorsReach(t *testing.T) {
	db := setupUserOperationsAuthzTest(t)

	for _, body := range []string{
		`{"action":"quota_grant","user_ids":[3,1],"quota":50}`,
		`{"action":"group_set","user_ids":[3,2],"group":"vip"}`,
		`{"action":"tag_add","user_ids":[1],"tag":"x"}`,
	} {
		recorder := callAdminUserEndpoint(BulkUserAction, 2, common.RoleAdminUser, http.MethodPost, "/api/admin/users/bulk", body, nil)
		require.Equal(t, http.StatusOK, recorder.Code)
		assert.Contains(t, recorder.Body.String(), `"success":false`, body)
	}

	var users []model.User
	require.NoError(t, db.Order("id").Find(&users).Error)
	for _, user := range users {
		assert.Equal(t, 100, user.Quota, "user %d", user.Id)
		assert.Equal(t, "default", user.Group, "user %d", user.Id)
	}
}

func TestGetAdminUserProfileAppliesTheTargetRoleRule(t *testing.T) {
	setupUserOperationsAuthzTest(t)

	peer := callAdminUserEndpoint(GetAdminUserProfile, 2, common.RoleAdminUser, http.MethodGet, "/api/admin/users/1/profile", "", gin.Params{{Key: "id", Value: "1"}})
	assert.Contains(t, peer.Body.String(), `"success":false`)
	assert.NotContains(t, peer.Body.String(), "root@example.com")
}

// Admin MCP lists and runs only the console operations the caller may use:
// a route behind RequirePermission is hidden from an admin who lacks it.
func TestAdminMCPCatalogHonoursRequirePermission(t *testing.T) {
	setupUserOperationsAuthzTest(t)
	engine := gin.New()
	engine.Use(middleware.AdminMCPCatalogProbe())
	ok := func(c *gin.Context) { c.Status(http.StatusOK) }
	engine.POST("/api/admin/users/export", middleware.AdminAuth(), middleware.RequirePermission(authz.UserOperationsExport), ok)
	engine.POST("/api/admin/users/query", middleware.AdminAuth(), ok)
	previous := adminMCPEngine
	SetAdminMCPEngine(engine)
	adminMCPCatalogOnce = sync.Once{}
	t.Cleanup(func() {
		SetAdminMCPEngine(previous)
		adminMCPCatalogOnce = sync.Once{}
		adminMCPCatalog, adminMCPCatalogMap = nil, nil
	})

	call := func(actorID, actorRole int, params map[string]any) string {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set("id", actorID)
		c.Set("role", actorRole)
		result := callAdminMCPTool(c, params)
		encoded, err := common.Marshal(result)
		require.NoError(t, err)
		return string(encoded)
	}
	search := map[string]any{"name": "search", "arguments": map[string]any{"query": "admin users"}}

	adminList := call(2, common.RoleAdminUser, search)
	assert.Contains(t, adminList, "/api/admin/users/query")
	assert.NotContains(t, adminList, "/api/admin/users/export")
	rootList := call(1, common.RoleRootUser, search)
	assert.Contains(t, rootList, "/api/admin/users/export")

	_, byName := adminMCPOperations()
	exportName := ""
	for name, op := range byName {
		if op.Path == "/api/admin/users/export" {
			exportName = name
		}
	}
	require.NotEmpty(t, exportName)
	denied := call(2, common.RoleAdminUser, map[string]any{"name": "docs", "arguments": map[string]any{"name": exportName}})
	assert.Contains(t, denied, "unknown operation")
}
