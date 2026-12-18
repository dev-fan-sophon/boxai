package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestEboxWorkspaceHealth(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	old := model.DB
	model.DB = db
	t.Cleanup(func() {
		model.DB = old
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&model.Workspace{}))
	require.NoError(t, db.Create(&[]model.Workspace{
		{Id: 7, Name: "private", ShortName: "one", Status: model.WorkspaceStatusActive},
		{Id: 8, ShortName: "two", Status: model.WorkspaceStatusDeleted},
		{Id: 9, ShortName: "three", Status: model.WorkspaceStatusActive},
		{Id: 10, ShortName: "four", Status: model.WorkspaceStatusActive},
	}).Error)
	const counters = `"storage_used_bytes":41,"storage_limit_bytes":5368709120,"file_versions":2,"current_files":1,"processing_files":0,"failed_files":1,"active_spaces":1,"archived_spaces":0,"threads":2,"running_threads":1,"error_threads":0`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "test-only", r.Header.Get("X-BoxAI-Internal-Secret"))
		assert.Empty(t, r.Header.Get("Cookie"))
		switch r.URL.Path {
		case "/internal/workspaces/7/health":
			_, _ = w.Write([]byte(`{` + counters + `,"private":123}`))
		case "/internal/workspaces/9/health":
			http.Redirect(w, r, "/private", http.StatusFound)
		case "/internal/workspaces/10/health":
			_, _ = w.Write([]byte(`{"threads":1}`))
		default:
			t.Errorf("unexpected request: %s", r.URL.Path)
		}
	}))
	defer server.Close()
	t.Setenv("EBOX_PORT", strings.TrimPrefix(server.URL, "http://127.0.0.1:"))
	t.Setenv("INTERNAL_SERVICE_SECRET", "test-only")
	router := gin.New()
	router.GET("/workspaces/:id/health", GetEboxWorkspaceHealth)
	request := func(id string) string {
		req := httptest.NewRequest(http.MethodGet, "/workspaces/"+id+"/health", nil)
		req.Header.Set("Cookie", "session=private")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		assert.Equal(t, "no-store", w.Header().Get("Cache-Control"))
		return w.Body.String()
	}
	assert.JSONEq(t, `{"success":true,"message":"","data":{"runtime_status":"ok","metrics":{`+counters+`}}}`, request("7"))
	assert.JSONEq(t, `{"success":false,"message":"workspace not found"}`, request("8"))
	const unavailable = `{"success":false,"message":"Ebox workspace health unavailable"}`
	assert.JSONEq(t, unavailable, request("9"))
	assert.JSONEq(t, unavailable, request("10"))
	t.Setenv("INTERNAL_SERVICE_SECRET", "")
	assert.JSONEq(t, unavailable, request("7"))
}
