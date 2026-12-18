package router

import (
	"bytes"
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/controller"
	"github.com/dev-fan-sophon/boxai/middleware"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-contrib/sessions"
	"github.com/gin-contrib/sessions/cookie"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestAdminMCPWorkspaceApproval(t *testing.T) {
	t.Setenv("CRYPTO_SECRET", "test-approval")
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sql, err := db.DB()
	require.NoError(t, err)
	sql.SetMaxOpenConns(1)
	old := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = old; controller.SetAdminMCPEngine(nil); assert.NoError(t, sql.Close()) })
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.AdminMCPGrant{}, &model.AdminMCPApproval{}, &model.AdminMCPCall{}, &model.Workspace{}, &model.WorkspaceAuditEvent{}))
	require.NoError(t, db.Create(&model.User{Id: 11, Username: "operator", Role: common.RoleRootUser, Status: common.UserStatusEnabled}).Error)
	require.NoError(t, db.Create(&model.Workspace{Id: 42, Name: "Team", ShortName: "team", Status: model.WorkspaceStatusActive, Quota: 20}).Error)
	const token = "bxadm_test"
	require.NoError(t, db.Create(&model.AdminMCPGrant{ID: 7, UserID: 11, Scope: "ebox", MaxQuota: 50, TokenHash: service.AdminMCPSecretHash(token)}).Error)
	engine := gin.New()
	engine.Use(middleware.AdminMCPCatalogProbe(), sessions.Sessions("session", cookie.NewStore([]byte("test-key"))))
	SetApiRouter(engine)
	controller.SetAdminMCPEngine(engine)
	engine.POST("/admin-mcp", middleware.AdminMCPAuth(controller.AdminMCPResourceMetadataURL), controller.HandleAdminMCP)
	call := func(tool string, args gin.H, wantError bool) string {
		t.Helper()
		body, err := common.Marshal(gin.H{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": gin.H{"name": tool, "arguments": args}})
		require.NoError(t, err)
		req := httptest.NewRequest("POST", "/admin-mcp", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		require.Equal(t, 200, rec.Code, rec.Body.String())
		var result struct {
			Result struct {
				IsError bool `json:"isError"`
				Content []struct{ Text string }
			}
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
		require.Len(t, result.Result.Content, 1)
		text := result.Result.Content[0].Text
		require.Equal(t, wantError, result.Result.IsError, text)
		return text
	}
	hits := call("search", gin.H{"query": "工作区"}, false)
	assert.Contains(t, hits, "AdminAddWorkspaceQuota")
	assert.Contains(t, hits, "GetEboxWorkspaceHealth")
	call("docs", gin.H{"name": "ManageUser"}, true)
	body := gin.H{"quota": 51}
	args := gin.H{"name": "AdminAddWorkspaceQuota", "args": gin.H{"path": gin.H{"id": 42}, "body": body}, "idempotency_key": "invoice-13"}
	assert.Contains(t, call("execute_confirmed", args, true), "limit")
	body["quota"] = 50
	var preview struct {
		Code    string `json:"confirmation_code"`
		Preview struct{ Balance struct{ Before, After int } }
	}
	require.NoError(t, common.UnmarshalJsonStr(call("execute_confirmed", args, false), &preview))
	require.NotEmpty(t, preview.Code)
	assert.Equal(t, 20, preview.Preview.Balance.Before)
	assert.Equal(t, 70, preview.Preview.Balance.After)
	args["confirmation_code"] = preview.Code
	call("execute_confirmed", args, true)
	id := service.AdminMCPSecretHash(preview.Code)
	require.Error(t, model.DecideAdminMCPApproval(12, id, true))
	engine.GET("/test-session", func(c *gin.Context) {
		s := sessions.Default(c)
		s.Set("id", 11)
		s.Set("username", "operator")
		require.NoError(t, s.Save())
	})
	login := httptest.NewRecorder()
	engine.ServeHTTP(login, httptest.NewRequest("GET", "/test-session", nil))
	decision := httptest.NewRequest("POST", "/api/admin-mcp/approvals/"+id+"/decision", bytes.NewBufferString(`{"approve":true}`))
	decision.AddCookie(login.Result().Cookies()[0])
	decision.Header.Set("BoxAI-User", "11")
	decision.Header.Set("Content-Type", "application/json")
	result := httptest.NewRecorder()
	engine.ServeHTTP(result, decision)
	require.Contains(t, result.Body.String(), `"success":true`)
	body["quota"] = 49
	call("execute_confirmed", args, true)
	body["quota"] = 50
	call("execute_confirmed", args, false)
	call("execute_confirmed", args, true)
	delete(args, "confirmation_code")
	assert.Contains(t, call("execute_confirmed", args, true), "already recorded")
	var team model.Workspace
	require.NoError(t, db.First(&team, 42).Error)
	assert.Equal(t, int64(70), team.Quota)
	require.NoError(t, model.UpdateAdminMCPPolicy(11, 7, model.AdminMCPGrant{Scope: "readonly", PerMinute: 1}))
	assert.Contains(t, call("search", gin.H{"domain": "diagnostics"}, false), "DiagnoseUserRequests")
	assert.Contains(t, call("search", gin.H{}, true), "rate limit")
}
