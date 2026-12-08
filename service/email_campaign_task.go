package service

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/logger"
	"github.com/dev-fan-sophon/boxai/model"

	"github.com/bytedance/gopkg/util/gopool"
)

const (
	emailCampaignTickInterval = 10 * time.Second
	emailCampaignBatchSize    = 20
	// A claimed recipient whose worker died is retried after this lease.
	emailCampaignClaimLeaseSeconds = 10 * 60
	// EmailCampaignMaxAttempts bounds retries of a temporary delivery failure.
	EmailCampaignMaxAttempts = 4
	// emailCampaignPauseAfter consecutive failures with no success in between
	// point at the sender (SMTP credentials, quota, account suspension) rather
	// than at recipients, so the campaign pauses instead of burning its queue.
	emailCampaignPauseAfter = 10
)

var (
	emailCampaignOnce    sync.Once
	emailCampaignRunning atomic.Bool
	// emailCampaignSend is the delivery function; tests replace it.
	emailCampaignSend = common.SendEmailWithHeaders
	// emailCampaignSleep spaces deliveries to the configured rate; tests replace it.
	emailCampaignSleep = time.Sleep
)

// emailCampaignInterval is the spacing between two campaign deliveries, from
// EMAIL_CAMPAIGN_RATE_PER_MINUTE (default 60). Mail providers throttle or
// suspend accounts that burst, so campaigns trickle out at a steady rate.
func emailCampaignInterval() time.Duration {
	rate := common.GetEnvOrDefault("EMAIL_CAMPAIGN_RATE_PER_MINUTE", 60)
	if rate <= 0 {
		rate = 60
	}
	return time.Minute / time.Duration(rate)
}

// emailRetryDelay is the backoff before retry n (1-based) of a temporary failure.
func emailRetryDelay(attempt int) int64 {
	switch attempt {
	case 1:
		return 60
	case 2:
		return 5 * 60
	default:
		return 30 * 60
	}
}

// StartEmailCampaignTask runs the durable campaign delivery worker on the
// master node. Every recipient lives in the database queue, so after a restart
// the worker picks running campaigns up where they stopped.
func StartEmailCampaignTask() {
	emailCampaignOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			logger.LogInfo(context.Background(), fmt.Sprintf("email campaign task started: tick=%s interval=%s", emailCampaignTickInterval, emailCampaignInterval()))
			ticker := time.NewTicker(emailCampaignTickInterval)
			defer ticker.Stop()
			for range ticker.C {
				RunEmailCampaignsOnce()
			}
		})
	})
}

// RunEmailCampaignsOnce processes every due campaign until its due queue is
// empty. It is exported for tests.
func RunEmailCampaignsOnce() {
	if !emailCampaignRunning.CompareAndSwap(false, true) {
		return
	}
	defer emailCampaignRunning.Store(false)

	campaigns, err := model.ListDueEmailCampaigns(common.GetTimestamp())
	if err != nil {
		logger.LogWarn(context.Background(), "list due email campaigns failed: "+err.Error())
		return
	}
	for _, campaign := range campaigns {
		if err := runEmailCampaign(campaign); err != nil {
			logger.LogWarn(context.Background(), fmt.Sprintf("email campaign %d failed: %v", campaign.Id, err))
		}
	}
}

func runEmailCampaign(campaign *model.UserCampaign) error {
	if campaign.Status == model.CampaignStatusScheduled {
		started, err := model.TransitionUserCampaign(campaign.Id,
			[]string{model.CampaignStatusScheduled}, model.CampaignStatusRunning,
			map[string]interface{}{"started_at": common.GetTimestamp()})
		if err != nil || !started {
			return err
		}
	}
	var content model.EmailContent
	if err := common.UnmarshalJsonStr(campaign.Payload, &content); err != nil || len(content.Locales) == 0 {
		_, err := model.TransitionUserCampaign(campaign.Id, []string{model.CampaignStatusRunning}, model.CampaignStatusFailed,
			map[string]interface{}{"message": "campaign content is missing or unreadable", "finished_at": common.GetTimestamp()})
		return err
	}

	interval := emailCampaignInterval()
	consecutiveFailures := 0
	for {
		current, err := model.GetUserCampaignById(campaign.Id)
		if err != nil {
			return err
		}
		if current.Status != model.CampaignStatusRunning {
			return nil
		}
		recipients, err := model.NextCampaignRecipients(campaign.Id, common.GetTimestamp(), emailCampaignBatchSize)
		if err != nil {
			return err
		}
		if len(recipients) == 0 {
			return finishEmailCampaign(campaign.Id)
		}
		for _, recipient := range recipients {
			claimed, err := model.ClaimCampaignRecipient(recipient, common.GetTimestamp()+emailCampaignClaimLeaseSeconds)
			if err != nil {
				return err
			}
			if !claimed {
				continue
			}
			sendErr := deliverCampaignRecipient(content, recipient)
			if err := model.UpdateCampaignRecipient(recipient); err != nil {
				return err
			}
			if recipient.Status == model.RecipientStatusSent {
				consecutiveFailures = 0
			} else if sendErr != nil && !errors.Is(sendErr, common.ErrEmailRecipientRejected) {
				consecutiveFailures++
			}
			if consecutiveFailures >= emailCampaignPauseAfter {
				if _, err := model.SyncCampaignProgress(campaign.Id); err != nil {
					return err
				}
				_, err := model.TransitionUserCampaign(campaign.Id, []string{model.CampaignStatusRunning}, model.CampaignStatusPaused,
					map[string]interface{}{"message": truncateCampaignMessage("paused after repeated delivery failures: " + sendErr.Error())})
				return err
			}
			if sendErr != nil || recipient.Status == model.RecipientStatusSent {
				emailCampaignSleep(interval)
			}
		}
		if _, err := model.SyncCampaignProgress(campaign.Id); err != nil {
			return err
		}
	}
}

// deliverCampaignRecipient attempts one delivery and records its outcome on
// the recipient. The returned error is the delivery error, if any.
func deliverCampaignRecipient(content model.EmailContent, recipient *model.UserCampaignRecipient) error {
	// An address can unsubscribe or bounce after the campaign was queued.
	suppressed, err := model.IsEmailSuppressed(recipient.Email)
	if err != nil {
		return err
	}
	if suppressed {
		recipient.Status = model.RecipientStatusSkipped
		recipient.Error = "suppressed"
		return nil
	}
	rendered, err := renderBrandEmail(content, EmailRecipient{Name: recipient.Name, Email: recipient.Email, Locale: recipient.Locale})
	if err != nil {
		recipient.Status = model.RecipientStatusFailed
		recipient.Error = err.Error()
		return nil
	}
	recipient.Attempts++
	err = emailCampaignSend(rendered.Subject, recipient.Email, rendered.HTML, rendered.Headers)
	if err == nil {
		recipient.Status = model.RecipientStatusSent
		recipient.Error = ""
		recipient.SentAt = common.GetTimestamp()
		return nil
	}
	recipient.Error = err.Error()
	if errors.Is(err, common.ErrEmailRecipientRejected) {
		recipient.Status = model.RecipientStatusFailed
		if suppressErr := model.AddEmailSuppression(recipient.Email, model.SuppressionReasonBounce, err.Error()); suppressErr != nil {
			common.SysError("failed to suppress bounced email: " + suppressErr.Error())
		}
		return err
	}
	if recipient.Attempts >= EmailCampaignMaxAttempts {
		recipient.Status = model.RecipientStatusFailed
		return err
	}
	recipient.NextAttemptAt = common.GetTimestamp() + emailRetryDelay(recipient.Attempts)
	return err
}

// finishEmailCampaign closes a campaign whose queue has no due recipients. A
// campaign that still has recipients waiting for a retry stays running.
func finishEmailCampaign(campaignID int) error {
	counts, err := model.SyncCampaignProgress(campaignID)
	if err != nil {
		return err
	}
	if counts[model.RecipientStatusPending] > 0 {
		return nil
	}
	status := model.CampaignStatusCompleted
	if counts[model.RecipientStatusFailed] > 0 {
		status = model.CampaignStatusPartial
	}
	if counts[model.RecipientStatusSent] == 0 {
		status = model.CampaignStatusFailed
	}
	updates := map[string]interface{}{"finished_at": common.GetTimestamp()}
	if len(counts) == 0 {
		// Campaigns sent before the durable queue existed have no recipient
		// rows; their in-memory delivery ended with the process.
		updates["message"] = "delivery was interrupted before the durable queue existed"
	}
	_, err = model.TransitionUserCampaign(campaignID, []string{model.CampaignStatusRunning}, status, updates)
	return err
}

func truncateCampaignMessage(message string) string {
	if len(message) > 255 {
		return message[:255]
	}
	return message
}
