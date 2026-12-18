package controller

import (
	"net/http"
	"net/http/httptest"
	"path"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupAdminMCPResults(t *testing.T) (*gin.Context, adminMCPOperation) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sql, err := db.DB()
	require.NoError(t, err)
	sql.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.AdminMCPCall{}, &model.AdminMCPGrant{}, &model.AdminMCPResult{}))
	require.NoError(t, db.Create(&model.AdminMCPGrant{ID: 7, UserID: 11, TokenHash: "test"}).Error)
	previousDB, previousEngine := model.DB, adminMCPEngine
	model.DB = db
	SetAdminMCPEngine(gin.New())
	op := adminMCPOperation{Name: "Report", Method: http.MethodGet, Path: "/api/report", Role: "admin", Tool: adminMCPToolRead, Risk: adminMCPRiskRead}
	adminMCPCatalogOnce = sync.Once{}
	adminMCPCatalogOnce.Do(func() { adminMCPCatalogMap = map[string]adminMCPOperation{op.Name: op} })
	t.Cleanup(func() {
		model.DB = previousDB
		SetAdminMCPEngine(previousEngine)
		adminMCPCatalogOnce = sync.Once{}
		adminMCPCatalog, adminMCPCatalogMap = nil, nil
		assert.NoError(t, sql.Close())
	})
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/admin-mcp", nil)
	c.Set("id", 11)
	c.Set("role", common.RoleAdminUser)
	c.Set("admin_mcp_grant_id", 7)
	return c, op
}

func decodeAdminMCPResult(t *testing.T, result map[string]any) map[string]any {
	t.Helper()
	text := result["content"].([]map[string]any)[0]["text"].(string)
	require.LessOrEqual(t, len(text), adminMCPMaxResult)
	var value map[string]any
	require.NoError(t, common.UnmarshalJsonStr(text, &value))
	return value
}

func TestAdminMCPResultsErrorAndInterruptedRead(t *testing.T) {
	c, op := setupAdminMCPResults(t)
	call := &model.AdminMCPCall{}
	require.NoError(t, model.CreateAdminMCPCall(call))
	r := httptest.NewRecorder()
	r.WriteString(`{"success":false,"message":"Invalid filter","password":"hidden"}`)
	response := adminMCPResponse(c, op, r, call)
	assert.Equal(t, true, response["isError"])
	decoded := decodeAdminMCPResult(t, response)
	assert.Equal(t, "Invalid filter", decoded["error"].(map[string]any)["message"])
	assert.Equal(t, "[redacted]", decoded["response"].(map[string]any)["password"])
	job := newAdminMCPResult(c, op, "job", "running")
	require.NoError(t, job.SaveTemporary([]byte(`{}`), nil))
	require.NoError(t, model.DB.Model(job).Update("created_at", time.Now().Add(-adminMCPCallTimeout-time.Minute).Unix()).Error)
	status := decodeAdminMCPResult(t, adminMCPJobAction(c, gin.H{"job_id": job.ID}))
	assert.Equal(t, "failed", status["status"])
	assert.Equal(t, "Read interrupted or timed out", status["error"])
}

func TestAdminMCPResultsRedactedPages(t *testing.T) {
	c, op := setupAdminMCPResults(t)
	call := &model.AdminMCPCall{DurationMs: 17}
	require.NoError(t, model.CreateAdminMCPCall(call))
	data := strings.Repeat("ồ\"", 40000)
	recorder := httptest.NewRecorder()
	raw, err := common.Marshal(gin.H{"data": data, "api_key": "hidden"})
	require.NoError(t, err)
	recorder.Write(raw)
	page := decodeAdminMCPResult(t, adminMCPResponse(c, op, recorder, call))
	var joined strings.Builder
	for {
		assert.Equal(t, float64(joined.Len()), page["offset"])
		joined.WriteString(page["chunk"].(string))
		if page["next_offset"] == nil {
			break
		}
		page = decodeAdminMCPResult(t, adminMCPJobAction(c, gin.H{"job_id": page["job_id"], "offset": page["next_offset"]}))
	}
	var result map[string]any
	require.NoError(t, common.UnmarshalJsonStr(joined.String(), &result))
	assert.Equal(t, map[string]any{"data": data, "api_key": "[redacted]"}, result["response"])
	var logged model.AdminMCPCall
	require.NoError(t, model.DB.First(&logged, call.ID).Error)
	assert.True(t, logged.Success)
	assert.Equal(t, int64(17), logged.DurationMs)
	c.Set("admin_mcp_grant_id", 8)
	assert.Equal(t, true, adminMCPJobAction(c, gin.H{"job_id": page["job_id"]})["isError"])
}

func TestAdminMCPResultsFiles(t *testing.T) {
	c, op := setupAdminMCPResults(t)
	call := &model.AdminMCPCall{}
	require.NoError(t, model.CreateAdminMCPCall(call))
	r := httptest.NewRecorder()
	r.Header().Set("Content-Type", "text/csv; charset=utf-8")
	r.WriteString("name\nprivate\n")
	response := decodeAdminMCPResult(t, adminMCPResponse(c, op, r, call))
	assert.NotContains(t, response, "response")
	url := response["file"].(map[string]any)["url"].(string)
	download := func(user int, token bool) *httptest.ResponseRecorder {
		out := httptest.NewRecorder()
		browser, _ := gin.CreateTestContext(out)
		browser.Request = httptest.NewRequest(http.MethodGet, url, nil)
		browser.Set("role", common.RoleAdminUser)
		browser.Set("id", user)
		browser.Set("use_access_token", token)
		browser.AddParam("id", path.Base(url))
		GetAdminMCPFile(browser)
		return out
	}
	assert.Equal(t, 403, download(11, true).Code)
	assert.Equal(t, 404, download(12, false).Code)
	file := download(11, false)
	assert.Equal(t, "private, no-store", file.Header().Get("Cache-Control"))
	assert.Equal(t, r.Body.String(), file.Body.String())
	require.NoError(t, model.DB.Model(&model.AdminMCPGrant{}).Where("id = ?", 7).Update("scope", "channels").Error)
	assert.Equal(t, 404, download(11, false).Code)
	op.Path = adminMCPProofPath
	call.Path = "/api/user/topup/reviews/12/proof"
	r = httptest.NewRecorder()
	r.Header().Set("Location", "https://example.com/private?signature=hidden")
	r.WriteHeader(http.StatusFound)
	r.WriteString("signature=hidden")
	proof := adminMCPResponse(c, op, r, call)
	assert.False(t, proof["isError"].(bool))
	assert.NotContains(t, proof["content"].([]map[string]any)[0]["text"], "hidden")
	assert.Equal(t, "proof", decodeAdminMCPResult(t, proof)["file"].(map[string]any)["kind"])
}

func TestAdminMCPResultsCancelAndRetry(t *testing.T) {
	c, op := setupAdminMCPResults(t)
	write := op
	write.Risk, write.Tool = adminMCPRiskWrite, adminMCPToolWrite
	assert.Equal(t, true, adminMCPStartJob(c, write, nil)["isError"])
	started := make(chan struct{})
	adminMCPEngine.GET(op.Path, func(req *gin.Context) {
		select {
		case <-started:
			req.JSON(http.StatusOK, gin.H{"name": req.Query("name")})
		default:
			close(started)
			<-req.Request.Context().Done()
			req.Status(http.StatusRequestTimeout)
		}
	})
	args := gin.H{"query": map[string]any{"name": "original"}}
	job := decodeAdminMCPResult(t, adminMCPStartJob(c, op, args))
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("read did not start")
	}
	cancelled := decodeAdminMCPResult(t, adminMCPJobAction(c, gin.H{"job_id": job["job_id"], "action": "cancel"}))
	assert.Equal(t, "cancelled", cancelled["status"])
	require.Eventually(t, func() bool { return len(adminMCPWorkers) == 0 }, 3*time.Second, time.Millisecond)
	retried := decodeAdminMCPResult(t, adminMCPJobAction(c, gin.H{"job_id": job["job_id"], "action": "retry"}))
	assert.NotEqual(t, job["job_id"], retried["job_id"])
	require.Eventually(t, func() bool { return len(adminMCPWorkers) == 0 }, 3*time.Second, time.Millisecond)
	status := decodeAdminMCPResult(t, adminMCPJobAction(c, gin.H{"job_id": retried["job_id"]}))
	require.Equal(t, "completed", status["status"])
	assert.Equal(t, map[string]any{"name": "original"}, status["result"].(map[string]any)["response"])
}
