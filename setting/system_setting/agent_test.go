package system_setting

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/stretchr/testify/assert"
)

func TestAgentAllowed(t *testing.T) {
	saved := agentSettings
	t.Cleanup(func() { agentSettings = saved })

	agentSettings = AgentSettings{AllowedUserIds: "3, 20\n28，140"}
	assert.True(t, AgentAllowed(1, common.RoleAdminUser), "administrators are always allowed")
	assert.True(t, AgentAllowed(20, common.RoleCommonUser))
	assert.True(t, AgentAllowed(28, common.RoleCommonUser))
	assert.True(t, AgentAllowed(140, common.RoleCommonUser), "full-width commas separate IDs too")
	assert.False(t, AgentAllowed(2, common.RoleCommonUser))
	assert.False(t, AgentAllowed(14, common.RoleCommonUser), "a prefix of a listed ID is not a match")

	agentSettings = AgentSettings{OpenToAll: true}
	assert.True(t, AgentAllowed(2, common.RoleCommonUser))
}
