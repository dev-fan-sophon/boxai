package middleware

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/i18n"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting"
	"github.com/dev-fan-sophon/boxai/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDistributeModelAvailability(t *testing.T) {
	require.NoError(t, i18n.Init())
	gin.SetMode(gin.TestMode)
	autoGroups := setting.AutoGroups2JsonString()
	usableGroups := setting.UserUsableGroups2JSONString()
	groupRatios := ratio_setting.GroupRatio2JSONString()
	previousDB, previousPath := model.DB, common.SQLitePath
	previousMaster, previousRedis, previousCache := common.IsMasterNode, common.RedisEnabled, common.MemoryCacheEnabled
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(autoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(usableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(groupRatios))
		model.DB, common.SQLitePath = previousDB, previousPath
		common.IsMasterNode, common.RedisEnabled, common.MemoryCacheEnabled = previousMaster, previousRedis, previousCache
		common.SetDatabaseTypes(previousMainType, previousLogType)
	})
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`["default","vip"]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1}`))

	t.Setenv("SQL_DSN", "local")
	common.SQLitePath = ":memory:"
	common.IsMasterNode, common.RedisEnabled = false, false
	require.NoError(t, model.InitDB())
	db := model.DB
	t.Cleanup(func() {
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.RouteGroup{}, &model.RouteGroupRevision{}))
	for _, channel := range []*model.Channel{
		{Group: "default", Models: "online", Status: common.ChannelStatusEnabled},
		{Group: "default", Models: "auto-paused", Status: common.ChannelStatusAutoDisabled},
		{Group: "vip", Models: "deepseek-flash", Status: common.ChannelStatusManuallyDisabled},
		{Group: "private", Models: "private-only", Status: common.ChannelStatusEnabled},
		{Group: "default", Models: "unrouted", Status: common.ChannelStatusEnabled},
	} {
		channel.Type = constant.ChannelTypeOpenAI
		channel.Key = "routing-test"
		require.NoError(t, db.Create(channel).Error)
		require.NoError(t, channel.AddAbilities(db))
	}
	// Routes are the only way a model is served: "unrouted" has an enabled
	// channel but no route.
	live, err := model.LiveModelChannels()
	require.NoError(t, err)
	require.NoError(t, model.SaveRouteGroup(model.DefaultModelRoute("online", live["online"]), 1))
	t.Cleanup(func() {
		require.NoError(t, db.Exec("DELETE FROM route_groups").Error)
		require.NoError(t, model.InitRouteGroupCache())
	})

	for _, cache := range []bool{false, true} {
		common.MemoryCacheEnabled = cache
		model.InitChannelCache()
		for _, tc := range []struct {
			name, group, model, path string
			tokenGroups              []string
			status                   int
			lookupFailure            bool
		}{
			{name: "unknown", group: "default", model: "unknown", status: http.StatusNotFound},
			{name: "other group only", path: "/v1/messages", group: "default", model: "private-only", status: http.StatusNotFound},
			{name: "manually disabled", path: "/v1/messages", group: "vip", model: "deepseek-flash", status: http.StatusServiceUnavailable},
			{name: "automatically disabled", group: "default", model: "auto-paused", status: http.StatusServiceUnavailable},
			{name: "model modifier in later auto group", group: "auto", model: "deepseek-flash@effort:high", status: http.StatusServiceUnavailable},
			{name: "restricted auto groups", group: "auto", tokenGroups: []string{"default"}, model: "deepseek-flash", status: http.StatusNotFound},
			{name: "enabled", group: "auto", model: "online", status: http.StatusNoContent},
			{name: "enabled channel without route", group: "default", model: "unrouted", status: http.StatusServiceUnavailable},
			{name: "lookup error", group: "auto", model: "unknown", status: http.StatusServiceUnavailable, lookupFailure: true},
			{name: "healthy group after lookup error", group: "auto", tokenGroups: []string{"vip", "default"}, model: "online", status: http.StatusNoContent, lookupFailure: true},
		} {
			t.Run(fmt.Sprintf("cache=%t/%s", cache, tc.name), func(t *testing.T) {
				if tc.lookupFailure {
					failNext := true
					queries := db.Callback().Query()
					abilityTable := db.NamingStrategy.TableName("Ability")
					const callback = "test:fail_first_route_lookup"
					require.NoError(t, queries.Before("gorm:query").Register(callback, func(tx *gorm.DB) {
						if failNext && tx.Statement.Table == abilityTable {
							failNext = false
							tx.AddError(errors.New("channel lookup failed"))
						}
					}))
					t.Cleanup(func() {
						require.NoError(t, queries.Remove(callback))
						assert.Equal(t, cache && tc.status == http.StatusNoContent, failNext)
					})
				}
				path := common.GetStringIfEmpty(tc.path, "/v1/chat/completions")
				router := gin.New()
				router.POST(path, func(c *gin.Context) {
					common.SetContextKey(c, constant.ContextKeyUsingGroup, tc.group)
					common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
					if tc.tokenGroups != nil {
						common.SetContextKey(c, constant.ContextKeyTokenAutoGroups, tc.tokenGroups)
					}
				}, Distribute(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
				req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(fmt.Sprintf(`{"model":%q}`, tc.model)))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Accept-Language", "en")
				w := httptest.NewRecorder()
				router.ServeHTTP(w, req)
				require.Equal(t, tc.status, w.Code, w.Body.String())
				if tc.status == http.StatusNotFound {
					assert.Contains(t, w.Body.String(), `"code":"model_not_found"`)
					assert.Contains(t, w.Body.String(), "is not configured for any group available to this request")
				}
				if tc.model == "unrouted" {
					assert.Contains(t, w.Body.String(), `"code":"model_not_found"`)
					assert.Contains(t, w.Body.String(), "Model unrouted has no route configured")
				}
			})
		}
	}
}
