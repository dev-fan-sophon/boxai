package controller

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/i18n"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"

	"github.com/gin-gonic/gin"
)

// maxCampaignScheduleAhead bounds how far ahead a campaign can be scheduled.
const maxCampaignScheduleAhead = 90 * 24 * time.Hour

type campaignAudienceRequest struct {
	SegmentId int                    `json:"segment_id"`
	Filter    *model.UserQueryFilter `json:"filter"`
	UserIds   []int                  `json:"user_ids"`
}

// campaignAudience is a resolved email audience: who will be queued, and who
// is left out and why.
type campaignAudience struct {
	Matched    int
	NoEmail    int
	Invalid    int
	Suppressed int
	Recipients []*model.UserCampaignRecipient
}

func (audience campaignAudience) summary() gin.H {
	return gin.H{
		"matched":     audience.Matched,
		"deliverable": len(audience.Recipients) - audience.Suppressed,
		"suppressed":  audience.Suppressed,
		"no_email":    audience.NoEmail,
		"invalid":     audience.Invalid,
	}
}

// resolveCampaignAudience turns a campaign target into its recipient queue.
// Every address is checked for syntax and de-duplicated; suppressed addresses
// are queued as skipped so the campaign shows who was left out.
func resolveCampaignAudience(req campaignAudienceRequest) (campaignAudience, error) {
	var audience campaignAudience
	targets, err := resolveBulkTargets(req.UserIds, req.Filter, req.SegmentId, maxCampaignRecipients)
	if err != nil {
		return audience, err
	}
	audience.Matched = len(targets)
	members, err := model.CollectCampaignAudience(targets)
	if err != nil {
		return audience, err
	}
	audience.NoEmail = len(targets) - len(members)

	seen := make(map[string]bool, len(members))
	emails := make([]string, 0, len(members))
	for _, member := range members {
		email := model.NormalizeEmail(member.Email)
		if len(email) > 191 || common.Validate.Var(email, "required,email") != nil {
			audience.Invalid++
			continue
		}
		if seen[email] {
			continue
		}
		seen[email] = true
		var setting dto.UserSetting
		if member.Setting != "" {
			_ = common.UnmarshalJsonStr(member.Setting, &setting)
		}
		name := strings.TrimSpace(member.DisplayName)
		if name == "" {
			name = member.Username
		}
		audience.Recipients = append(audience.Recipients, &model.UserCampaignRecipient{
			Email:  email,
			UserId: member.Id,
			Name:   name,
			Locale: service.EmailLocaleFromLanguage(setting.Language),
		})
		emails = append(emails, email)
	}

	suppressed, err := model.SuppressedEmails(emails)
	if err != nil {
		return audience, err
	}
	for _, recipient := range audience.Recipients {
		if suppressed[recipient.Email] {
			recipient.Status = model.RecipientStatusSkipped
			recipient.Error = "suppressed"
			audience.Suppressed++
		}
	}
	return audience, nil
}

// PreviewCampaignAudience reports how many users a campaign would reach, so the
// operator sees exclusions before sending.
func PreviewCampaignAudience(c *gin.Context) {
	var req campaignAudienceRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	audience, err := resolveCampaignAudience(req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, audience.summary())
}

func ListUserCampaigns(c *gin.Context) {
	limit, _ := strconv.Atoi(c.Query("limit"))
	campaigns, err := model.ListUserCampaigns(limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, campaigns)
}

type sendCampaignRequest struct {
	campaignAudienceRequest
	Name        string             `json:"name"`
	TemplateId  int                `json:"template_id"`
	Content     model.EmailContent `json:"content"`
	ScheduledAt int64              `json:"scheduled_at"`
}

// SendUserCampaign queues a branded email campaign. The recipient queue is
// stored with the campaign and delivered by the background worker at a steady
// rate, so it survives restarts and can be paused, resumed, or cancelled.
func SendUserCampaign(c *gin.Context) {
	var req sendCampaignRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if err := service.NormalizeEmailContent(&req.Content); err != nil {
		common.ApiError(c, err)
		return
	}
	now := time.Now()
	status := model.CampaignStatusRunning
	if req.ScheduledAt > now.Unix() {
		if req.ScheduledAt > now.Add(maxCampaignScheduleAhead).Unix() {
			common.ApiErrorMsg(c, "a campaign can be scheduled at most 90 days ahead")
			return
		}
		status = model.CampaignStatusScheduled
	} else {
		req.ScheduledAt = 0
	}
	audience, err := resolveCampaignAudience(req.campaignAudienceRequest)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if len(audience.Recipients)-audience.Suppressed == 0 {
		common.ApiErrorMsg(c, "no users in this audience can receive email")
		return
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = req.Content.Locales[req.Content.DefaultLocale].Subject
	}
	if len([]rune(name)) > 128 {
		name = string([]rune(name)[:128])
	}
	payload, err := common.Marshal(req.Content)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	campaign := &model.UserCampaign{
		SegmentId:   req.SegmentId,
		Name:        name,
		Type:        model.CampaignTypeEmail,
		Payload:     string(payload),
		Status:      status,
		TemplateId:  req.TemplateId,
		TargetCount: len(audience.Recipients),
		ScheduledAt: req.ScheduledAt,
		CreatedBy:   c.GetInt("id"),
	}
	if status == model.CampaignStatusRunning {
		campaign.StartedAt = now.Unix()
	}
	if err := model.InsertEmailCampaign(campaign, audience.Recipients); err != nil {
		common.ApiError(c, err)
		return
	}
	if _, err := model.SyncCampaignProgress(campaign.Id); err != nil {
		common.SysError("failed to sync campaign progress: " + err.Error())
	}
	campaign.SkippedCount = audience.Suppressed

	recordManageAudit(c, "segment.campaign_send", map[string]interface{}{
		"name":         name,
		"count":        len(audience.Recipients),
		"suppressed":   audience.Suppressed,
		"segment":      req.SegmentId,
		"scheduled_at": req.ScheduledAt,
	})
	common.ApiSuccess(c, campaign)
}

func campaignIDParam(c *gin.Context) (int, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return 0, false
	}
	return id, true
}

// CancelUserCampaign stops a campaign that has not finished; recipients not yet
// reached are marked skipped.
func CancelUserCampaign(c *gin.Context) {
	id, ok := campaignIDParam(c)
	if !ok {
		return
	}
	cancelled, err := model.TransitionUserCampaign(id,
		[]string{model.CampaignStatusScheduled, model.CampaignStatusRunning, model.CampaignStatusPaused},
		model.CampaignStatusCancelled, map[string]interface{}{"finished_at": common.GetTimestamp()})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !cancelled {
		common.ApiErrorMsg(c, "only scheduled, running, or paused campaigns can be cancelled")
		return
	}
	if err := model.SkipPendingCampaignRecipients(id, "cancelled"); err != nil {
		common.ApiError(c, err)
		return
	}
	if _, err := model.SyncCampaignProgress(id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "segment.campaign_cancel", map[string]interface{}{"campaign": id})
	common.ApiSuccess(c, nil)
}

// ResumeUserCampaign restarts a campaign the worker paused after repeated
// delivery failures, once the operator has fixed the mail settings.
func ResumeUserCampaign(c *gin.Context) {
	id, ok := campaignIDParam(c)
	if !ok {
		return
	}
	resumed, err := model.TransitionUserCampaign(id, []string{model.CampaignStatusPaused}, model.CampaignStatusRunning,
		map[string]interface{}{"message": ""})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !resumed {
		common.ApiErrorMsg(c, "only paused campaigns can be resumed")
		return
	}
	recordManageAudit(c, "segment.campaign_resume", map[string]interface{}{"campaign": id})
	common.ApiSuccess(c, nil)
}

func ListUserCampaignRecipients(c *gin.Context) {
	id, ok := campaignIDParam(c)
	if !ok {
		return
	}
	pageInfo := common.GetPageQuery(c)
	recipients, total, err := model.ListCampaignRecipients(id, c.Query("status"), c.Query("keyword"),
		pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	counts, err := model.CountCampaignRecipients(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": recipients, "total": total, "counts": counts})
}

// ============================================================================
// Email templates
// ============================================================================

type emailTemplateRequest struct {
	Name     string             `json:"name"`
	Category string             `json:"category"`
	Content  model.EmailContent `json:"content"`
}

func (req *emailTemplateRequest) toTemplate() (*model.EmailTemplate, error) {
	req.Name = strings.TrimSpace(req.Name)
	req.Category = strings.TrimSpace(req.Category)
	if req.Name == "" || len([]rune(req.Name)) > 128 || len(req.Category) > 32 {
		return nil, fmt.Errorf("template name must be 1 to 128 characters")
	}
	if err := service.NormalizeEmailContent(&req.Content); err != nil {
		return nil, err
	}
	content, err := common.Marshal(req.Content)
	if err != nil {
		return nil, err
	}
	return &model.EmailTemplate{Name: req.Name, Category: req.Category, Content: string(content)}, nil
}

func ListEmailTemplates(c *gin.Context) {
	templates, err := model.ListEmailTemplates()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, templates)
}

func ListEmailTemplatePresets(c *gin.Context) {
	common.ApiSuccess(c, service.EmailTemplatePresets())
}

func CreateEmailTemplate(c *gin.Context) {
	var req emailTemplateRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	template, err := req.toTemplate()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	template.CreatedBy = c.GetInt("id")
	if err := template.Insert(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "email.template_create", map[string]interface{}{"template": template.Id, "name": template.Name})
	common.ApiSuccess(c, template)
}

func UpdateEmailTemplate(c *gin.Context) {
	id, ok := campaignIDParam(c)
	if !ok {
		return
	}
	if _, err := model.GetEmailTemplateById(id); err != nil {
		common.ApiError(c, err)
		return
	}
	var req emailTemplateRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	template, err := req.toTemplate()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	template.Id = id
	if err := template.Update(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "email.template_update", map[string]interface{}{"template": id, "name": template.Name})
	common.ApiSuccess(c, template)
}

func DeleteEmailTemplate(c *gin.Context) {
	id, ok := campaignIDParam(c)
	if !ok {
		return
	}
	if err := model.DeleteEmailTemplate(id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "email.template_delete", map[string]interface{}{"template": id})
	common.ApiSuccess(c, nil)
}

type emailPreviewRequest struct {
	Content model.EmailContent `json:"content"`
	Locale  string             `json:"locale"`
}

func emailPreviewRecipient(c *gin.Context) (service.EmailRecipient, error) {
	user, err := model.GetUserById(c.GetInt("id"), false)
	if err != nil {
		return service.EmailRecipient{}, err
	}
	name := strings.TrimSpace(user.DisplayName)
	if name == "" {
		name = user.Username
	}
	return service.EmailRecipient{Name: name, Email: model.NormalizeEmail(user.Email)}, nil
}

// PreviewEmail renders one language version inside the brand layout, filled in
// with the operator's own name and address.
func PreviewEmail(c *gin.Context) {
	var req emailPreviewRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if err := service.NormalizeEmailContent(&req.Content); err != nil {
		common.ApiError(c, err)
		return
	}
	recipient, err := emailPreviewRecipient(c)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if recipient.Email == "" {
		recipient.Email = "preview@example.com"
	}
	subject, html, err := service.RenderEmailPreview(req.Content, req.Locale, recipient)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"subject": subject, "html": html})
}

// SendTestEmail delivers one language version to the operator's own address.
func SendTestEmail(c *gin.Context) {
	var req emailPreviewRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if err := service.NormalizeEmailContent(&req.Content); err != nil {
		common.ApiError(c, err)
		return
	}
	recipient, err := emailPreviewRecipient(c)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if recipient.Email == "" {
		common.ApiErrorMsg(c, "bind an email address to your account to receive test emails")
		return
	}
	if err := service.SendTestEmail(req.Content, req.Locale, recipient); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"email": recipient.Email})
}

// ============================================================================
// Suppression list
// ============================================================================

func ListEmailSuppressions(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	suppressions, total, err := model.ListEmailSuppressions(c.Query("keyword"), pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": suppressions, "total": total})
}

type emailSuppressionRequest struct {
	Email  string `json:"email"`
	Detail string `json:"detail"`
}

func AddEmailSuppression(c *gin.Context) {
	var req emailSuppressionRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	email := model.NormalizeEmail(req.Email)
	if len(email) > 191 || common.Validate.Var(email, "required,email") != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if err := model.AddEmailSuppression(email, model.SuppressionReasonManual, strings.TrimSpace(req.Detail)); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "email.suppression_add", map[string]interface{}{"email": email})
	common.ApiSuccess(c, nil)
}

func RemoveEmailSuppression(c *gin.Context) {
	email := model.NormalizeEmail(c.Query("email"))
	if email == "" {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if err := model.RemoveEmailSuppression(email, ""); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "email.suppression_remove", map[string]interface{}{"email": email})
	common.ApiSuccess(c, nil)
}

// ============================================================================
// Public unsubscribe
// ============================================================================

type unsubscribeRequest struct {
	Token string `json:"token"`
}

// unsubscribeEmail reads the address named by a signed unsubscribe token from
// the query string (one-click links) or a JSON body (the unsubscribe page).
func unsubscribeEmail(c *gin.Context) (string, bool) {
	token := c.Query("token")
	if token == "" && strings.HasPrefix(c.ContentType(), "application/json") {
		var req unsubscribeRequest
		if err := common.DecodeJson(c.Request.Body, &req); err == nil {
			token = req.Token
		}
	}
	email, ok := service.ParseUnsubscribeToken(token)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid unsubscribe link"})
		return "", false
	}
	return email, true
}

func maskEmail(email string) string {
	local, domain, found := strings.Cut(email, "@")
	if !found || local == "" {
		return email
	}
	runes := []rune(local)
	if len(runes) <= 2 {
		return string(runes[:1]) + "***@" + domain
	}
	return string(runes[:2]) + "***@" + domain
}

// GetUnsubscribeStatus tells the unsubscribe page whether the address in the
// link currently receives campaign emails.
func GetUnsubscribeStatus(c *gin.Context) {
	email, ok := unsubscribeEmail(c)
	if !ok {
		return
	}
	respondUnsubscribeStatus(c, email)
}

// respondUnsubscribeStatus reports whether an address is suppressed and why;
// the page only offers resubscribing when the reason is the recipient's own
// unsubscribe.
func respondUnsubscribeStatus(c *gin.Context, email string) {
	suppression, err := model.GetEmailSuppression(email)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	reason := ""
	if suppression != nil {
		reason = suppression.Reason
	}
	common.ApiSuccess(c, gin.H{"email": maskEmail(email), "unsubscribed": suppression != nil, "reason": reason})
}

// Unsubscribe handles both the RFC 8058 one-click POST from mail clients and
// the button on the unsubscribe page.
func Unsubscribe(c *gin.Context) {
	email, ok := unsubscribeEmail(c)
	if !ok {
		return
	}
	if err := model.AddEmailSuppression(email, model.SuppressionReasonUnsubscribe, "recipient unsubscribed"); err != nil {
		common.ApiError(c, err)
		return
	}
	respondUnsubscribeStatus(c, email)
}

// Resubscribe lets a recipient undo their own unsubscribe. It never lifts a
// bounce or an operator block.
func Resubscribe(c *gin.Context) {
	email, ok := unsubscribeEmail(c)
	if !ok {
		return
	}
	if err := model.RemoveEmailSuppression(email, model.SuppressionReasonUnsubscribe); err != nil {
		common.ApiError(c, err)
		return
	}
	respondUnsubscribeStatus(c, email)
}
