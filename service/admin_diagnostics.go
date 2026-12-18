package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/shopspring/decimal"
)

type DiagnosticAttempt struct {
	ChannelID  int    `json:"channel_id"`
	StatusCode int    `json:"status_code"`
	ErrorClass string `json:"error_class"`
	Success    bool   `json:"success"`
	Final      bool   `json:"final"`
	LatencyMs  int64  `json:"latency_ms"`
}

type RequestEvidence struct {
	model.DiagnosticLog
	Finding         string                  `json:"finding"`
	NextStep        string                  `json:"next_step,omitempty"`
	Attempts        []DiagnosticAttempt     `json:"attempts"`
	LatestCommitted *model.DiagnosticCharge `json:"latest_committed"`
}

type UserRequestReport struct {
	UserID        int               `json:"user_id"`
	From          int64             `json:"from"`
	To            int64             `json:"to_exclusive"`
	Logs          []RequestEvidence `json:"logs"`
	LogsTruncated bool              `json:"logs_truncated"`
}

func DiagnoseUserRequests(ctx context.Context, userID int, requestID string, from, to int64, limit int, failuresOnly bool) (*UserRequestReport, error) {
	logs, err := model.DiagnosticUserLogs(ctx, userID, requestID, from, to, limit+1, failuresOnly)
	if err != nil {
		return nil, err
	}
	report := &UserRequestReport{UserID: userID, From: from, To: to, LogsTruncated: len(logs) > limit, Logs: []RequestEvidence{}}
	logs = logs[:min(limit, len(logs))]
	var ids, references []string
	for _, log := range logs {
		if log.RequestID != "" {
			ids = append(ids, log.RequestID)
			references = append(references, initialOperationKey(log.RequestID))
		}
	}
	attempts, err := model.GetRelayAttemptsByRequestIds(ids)
	if err != nil {
		return nil, err
	}
	chains := make(map[string][]DiagnosticAttempt)
	for _, a := range attempts {
		chains[a.RequestId] = append(chains[a.RequestId], DiagnosticAttempt{ChannelID: a.ChannelId, StatusCode: a.StatusCode, ErrorClass: a.ErrorClass, Success: a.Success, Final: a.IsFinal, LatencyMs: a.LatencyMs})
	}
	charges, err := model.LatestDiagnosticCharges(ctx, userID, references)
	if err != nil {
		return nil, err
	}
	for _, log := range logs {
		row := RequestEvidence{DiagnosticLog: log, Attempts: chains[log.RequestID]}
		switch log.Type {
		case model.LogTypeRefund:
			row.Finding = "refund_logged"
		case model.LogTypeConsume:
			row.Finding = "consumption_logged"
		case model.LogTypeError:
			row.Finding, row.NextStep = "inconclusive", "Check the request ID and task state before retrying."
			for _, attempt := range row.Attempts {
				if !attempt.Final || attempt.Success {
					continue
				}
				switch {
				case attempt.ErrorClass == model.RelayErrorClassGateway:
					row.Finding, row.NextStep = "gateway_error", "Review gateway conversion and routing for the requested model."
				case attempt.ErrorClass == model.RelayErrorClassCancelled:
					row.Finding, row.NextStep = "cancelled", "Verify whether the client disconnected."
				case attempt.ErrorClass == model.RelayErrorClassTimeout:
					row.Finding, row.NextStep = "timeout", "Check channel latency and task completion before retrying."
				case attempt.StatusCode == 429:
					row.Finding, row.NextStep = "rate_limited", "Check channel limits and back off before retrying."
				case attempt.StatusCode >= 500:
					row.Finding, row.NextStep = "server_error", "Compare GetChannelHealthReport with DiagnoseModelAvailability for this window."
				case attempt.StatusCode >= 400:
					row.Finding, row.NextStep = "request_rejected", "Check model access and request parameters before retrying."
				}
			}
		}
		if charge, ok := charges[initialOperationKey(log.RequestID)]; ok {
			row.LatestCommitted = &charge
		}
		report.Logs = append(report.Logs, row)
	}
	return report, nil
}

type TaskChargeEvidence struct {
	model.DiagnosticTask
	LatestCommitted        *model.DiagnosticCharge `json:"latest_committed"`
	Finding                string                  `json:"finding"`
	OutstandingWalletQuota *int                    `json:"outstanding_wallet_quota"`
}

// Do not use taskInitialBillingOperation here: that path backfills legacy
// rows. A task's cached quota alone is not evidence of a wallet debit.
func taskChargeEvidence(ctx context.Context, userID int, tasks []model.DiagnosticTask) ([]TaskChargeEvidence, error) {
	refs := make([]string, len(tasks))
	for i, task := range tasks {
		var metadata struct {
			Key string `json:"billing_operation_key"`
		}
		if len(task.PrivateData) > 0 && common.Unmarshal(task.PrivateData, &metadata) != nil {
			continue
		}
		if metadata.Key == "" {
			metadata.Key = fmt.Sprintf("legacy:task:%d", task.ID)
		}
		refs[i] = initialOperationKey(metadata.Key)
	}
	charges, err := model.LatestDiagnosticCharges(ctx, userID, refs)
	if err != nil {
		return nil, err
	}
	rows := make([]TaskChargeEvidence, 0, len(tasks))
	for i, task := range tasks {
		task.PrivateData = nil
		row := TaskChargeEvidence{DiagnosticTask: task}
		op, ok := charges[refs[i]]
		if ok && refs[i] != "" {
			row.LatestCommitted = &op
		}
		switch {
		case task.Status != model.TaskStatusFailure:
			row.Finding = "not_failed"
		case row.LatestCommitted == nil:
			row.Finding = "journal_unknown"
		case op.ChargedQuota == 0:
			row.Finding = "no_outstanding_charge"
		case op.ChargedQuota < 0 || op.ChargedQuota != task.Quota || task.BillingSettled:
			row.Finding = "conflicting_evidence"
		case op.BillingSource != BillingSourceWallet:
			row.Finding = "non_wallet_review"
		case op.Kind != model.BillingOperationInitial || op.Delta != op.ChargedQuota:
			row.Finding = "verify_debit_history"
		default:
			row.Finding = "check_pending_automatic_refund"
			row.OutstandingWalletQuota = &op.ChargedQuota
		}
		rows = append(rows, row)
	}
	return rows, nil
}

type FailedChargeReport struct {
	*UserRequestReport
	FailedTasks    []TaskChargeEvidence `json:"failed_tasks"`
	TasksTruncated bool                 `json:"tasks_truncated"`
}

func ReconcileFailedCharges(ctx context.Context, userID int, from, to int64, limit int) (*FailedChargeReport, error) {
	requests, err := DiagnoseUserRequests(ctx, userID, "", from, to, limit, true)
	if err != nil {
		return nil, err
	}
	tasks, err := model.DiagnosticTasks(ctx, userID, "", from, to, limit+1)
	if err != nil {
		return nil, err
	}
	rows, err := taskChargeEvidence(ctx, userID, tasks[:min(len(tasks), limit)])
	if err != nil {
		return nil, err
	}
	return &FailedChargeReport{UserRequestReport: requests, FailedTasks: rows, TasksTruncated: len(tasks) > limit}, nil
}

var ErrDiagnosticTask = errors.New("expected one matching task for this user")

type CompensationPreview struct {
	UserID      int  `json:"user_id"`
	PreviewOnly bool `json:"preview_only"`
	TaskChargeEvidence
}

func PreviewBillingCompensation(ctx context.Context, userID int, taskID string) (*CompensationPreview, error) {
	tasks, err := model.DiagnosticTasks(ctx, userID, taskID, 0, 0, 2)
	if err != nil {
		return nil, err
	}
	if len(tasks) != 1 || tasks[0].TaskID != taskID {
		return nil, ErrDiagnosticTask
	}
	rows, err := taskChargeEvidence(ctx, userID, tasks)
	if err != nil {
		return nil, err
	}
	return &CompensationPreview{UserID: userID, PreviewOnly: true, TaskChargeEvidence: rows[0]}, nil
}

type DiagnosticChannel struct {
	ChannelID  int         `json:"channel_id"`
	Status     string      `json:"status"`
	Stats      HealthStats `json:"stats"`
	Tier       string      `json:"tier,omitempty"`
	TierActive bool        `json:"tier_active"`
	Routable   *bool       `json:"routable"`
}

type AvailabilityReport struct {
	Model    string              `json:"model"`
	Window   string              `json:"window"`
	Stats    HealthStats         `json:"stats"`
	Routed   bool                `json:"routed"`
	Channels []DiagnosticChannel `json:"channels"`
}

func DiagnoseModelAvailability(name string, window MonitorWindow, now time.Time) (*AvailabilityReport, error) {
	detail, err := GetMonitorModelDetail(name, window, now)
	if err != nil {
		return nil, err
	}
	report := &AvailabilityReport{Model: name, Window: window.Name, Stats: detail.Stats, Routed: detail.Routed, Channels: []DiagnosticChannel{}}
	for _, tier := range detail.Tiers {
		for _, node := range tier.Channels {
			channel := DiagnosticChannel{ChannelID: node.ChannelId, Status: node.Status, Stats: node.Stats, Tier: tier.Tier, TierActive: tier.Active}
			if node.Route != nil {
				channel.Routable = &node.Route.Routable
			}
			report.Channels = append(report.Channels, channel)
		}
	}
	return report, nil
}

type ChannelHealthReport struct {
	ChannelID int                   `json:"channel_id"`
	Window    string                `json:"window"`
	Status    string                `json:"status"`
	Stats     HealthStats           `json:"stats"`
	Models    []MonitorModelSummary `json:"models"`
}

func GetChannelHealthReport(id int, window MonitorWindow, now time.Time) (*ChannelHealthReport, error) {
	detail, err := GetMonitorChannelDetail(id, window, now)
	if err != nil {
		return nil, err
	}
	return &ChannelHealthReport{ChannelID: id, Window: window.Name, Status: detail.Channel.Status, Stats: detail.Channel.Stats, Models: detail.Models}, nil
}

type ModelProfitability struct {
	Model        string           `json:"model"`
	From         int64            `json:"from"`
	To           int64            `json:"to_exclusive"`
	ConsumeRows  int64            `json:"consume_rows"`
	RefundRows   int64            `json:"refund_rows"`
	Consumed     decimal.Decimal  `json:"logged_consume_quota"`
	Refunded     decimal.Decimal  `json:"logged_refund_quota"`
	Net          decimal.Decimal  `json:"logged_net_quota"`
	UpstreamCost *decimal.Decimal `json:"upstream_cost"`
	Profit       *decimal.Decimal `json:"profit"`
	Reason       string           `json:"reason"`
}

func GetModelProfitability(ctx context.Context, name string, from, to int64) (*ModelProfitability, error) {
	totals, err := model.DiagnosticModelTotals(ctx, name, from, to)
	if err != nil {
		return nil, err
	}
	report := &ModelProfitability{Model: name, From: from, To: to, Reason: "logged_quota_is_not_cash_revenue_or_upstream_cost"}
	for _, total := range totals {
		switch total.Type {
		case model.LogTypeConsume:
			report.Consumed, report.ConsumeRows = total.Quota, total.Rows
		case model.LogTypeRefund:
			report.Refunded, report.RefundRows = total.Quota, total.Rows
		}
	}
	report.Net = report.Consumed.Sub(report.Refunded)
	return report, nil
}
