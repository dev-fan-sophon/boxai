package service

import (
	"cmp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRouteGroupTest(t *testing.T) *gorm.DB {
	t.Helper()
	db := setupChannelSelectAutoGroupsTest(t)
	require.NoError(t, db.AutoMigrate(&model.RouteGroup{}, &model.RouteGroupRevision{}))
	// Registered after the DB setup, so it runs before the DB is restored.
	t.Cleanup(func() {
		db.Exec("DELETE FROM route_groups")
		require.NoError(t, model.InitRouteGroupCache())
	})
	useServiceKeyHealth(t)
	return db
}

// routeAbilityModels gives every model of the abilities table a route, the
// way an administrator would configure the fixture's channels: each channel
// serves its ability models, and channel priority levels become tiers,
// highest first. Routes then resolve through the abilities table.
func routeAbilityModels(t *testing.T, db *gorm.DB) {
	t.Helper()
	useDatabaseChannelSelection(t)
	require.NoError(t, db.AutoMigrate(&model.RouteGroup{}, &model.RouteGroupRevision{}))
	t.Cleanup(func() {
		db.Exec("DELETE FROM route_groups")
		require.NoError(t, model.InitRouteGroupCache())
	})
	var abilities []model.Ability
	require.NoError(t, db.Find(&abilities).Error)
	served := map[int][]string{}
	for _, ability := range abilities {
		served[ability.ChannelId] = lo.Uniq(append(served[ability.ChannelId], ability.Model))
	}
	for id, models := range served {
		require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", id).Update("models", strings.Join(models, ",")).Error)
	}
	var channels []*model.Channel
	require.NoError(t, db.Find(&channels).Error)
	byID := lo.KeyBy(channels, func(channel *model.Channel) int { return channel.Id })
	for _, name := range lo.Uniq(lo.Map(abilities, func(ability model.Ability, _ int) string { return ability.Model })) {
		members := lo.Uniq(lo.FilterMap(abilities, func(ability model.Ability, _ int) (int, bool) { return ability.ChannelId, ability.Model == name }))
		priorities := lo.Uniq(lo.Map(members, func(id int, _ int) int64 { return byID[id].GetPriority() }))
		slices.SortFunc(priorities, func(a, b int64) int { return cmp.Compare(b, a) })
		route := &model.RouteGroup{Models: []string{name}, Enabled: true}
		for _, priority := range priorities {
			tier := model.RouteTier{}
			for _, id := range members {
				if byID[id].GetPriority() == priority {
					tier.Members = append(tier.Members, model.RouteMember{ChannelID: id, Weight: 100})
				}
			}
			route.Tiers = append(route.Tiers, tier)
		}
		require.NoError(t, model.SaveRouteGroup(route, 1))
	}
}

func selectForModel(t *testing.T, group string, modelName string, attempted ...*model.Channel) int {
	t.Helper()
	ctx := newExclusionRetryContext("default")
	for _, channel := range attempted {
		recordAttempt(ctx, channel)
	}
	channel, _, err := CacheGetRandomSatisfiedChannel(&RetryParam{Ctx: ctx, TokenGroup: group, ModelName: modelName, RequestPath: "/v1/chat/completions"})
	require.NoError(t, err)
	if channel == nil {
		return 0
	}
	return channel.Id
}

func TestRouteGroupSelectionFollowsTiersAndWeights(t *testing.T) {
	db := setupRouteGroupTest(t)
	const routed = "routed-model"
	// Channel priorities say the opposite of the route group: they must not matter.
	createExclusionChannel(t, db, 6101, []string{"default"}, routed, 0)
	createExclusionChannel(t, db, 6102, []string{"default"}, routed, 0)
	createExclusionChannel(t, db, 6103, []string{"default"}, routed, 100)
	createExclusionChannel(t, db, 6104, []string{"vip"}, routed, 0)
	model.InitChannelCache()

	group := &model.RouteGroup{Name: "primary", Models: []string{routed}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6104, Weight: 1000}, {ChannelID: 6101, Weight: 100}, {ChannelID: 6102, Weight: 0}}},
		{Members: []model.RouteMember{{ChannelID: 6103, Weight: 1}}},
	}}
	require.NoError(t, model.SaveRouteGroup(group, 1))
	channel := func(id int) *model.Channel { return &model.Channel{Id: id} }

	for range 20 {
		assert.Equal(t, 6101, selectForModel(t, "default", routed), "6104 lacks a default-group ability; 6102 has zero weight")
	}
	assert.Equal(t, 6102, selectForModel(t, "default", routed, channel(6101)), "fail over within the tier first")
	assert.Equal(t, 6103, selectForModel(t, "default", routed, channel(6101), channel(6102)), "then the next tier")
	assert.Equal(t, 0, selectForModel(t, "default", routed, channel(6101), channel(6102), channel(6103)))
	assert.Equal(t, 6104, selectForModel(t, "vip", routed), "token group restrictions still apply")

	keyhealth.Default.RecordFailure(keyhealth.Failure{ChannelID: 6101, Class: keyhealth.ClassServer})
	assert.Equal(t, 6102, selectForModel(t, "default", routed), "a resting member is skipped")
	keyhealth.Default.RecordFailure(keyhealth.Failure{ChannelID: 6102, Class: keyhealth.ClassServer})
	assert.Equal(t, 6103, selectForModel(t, "default", routed), "a resting tier falls through")
	keyhealth.Default.RecordFailure(keyhealth.Failure{ChannelID: 6103, Class: keyhealth.ClassRateLimit})
	assert.Equal(t, 6101, selectForModel(t, "default", routed), "all resting: the soonest recovery is the last resort")
}

func TestRouteGroupValidation(t *testing.T) {
	db := setupRouteGroupTest(t)
	createExclusionChannel(t, db, 6301, []string{"default"}, "m1", 0)
	createExclusionChannel(t, db, 6302, []string{"default"}, "m2", 0)
	model.InitChannelCache()
	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Name: "taken", Models: []string{"m1"}, Enabled: true, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6301}}}}}, 1))

	for _, tc := range []struct {
		name  string
		group model.RouteGroup
		want  string
	}{
		{"unknown channel", model.RouteGroup{Name: "g", Models: []string{"m2"}, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 9999}}}}}, "channel #9999 does not exist"},
		{"channel without the model", model.RouteGroup{Name: "g", Models: []string{"m2"}, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6301}}}}}, "channel #6301 does not serve model m2"},
		{"empty tier", model.RouteGroup{Name: "g", Models: []string{"m2"}, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6302}}}, {}}}, "tier 2 has no members"},
		{"no tiers", model.RouteGroup{Name: "g", Models: []string{"m2"}}, "at least one tier is required"},
		{"duplicate model across enabled groups", model.RouteGroup{Name: "g", Models: []string{"m1"}, Enabled: true, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6301}}}}}, "model m1 already has a route"},
		{"more than one model", model.RouteGroup{Models: []string{"m1", "m2"}, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6301}}}}}, "a route must name exactly one model"},
		{"key index on a single-key channel", model.RouteGroup{Name: "g", Models: []string{"m2"}, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6302, KeyIndexes: []int{1}}}}}}, "channel #6302 has no key 1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Contains(t, model.ValidateRouteGroup(&tc.group), tc.want)
		})
	}
	disabledDuplicate := model.RouteGroup{Name: "g", Models: []string{"m1"}, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6301}}}}}
	assert.Empty(t, model.ValidateRouteGroup(&disabledDuplicate), "a disabled group may share a model")
}

func TestRouteGroupRevisionsAndRollback(t *testing.T) {
	db := setupRouteGroupTest(t)
	createExclusionChannel(t, db, 6401, []string{"default"}, "m", 0)
	createExclusionChannel(t, db, 6402, []string{"default"}, "m", 0)
	model.InitChannelCache()
	group := &model.RouteGroup{Name: "g", Models: []string{"m"}, Enabled: true, Tiers: []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6401}}}}}
	require.NoError(t, model.SaveRouteGroup(group, 1))
	group.Tiers = []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6402}}}}
	require.NoError(t, model.SaveRouteGroup(group, 1))
	assert.Equal(t, 2, group.Revision)

	stale := *group
	stale.Revision = 1
	assert.ErrorIs(t, model.SaveRouteGroup(&stale, 1), model.ErrRouteGroupConflict)

	restored, err := model.RollbackRouteGroup(group.Id, 1, 1)
	require.NoError(t, err)
	assert.Equal(t, 3, restored.Revision)
	assert.Equal(t, 6401, restored.Tiers[0].Members[0].ChannelID)
	revisions, err := model.GetRouteGroupRevisions(group.Id)
	require.NoError(t, err)
	assert.Len(t, revisions, 3)
	assert.Equal(t, 6401, selectForModel(t, "default", "m"))
}

// Configuring a model from its current channels puts every enabled serving
// channel in one tier with an equal weight; channel priorities and weights
// play no part.
func TestDefaultModelRoutePutsServingChannelsInOneTier(t *testing.T) {
	db := setupRouteGroupTest(t)
	createExclusionChannel(t, db, 6501, []string{"default"}, "m", 5)
	createExclusionChannel(t, db, 6502, []string{"default", "vip"}, "m", 30)
	createExclusionChannel(t, db, 6503, []string{"vip"}, "m", 30)
	createExclusionChannel(t, db, 6504, []string{"default"}, "m", 50)
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 6504).Update("status", common.ChannelStatusManuallyDisabled).Error)
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 6503).Update("weight", 0).Error)
	model.InitChannelCache()

	live, err := model.LiveModelChannels()
	require.NoError(t, err)
	route := model.DefaultModelRoute("m", live["m"])
	assert.Equal(t, []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6501, Weight: 100}, {ChannelID: 6502, Weight: 100}, {ChannelID: 6503, Weight: 100}}},
	}, route.Tiers, "disabled channel 6504 is left out; 6502 appears once despite two groups")
	require.NoError(t, model.SaveRouteGroup(route, 1))
	assert.Equal(t, "m", route.Name)
	assert.Contains(t, []int{6501, 6502}, selectForModel(t, "default", "m"))
}

// A channel that starts serving models joins their routes at the chosen
// position; a model without a route gets one, and members that no longer
// serve the model are dropped so the route can still be saved.
func TestAddChannelToModelRoutes(t *testing.T) {
	db := setupRouteGroupTest(t)
	createExclusionChannel(t, db, 6601, []string{"default"}, "m1,m3", 10)
	createExclusionChannel(t, db, 6602, []string{"default"}, "m1,m2,m3", 0)
	createExclusionChannel(t, db, 6603, []string{"default"}, "m1", 0)
	for _, ability := range []model.Ability{{Model: "m1", ChannelId: 6601}, {Model: "m3", ChannelId: 6601}, {Model: "m1", ChannelId: 6602}, {Model: "m2", ChannelId: 6602}, {Model: "m3", ChannelId: 6602}} {
		ability.Group, ability.Enabled = "default", true
		require.NoError(t, db.Create(&ability).Error)
	}
	model.InitChannelCache()
	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"m1"}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6601, Weight: 5}, {ChannelID: 6603, Weight: 5}}},
	}}, 1))
	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"m3"}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6601, Weight: 5}}},
	}}, 1))
	// 6603 stops serving m1 after the route was saved.
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 6603).Update("models", "other").Error)

	changed, failed := model.AddChannelToModelRoutes(6602, []string{"m1", "m2"}, model.RoutePositionBackup, 1)
	assert.ElementsMatch(t, []string{"m1", "m2"}, changed)
	assert.Empty(t, failed)
	changed, failed = model.AddChannelToModelRoutes(6602, []string{"m3"}, model.RoutePositionPrimary, 1)
	assert.Equal(t, []string{"m3"}, changed)
	assert.Empty(t, failed)

	tiersOf := func(name string) []model.RouteTier {
		groups, err := model.GetRouteGroups()
		require.NoError(t, err)
		for _, group := range groups {
			if group.Models[0] == name {
				return group.Tiers
			}
		}
		return nil
	}
	assert.Equal(t, []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6601, Weight: 5}}},
		{Members: []model.RouteMember{{ChannelID: 6602, Weight: 100}}},
	}, tiersOf("m1"), "backup adds a last tier and drops 6603, which no longer serves m1")
	assert.Equal(t, []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6602, Weight: 100}}}}, tiersOf("m2"), "a model without a route gets one")
	assert.Equal(t, []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6602, Weight: 100}}},
		{Members: []model.RouteMember{{ChannelID: 6601, Weight: 5}}},
	}, tiersOf("m3"), "primary adds a first tier")
	assert.Equal(t, 6602, selectForModel(t, "default", "m3"))

	changed, failed = model.AddChannelToModelRoutes(6602, []string{"m1", "m2", "m3"}, model.RoutePositionParallel, 1)
	assert.Empty(t, changed, "routes that already list the channel stay as they are")
	assert.Empty(t, failed)
	changed, _ = model.AddChannelToModelRoutes(6601, []string{"m2"}, model.RoutePositionNone, 1)
	assert.Empty(t, changed)

	// 6602 stops serving m2 and m3: it leaves those routes, and the m2 route,
	// left empty, is deleted.
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 6602).Update("models", "m1").Error)
	require.NoError(t, model.PruneModelRoutes(1))
	assert.Nil(t, tiersOf("m2"))

	changed, failed = model.AddChannelToModelRoutes(6601, []string{"m2"}, model.RoutePositionBackup, 1)
	assert.Empty(t, changed)
	assert.Contains(t, failed, "m2", "a channel that does not serve the model is refused")
	assert.Nil(t, tiersOf("m2"), "a refused channel does not create a route as a side effect")
	assert.Equal(t, []model.RouteTier{{Members: []model.RouteMember{{ChannelID: 6601, Weight: 5}}}}, tiersOf("m3"))
	assert.Len(t, tiersOf("m1"), 2, "m1 still has both channels")
}

// The monitor's routing tree follows the model route: its tiers in order,
// then the serving channels the route leaves out. A model without a route
// has only those.
func TestMonitorModelDetailFollowsModelRoute(t *testing.T) {
	db := setupRouteGroupTest(t)
	require.NoError(t, db.AutoMigrate(&model.RelayAttempt{}, &model.RelayHealthMinute{}, &model.MonitorIncident{}))
	createExclusionChannel(t, db, 6701, []string{"default"}, "rm", 0)
	createExclusionChannel(t, db, 6702, []string{"default"}, "rm", 10)
	createExclusionChannel(t, db, 6703, []string{"default"}, "rm", 5)
	model.InitChannelCache()
	tierLayout := func() (bool, map[string][]int) {
		detail, err := GetMonitorModelDetail("rm", ParseMonitorWindow("1h"), time.Now())
		require.NoError(t, err)
		layout := map[string][]int{}
		for _, tier := range detail.Tiers {
			for _, channel := range tier.Channels {
				layout[tier.Tier] = append(layout[tier.Tier], channel.ChannelId)
			}
		}
		return detail.Routed, layout
	}
	routed, layout := tierLayout()
	assert.False(t, routed)
	assert.Equal(t, map[string][]int{MonitorTierUnrouted: {6701, 6702, 6703}}, layout)

	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"rm"}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6701, Weight: 7}}},
		{Members: []model.RouteMember{{ChannelID: 6703, Weight: 3}}},
	}}, 1))
	detail, err := GetMonitorModelDetail("rm", ParseMonitorWindow("1h"), time.Now())
	require.NoError(t, err)
	assert.True(t, detail.Routed)
	require.Len(t, detail.Tiers, 3)
	assert.Equal(t, []string{"T1", "T2", MonitorTierUnrouted}, []string{detail.Tiers[0].Tier, detail.Tiers[1].Tier, detail.Tiers[2].Tier})
	assert.Equal(t, []bool{true, false, false}, []bool{detail.Tiers[0].Active, detail.Tiers[1].Active, detail.Tiers[2].Active})
	assert.Equal(t, 6701, detail.Tiers[0].Channels[0].ChannelId)
	require.NotNil(t, detail.Tiers[0].Channels[0].Route)
	assert.Equal(t, 7, detail.Tiers[0].Channels[0].Route.Weight)
	assert.True(t, detail.Tiers[0].Channels[0].Route.Routable)
	assert.Equal(t, 1.0, detail.Tiers[0].Channels[0].Route.Share)
	assert.Equal(t, 6703, detail.Tiers[1].Channels[0].ChannelId)
	assert.Equal(t, 6702, detail.Tiers[2].Channels[0].ChannelId)
	assert.Nil(t, detail.Tiers[2].Channels[0].Route)

	// The tree shows the resolver's tiers: while the first tier rests, the
	// backup tier is the active one, exactly as the route preview says.
	keyhealth.Default.RecordFailure(keyhealth.Failure{ChannelID: 6701, Model: "rm", Class: keyhealth.ClassServer})
	detail, err = GetMonitorModelDetail("rm", ParseMonitorWindow("1h"), time.Now())
	require.NoError(t, err)
	preview := PreviewRouteGroup(model.RouteGroupForModel("rm"), "rm")
	require.Len(t, preview, 2)
	for i, tier := range preview {
		assert.Equal(t, tier.Active, detail.Tiers[i].Active)
		require.Len(t, detail.Tiers[i].Channels, len(tier.Members))
		for j, member := range tier.Members {
			assert.Equal(t, member, *detail.Tiers[i].Channels[j].Route)
		}
	}
	assert.False(t, detail.Tiers[0].Active)
	assert.True(t, detail.Tiers[1].Active)
}

func TestMonitorChannelDetailListsRouteModels(t *testing.T) {
	db := setupRouteGroupTest(t)
	require.NoError(t, db.AutoMigrate(&model.RelayAttempt{}, &model.RelayHealthMinute{}, &model.MonitorIncident{}))
	createExclusionChannel(t, db, 6701, []string{"default"}, "m1,m2,m3", 0)
	createExclusionChannel(t, db, 6702, []string{"default"}, "m1,m2,m3", 0)
	model.InitChannelCache()
	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"m2"}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6702, Weight: 1}}}, {Members: []model.RouteMember{{ChannelID: 6701, Weight: 1}}},
	}}, 1))
	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"m1"}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6701, Weight: 1}}},
	}}, 1))
	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{"m3"}, Enabled: false, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6701, Weight: 1}}},
	}}, 1))

	detail, err := GetMonitorChannelDetail(6701, ParseMonitorWindow("1h"), time.Now())
	require.NoError(t, err)
	assert.Equal(t, []string{"m1", "m2"}, detail.RouteModels, "backup tiers count; disabled routes do not")
}

// Channel affinity stays inside the model route: it may only pick a healthy
// member of the tier selection would draw from now.
func TestAffinityChannelGroupFollowsModelRoute(t *testing.T) {
	db := setupRouteGroupTest(t)
	const routed = "affinity-routed"
	createExclusionChannel(t, db, 6801, []string{"default"}, routed, 0)
	createExclusionChannel(t, db, 6802, []string{"default"}, routed, 0)
	createExclusionChannel(t, db, 6803, []string{"default"}, routed, 100)
	model.InitChannelCache()
	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{routed}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6801, Weight: 1}}},
		{Members: []model.RouteMember{{ChannelID: 6802, Weight: 1}}},
	}}, 1))
	allowed := func(id int) bool {
		channel, err := model.CacheGetChannel(id)
		require.NoError(t, err)
		group, ok := AffinityChannelGroup(newExclusionRetryContext("default"), channel, routed, "default", "/v1/chat/completions", nil)
		if ok {
			assert.Equal(t, "default", group)
		}
		return ok
	}
	assert.True(t, allowed(6801))
	assert.False(t, allowed(6802), "a backup tier member is not used while the first tier is healthy")
	assert.False(t, allowed(6803), "a channel outside the route is never used, whatever its priority")

	keyhealth.Default.RecordFailure(keyhealth.Failure{ChannelID: 6801, Model: routed, Class: keyhealth.ClassServer})
	assert.False(t, allowed(6801), "a resting member loses affinity")
	assert.True(t, allowed(6802), "the backup tier serves while the first tier rests")
}

// The admin preview resolves a route with the runtime resolver: the tier it
// marks active is the one runtime selection draws from, with the same shares.
func TestPreviewRouteGroupMatchesRuntimeSelection(t *testing.T) {
	db := setupRouteGroupTest(t)
	const routed = "preview-routed"
	createExclusionChannel(t, db, 6901, []string{"default"}, routed, 0)
	createExclusionChannel(t, db, 6902, []string{"default"}, routed, 0)
	createExclusionChannel(t, db, 6903, []string{"default"}, routed, 0)
	createExclusionChannel(t, db, 6904, []string{"default"}, routed, 0)
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 6904).Update("status", common.ChannelStatusManuallyDisabled).Error)
	model.InitChannelCache()
	route := &model.RouteGroup{Models: []string{routed}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 6901, Weight: 3}, {ChannelID: 6902, Weight: 0}, {ChannelID: 6904, Weight: 5}}},
		{Members: []model.RouteMember{{ChannelID: 6903, Weight: 0}}},
	}}
	require.NoError(t, model.SaveRouteGroup(route, 1))

	previewShares := func() map[int]float64 {
		shares := map[int]float64{}
		for _, tier := range PreviewRouteGroup(route, routed) {
			for _, member := range tier.Members {
				if tier.Active {
					shares[member.ChannelID] = member.Share
				}
			}
		}
		return shares
	}
	runtimeShares := func() map[int]float64 {
		counts := map[int]int{}
		for range 200 {
			counts[selectForModel(t, "default", routed)]++
		}
		shares := map[int]float64{}
		for id, count := range counts {
			shares[id] = float64(count) / 200
		}
		return shares
	}
	preview := previewShares()
	assert.Equal(t, map[int]float64{6901: 1, 6902: 0, 6904: 0}, preview, "zero weight beside a positive one and a disabled member get nothing")
	assert.Equal(t, map[int]float64{6901: 1}, runtimeShares())

	keyhealth.Default.RecordFailure(keyhealth.Failure{ChannelID: 6901, Model: routed, Class: keyhealth.ClassServer})
	assert.Equal(t, map[int]float64{6901: 0, 6902: 1, 6904: 0}, previewShares(), "an all-zero healthy remainder shares traffic")
	assert.Equal(t, map[int]float64{6902: 1}, runtimeShares())
}

// Media capabilities read the channels routing would use: the first usable
// route tier; a model without a route has none.
func TestRoutableChannelsFollowModelRoute(t *testing.T) {
	db := setupRouteGroupTest(t)
	const routed = "media-routed"
	createExclusionChannel(t, db, 7001, []string{"default"}, routed, 0)
	createExclusionChannel(t, db, 7002, []string{"default"}, routed, 100)
	createExclusionChannel(t, db, 7003, []string{"vip"}, routed, 0)
	model.InitChannelCache()
	ids := func() []int {
		channels, err := routableChannels([]string{"default"}, routed)
		require.NoError(t, err)
		return lo.Map(channels, func(channel *model.Channel, _ int) int { return channel.Id })
	}
	assert.Empty(t, ids(), "a model without a route has no routable channel")

	require.NoError(t, model.SaveRouteGroup(&model.RouteGroup{Models: []string{routed}, Enabled: true, Tiers: []model.RouteTier{
		{Members: []model.RouteMember{{ChannelID: 7003, Weight: 1}}},
		{Members: []model.RouteMember{{ChannelID: 7001, Weight: 1}}},
	}}, 1))
	assert.Equal(t, []int{7001}, ids(), "the first tier the groups may use; channel 7002 is outside the route")
}
