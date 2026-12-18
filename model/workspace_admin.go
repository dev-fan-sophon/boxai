package model

import (
	"time"

	"gorm.io/gorm"
)

type WorkspaceAdminDetail struct {
	Workspace Workspace             `json:"workspace"`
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
	return &detail, err
}

// The platform operator is the audit actor, never an impersonated team admin.
func AdminUpdateWorkspaceMember(actorID, workspaceID, userID int, role string, limit *int64, ip string) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var workspace Workspace
		if err := lockForUpdate(tx).Where("id = ? AND status <> ?", workspaceID, WorkspaceStatusDeleted).First(&workspace).Error; err != nil {
			return err
		}
		if limit != nil {
			return setMemberLimit(tx, &workspace, actorID, userID, *limit, ip)
		}
		return setMemberRole(tx, &workspace, actorID, userID, role, ip)
	})
}
