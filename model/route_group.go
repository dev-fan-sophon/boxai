package model

import (
	"cmp"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

// RouteMember is one channel of a route group tier. Weight shares traffic
// among the healthy members of its tier; KeyIndexes, when set, limits which
// keys of a multi-key channel the group may use.
type RouteMember struct {
	ChannelID  int   `json:"channel_id"`
	Weight     int   `json:"weight"`
	KeyIndexes []int `json:"key_indexes,omitempty"`
}

// RouteTier is one failover level: every member of a tier is tried before the
// next tier.
type RouteTier struct {
	Members []RouteMember `json:"members"`
}

// RouteGroup routes the listed models through ordered tiers of channels
// instead of channel priorities. JSON columns are TEXT on every database.
type RouteGroup struct {
	Id                       int         `json:"id"`
	Name                     string      `json:"name" gorm:"type:varchar(128);not null"`
	ModelsJSON               string      `json:"-" gorm:"column:models;type:text"`
	TiersJSON                string      `json:"-" gorm:"column:tiers;type:text"`
	FirstTokenTimeoutSeconds int         `json:"first_token_timeout_seconds"`
	Enabled                  bool        `json:"enabled"`
	Revision                 int         `json:"revision"`
	CreatedAt                int64       `json:"created_at" gorm:"bigint"`
	UpdatedAt                int64       `json:"updated_at" gorm:"bigint"`
	Models                   []string    `json:"models" gorm:"-"`
	Tiers                    []RouteTier `json:"tiers" gorm:"-"`
}

// RouteGroupRevision keeps every saved version of a route group for rollback.
type RouteGroupRevision struct {
	Id           int    `json:"id"`
	RouteGroupId int    `json:"route_group_id" gorm:"index"`
	Revision     int    `json:"revision"`
	Snapshot     string `json:"snapshot" gorm:"type:text"`
	CreatedBy    int    `json:"created_by"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint"`
}

const (
	routeGroupMaxTimeoutSeconds = 600
	routeGroupMaxWeight         = 10000
)

var (
	ErrRouteGroupNotFound = errors.New("route group not found")
	ErrRouteGroupConflict = errors.New("route group was changed by someone else; reload and retry")
)

func (group *RouteGroup) encode() error {
	models, err := common.Marshal(group.Models)
	if err != nil {
		return err
	}
	tiers, err := common.Marshal(group.Tiers)
	if err != nil {
		return err
	}
	group.ModelsJSON, group.TiersJSON = string(models), string(tiers)
	return nil
}

func (group *RouteGroup) decode() error {
	group.Models, group.Tiers = []string{}, []RouteTier{}
	if strings.TrimSpace(group.ModelsJSON) != "" {
		if err := common.UnmarshalJsonStr(group.ModelsJSON, &group.Models); err != nil {
			return err
		}
	}
	if strings.TrimSpace(group.TiersJSON) != "" {
		if err := common.UnmarshalJsonStr(group.TiersJSON, &group.Tiers); err != nil {
			return err
		}
	}
	return nil
}

// Normalize trims model names and drops empty model entries. A route serves
// one model and is named after it.
func (group *RouteGroup) Normalize() {
	models := make([]string, 0, len(group.Models))
	for _, name := range group.Models {
		if name = strings.TrimSpace(name); name != "" && !slices.Contains(models, name) {
			models = append(models, name)
		}
	}
	group.Models = models
	group.Name = strings.TrimSpace(group.Name)
	if len(models) == 1 {
		group.Name = models[0]
	}
	for i := range group.Tiers {
		for j := range group.Tiers[i].Members {
			member := &group.Tiers[i].Members[j]
			slices.Sort(member.KeyIndexes)
			member.KeyIndexes = slices.Compact(member.KeyIndexes)
		}
	}
}

// ValidateRouteGroup checks a route group against the stored channels and the
// other enabled route groups. It returns every problem found.
func ValidateRouteGroup(group *RouteGroup) []string {
	group.Normalize()
	var problems []string
	if group.Name == "" {
		problems = append(problems, "name is required")
	}
	if len(group.Models) != 1 {
		problems = append(problems, "a route must name exactly one model")
	}
	if len(group.Tiers) == 0 {
		problems = append(problems, "at least one tier is required")
	}
	if group.FirstTokenTimeoutSeconds < 0 || group.FirstTokenTimeoutSeconds > routeGroupMaxTimeoutSeconds {
		problems = append(problems, fmt.Sprintf("first token timeout must be between 0 and %d seconds", routeGroupMaxTimeoutSeconds))
	}
	var ids []int
	for _, tier := range group.Tiers {
		for _, member := range tier.Members {
			ids = append(ids, member.ChannelID)
		}
	}
	channels := map[int]*Channel{}
	if len(ids) > 0 {
		var rows []*Channel
		if err := DB.Where("id IN ?", ids).Find(&rows).Error; err != nil {
			return append(problems, err.Error())
		}
		for _, channel := range rows {
			channels[channel.Id] = channel
		}
	}
	seen := map[int]bool{}
	for tierIndex, tier := range group.Tiers {
		if len(tier.Members) == 0 {
			problems = append(problems, fmt.Sprintf("tier %d has no members", tierIndex+1))
		}
		for _, member := range tier.Members {
			if seen[member.ChannelID] {
				problems = append(problems, fmt.Sprintf("channel #%d appears more than once", member.ChannelID))
				continue
			}
			seen[member.ChannelID] = true
			if member.Weight < 0 || member.Weight > routeGroupMaxWeight {
				problems = append(problems, fmt.Sprintf("channel #%d weight must be between 0 and %d", member.ChannelID, routeGroupMaxWeight))
			}
			channel := channels[member.ChannelID]
			if channel == nil {
				problems = append(problems, fmt.Sprintf("channel #%d does not exist", member.ChannelID))
				continue
			}
			served := channel.GetModels()
			for _, name := range group.Models {
				if !slices.Contains(served, name) {
					problems = append(problems, fmt.Sprintf("channel #%d does not serve model %s", member.ChannelID, name))
				}
			}
			keyCount := 1
			if channel.ChannelInfo.IsMultiKey {
				keyCount = len(channel.GetKeys())
			}
			for _, index := range member.KeyIndexes {
				if index < 0 || index >= keyCount || !channel.ChannelInfo.IsMultiKey {
					problems = append(problems, fmt.Sprintf("channel #%d has no key %d", member.ChannelID, index))
				}
			}
		}
	}
	if group.Enabled && len(group.Models) > 0 {
		var others []*RouteGroup
		if err := DB.Where("id <> ? AND enabled = ?", group.Id, true).Find(&others).Error; err != nil {
			return append(problems, err.Error())
		}
		for _, other := range others {
			if other.decode() != nil {
				continue
			}
			for _, name := range group.Models {
				if slices.Contains(other.Models, name) {
					problems = append(problems, fmt.Sprintf("model %s already has a route", name))
				}
			}
		}
	}
	return problems
}

// RouteGroupValidationError carries every validation problem of a save.
type RouteGroupValidationError struct {
	Problems []string
}

func (e *RouteGroupValidationError) Error() string {
	return strings.Join(e.Problems, "; ")
}

func GetRouteGroups() ([]*RouteGroup, error) {
	var groups []*RouteGroup
	if err := DB.Order("id ASC").Find(&groups).Error; err != nil {
		return nil, err
	}
	for _, group := range groups {
		if err := group.decode(); err != nil {
			return nil, err
		}
	}
	return groups, nil
}

func GetRouteGroup(id int) (*RouteGroup, error) {
	var group RouteGroup
	if err := DB.First(&group, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrRouteGroupNotFound
		}
		return nil, err
	}
	return &group, group.decode()
}

func routeGroupSnapshot(group *RouteGroup) (string, error) {
	snapshot, err := common.Marshal(group)
	return string(snapshot), err
}

// SaveRouteGroup validates and stores a route group, creating it when Id is
// zero. An update must name the revision it edits; it fails with
// ErrRouteGroupConflict when another save happened since. Each save stores a
// revision row.
func SaveRouteGroup(group *RouteGroup, userID int) error {
	if problems := ValidateRouteGroup(group); len(problems) > 0 {
		return &RouteGroupValidationError{Problems: problems}
	}
	if err := group.encode(); err != nil {
		return err
	}
	now := common.GetTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		if group.Id == 0 {
			group.Revision, group.CreatedAt, group.UpdatedAt = 1, now, now
			if err := tx.Create(group).Error; err != nil {
				return err
			}
		} else {
			expected := group.Revision
			result := tx.Model(&RouteGroup{}).Where("id = ? AND revision = ?", group.Id, expected).Updates(map[string]any{
				"name":                        group.Name,
				"models":                      group.ModelsJSON,
				"tiers":                       group.TiersJSON,
				"first_token_timeout_seconds": group.FirstTokenTimeoutSeconds,
				"enabled":                     group.Enabled,
				"revision":                    expected + 1,
				"updated_at":                  now,
			})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				var count int64
				if err := tx.Model(&RouteGroup{}).Where("id = ?", group.Id).Count(&count).Error; err != nil {
					return err
				}
				if count == 0 {
					return ErrRouteGroupNotFound
				}
				return ErrRouteGroupConflict
			}
			group.Revision, group.UpdatedAt = expected+1, now
		}
		snapshot, err := routeGroupSnapshot(group)
		if err != nil {
			return err
		}
		return tx.Create(&RouteGroupRevision{RouteGroupId: group.Id, Revision: group.Revision, Snapshot: snapshot, CreatedBy: userID, CreatedAt: now}).Error
	})
	if err != nil {
		return err
	}
	return InitRouteGroupCache()
}

func DeleteRouteGroup(id int) error {
	err := DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Delete(&RouteGroup{}, id)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return ErrRouteGroupNotFound
		}
		return tx.Where("route_group_id = ?", id).Delete(&RouteGroupRevision{}).Error
	})
	if err != nil {
		return err
	}
	return InitRouteGroupCache()
}

func GetRouteGroupRevisions(id int) ([]*RouteGroupRevision, error) {
	var revisions []*RouteGroupRevision
	err := DB.Where("route_group_id = ?", id).Order("revision DESC").Limit(100).Find(&revisions).Error
	return revisions, err
}

// RollbackRouteGroup saves the content of an earlier revision as a new
// revision, validated against the current channels.
func RollbackRouteGroup(id int, revision int, userID int) (*RouteGroup, error) {
	current, err := GetRouteGroup(id)
	if err != nil {
		return nil, err
	}
	var stored RouteGroupRevision
	if err := DB.Where("route_group_id = ? AND revision = ?", id, revision).First(&stored).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, fmt.Errorf("revision %d not found", revision)
		}
		return nil, err
	}
	var restored RouteGroup
	if err := common.UnmarshalJsonStr(stored.Snapshot, &restored); err != nil {
		return nil, err
	}
	restored.Id, restored.Revision, restored.CreatedAt = current.Id, current.Revision, current.CreatedAt
	if err := SaveRouteGroup(&restored, userID); err != nil {
		return nil, err
	}
	return &restored, nil
}

// LiveModelChannels returns every model that an enabled channel serves, with
// those channels (keys omitted).
func LiveModelChannels() (map[string][]*Channel, error) {
	var abilities []Ability
	if err := DB.Select("model", "channel_id").Where("enabled = ?", true).Find(&abilities).Error; err != nil {
		return nil, err
	}
	ids := lo.Uniq(lo.Map(abilities, func(a Ability, _ int) int { return a.ChannelId }))
	var channels []*Channel
	if len(ids) > 0 {
		if err := DB.Omit("key").Where("id IN ? AND status = ?", ids, common.ChannelStatusEnabled).Order("id ASC").Find(&channels).Error; err != nil {
			return nil, err
		}
	}
	byID := lo.KeyBy(channels, func(c *Channel) int { return c.Id })
	live := map[string][]*Channel{}
	for _, ability := range abilities {
		channel := byID[ability.ChannelId]
		if channel == nil || slices.Contains(live[ability.Model], channel) {
			continue
		}
		live[ability.Model] = append(live[ability.Model], channel)
	}
	return live, nil
}

// DefaultModelRoute turns channel priorities into a route for one model: each
// priority level, highest first, becomes a tier, and each member keeps its
// channel weight, which every selection path reads the same way (see
// PickWeighted).
func DefaultModelRoute(modelName string, channels []*Channel) *RouteGroup {
	sorted := slices.Clone(channels)
	slices.SortStableFunc(sorted, func(a, b *Channel) int {
		if a.GetPriority() != b.GetPriority() {
			return cmp.Compare(b.GetPriority(), a.GetPriority())
		}
		return cmp.Compare(a.Id, b.Id)
	})
	route := &RouteGroup{Name: modelName, Models: []string{modelName}, Enabled: true}
	for i, channel := range sorted {
		if i == 0 || channel.GetPriority() != sorted[i-1].GetPriority() {
			route.Tiers = append(route.Tiers, RouteTier{})
		}
		tier := &route.Tiers[len(route.Tiers)-1]
		tier.Members = append(tier.Members, RouteMember{ChannelID: channel.Id, Weight: min(channel.GetWeight(), routeGroupMaxWeight)})
	}
	return route
}

// Positions a channel can take when it joins a model route.
const (
	RoutePositionNone     = "none"
	RoutePositionBackup   = "backup"
	RoutePositionParallel = "parallel"
	RoutePositionPrimary  = "primary"
)

func IsRoutePosition(position string) bool {
	return slices.Contains([]string{RoutePositionNone, RoutePositionBackup, RoutePositionParallel, RoutePositionPrimary}, position)
}

// AddChannelToModelRoutes makes the channel serve each model through its
// route. A model without a route gets one built from the current channel
// priorities; a route that does not list the channel gains it as a new last
// tier (backup), in the first tier (parallel), or as a new first tier
// (primary). Routes are pruned first (see PruneModelRoutes) so they stay
// valid. It returns the models whose route changed and the error of each
// model that failed.
func AddChannelToModelRoutes(channelID int, models []string, position string, userID int) ([]string, map[string]string) {
	changed, failed := []string{}, map[string]string{}
	if position == RoutePositionNone || len(models) == 0 {
		return changed, failed
	}
	fail := func(err error) ([]string, map[string]string) {
		for _, name := range models {
			failed[name] = err.Error()
		}
		return changed, failed
	}
	if err := PruneModelRoutes(userID); err != nil {
		return fail(err)
	}
	channel, err := GetChannelById(channelID, false)
	if err != nil {
		return fail(err)
	}
	groups, err := GetRouteGroups()
	if err != nil {
		return fail(err)
	}
	routes := map[string]*RouteGroup{}
	for _, group := range groups {
		for _, name := range group.Models {
			if current := routes[name]; current == nil || !current.Enabled && group.Enabled {
				routes[name] = group
			}
		}
	}
	live, err := LiveModelChannels()
	if err != nil {
		return fail(err)
	}
	for _, name := range lo.Uniq(models) {
		if !slices.Contains(channel.GetModels(), name) {
			failed[name] = fmt.Sprintf("channel #%d does not serve model %s", channelID, name)
			continue
		}
		route := routes[name]
		if route == nil {
			if len(live[name]) == 0 {
				continue
			}
			route = DefaultModelRoute(name, live[name])
		} else {
			listed := lo.SomeBy(route.Tiers, func(tier RouteTier) bool {
				return lo.SomeBy(tier.Members, func(member RouteMember) bool { return member.ChannelID == channelID })
			})
			if listed {
				continue
			}
			tiers := slices.Clone(route.Tiers)
			member := RouteMember{ChannelID: channelID, Weight: min(channel.GetWeight(), routeGroupMaxWeight)}
			switch {
			case position == RoutePositionParallel && len(tiers) > 0:
				tiers[0].Members = append(tiers[0].Members, member)
			case position == RoutePositionPrimary:
				tiers = append([]RouteTier{{Members: []RouteMember{member}}}, tiers...)
			default:
				tiers = append(tiers, RouteTier{Members: []RouteMember{member}})
			}
			route.Tiers = tiers
		}
		if err := SaveRouteGroup(route, userID); err != nil {
			failed[name] = err.Error()
			continue
		}
		changed = append(changed, name)
	}
	return changed, failed
}

// PruneModelRoutes drops route members whose channel was deleted or no longer
// serves the route's model, so routes stay valid after channel edits. A route
// left without members is deleted and its model falls back to channel
// priorities.
func PruneModelRoutes(userID int) error {
	groups, err := GetRouteGroups()
	if err != nil {
		return err
	}
	var channels []*Channel
	if err := DB.Select("id", "models").Find(&channels).Error; err != nil {
		return err
	}
	served := map[int][]string{}
	for _, channel := range channels {
		served[channel.Id] = channel.GetModels()
	}
	var errs []error
	for _, group := range groups {
		pruned := false
		tiers := make([]RouteTier, 0, len(group.Tiers))
		for _, tier := range group.Tiers {
			kept := lo.Filter(tier.Members, func(member RouteMember, _ int) bool {
				return lo.Every(served[member.ChannelID], group.Models)
			})
			pruned = pruned || len(kept) < len(tier.Members)
			if len(kept) > 0 {
				tiers = append(tiers, RouteTier{Members: kept})
			}
		}
		switch {
		case !pruned:
			continue
		case len(tiers) == 0:
			err = DeleteRouteGroup(group.Id)
		default:
			group.Tiers = tiers
			err = SaveRouteGroup(group, userID)
		}
		if err != nil {
			errs = append(errs, fmt.Errorf("route %s: %w", group.Name, err))
		}
	}
	return errors.Join(errs...)
}

var (
	routeGroupLock    sync.RWMutex
	routeGroupByModel map[string]*RouteGroup
)

// InitRouteGroupCache loads the enabled route groups indexed by model.
func InitRouteGroupCache() error {
	var groups []*RouteGroup
	if err := DB.Where("enabled = ?", true).Order("id ASC").Find(&groups).Error; err != nil {
		return err
	}
	byModel := map[string]*RouteGroup{}
	for _, group := range groups {
		if err := group.decode(); err != nil {
			common.SysLog(fmt.Sprintf("route group #%d has invalid JSON: %v", group.Id, err))
			continue
		}
		for _, name := range group.Models {
			if _, taken := byModel[name]; !taken {
				byModel[name] = group
			}
		}
	}
	routeGroupLock.Lock()
	routeGroupByModel = byModel
	routeGroupLock.Unlock()
	return nil
}

// SyncRouteGroupCache reloads route groups so every node follows edits.
func SyncRouteGroupCache(frequency int) {
	for {
		time.Sleep(time.Duration(frequency) * time.Second)
		if err := InitRouteGroupCache(); err != nil {
			common.SysLog("failed to sync route groups: " + err.Error())
		}
	}
}

// RouteGroupForModel returns the enabled route group of a model, or nil when
// the model routes by channel priority.
func RouteGroupForModel(modelName string) *RouteGroup {
	routeGroupLock.RLock()
	defer routeGroupLock.RUnlock()
	return routeGroupByModel[modelName]
}
