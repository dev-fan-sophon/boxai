package model

import (
	"errors"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Email campaign lifecycle on top of the shared campaign statuses. A campaign
// waits as scheduled until its send time, runs while recipients are pending,
// pauses when delivery keeps failing for every address (a sender-side fault),
// and can be cancelled while scheduled, running, or paused.
const (
	CampaignStatusScheduled = "scheduled"
	CampaignStatusPaused    = "paused"
	CampaignStatusCancelled = "cancelled"
)

// Recipient delivery states. Pending rows are the durable send queue: the
// worker only ever reads them back from the database, so a restart resumes a
// campaign where it stopped.
const (
	RecipientStatusPending = "pending"
	RecipientStatusSent    = "sent"
	RecipientStatusFailed  = "failed"
	RecipientStatusSkipped = "skipped"
)

// Suppression reasons. Unsubscribes come from recipients themselves; bounces
// are recorded when the mail system rejects an address permanently; manual
// entries are added by operators.
const (
	SuppressionReasonUnsubscribe = "unsubscribe"
	SuppressionReasonBounce      = "bounce"
	SuppressionReasonManual      = "manual"
)

// EmailLocaleContent is one language version of an email. Body is the HTML
// fragment placed inside the brand layout.
type EmailLocaleContent struct {
	Subject   string `json:"subject"`
	Preheader string `json:"preheader"`
	Body      string `json:"body"`
}

// EmailContent holds every language version of an email. Recipients get the
// version for their preferred language and fall back to DefaultLocale.
type EmailContent struct {
	DefaultLocale string                        `json:"default_locale"`
	Locales       map[string]EmailLocaleContent `json:"locales"`
}

// EmailTemplate is a reusable branded email saved by an operator.
type EmailTemplate struct {
	Id        int    `json:"id"`
	Name      string `json:"name" gorm:"type:varchar(128);not null"`
	Category  string `json:"category" gorm:"type:varchar(32);default:''"`
	Content   string `json:"content" gorm:"type:text"`
	CreatedBy int    `json:"created_by" gorm:"default:0"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;default:0"`
	UpdatedAt int64  `json:"updated_at" gorm:"bigint;default:0"`
}

func (EmailTemplate) TableName() string {
	return "email_templates"
}

// UserCampaignRecipient is one queued delivery of an email campaign.
type UserCampaignRecipient struct {
	Id            int    `json:"id"`
	CampaignId    int    `json:"campaign_id" gorm:"not null;uniqueIndex:idx_campaign_recipient_email,priority:1;index:idx_campaign_recipient_status,priority:1"`
	Email         string `json:"email" gorm:"type:varchar(191);not null;uniqueIndex:idx_campaign_recipient_email,priority:2"`
	UserId        int    `json:"user_id" gorm:"index;default:0"`
	Name          string `json:"name" gorm:"type:varchar(64);default:''"`
	Locale        string `json:"locale" gorm:"type:varchar(16);default:''"`
	Status        string `json:"status" gorm:"type:varchar(16);not null;index:idx_campaign_recipient_status,priority:2"`
	Attempts      int    `json:"attempts" gorm:"default:0"`
	NextAttemptAt int64  `json:"next_attempt_at" gorm:"bigint;default:0"`
	Error         string `json:"error" gorm:"type:varchar(255);default:''"`
	SentAt        int64  `json:"sent_at" gorm:"bigint;default:0"`
}

func (UserCampaignRecipient) TableName() string {
	return "user_campaign_recipients"
}

// EmailSuppression blocks every future campaign email to an address.
type EmailSuppression struct {
	Id        int    `json:"id"`
	Email     string `json:"email" gorm:"type:varchar(191);not null;uniqueIndex"`
	Reason    string `json:"reason" gorm:"type:varchar(32);not null"`
	Detail    string `json:"detail" gorm:"type:varchar(255);default:''"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;default:0"`
}

func (EmailSuppression) TableName() string {
	return "email_suppressions"
}

// CampaignAudienceMember is the delivery data of one user a campaign targets.
type CampaignAudienceMember struct {
	Id          int
	Username    string
	DisplayName string
	Email       string
	Setting     string
}

// queryChunkSize keeps IN lists below SQLite's historical 999-parameter limit.
const queryChunkSize = 500

// CollectCampaignAudience loads the enabled users with an email on file among
// the given ids. Disabled and soft-deleted accounts never receive campaigns.
func CollectCampaignAudience(userIDs []int) ([]CampaignAudienceMember, error) {
	members := make([]CampaignAudienceMember, 0, len(userIDs))
	for start := 0; start < len(userIDs); start += queryChunkSize {
		end := min(start+queryChunkSize, len(userIDs))
		var chunk []CampaignAudienceMember
		err := DB.Model(&User{}).
			Select("id", "username", "display_name", "email", "setting").
			Where("id IN ?", userIDs[start:end]).
			Where("status = ?", common.UserStatusEnabled).
			Where("email <> ''").
			Order("id ASC").
			Scan(&chunk).Error
		if err != nil {
			return nil, err
		}
		members = append(members, chunk...)
	}
	return members, nil
}

// SuppressedEmails returns which of the given lowercase addresses are suppressed.
func SuppressedEmails(emails []string) (map[string]bool, error) {
	suppressed := make(map[string]bool)
	for start := 0; start < len(emails); start += queryChunkSize {
		end := min(start+queryChunkSize, len(emails))
		var found []string
		err := DB.Model(&EmailSuppression{}).
			Where("email IN ?", emails[start:end]).
			Pluck("email", &found).Error
		if err != nil {
			return nil, err
		}
		for _, email := range found {
			suppressed[email] = true
		}
	}
	return suppressed, nil
}

func IsEmailSuppressed(email string) (bool, error) {
	var count int64
	err := DB.Model(&EmailSuppression{}).Where("email = ?", strings.ToLower(email)).Count(&count).Error
	return count > 0, err
}

// GetEmailSuppression returns the suppression of an address, or nil when it
// receives campaigns.
func GetEmailSuppression(email string) (*EmailSuppression, error) {
	var suppression EmailSuppression
	err := DB.Where("email = ?", strings.ToLower(email)).First(&suppression).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &suppression, nil
}

// AddEmailSuppression records a suppression; an address already suppressed
// keeps its original reason.
func AddEmailSuppression(email string, reason string, detail string) error {
	if len(detail) > 255 {
		detail = detail[:255]
	}
	suppression := EmailSuppression{
		Email:     strings.ToLower(strings.TrimSpace(email)),
		Reason:    reason,
		Detail:    detail,
		CreatedAt: common.GetTimestamp(),
	}
	return DB.Clauses(clause.OnConflict{DoNothing: true}).Create(&suppression).Error
}

// RemoveEmailSuppression lifts a suppression. When reason is set, only a
// suppression with that reason is removed, so a recipient resubscribing cannot
// lift a bounce or an operator block.
func RemoveEmailSuppression(email string, reason string) error {
	query := DB.Where("email = ?", strings.ToLower(strings.TrimSpace(email)))
	if reason != "" {
		query = query.Where("reason = ?", reason)
	}
	return query.Delete(&EmailSuppression{}).Error
}

func ListEmailSuppressions(keyword string, offset int, limit int) ([]*EmailSuppression, int64, error) {
	query := DB.Model(&EmailSuppression{})
	if keyword = strings.ToLower(strings.TrimSpace(keyword)); keyword != "" {
		query = query.Where("email LIKE ?", "%"+keyword+"%")
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var suppressions []*EmailSuppression
	err := query.Order("id DESC").Offset(offset).Limit(limit).Find(&suppressions).Error
	return suppressions, total, err
}

// InsertEmailCampaign stores a campaign together with its full recipient queue
// in one transaction, so the worker never sees a half-enqueued campaign.
func InsertEmailCampaign(campaign *UserCampaign, recipients []*UserCampaignRecipient) error {
	campaign.CreatedAt = common.GetTimestamp()
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(campaign).Error; err != nil {
			return err
		}
		for _, recipient := range recipients {
			recipient.CampaignId = campaign.Id
			if recipient.Status == "" {
				recipient.Status = RecipientStatusPending
			}
		}
		if len(recipients) == 0 {
			return nil
		}
		return tx.CreateInBatches(recipients, 200).Error
	})
}

func GetUserCampaignById(id int) (*UserCampaign, error) {
	var campaign UserCampaign
	err := DB.First(&campaign, "id = ?", id).Error
	return &campaign, err
}

// ListDueEmailCampaigns returns the email campaigns the worker should process
// now: running ones and scheduled ones whose send time has come.
func ListDueEmailCampaigns(now int64) ([]*UserCampaign, error) {
	var campaigns []*UserCampaign
	err := DB.Where("type = ?", CampaignTypeEmail).
		Where("status = ? OR (status = ? AND scheduled_at <= ?)", CampaignStatusRunning, CampaignStatusScheduled, now).
		Order("id ASC").
		Find(&campaigns).Error
	return campaigns, err
}

// TransitionUserCampaign moves a campaign between statuses only when it is
// still in one of the expected ones, so concurrent cancels and worker updates
// cannot overwrite each other. It reports whether the transition happened.
func TransitionUserCampaign(id int, from []string, to string, updates map[string]interface{}) (bool, error) {
	values := map[string]interface{}{"status": to}
	for key, value := range updates {
		values[key] = value
	}
	result := DB.Model(&UserCampaign{}).
		Where("id = ? AND status IN ?", id, from).
		Updates(values)
	return result.RowsAffected > 0, result.Error
}

// NextCampaignRecipients returns pending recipients whose next attempt is due.
func NextCampaignRecipients(campaignID int, now int64, limit int) ([]*UserCampaignRecipient, error) {
	var recipients []*UserCampaignRecipient
	err := DB.Where("campaign_id = ? AND status = ? AND next_attempt_at <= ?", campaignID, RecipientStatusPending, now).
		Order("id ASC").
		Limit(limit).
		Find(&recipients).Error
	return recipients, err
}

// ClaimCampaignRecipient leases a due recipient to the calling worker by
// moving its next attempt to leaseUntil. During a rolling deploy two master
// processes run the campaign worker at once; only the one whose conditional
// update succeeds may send, so a recipient is never mailed twice. A worker
// that dies mid-send leaves the lease to expire and the recipient is retried.
func ClaimCampaignRecipient(recipient *UserCampaignRecipient, leaseUntil int64) (bool, error) {
	result := DB.Model(&UserCampaignRecipient{}).
		Where("id = ? AND status = ? AND next_attempt_at = ?", recipient.Id, RecipientStatusPending, recipient.NextAttemptAt).
		Update("next_attempt_at", leaseUntil)
	if result.Error != nil || result.RowsAffected == 0 {
		return false, result.Error
	}
	recipient.NextAttemptAt = leaseUntil
	return true, nil
}

// UpdateCampaignRecipient stores the outcome of one delivery attempt.
func UpdateCampaignRecipient(recipient *UserCampaignRecipient) error {
	if len(recipient.Error) > 255 {
		recipient.Error = recipient.Error[:255]
	}
	return DB.Model(&UserCampaignRecipient{}).
		Where("id = ?", recipient.Id).
		Updates(map[string]interface{}{
			"status":          recipient.Status,
			"attempts":        recipient.Attempts,
			"next_attempt_at": recipient.NextAttemptAt,
			"error":           recipient.Error,
			"sent_at":         recipient.SentAt,
		}).Error
}

// SkipPendingCampaignRecipients closes out the remaining queue of a cancelled
// campaign.
func SkipPendingCampaignRecipients(campaignID int, reason string) error {
	return DB.Model(&UserCampaignRecipient{}).
		Where("campaign_id = ? AND status = ?", campaignID, RecipientStatusPending).
		Updates(map[string]interface{}{"status": RecipientStatusSkipped, "error": reason}).Error
}

// CountCampaignRecipients returns the number of recipients per delivery status.
func CountCampaignRecipients(campaignID int) (map[string]int, error) {
	var rows []struct {
		Status string
		Total  int
	}
	err := DB.Model(&UserCampaignRecipient{}).
		Select("status, COUNT(*) AS total").
		Where("campaign_id = ?", campaignID).
		Group("status").
		Scan(&rows).Error
	counts := make(map[string]int, len(rows))
	for _, row := range rows {
		counts[row.Status] = row.Total
	}
	return counts, err
}

// SyncCampaignProgress copies the recipient tallies onto the campaign row so
// the campaign list shows live progress without counting the queue.
func SyncCampaignProgress(campaignID int) (map[string]int, error) {
	counts, err := CountCampaignRecipients(campaignID)
	if err != nil {
		return nil, err
	}
	err = DB.Model(&UserCampaign{}).
		Where("id = ?", campaignID).
		Updates(map[string]interface{}{
			"success_count": counts[RecipientStatusSent],
			"failed_count":  counts[RecipientStatusFailed],
			"skipped_count": counts[RecipientStatusSkipped],
		}).Error
	return counts, err
}

func ListCampaignRecipients(campaignID int, status string, keyword string, offset int, limit int) ([]*UserCampaignRecipient, int64, error) {
	query := DB.Model(&UserCampaignRecipient{}).Where("campaign_id = ?", campaignID)
	if status != "" {
		query = query.Where("status = ?", status)
	}
	if keyword = strings.ToLower(strings.TrimSpace(keyword)); keyword != "" {
		query = query.Where("email LIKE ?", "%"+keyword+"%")
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var recipients []*UserCampaignRecipient
	err := query.Order("id ASC").Offset(offset).Limit(limit).Find(&recipients).Error
	return recipients, total, err
}

func ListEmailTemplates() ([]*EmailTemplate, error) {
	var templates []*EmailTemplate
	err := DB.Order("updated_at DESC").Find(&templates).Error
	return templates, err
}

func GetEmailTemplateById(id int) (*EmailTemplate, error) {
	var template EmailTemplate
	err := DB.First(&template, "id = ?", id).Error
	return &template, err
}

func (template *EmailTemplate) Insert() error {
	now := common.GetTimestamp()
	template.CreatedAt = now
	template.UpdatedAt = now
	return DB.Create(template).Error
}

func (template *EmailTemplate) Update() error {
	template.UpdatedAt = common.GetTimestamp()
	return DB.Model(&EmailTemplate{}).
		Where("id = ?", template.Id).
		Updates(map[string]interface{}{
			"name":       template.Name,
			"category":   template.Category,
			"content":    template.Content,
			"updated_at": template.UpdatedAt,
		}).Error
}

func DeleteEmailTemplate(id int) error {
	return DB.Delete(&EmailTemplate{}, "id = ?", id).Error
}
