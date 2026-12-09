package model

import "gorm.io/gorm"

// Request insights read the relay outcome logs (consume = success, error =
// failure) of a recent time window. The log database may be a separate server
// or ClickHouse, so these queries use plain columns only; fields inside the
// `other` JSON text are read from a bounded row set and aggregated in Go.

// LogInsightScope selects the request logs created at or after Since,
// optionally of one user.
type LogInsightScope struct {
	Since  int64
	UserId int
}

// LogTypeCounts holds the number of successful (consume) and failed (error)
// request logs in a scope.
type LogTypeCounts struct {
	Successes int64
	Failures  int64
}

// LogFailureGroup is one row of error logs grouped by a plain column.
type LogFailureGroup struct {
	UserId    int    `gorm:"column:user_id"`
	Username  string `gorm:"column:username"`
	ModelName string `gorm:"column:model_name"`
	ChannelId int    `gorm:"column:channel_id"`
	Failures  int64  `gorm:"column:failures"`
}

// LogFailureGroupBy names the column set error logs can be grouped by.
type LogFailureGroupBy string

const (
	LogFailureGroupByModel   LogFailureGroupBy = "model_name"
	LogFailureGroupByChannel LogFailureGroupBy = "channel_id"
	LogFailureGroupByUser    LogFailureGroupBy = "user_id, username"
)

func (scope LogInsightScope) query(types ...int) *gorm.DB {
	query := LOG_DB.Model(&Log{}).Where("created_at >= ? AND type IN ?", scope.Since, types)
	if scope.UserId > 0 {
		query = query.Where("user_id = ?", scope.UserId)
	}
	return query
}

// CountRequestLogs counts the consume and error logs of a scope exactly.
func CountRequestLogs(scope LogInsightScope) (LogTypeCounts, error) {
	var rows []struct {
		Type  int   `gorm:"column:type"`
		Count int64 `gorm:"column:count"`
	}
	err := scope.query(LogTypeConsume, LogTypeError).
		Select("type, count(*) as count").
		Group("type").
		Scan(&rows).Error
	counts := LogTypeCounts{}
	for _, row := range rows {
		switch row.Type {
		case LogTypeConsume:
			counts.Successes = row.Count
		case LogTypeError:
			counts.Failures = row.Count
		}
	}
	return counts, err
}

// RecentRequestUseTimes returns use_time (seconds) of the newest consume and
// error logs of a scope, at most limit rows.
func RecentRequestUseTimes(scope LogInsightScope, limit int) ([]int, error) {
	var useTimes []int
	err := scope.query(LogTypeConsume, LogTypeError).
		Order("created_at DESC").
		Limit(limit).
		Pluck("use_time", &useTimes).Error
	return useTimes, err
}

// RecentErrorLogs returns the newest error logs of a scope, newest first, at
// most limit rows, with only the columns failure insights need.
func RecentErrorLogs(scope LogInsightScope, limit int) ([]*Log, error) {
	var logs []*Log
	err := scope.query(LogTypeError).
		Select("id, created_at, user_id, username, model_name, channel_id, content, request_id, other").
		Order("created_at DESC, id DESC").
		Limit(limit).
		Find(&logs).Error
	return logs, err
}

// GroupErrorLogs counts the error logs of a scope per column group, largest
// first, at most limit groups.
func GroupErrorLogs(scope LogInsightScope, groupBy LogFailureGroupBy, limit int) ([]LogFailureGroup, error) {
	var groups []LogFailureGroup
	err := scope.query(LogTypeError).
		Select(string(groupBy) + ", count(*) as failures").
		Group(string(groupBy)).
		Order("failures DESC, " + string(groupBy)).
		Limit(limit).
		Scan(&groups).Error
	return groups, err
}

// ChannelNamesByIds maps channel ids to their names; unknown ids are absent.
func ChannelNamesByIds(ids []int) (map[int]string, error) {
	names := make(map[int]string, len(ids))
	if len(ids) == 0 {
		return names, nil
	}
	var channels []struct {
		Id   int
		Name string
	}
	if err := DB.Model(&Channel{}).Select("id, name").Where("id IN ?", ids).Scan(&channels).Error; err != nil {
		return names, err
	}
	for _, channel := range channels {
		names[channel.Id] = channel.Name
	}
	return names, nil
}
