package authz

import (
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type policyStore struct {
	db       *gorm.DB
	mu       sync.RWMutex
	policies map[string]map[Permission]string
}

var defaultStore atomic.Pointer[policyStore]

func newPolicyStore(db *gorm.DB) *policyStore {
	return &policyStore{
		db:       db,
		policies: make(map[string]map[Permission]string),
	}
}

func currentStore() *policyStore {
	return defaultStore.Load()
}

// Init initializes the in-memory policy store backed by casbin_rule. Master
// nodes seed built-in roles and default role baseline policies before loading.
func Init(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("authz database is required")
	}
	store := newPolicyStore(db)
	if common.IsMasterNode {
		if err := seedBuiltInRoles(db); err != nil {
			return err
		}
		if err := resetBuiltInRolePolicies(db); err != nil {
			return err
		}
		if err := seedDefaultPolicies(store); err != nil {
			return err
		}
	}
	if err := store.reload(); err != nil {
		return err
	}
	defaultStore.Store(store)
	return nil
}

// ReloadPolicy reloads authorization policies from casbin_rule.
func ReloadPolicy() error {
	store := currentStore()
	if store == nil {
		return fmt.Errorf("authz enforcer is not initialized")
	}
	return store.reload()
}

// StartPolicySync periodically reloads authorization policies from the database
// so multi-node deployments observe role/override updates.
func StartPolicySync(frequency int) {
	if frequency <= 0 {
		return
	}
	for {
		time.Sleep(time.Duration(frequency) * time.Second)
		if err := ReloadPolicy(); err != nil {
			common.SysError("failed to reload authz policy: " + err.Error())
		}
	}
}

func (s *policyStore) reload() error {
	var rules []model.CasbinRule
	if err := s.db.Order("id asc").Find(&rules).Error; err != nil {
		return err
	}
	next := make(map[string]map[Permission]string)
	for _, rule := range rules {
		if rule.Ptype != "p" || rule.V0 == "" || rule.V1 == "" || rule.V2 == "" {
			continue
		}
		effect := rule.V3
		if effect == "" {
			effect = EffectAllow
		}
		if next[rule.V0] == nil {
			next[rule.V0] = make(map[Permission]string)
		}
		next[rule.V0][Permission{Resource: rule.V1, Action: rule.V2}] = effect
	}
	s.mu.Lock()
	s.policies = next
	s.mu.Unlock()
	return nil
}

func (s *policyStore) addPolicy(subject, resource, action, effect string) error {
	if effect == "" {
		effect = EffectAllow
	}
	var count int64
	if err := s.db.Model(&model.CasbinRule{}).
		Where("ptype = ? AND v0 = ? AND v1 = ? AND v2 = ? AND v3 = ? AND v4 = ? AND v5 = ?",
			"p", subject, resource, action, effect, "", "").
		Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		row := newRule("p", []string{subject, resource, action, effect})
		if err := s.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
			return err
		}
	}
	s.mu.Lock()
	if s.policies[subject] == nil {
		s.policies[subject] = make(map[Permission]string)
	}
	s.policies[subject][Permission{Resource: resource, Action: action}] = effect
	s.mu.Unlock()
	return nil
}

func (s *policyStore) removeSubjectResourcePolicies(subject, resource string) error {
	if err := s.db.Where("ptype = ? AND v0 = ? AND v1 = ?", "p", subject, resource).
		Delete(&model.CasbinRule{}).Error; err != nil {
		return err
	}
	s.mu.Lock()
	if subjectPolicies := s.policies[subject]; subjectPolicies != nil {
		for perm := range subjectPolicies {
			if perm.Resource == resource {
				delete(subjectPolicies, perm)
			}
		}
		if len(subjectPolicies) == 0 {
			delete(s.policies, subject)
		}
	}
	s.mu.Unlock()
	return nil
}

func (s *policyStore) subjectEffect(subject string, permission Permission) (string, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	effect, ok := s.policies[subject][permission]
	return effect, ok
}

func (s *policyStore) subjectResourceActions(subject, resource string) map[string]bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	subjectPolicies := s.policies[subject]
	if len(subjectPolicies) == 0 {
		return nil
	}
	var actions map[string]bool
	for perm, effect := range subjectPolicies {
		if perm.Resource != resource || !isKnownPermission(perm) {
			continue
		}
		if effect != EffectAllow && effect != EffectDeny {
			continue
		}
		if actions == nil {
			actions = make(map[string]bool)
		}
		actions[perm.Action] = effect == EffectAllow
	}
	return actions
}

func newRule(ptype string, policy []string) model.CasbinRule {
	rule := model.CasbinRule{Ptype: ptype}
	values := []*string{&rule.V0, &rule.V1, &rule.V2, &rule.V3, &rule.V4, &rule.V5}
	for idx, value := range policy {
		if idx >= len(values) {
			break
		}
		*values[idx] = value
	}
	return rule
}
