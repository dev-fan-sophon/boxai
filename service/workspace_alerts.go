package service

import (
	"context"
	"fmt"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/model"
)

type workspaceAlertDigest struct{}

func init() { RegisterSystemTaskHandler(workspaceAlertDigest{}) }

func (workspaceAlertDigest) Type() string { return "ebox_workspace_alerts" }
func (workspaceAlertDigest) Enabled() bool {
	return common.GetEnvOrDefaultBool("EBOX_WORKSPACE_ALERTS", false)
}
func (workspaceAlertDigest) Interval() time.Duration { return 24 * time.Hour }
func (workspaceAlertDigest) NewPayload() any         { return nil }

func (h workspaceAlertDigest) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	overview, err := model.GetWorkspaceOverview(time.Now().UTC())
	if err != nil {
		failSystemTask(task, runnerID, err)
		return
	}
	if overview.Alerts > 0 {
		var root model.User
		if err := model.DB.WithContext(ctx).Where("role = ? AND status = ?", common.RoleRootUser, common.UserStatusEnabled).First(&root).Error; err != nil {
			failSystemTask(task, runnerID, err)
			return
		}
		message := fmt.Sprintf("%d Ebox workspaces have a low balance, exhausted monthly budget, or upcoming or past expiry. Review AdminWorkspaceAlerts in Admin MCP.", overview.Alerts)
		if err := NotifyUser(root.Id, root.Email, root.GetSetting(), dto.NewNotify(h.Type(), "Ebox workspace alerts", message, nil)); err != nil {
			failSystemTask(task, runnerID, err)
			return
		}
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, model.SystemTaskStatusSucceeded, map[string]int64{"affected_workspaces": overview.Alerts}, ""); err != nil {
		logSystemTaskLockError(ctx, task, err)
	}
}
