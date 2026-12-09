package model

import (
	"sort"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ChannelKeyQuota is the latest upstream account and quota snapshot of one
// channel key, shared by every gateway instance. It never holds the key.
type ChannelKeyQuota struct {
	Id        int    `json:"id" gorm:"primaryKey"`
	ChannelId int    `json:"channel_id" gorm:"uniqueIndex:idx_channel_key_quota,priority:1"`
	KeyIndex  int    `json:"key_index" gorm:"uniqueIndex:idx_channel_key_quota,priority:2"`
	Provider  string `json:"provider" gorm:"size:32"`
	Account   string `json:"account" gorm:"size:255"`
	Plan      string `json:"plan" gorm:"size:64"`
	State     string `json:"state" gorm:"size:32"`
	Error     string `json:"error" gorm:"size:512"`
	// Meters and Balances are JSON arrays kept as text on every database.
	Meters    string `json:"meters" gorm:"type:text"`
	Balances  string `json:"balances" gorm:"type:text"`
	FetchedAt int64  `json:"fetched_at" gorm:"bigint"`
	// RestUntil is when a key whose quota is used up may serve again, set
	// by a successful read; zero when quota is available.
	RestUntil   int64 `json:"rest_until" gorm:"bigint"`
	CheckedAt   int64 `json:"checked_at" gorm:"bigint"`
	NextFetchAt int64 `json:"next_fetch_at" gorm:"bigint;index"`
}

func (ChannelKeyQuota) TableName() string { return "channel_key_quotas" }

func GetChannelKeyQuotas(channelID int) ([]ChannelKeyQuota, error) {
	var rows []ChannelKeyQuota
	err := DB.Where("channel_id = ?", channelID).Order("key_index ASC").Find(&rows).Error
	return rows, err
}

func GetAllChannelKeyQuotas() ([]ChannelKeyQuota, error) {
	var rows []ChannelKeyQuota
	err := DB.Order("channel_id ASC, key_index ASC").Find(&rows).Error
	return rows, err
}

// ClaimChannelKeyQuotaFetch reserves the next upstream read of a key for this
// instance and reports whether it got it. A key is claimable once it was not
// checked in the last minInterval seconds and, unless manual, its next fetch
// is due. The claim moves the next fetch to next, so other instances skip it.
func ClaimChannelKeyQuotaFetch(channelID, keyIndex int, now, minInterval, next int64, manual bool) (bool, error) {
	if err := DB.Clauses(clause.OnConflict{DoNothing: true}).
		Create(&ChannelKeyQuota{ChannelId: channelID, KeyIndex: keyIndex}).Error; err != nil {
		return false, err
	}
	query := DB.Model(&ChannelKeyQuota{}).
		Where("channel_id = ? AND key_index = ? AND checked_at <= ?", channelID, keyIndex, now-minInterval)
	if !manual {
		query = query.Where("next_fetch_at <= ?", now)
	}
	result := query.Updates(map[string]any{"checked_at": now, "next_fetch_at": next})
	return result.RowsAffected == 1, result.Error
}

// SaveChannelKeyQuotaResult stores the outcome of one upstream read. A failed
// read passes keepSnapshot so the last good account, meters and balances stay.
func SaveChannelKeyQuotaResult(row *ChannelKeyQuota, keepSnapshot bool) error {
	fields := map[string]any{
		"provider":      row.Provider,
		"state":         row.State,
		"error":         row.Error,
		"next_fetch_at": row.NextFetchAt,
	}
	if !keepSnapshot {
		fields["account"] = row.Account
		fields["plan"] = row.Plan
		fields["meters"] = row.Meters
		fields["balances"] = row.Balances
		fields["fetched_at"] = row.FetchedAt
		fields["rest_until"] = row.RestUntil
	}
	return DB.Model(&ChannelKeyQuota{}).
		Where("channel_id = ? AND key_index = ?", row.ChannelId, row.KeyIndex).
		Updates(fields).Error
}

func DeleteChannelKeyQuotas(ids []int) error {
	if len(ids) == 0 {
		return nil
	}
	return DB.Where("id IN ?", ids).Delete(&ChannelKeyQuota{}).Error
}

// RemapChannelKeyQuotas moves a channel's snapshots to new key indexes after
// keys were deleted or replaced. mapping gives each old index its new one; a
// negative or missing index belonged to a removed key and its snapshot goes.
func RemapChannelKeyQuotas(channelID int, mapping map[int]int) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var rows []ChannelKeyQuota
		if err := tx.Where("channel_id = ?", channelID).Find(&rows).Error; err != nil {
			return err
		}
		// Kept keys only move to lower indexes, so removing first and then
		// moving in ascending order never lands on a row still in place.
		sort.Slice(rows, func(i, j int) bool { return rows[i].KeyIndex < rows[j].KeyIndex })
		var removed []int
		for _, row := range rows {
			if newIndex, ok := mapping[row.KeyIndex]; !ok || newIndex < 0 {
				removed = append(removed, row.Id)
			}
		}
		if len(removed) > 0 {
			if err := tx.Where("id IN ?", removed).Delete(&ChannelKeyQuota{}).Error; err != nil {
				return err
			}
		}
		for _, row := range rows {
			newIndex, ok := mapping[row.KeyIndex]
			if !ok || newIndex < 0 || newIndex == row.KeyIndex {
				continue
			}
			if err := tx.Model(&ChannelKeyQuota{}).Where("id = ?", row.Id).Update("key_index", newIndex).Error; err != nil {
				return err
			}
		}
		return nil
	})
}
