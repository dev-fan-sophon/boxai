package controller

import (
	"net/http/httptest"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAdminMCPCatalogSearch(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set("role", common.RoleAdminUser)
	ops := []adminMCPOperation{
		{Name: "AdminListWorkspaces", Path: "/api/workspace-admin/workspaces", Risk: "read"},
		{Name: "AdminAddWorkspaceQuota", Path: "/api/workspace-admin/workspaces/:id/quota", Risk: "confirm"},
		{Name: "UpdateChannelStatus", Path: "/api/channel/:id/status", Risk: "confirm"},
		{Name: "GetTopUpPromotion", Path: "/api/topup/promotion", Role: "root", Risk: "read"},
		{Name: "GetAllTopUps", Path: "/api/user/topup", Risk: "read"},
	}
	for _, tc := range []struct{ query, domain, want string }{
		{"工作区充值", "ebox", "AdminAddWorkspaceQuota"},
		{"Ebox balance", "", "AdminAddWorkspaceQuota"},
		{"không gian làm việc số dư", "", "AdminAddWorkspaceQuota"},
		{"渠道状态", "", "UpdateChannelStatus"},
		{"trạng thái kênh", "channels", "UpdateChannelStatus"},
		{"nạp tiền", "billing", "GetAllTopUps"},
	} {
		t.Run(tc.query, func(t *testing.T) {
			result := adminMCPSearch(c, ops, map[string]any{"query": tc.query, "domain": tc.domain})
			require.Equal(t, false, result["isError"])
			var page struct {
				Total      int                 `json:"total"`
				Operations []adminMCPSearchHit `json:"operations"`
			}
			require.NoError(t, common.UnmarshalJsonStr(result["content"].([]map[string]any)[0]["text"].(string), &page))
			assert.Equal(t, 1, page.Total)
			require.Len(t, page.Operations, 1)
			assert.Equal(t, tc.want, page.Operations[0].Name)
			assert.NotEmpty(t, page.Operations[0].Domain)
		})
	}

	c.Set("admin_mcp_scope", "readonly")
	for offset, want := range []string{"AdminListWorkspaces", "GetAllTopUps"} {
		result := adminMCPSearch(c, ops, map[string]any{"limit": float64(1), "offset": float64(offset)})
		var page map[string]any
		require.NoError(t, common.UnmarshalJsonStr(result["content"].([]map[string]any)[0]["text"].(string), &page))
		assert.Equal(t, float64(2), page["total"])
		require.Len(t, page["operations"], 1)
		assert.Equal(t, want, page["operations"].([]any)[0].(map[string]any)["name"])
		if offset == 0 {
			assert.Equal(t, float64(1), page["next_offset"])
		} else {
			assert.NotContains(t, page, "next_offset")
		}
	}
}

func TestAdminMCPCatalogDocs(t *testing.T) {
	type obj = map[string]any
	member := adminMCPDocs(adminMCPOperation{Name: "AdminUpdateWorkspaceMember", Path: "/api/workspace-admin/workspaces/:id/members/:user_id", PathParams: []string{"id", "user_id"}})
	assert.Equal(t, []string{"path.id", "path.user_id"}, member["required"])
	assert.Equal(t, []string{"body.role", "body.monthly_limit"}, member["exactly_one"])
	assert.Equal(t, common.QuotaPerUnit, member["quota_units_per_usd"])
	assert.Equal(t, 0, member["args"].(obj)["body"].(obj)["monthly_limit"].(obj)["minimum"])

	add := adminMCPDocs(adminMCPOperation{Name: "AddChannel", Path: "/api/channel/"})
	assert.Contains(t, add["required"], "body.channel.key")
	assert.Contains(t, add["example_args"].(obj)["body"].(obj)["channel"].(obj)["key"], "$secret")
	update := adminMCPDocs(adminMCPOperation{Name: "UpdateChannel", Path: "/api/channel/"})
	assert.NotContains(t, update["args"].(obj)["body"], "status")
	assert.Contains(t, update["required"], "body.id")

	plan := adminMCPDocs(adminMCPOperation{Name: "AdminCreateSubscriptionPlan", Path: "/api/subscription/admin/plans"})
	fields := plan["args"].(obj)["body"].(obj)["plan"].(obj)["properties"].(obj)
	assert.Equal(t, "USD", fields["price_amount"].(obj)["unit"])
	assert.Equal(t, "quota", fields["total_amount"].(obj)["unit"])
	alias := adminMCPDocs(adminMCPOperation{Name: "put_topup_coupons_id", Handler: "github.com/dev-fan-sophon/boxai/controller.SaveTopUpCoupon", Path: "/api/topup/coupons/:id", PathParams: []string{"id"}})
	assert.Contains(t, alias["required"], "body.discount_type")
	assert.Equal(t, "partial", adminMCPDocs(adminMCPOperation{Name: "Undocumented"})["schema_status"])
}
