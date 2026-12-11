package system_setting

import (
	"strconv"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/setting/config"
)

// AgentSettings controls who may use BoxAI Agent (/agent/). Administrators
// always may; during the pilot everyone else needs to be listed, until
// OpenToAll opens it to every user.
type AgentSettings struct {
	OpenToAll bool `json:"open_to_all"`
	// AllowedUserIds lists user IDs separated by commas, spaces, or newlines.
	AllowedUserIds string `json:"allowed_user_ids"`
}

var agentSettings = AgentSettings{}

func init() {
	config.GlobalConfig.Register("agent", &agentSettings)
}

// AgentAllowed reports whether the user may use BoxAI Agent.
func AgentAllowed(userId int, role int) bool {
	if role >= common.RoleAdminUser || agentSettings.OpenToAll {
		return true
	}
	for _, field := range strings.FieldsFunc(agentSettings.AllowedUserIds, func(r rune) bool {
		return r == ',' || r == ' ' || r == '\n' || r == '\r' || r == '\t' || r == '，'
	}) {
		if id, err := strconv.Atoi(field); err == nil && id == userId {
			return true
		}
	}
	return false
}
