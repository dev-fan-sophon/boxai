package model

import (
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"gorm.io/gorm"
)

// SystemNoticeListLimit bounds how many published notices clients receive.
const SystemNoticeListLimit = 20

// SystemNoticeMaxLength bounds a single notice body.
const SystemNoticeMaxLength = 20000

// SystemNotice is one published site notice and the only announcement
// mechanism: publishing appends a row so a new notice never replaces an older
// one.
type SystemNotice struct {
	Id        int    `json:"id"`
	Content   string `json:"content" gorm:"type:text"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;index"`
}

func ListSystemNotices(limit int) ([]SystemNotice, error) {
	var notices []SystemNotice
	err := DB.Order("created_at desc, id desc").Limit(limit).Find(&notices).Error
	return notices, err
}

func CreateSystemNotice(content string) (*SystemNotice, error) {
	content = strings.TrimSpace(content)
	if content == "" {
		return nil, errors.New("notice content is empty")
	}
	if len(content) > SystemNoticeMaxLength {
		return nil, errors.New("notice content is too long")
	}
	notice := &SystemNotice{Content: content, CreatedAt: common.GetTimestamp()}
	if err := DB.Create(notice).Error; err != nil {
		return nil, err
	}
	return notice, nil
}

func DeleteSystemNotice(id int) error {
	result := DB.Delete(&SystemNotice{}, id)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return errors.New("notice not found")
	}
	return nil
}

// systemNoticesMigratedKey marks that the retired announcement sources were
// copied into notices, so a notice an admin deletes later never comes back.
const systemNoticesMigratedKey = "SystemNoticesMigrated"

// migrateLegacyAnnouncements copies, once, the retired single "Notice" option
// (when no notice was published yet) and the retired console announcements
// list into the notice history. The legacy option rows are left untouched.
func migrateLegacyAnnouncements() error {
	var marker Option
	if err := DB.Where(commonKeyCol+" = ?", systemNoticesMigratedKey).Limit(1).Find(&marker).Error; err != nil {
		return err
	}
	if marker.Key != "" {
		return nil
	}
	var count int64
	if err := DB.Model(&SystemNotice{}).Count(&count).Error; err != nil {
		return err
	}
	var legacy []Option
	if err := DB.Where(commonKeyCol+" IN ?", []string{"Notice", "console_setting.announcements"}).Find(&legacy).Error; err != nil {
		return err
	}
	notices := []SystemNotice{}
	now := common.GetTimestamp()
	for _, option := range legacy {
		if option.Key == "Notice" {
			if content := strings.TrimSpace(option.Value); content != "" && count == 0 {
				notices = append(notices, SystemNotice{Content: content, CreatedAt: now})
			}
			continue
		}
		var announcements []struct {
			Content     string `json:"content"`
			Extra       string `json:"extra"`
			PublishDate string `json:"publishDate"`
		}
		if strings.TrimSpace(option.Value) == "" {
			continue
		}
		if err := common.UnmarshalJsonStr(option.Value, &announcements); err != nil {
			return err
		}
		for _, item := range announcements {
			content := strings.TrimSpace(item.Content)
			if extra := strings.TrimSpace(item.Extra); extra != "" {
				content += "\n\n" + extra
			}
			if content == "" {
				continue
			}
			createdAt := now
			if published, err := time.Parse(time.RFC3339, item.PublishDate); err == nil {
				createdAt = published.Unix()
			}
			notices = append(notices, SystemNotice{Content: content, CreatedAt: createdAt})
		}
	}
	// Ids give the display order, so insert oldest first.
	sort.SliceStable(notices, func(i, j int) bool { return notices[i].CreatedAt < notices[j].CreatedAt })
	return DB.Transaction(func(tx *gorm.DB) error {
		if len(notices) > 0 {
			if err := tx.Create(&notices).Error; err != nil {
				return err
			}
		}
		return tx.Create(&Option{Key: systemNoticesMigratedKey, Value: "true"}).Error
	})
}
