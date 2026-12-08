package service

import (
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting/system_setting"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type sentCampaignEmail struct {
	subject string
	to      string
	html    string
	headers map[string]string
}

// withCampaignSender replaces delivery with a fake that answers per address,
// and disables rate-limit sleeps.
func withCampaignSender(t *testing.T, reply func(to string) error) *[]sentCampaignEmail {
	t.Helper()
	originalSend, originalSleep, originalAddress := emailCampaignSend, emailCampaignSleep, system_setting.ServerAddress
	system_setting.ServerAddress = "https://you-box.com"
	sent := &[]sentCampaignEmail{}
	emailCampaignSend = func(subject, to, html string, headers map[string]string) error {
		if err := reply(to); err != nil {
			return err
		}
		*sent = append(*sent, sentCampaignEmail{subject, to, html, headers})
		return nil
	}
	emailCampaignSleep = func(time.Duration) {}
	t.Cleanup(func() {
		emailCampaignSend, emailCampaignSleep, system_setting.ServerAddress = originalSend, originalSleep, originalAddress
		model.DB.Exec("DELETE FROM user_campaigns")
		model.DB.Exec("DELETE FROM user_campaign_recipients")
		model.DB.Exec("DELETE FROM email_suppressions")
	})
	return sent
}

func queueTestCampaign(t *testing.T, status string, scheduledAt int64, recipients ...*model.UserCampaignRecipient) *model.UserCampaign {
	t.Helper()
	payload, err := common.Marshal(model.EmailContent{DefaultLocale: EmailLocaleVietnamese, Locales: map[string]model.EmailLocaleContent{
		EmailLocaleVietnamese: {Subject: "Xin chào {{name}}", Body: "<p>Chào {{name}}</p>"},
		EmailLocaleEnglish:    {Subject: "Hello {{name}}", Body: "<p>Hi {{name}}</p>"},
	}})
	require.NoError(t, err)
	campaign := &model.UserCampaign{Name: "test", Type: model.CampaignTypeEmail, Payload: string(payload),
		Status: status, ScheduledAt: scheduledAt, TargetCount: len(recipients)}
	require.NoError(t, model.InsertEmailCampaign(campaign, recipients))
	return campaign
}

func recipientStates(t *testing.T, campaignID int) map[string]*model.UserCampaignRecipient {
	t.Helper()
	recipients, _, err := model.ListCampaignRecipients(campaignID, "", "", 0, 100)
	require.NoError(t, err)
	states := make(map[string]*model.UserCampaignRecipient, len(recipients))
	for _, recipient := range recipients {
		states[recipient.Email] = recipient
	}
	return states
}

// TestEmailCampaignDeliversRetriesAndSuppressesBounces covers the delivery
// contract: each recipient gets its own language, a temporary failure stays
// queued for retry, a permanent rejection fails and suppresses the address,
// and an address unsubscribed after queueing is skipped.
func TestEmailCampaignDeliversRetriesAndSuppressesBounces(t *testing.T) {
	sent := withCampaignSender(t, func(to string) error {
		switch to {
		case "flaky@example.com":
			return errors.New("451 try again later")
		case "gone@example.com":
			return fmt.Errorf("%w: 550 user unknown", common.ErrEmailRecipientRejected)
		}
		return nil
	})
	campaign := queueTestCampaign(t, model.CampaignStatusRunning, 0,
		&model.UserCampaignRecipient{Email: "an@example.com", Name: "An", Locale: EmailLocaleVietnamese},
		&model.UserCampaignRecipient{Email: "bob@example.com", Name: "Bob", Locale: EmailLocaleEnglish},
		&model.UserCampaignRecipient{Email: "chen@example.com", Name: "Chen", Locale: EmailLocaleChinese},
		&model.UserCampaignRecipient{Email: "flaky@example.com", Name: "Flaky"},
		&model.UserCampaignRecipient{Email: "gone@example.com", Name: "Gone"},
		&model.UserCampaignRecipient{Email: "left@example.com", Name: "Left"},
	)
	require.NoError(t, model.AddEmailSuppression("left@example.com", model.SuppressionReasonUnsubscribe, ""))

	RunEmailCampaignsOnce()

	subjects := map[string]string{}
	for _, email := range *sent {
		subjects[email.to] = email.subject
	}
	// Chinese has no version in this campaign, so it falls back to Vietnamese.
	assert.Equal(t, map[string]string{
		"an@example.com":   "Xin chào An",
		"bob@example.com":  "Hello Bob",
		"chen@example.com": "Xin chào Chen",
	}, subjects)
	assert.Equal(t, "List-Unsubscribe=One-Click", (*sent)[0].headers["List-Unsubscribe-Post"])

	states := recipientStates(t, campaign.Id)
	assert.Equal(t, model.RecipientStatusPending, states["flaky@example.com"].Status)
	assert.Equal(t, 1, states["flaky@example.com"].Attempts)
	assert.Greater(t, states["flaky@example.com"].NextAttemptAt, common.GetTimestamp())
	assert.Equal(t, model.RecipientStatusFailed, states["gone@example.com"].Status)
	assert.Equal(t, model.RecipientStatusSkipped, states["left@example.com"].Status)
	bounced, err := model.GetEmailSuppression("gone@example.com")
	require.NoError(t, err)
	require.NotNil(t, bounced)
	assert.Equal(t, model.SuppressionReasonBounce, bounced.Reason)

	// A recipient still waiting for a retry keeps the campaign running.
	current, err := model.GetUserCampaignById(campaign.Id)
	require.NoError(t, err)
	assert.Equal(t, model.CampaignStatusRunning, current.Status)
	assert.Equal(t, 3, current.SuccessCount)
	assert.Equal(t, 1, current.FailedCount)
	assert.Equal(t, 1, current.SkippedCount)

	// The retry exhausts its attempts and the campaign closes as partial.
	for attempt := 2; attempt <= EmailCampaignMaxAttempts; attempt++ {
		require.NoError(t, model.DB.Model(&model.UserCampaignRecipient{}).
			Where("email = ?", "flaky@example.com").Update("next_attempt_at", 0).Error)
		RunEmailCampaignsOnce()
	}
	states = recipientStates(t, campaign.Id)
	assert.Equal(t, model.RecipientStatusFailed, states["flaky@example.com"].Status)
	assert.Equal(t, EmailCampaignMaxAttempts, states["flaky@example.com"].Attempts)
	current, err = model.GetUserCampaignById(campaign.Id)
	require.NoError(t, err)
	assert.Equal(t, model.CampaignStatusPartial, current.Status)
	assert.Equal(t, 2, current.FailedCount)
	assert.Positive(t, current.FinishedAt)
}

// TestEmailCampaignSkipsRecipientClaimedByAnotherWorker covers rolling
// deploys, where the old and new master both run the worker: a recipient
// another process claims after this worker listed it must not be mailed twice.
func TestEmailCampaignSkipsRecipientClaimedByAnotherWorker(t *testing.T) {
	var campaignID int
	sent := withCampaignSender(t, func(to string) error {
		if to != "an@example.com" {
			return nil
		}
		var other model.UserCampaignRecipient
		require.NoError(t, model.DB.Where("campaign_id = ? AND email = ?", campaignID, "bob@example.com").First(&other).Error)
		claimed, err := model.ClaimCampaignRecipient(&other, common.GetTimestamp()+600)
		require.NoError(t, err)
		require.True(t, claimed)
		return nil
	})
	campaign := queueTestCampaign(t, model.CampaignStatusRunning, 0,
		&model.UserCampaignRecipient{Email: "an@example.com", Name: "An"},
		&model.UserCampaignRecipient{Email: "bob@example.com", Name: "Bob"},
	)
	campaignID = campaign.Id

	RunEmailCampaignsOnce()

	require.Len(t, *sent, 1)
	assert.Equal(t, "an@example.com", (*sent)[0].to)
	states := recipientStates(t, campaign.Id)
	assert.Equal(t, model.RecipientStatusPending, states["bob@example.com"].Status)
	assert.Zero(t, states["bob@example.com"].Attempts)
	current, err := model.GetUserCampaignById(campaign.Id)
	require.NoError(t, err)
	assert.Equal(t, model.CampaignStatusRunning, current.Status)
}

// TestEmailCampaignPausesOnSenderFailure keeps a broken mail configuration
// from failing an entire audience: after repeated failures with no success the
// campaign pauses with its queue intact, and resuming delivers the rest.
func TestEmailCampaignPausesOnSenderFailure(t *testing.T) {
	broken := true
	sent := withCampaignSender(t, func(string) error {
		if broken {
			return errors.New("535 authentication failed")
		}
		return nil
	})
	recipients := make([]*model.UserCampaignRecipient, 0, emailCampaignPauseAfter+5)
	for i := 0; i < emailCampaignPauseAfter+5; i++ {
		recipients = append(recipients, &model.UserCampaignRecipient{Email: fmt.Sprintf("user%02d@example.com", i)})
	}
	campaign := queueTestCampaign(t, model.CampaignStatusRunning, 0, recipients...)

	RunEmailCampaignsOnce()

	current, err := model.GetUserCampaignById(campaign.Id)
	require.NoError(t, err)
	assert.Equal(t, model.CampaignStatusPaused, current.Status)
	assert.True(t, strings.Contains(current.Message, "535 authentication failed"))
	counts, err := model.CountCampaignRecipients(campaign.Id)
	require.NoError(t, err)
	assert.Equal(t, map[string]int{model.RecipientStatusPending: emailCampaignPauseAfter + 5}, counts)

	broken = false
	_, err = model.TransitionUserCampaign(campaign.Id, []string{model.CampaignStatusPaused}, model.CampaignStatusRunning, nil)
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(&model.UserCampaignRecipient{}).
		Where("campaign_id = ?", campaign.Id).Update("next_attempt_at", 0).Error)
	RunEmailCampaignsOnce()

	assert.Len(t, *sent, emailCampaignPauseAfter+5)
	current, err = model.GetUserCampaignById(campaign.Id)
	require.NoError(t, err)
	assert.Equal(t, model.CampaignStatusCompleted, current.Status)
}

// TestEmailCampaignWaitsForSchedule checks that a scheduled campaign sends
// nothing before its time and starts once it is due.
func TestEmailCampaignWaitsForSchedule(t *testing.T) {
	sent := withCampaignSender(t, func(string) error { return nil })
	later := queueTestCampaign(t, model.CampaignStatusScheduled, common.GetTimestamp()+3600,
		&model.UserCampaignRecipient{Email: "later@example.com"})
	due := queueTestCampaign(t, model.CampaignStatusScheduled, common.GetTimestamp()-1,
		&model.UserCampaignRecipient{Email: "now@example.com"})

	RunEmailCampaignsOnce()

	require.Len(t, *sent, 1)
	assert.Equal(t, "now@example.com", (*sent)[0].to)
	current, err := model.GetUserCampaignById(due.Id)
	require.NoError(t, err)
	assert.Equal(t, model.CampaignStatusCompleted, current.Status)
	assert.Positive(t, current.StartedAt)
	waiting, err := model.GetUserCampaignById(later.Id)
	require.NoError(t, err)
	assert.Equal(t, model.CampaignStatusScheduled, waiting.Status)
}

func TestUnsubscribeTokenRejectsTampering(t *testing.T) {
	token := UnsubscribeToken(" An@Example.com ")
	email, ok := ParseUnsubscribeToken(token)
	require.True(t, ok)
	assert.Equal(t, "an@example.com", email)

	_, signature, _ := strings.Cut(token, ".")
	forged := UnsubscribeToken("other@example.com")
	forgedEmail, _, _ := strings.Cut(forged, ".")
	_, ok = ParseUnsubscribeToken(forgedEmail + "." + signature)
	assert.False(t, ok, "a signature must not transfer to another address")
	_, ok = ParseUnsubscribeToken("")
	assert.False(t, ok)
}

// TestRenderBrandEmailEscapesVariables keeps recipient-controlled names from
// injecting markup into operator-authored HTML.
func TestRenderBrandEmailEscapesVariables(t *testing.T) {
	originalAddress := system_setting.ServerAddress
	system_setting.ServerAddress = "http://localhost:3000"
	t.Cleanup(func() { system_setting.ServerAddress = originalAddress })

	content := model.EmailContent{DefaultLocale: EmailLocaleEnglish, Locales: map[string]model.EmailLocaleContent{
		EmailLocaleEnglish: {Subject: "Hi {{name}}", Body: `<p class="x">Hi {{name}}</p>`},
	}}
	rendered, err := renderBrandEmail(content, EmailRecipient{Name: `<script>x</script>`, Email: "a@example.com"})
	require.NoError(t, err)
	assert.Equal(t, "Hi <script>x</script>", rendered.Subject)
	assert.Contains(t, rendered.HTML, `<p class="x">Hi &lt;script&gt;x&lt;/script&gt;</p>`)
	assert.Contains(t, rendered.HTML, "http://localhost:3000/unsubscribe?token=")
	// One-click unsubscribe headers need HTTPS, so a plain-HTTP site sends none.
	assert.Nil(t, rendered.Headers)
}

func TestNormalizeEmailContentRequiresCompleteDefaultLanguage(t *testing.T) {
	content := model.EmailContent{DefaultLocale: EmailLocaleVietnamese, Locales: map[string]model.EmailLocaleContent{
		EmailLocaleVietnamese: {Subject: " ", Body: " "},
		EmailLocaleEnglish:    {Subject: "Hello", Body: "<p>Hi</p>"},
	}}
	require.ErrorContains(t, NormalizeEmailContent(&content), "default language vi")

	content.DefaultLocale = EmailLocaleEnglish
	require.NoError(t, NormalizeEmailContent(&content))
	assert.Len(t, content.Locales, 1, "empty language versions are dropped")

	content.Locales["fr"] = model.EmailLocaleContent{Subject: "Salut", Body: "<p>Salut</p>"}
	require.ErrorContains(t, NormalizeEmailContent(&content), "unsupported")
	delete(content.Locales, "fr")
	content.Locales[EmailLocaleChinese] = model.EmailLocaleContent{Subject: "只有标题"}
	require.ErrorContains(t, NormalizeEmailContent(&content), "both a subject and a body")
}
