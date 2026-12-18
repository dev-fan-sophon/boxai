package model

import (
	"context"

	"github.com/shopspring/decimal"
)

// Use explicit projections: neither log payloads nor task private data are
// suitable for inclusion in a support response.
type DiagnosticLog struct {
	ID        int    `json:"id"`
	CreatedAt int64  `json:"created_at"`
	RequestID string `json:"request_id"`
	Type      int    `json:"type"`
	ModelName string `json:"model"`
	ChannelID int    `json:"channel_id"`
	Quota     int    `json:"logged_quota"`
	UseTime   int    `json:"use_time"`
}

func DiagnosticUserLogs(ctx context.Context, userID int, requestID string, from, to int64, limit int, failuresOnly bool) ([]DiagnosticLog, error) {
	q := LOG_DB.WithContext(ctx).Model(&Log{}).Where("user_id = ? AND created_at >= ? AND created_at < ?", userID, from, to)
	if requestID != "" {
		q = q.Where("request_id = ?", requestID)
	}
	if failuresOnly {
		q = q.Where("type = ?", LogTypeError)
	} else {
		q = q.Where("type IN ?", []int{LogTypeConsume, LogTypeError, LogTypeRefund})
	}
	var rows []DiagnosticLog
	err := q.Select("id, created_at, request_id, type, model_name, channel_id, quota, use_time").Order("created_at DESC, id DESC").Limit(limit).Scan(&rows).Error
	return rows, err
}

type DiagnosticTask struct {
	ID             int64      `json:"id"`
	TaskID         string     `json:"task_id"`
	ChannelID      int        `json:"channel_id"`
	CreatedAt      int64      `json:"created_at"`
	FinishTime     int64      `json:"finish_time"`
	Status         TaskStatus `json:"status"`
	Quota          int        `json:"task_quota"`
	BillingSettled bool       `json:"billing_settled"`
	PrivateData    []byte     `json:"-"`
}

func DiagnosticTasks(ctx context.Context, userID int, taskID string, from, to int64, limit int) ([]DiagnosticTask, error) {
	q := DB.WithContext(ctx).Model(&Task{}).Where("user_id = ?", userID)
	if taskID != "" {
		q = q.Where("task_id = ?", taskID)
	} else {
		q = q.Where("status = ? AND created_at >= ? AND created_at < ?", TaskStatusFailure, from, to)
	}
	var rows []DiagnosticTask
	err := q.Select("id, task_id, channel_id, created_at, finish_time, status, quota, billing_settled, private_data").Order("created_at DESC, id DESC").Limit(limit).Scan(&rows).Error
	return rows, err
}

type DiagnosticCharge struct {
	ID            int64  `json:"operation_id"`
	ReferenceKey  string `json:"-"`
	Kind          string `json:"kind"`
	BillingSource string `json:"billing_source"`
	Delta         int    `json:"delta"`
	ChargedQuota  int    `json:"charged_quota"`
	CreatedAt     int64  `json:"created_at"`
}

// ChargedQuota is the latest committed target, not a summable delta. A
// settlement or refund can fall outside the original request's window.
func LatestDiagnosticCharges(ctx context.Context, userID int, references []string) (map[string]DiagnosticCharge, error) {
	if len(references) == 0 {
		return nil, nil
	}
	latest := DB.WithContext(ctx).Model(&BillingOperation{}).Select("MAX(id)").
		Where("user_id = ? AND state = ? AND reference_key IN ?", userID, "committed", references).Group("reference_key")
	var rows []DiagnosticCharge
	err := DB.WithContext(ctx).Model(&BillingOperation{}).Where("id IN (?)", latest).
		Select("id, reference_key, kind, billing_source, delta, charged_quota, created_at").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	charges := make(map[string]DiagnosticCharge, len(rows))
	for _, row := range rows {
		charges[row.ReferenceKey] = row
	}
	return charges, nil
}

type DiagnosticLogTotal struct {
	Type  int
	Rows  int64 `gorm:"column:row_count"`
	Quota decimal.Decimal
}

func DiagnosticModelTotals(ctx context.Context, name string, from, to int64) ([]DiagnosticLogTotal, error) {
	var totals []DiagnosticLogTotal
	err := LOG_DB.WithContext(ctx).Model(&Log{}).Select("type, COUNT(*) AS row_count, SUM(quota) AS quota").
		Where("model_name = ? AND created_at >= ? AND created_at < ? AND type IN ?", name, from, to, []int{LogTypeConsume, LogTypeRefund}).
		Group("type").Scan(&totals).Error
	return totals, err
}
