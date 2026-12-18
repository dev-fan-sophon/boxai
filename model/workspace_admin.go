package model

import (
	"time"

	"gorm.io/gorm"
)

type WorkspaceAdminDetail struct {
	Workspace Workspace             `json:"workspace"`
	MonthUsed int64                 `json:"month_used"`
	Alerts    []string              `json:"alerts"`
	Members   []WorkspaceMemberView `json:"members"`
	Usage     []struct {
		Model    string `json:"model"`
		Quota    int64  `json:"quota"`
		Requests int64  `json:"requests"`
	} `json:"usage"`
}

func GetWorkspaceAdminDetail(id int) (*WorkspaceAdminDetail, error) {
	var detail WorkspaceAdminDetail
	if err := DB.Where("id = ? AND status <> ?", id, WorkspaceStatusDeleted).First(&detail.Workspace).Error; err != nil {
		return nil, err
	}
	members, err := listWorkspaceMembers(id, true)
	if err != nil {
		return nil, err
	}
	detail.Members = members
	now := time.Now().UTC()
	err = DB.Model(&WorkspaceUsage{}).
		Select("model_name AS model, SUM(quota) AS quota, SUM(requests) AS requests").
		Where("workspace_id = ? AND day BETWEEN ? AND ?", id, currentMonthKey(now)+"-01", now.Format(time.DateOnly)).
		Group("model_name").Order("SUM(quota) DESC").Scan(&detail.Usage).Error
	for _, row := range detail.Usage {
		detail.MonthUsed += row.Quota
	}
	detail.Alerts = detail.Workspace.alerts(now, detail.MonthUsed)
	return &detail, err
}

// The platform operator is the audit actor, never an impersonated team admin.
func AdminUpdateWorkspaceMember(actorID, workspaceID, userID int, role string, limit *int64, ip string) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		workspace, err := lockPlatformWorkspace(tx, workspaceID)
		if err != nil {
			return err
		}
		if limit != nil {
			return setMemberLimit(tx, workspace, actorID, userID, *limit, ip)
		}
		return setMemberRole(tx, workspace, actorID, userID, role, ip)
	})
}

type WorkspaceDailyUsage struct {
	Day      string `json:"day"`
	Quota    int64  `json:"quota"`
	Requests int64  `json:"requests"`
}

func ListWorkspaceDailyUsage(id int, since, until string) ([]WorkspaceDailyUsage, error) {
	var workspace Workspace
	if err := DB.Select("id").Where("id = ? AND status <> ?", id, WorkspaceStatusDeleted).First(&workspace).Error; err != nil {
		return nil, err
	}
	var rows []WorkspaceDailyUsage
	err := DB.Model(&WorkspaceUsage{}).Select("day, SUM(quota) AS quota, SUM(requests) AS requests").
		Where("workspace_id = ? AND day BETWEEN ? AND ?", id, since, until).Group("day").Order("day DESC").Scan(&rows).Error
	return rows, err
}

func (w *Workspace) alerts(now time.Time, monthUsed int64) []string {
	alerts := []string{}
	if w.ExpiresAt > 0 && w.ExpiresAt <= now.Unix() {
		alerts = append(alerts, "expired")
	} else if w.ExpiresAt > 0 && w.ExpiresAt <= now.Add(7*24*time.Hour).Unix() {
		alerts = append(alerts, "expiring_soon")
	}
	if w.Quota <= w.LowBalanceThreshold {
		alerts = append(alerts, "low_balance")
	}
	if w.MonthlyBudget > 0 && monthUsed >= w.MonthlyBudget {
		alerts = append(alerts, "budget_exhausted")
	}
	return alerts
}

type WorkspaceOverview struct {
	Total         int64 `json:"total"`
	Active        int64 `json:"active"`
	Disabled      int64 `json:"disabled"`
	Members       int64 `json:"members"`
	Quota         int64 `json:"quota"`
	MonthUsed     int64 `json:"month_used"`
	MonthRequests int64 `json:"month_requests"`
	Alerts        int64 `json:"alerts"`
}

type WorkspaceAlert struct {
	Workspace
	MonthUsed int64    `json:"month_used"`
	Alerts    []string `json:"alerts" gorm:"-"`
}

// Roll up net usage once per workspace; do not join individual usage rows
// onto memberships or the monthly totals would multiply by headcount.
func workspaceMetrics(now time.Time) *gorm.DB {
	usage := DB.Model(&WorkspaceUsage{}).Select("workspace_id, SUM(quota) AS month_used, SUM(requests) AS month_requests").
		Where("day BETWEEN ? AND ?", currentMonthKey(now)+"-01", now.UTC().Format(time.DateOnly)).Group("workspace_id")
	return DB.Model(&Workspace{}).Joins("LEFT JOIN (?) AS spend ON spend.workspace_id = workspaces.id", usage).
		Where("workspaces.status <> ?", WorkspaceStatusDeleted)
}

const workspaceAlertFilter = `(quota <= low_balance_threshold OR (expires_at > 0 AND expires_at <= ?) OR (monthly_budget > 0 AND spend.month_used >= monthly_budget))`

func GetWorkspaceOverview(now time.Time) (*WorkspaceOverview, error) {
	var overview WorkspaceOverview
	err := workspaceMetrics(now).Select(`COUNT(*) AS total,
		COUNT(CASE WHEN status = ? AND (expires_at = 0 OR expires_at > ?) THEN 1 END) AS active,
		COUNT(CASE WHEN status = ? THEN 1 END) AS disabled,
		COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(spend.month_used), 0) AS month_used,
		COALESCE(SUM(spend.month_requests), 0) AS month_requests,
		COUNT(CASE WHEN `+workspaceAlertFilter+` THEN 1 END) AS alerts`,
		WorkspaceStatusActive, now.Unix(), WorkspaceStatusDisabled, now.Add(7*24*time.Hour).Unix()).Scan(&overview).Error
	if err != nil {
		return nil, err
	}
	err = DB.Model(&WorkspaceMember{}).Joins("JOIN users ON users.id = workspace_members.user_id AND users.deleted_at IS NULL").
		Where("workspace_members.role <> ?", WorkspaceRoleService).Count(&overview.Members).Error
	return &overview, err
}

func ListWorkspaceAlerts(now time.Time, offset, limit int) ([]WorkspaceAlert, int64, error) {
	query := workspaceMetrics(now).Where(workspaceAlertFilter, now.Add(7*24*time.Hour).Unix())
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []WorkspaceAlert
	err := query.Select("workspaces.*, COALESCE(spend.month_used, 0) AS month_used").
		Order("workspaces.id DESC").Offset(offset).Limit(limit).Scan(&rows).Error
	for i := range rows {
		rows[i].Alerts = rows[i].Workspace.alerts(now, rows[i].MonthUsed)
	}
	return rows, total, err
}
