package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAdminDiagnosticsRequestScope(t *testing.T) {
	db := setupRequestInsightsTestDB(t)
	require.NoError(t, db.Create(&[]model.User{
		{Id: 5, Username: "member", AffCode: "member", Role: common.RoleCommonUser},
		{Id: 6, Username: "peer", AffCode: "peer", Role: common.RoleAdminUser},
	}).Error)
	for _, tc := range []struct {
		query   string
		seconds int64
	}{
		{"?user_id=5", 86400},
		{"?user_id=6", 0},
		{"?user_id=5&window=1h&limit=100", 3600},
		{"?user_id=5&window=all", 0},
		{"?user_id=5&limit=101", 0},
		{"?user_id=-1", 0},
		{"?request_id=r", 0},
	} {
		t.Run(tc.query, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Set("role", common.RoleAdminUser)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/admin/diagnostics/user-requests"+tc.query, nil)
			DiagnoseUserRequests(c)
			var response struct {
				Success bool `json:"success"`
				Data    struct {
					From int64 `json:"from"`
					To   int64 `json:"to_exclusive"`
				} `json:"data"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			assert.Equal(t, tc.seconds > 0, response.Success)
			assert.Equal(t, tc.seconds, response.Data.To-response.Data.From)
		})
	}
}
