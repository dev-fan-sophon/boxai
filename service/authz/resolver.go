package authz

// Can reports whether userID with systemRole is authorized to perform permission.
func Can(userID int, systemRole int, permission Permission) bool {
	if !isKnownPermission(permission) {
		return false
	}
	roles := resolveSubjectRoles(userID, systemRole)
	if len(roles) == 0 {
		return false
	}
	for _, roleKey := range roles {
		if isSuperuserRole(roleKey) {
			return true
		}
	}
	store := currentStore()
	if store == nil {
		return false
	}
	store.mu.RLock()
	defer store.mu.RUnlock()
	return canLocked(store, userID, roles, permission)
}

// Capabilities returns the full permission matrix for userID and systemRole.
func Capabilities(userID int, systemRole int) PermissionsMap {
	roles := resolveSubjectRoles(userID, systemRole)
	if len(roles) == 0 {
		return PermissionsMap{}
	}
	superuser := false
	for _, roleKey := range roles {
		if isSuperuserRole(roleKey) {
			superuser = true
			break
		}
	}
	var store *policyStore
	if !superuser {
		store = currentStore()
		if store == nil {
			return PermissionsMap{}
		}
		store.mu.RLock()
		defer store.mu.RUnlock()
	}
	matrix := make(PermissionsMap, len(registry))
	for _, resource := range registry {
		actions := make(map[string]bool, len(resource.Actions))
		for _, action := range resource.Actions {
			if superuser {
				actions[action.Action] = true
				continue
			}
			perm := Permission{Resource: resource.Resource, Action: action.Action}
			actions[action.Action] = canLocked(store, userID, roles, perm)
		}
		matrix[resource.Resource] = actions
	}
	return matrix
}

func canLocked(store *policyStore, userID int, roles []string, permission Permission) bool {
	if effect, ok := store.policies[UserSubject(userID)][permission]; ok {
		return effect == EffectAllow
	}
	for _, roleKey := range roles {
		if store.policies[RoleSubject(roleKey)][permission] == EffectAllow {
			return true
		}
	}
	return false
}

func roleBaselineAllows(store *policyStore, roleKey string, permission Permission) bool {
	effect, ok := store.subjectEffect(RoleSubject(roleKey), permission)
	return ok && effect == EffectAllow
}
