package service

import (
	"bytes"
	"crypto/hmac"
	"encoding/base64"
	"fmt"
	"html"
	"html/template"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/setting/system_setting"
)

// Campaign email languages. Vietnamese is the default market language.
const (
	EmailLocaleVietnamese = "vi"
	EmailLocaleEnglish    = "en"
	EmailLocaleChinese    = "zh"
	defaultBrandColor     = "#e05a3a"

	maxEmailSubjectLength   = 200
	maxEmailPreheaderLength = 255
	maxEmailBodyLength      = 100000
)

var EmailLocales = []string{EmailLocaleVietnamese, EmailLocaleEnglish, EmailLocaleChinese}

// EmailRecipient is who a rendered email is addressed to.
type EmailRecipient struct {
	Name   string
	Email  string
	Locale string
}

// EmailBrand is the configured identity every campaign email is rendered with,
// read from the system name, logo, server address, and branding color settings.
type EmailBrand struct {
	SiteName  string
	SiteURL   string
	LogoURL   string
	Color     string
	TextColor string
}

func CurrentEmailBrand() EmailBrand {
	siteURL := strings.TrimRight(strings.TrimSpace(system_setting.ServerAddress), "/")
	// Mirror the web theme: the shipped coral keeps white labels, and a
	// configured brand color gets the contrast-derived label color.
	color := strings.TrimSpace(system_setting.GetBrandingSettings().PrimaryColor)
	textColor := "#ffffff"
	if common.IsAccessibleBrandPrimary(color) {
		textColor = common.BrandPrimaryForeground(color)
	} else {
		color = defaultBrandColor
	}
	logo := strings.TrimSpace(common.Logo)
	switch {
	case strings.HasPrefix(logo, "https://") || strings.HasPrefix(logo, "http://"):
	case strings.HasPrefix(logo, "/"):
		logo = siteURL + logo
	default:
		logo = siteURL + "/logo.png"
	}
	return EmailBrand{
		SiteName:  common.SystemName,
		SiteURL:   siteURL,
		LogoURL:   logo,
		Color:     color,
		TextColor: textColor,
	}
}

// NormalizeEmailContent trims an email, drops empty language versions, and
// checks that the default language is complete and every version fits.
func NormalizeEmailContent(content *model.EmailContent) error {
	locales := make(map[string]model.EmailLocaleContent, len(content.Locales))
	for locale, version := range content.Locales {
		version.Subject = strings.TrimSpace(version.Subject)
		version.Preheader = strings.TrimSpace(version.Preheader)
		version.Body = strings.TrimSpace(version.Body)
		if version.Subject == "" && version.Body == "" {
			continue
		}
		if !isEmailLocale(locale) {
			return fmt.Errorf("unsupported email language %q", locale)
		}
		if version.Subject == "" || version.Body == "" {
			return fmt.Errorf("the %s version needs both a subject and a body", locale)
		}
		if utf8.RuneCountInString(version.Subject) > maxEmailSubjectLength ||
			utf8.RuneCountInString(version.Preheader) > maxEmailPreheaderLength ||
			len(version.Body) > maxEmailBodyLength {
			return fmt.Errorf("the %s version is too long", locale)
		}
		if strings.ContainsAny(version.Subject, "\r\n") {
			return fmt.Errorf("the %s subject must be a single line", locale)
		}
		locales[locale] = version
	}
	content.Locales = locales
	if content.DefaultLocale == "" {
		content.DefaultLocale = EmailLocaleVietnamese
	}
	if _, ok := locales[content.DefaultLocale]; !ok {
		return fmt.Errorf("the default language %s has no content", content.DefaultLocale)
	}
	return nil
}

func isEmailLocale(locale string) bool {
	for _, supported := range EmailLocales {
		if locale == supported {
			return true
		}
	}
	return false
}

// EmailLocaleFromLanguage maps a user language preference such as "zh-CN" or
// "vi" onto a campaign email language, or "" when none matches.
func EmailLocaleFromLanguage(language string) string {
	language = strings.ToLower(strings.TrimSpace(language))
	if index := strings.IndexAny(language, "-_"); index >= 0 {
		language = language[:index]
	}
	if isEmailLocale(language) {
		return language
	}
	return ""
}

// UnsubscribeToken is the signed, non-expiring token in campaign unsubscribe
// links. It names the address so the link works without signing in.
func UnsubscribeToken(email string) string {
	email = strings.ToLower(strings.TrimSpace(email))
	signature := common.GenerateHMAC("email-unsubscribe:" + email)[:32]
	return base64.RawURLEncoding.EncodeToString([]byte(email)) + "." + signature
}

// ParseUnsubscribeToken returns the address a valid token names.
func ParseUnsubscribeToken(token string) (string, bool) {
	encoded, signature, found := strings.Cut(strings.TrimSpace(token), ".")
	if !found {
		return "", false
	}
	decoded, err := base64.RawURLEncoding.DecodeString(encoded)
	email := string(decoded)
	if err != nil || email == "" {
		return "", false
	}
	expected := common.GenerateHMAC("email-unsubscribe:" + email)[:32]
	if !hmac.Equal([]byte(expected), []byte(signature)) {
		return "", false
	}
	return email, true
}

// renderedEmail is one campaign email ready to hand to the mail system.
type renderedEmail struct {
	Subject string
	HTML    string
	Headers map[string]string
}

var brandEmailLayout = template.Must(template.New("brand-email").Parse(`<!DOCTYPE html>
<html lang="{{.Locale}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>{{.Subject}}</title>
<style>
body{margin:0;padding:0;background:#f4f3f0;}
.brand-body h1{margin:0 0 16px;font-size:24px;line-height:1.3;font-weight:700;color:#121214;}
.brand-body h2{margin:24px 0 12px;font-size:18px;line-height:1.4;font-weight:600;color:#121214;}
.brand-body p{margin:0 0 14px;}
.brand-body ul{margin:0 0 14px;padding-left:20px;}
.brand-body li{margin:0 0 6px;}
.brand-body a{color:{{.Brand.Color}};}
@media (max-width:620px){.brand-card{padding:28px 22px !important;}}
</style>
</head>
<body style="margin:0;padding:0;background:#f4f3f0;">
{{if .Preheader}}<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">{{.Preheader}}</div>{{end}}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3f0;">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
<tr><td style="padding:0 4px 18px;">
<a href="{{.Brand.SiteURL}}" style="text-decoration:none;color:#121214;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:18px;font-weight:700;">
<img src="{{.Brand.LogoURL}}" width="32" height="32" alt="" style="vertical-align:middle;border:0;border-radius:8px;margin-right:10px;">{{.Brand.SiteName}}</a>
</td></tr>
<tr><td style="height:4px;background:{{.Brand.Color}};border-radius:12px 12px 0 0;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td class="brand-card brand-body" style="background:#ffffff;padding:36px 40px;border-radius:0 0 12px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#2b2b30;">
{{.Body}}
</td></tr>
<tr><td style="padding:22px 8px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.6;color:#77767d;text-align:center;">
<p style="margin:0 0 6px;">{{.Footer.Reason}}</p>
<p style="margin:0;"><a href="{{.Brand.SiteURL}}" style="color:#77767d;">{{.Brand.SiteName}}</a> · <a href="{{.UnsubscribeURL}}" style="color:#77767d;">{{.Footer.Unsubscribe}}</a></p>
<p style="margin:6px 0 0;">© {{.Year}} {{.Brand.SiteName}}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`))

type emailFooterText struct {
	Reason      string
	Unsubscribe string
}

var emailFooters = map[string]emailFooterText{
	EmailLocaleVietnamese: {"Bạn nhận được email này vì đã có tài khoản %s.", "Hủy đăng ký nhận email"},
	EmailLocaleEnglish:    {"You are receiving this email because you have a %s account.", "Unsubscribe"},
	EmailLocaleChinese:    {"您收到这封邮件，是因为您拥有 %s 账户。", "退订邮件"},
}

// renderBrandEmail renders the recipient's language version of an email inside
// the brand layout, with personalization variables filled in and unsubscribe
// links attached.
func renderBrandEmail(content model.EmailContent, recipient EmailRecipient) (renderedEmail, error) {
	locale := recipient.Locale
	version, ok := content.Locales[locale]
	if !ok {
		locale = content.DefaultLocale
		version = content.Locales[locale]
	}
	brand := CurrentEmailBrand()
	token := url.QueryEscape(UnsubscribeToken(recipient.Email))
	unsubscribeURL := brand.SiteURL + "/unsubscribe?token=" + token
	name := recipient.Name
	if name == "" {
		name = strings.Split(recipient.Email, "@")[0]
	}
	variables := map[string]string{
		"name":             name,
		"email":            recipient.Email,
		"site_name":        brand.SiteName,
		"site_url":         brand.SiteURL,
		"unsubscribe_url":  unsubscribeURL,
		"brand_color":      brand.Color,
		"brand_text_color": brand.TextColor,
		"year":             strconv.Itoa(time.Now().Year()),
	}
	plainPairs := make([]string, 0, len(variables)*2)
	htmlPairs := make([]string, 0, len(variables)*2)
	for key, value := range variables {
		plainPairs = append(plainPairs, "{{"+key+"}}", value)
		htmlPairs = append(htmlPairs, "{{"+key+"}}", html.EscapeString(value))
	}
	plain := strings.NewReplacer(plainPairs...)
	escaped := strings.NewReplacer(htmlPairs...)

	footer := emailFooters[locale]
	subject := plain.Replace(version.Subject)
	var buffer bytes.Buffer
	err := brandEmailLayout.Execute(&buffer, map[string]any{
		"Locale":         locale,
		"Subject":        subject,
		"Preheader":      plain.Replace(version.Preheader),
		"Brand":          brand,
		"Body":           template.HTML(escaped.Replace(version.Body)), // #nosec G203 -- operator-authored campaign HTML; variables are escaped.
		"UnsubscribeURL": template.URL(unsubscribeURL),                 // #nosec G203 -- built from the server address and an escaped token.
		"Footer":         emailFooterText{Reason: fmt.Sprintf(footer.Reason, brand.SiteName), Unsubscribe: footer.Unsubscribe},
		"Year":           variables["year"],
	})
	if err != nil {
		return renderedEmail{}, err
	}
	rendered := renderedEmail{Subject: subject, HTML: buffer.String()}
	// Gmail and Yahoo require one-click unsubscribe for bulk mail, and the
	// Cloudflare API only accepts it over HTTPS.
	if strings.HasPrefix(brand.SiteURL, "https://") {
		rendered.Headers = map[string]string{
			"List-Unsubscribe":      "<" + brand.SiteURL + "/api/email/unsubscribe?token=" + token + ">",
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		}
	}
	return rendered, nil
}

// RenderEmailPreview renders one language version for the operator preview.
func RenderEmailPreview(content model.EmailContent, locale string, recipient EmailRecipient) (string, string, error) {
	recipient.Locale = locale
	rendered, err := renderBrandEmail(content, recipient)
	return rendered.Subject, rendered.HTML, err
}

// SendTestEmail delivers one language version to an operator's own address so
// they can check it in a real mail client before sending a campaign.
func SendTestEmail(content model.EmailContent, locale string, recipient EmailRecipient) error {
	recipient.Locale = locale
	rendered, err := renderBrandEmail(content, recipient)
	if err != nil {
		return err
	}
	return common.SendEmailWithHeaders("[Test] "+rendered.Subject, recipient.Email, rendered.HTML, rendered.Headers)
}

// EmailTemplatePreset is a built-in brand template operators start from.
type EmailTemplatePreset struct {
	Key      string             `json:"key"`
	Name     string             `json:"name"`
	Category string             `json:"category"`
	Content  model.EmailContent `json:"content"`
}

// brandButton is the call-to-action button used by the built-in templates.
func brandButton(href string, label string) string {
	return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0;"><tr><td style="border-radius:8px;background:{{brand_color}};">` +
		`<a href="` + href + `" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:600;color:{{brand_text_color}};text-decoration:none;border-radius:8px;">` + label + `</a>` +
		`</td></tr></table>`
}

func EmailTemplatePresets() []EmailTemplatePreset {
	return []EmailTemplatePreset{
		{
			Key: "welcome", Name: "Welcome", Category: "onboarding",
			Content: model.EmailContent{DefaultLocale: EmailLocaleVietnamese, Locales: map[string]model.EmailLocaleContent{
				EmailLocaleVietnamese: {
					Subject:   "Chào mừng {{name}} đến với {{site_name}}",
					Preheader: "Một tài khoản, hàng trăm mô hình AI hàng đầu. Bắt đầu chỉ trong vài phút.",
					Body: `<h1>Chào mừng bạn, {{name}}!</h1>
<p>Cảm ơn bạn đã tham gia {{site_name}}. Chỉ với một tài khoản, bạn có thể dùng ngay các mô hình AI hàng đầu thế giới cho trò chuyện, viết lách, lập trình, tạo hình ảnh và video.</p>
<h2>Bắt đầu trong 3 bước</h2>
<ul>
<li><strong>Thử ngay trong Playground</strong>: trò chuyện với nhiều mô hình mà không cần cài đặt gì.</li>
<li><strong>Tạo API key</strong>: kết nối {{site_name}} với ứng dụng, công cụ hoặc mã nguồn của bạn.</li>
<li><strong>Nạp tiền linh hoạt</strong>: thanh toán bằng phương thức quen thuộc tại Việt Nam, dùng bao nhiêu trả bấy nhiêu.</li>
</ul>
` + brandButton("{{site_url}}/playground", "Bắt đầu ngay") + `
<p>Nếu cần hỗ trợ, chỉ cần trả lời email này. Đội ngũ {{site_name}} luôn sẵn sàng giúp bạn.</p>`,
				},
				EmailLocaleEnglish: {
					Subject:   "Welcome to {{site_name}}, {{name}}",
					Preheader: "One account, hundreds of leading AI models. Get started in minutes.",
					Body: `<h1>Welcome, {{name}}!</h1>
<p>Thanks for joining {{site_name}}. One account gives you the world's leading AI models for chat, writing, coding, images, and video.</p>
<h2>Get started in 3 steps</h2>
<ul>
<li><strong>Try the Playground</strong>: chat with many models without installing anything.</li>
<li><strong>Create an API key</strong>: connect {{site_name}} to your apps, tools, and code.</li>
<li><strong>Top up as you go</strong>: pay only for what you use.</li>
</ul>
` + brandButton("{{site_url}}/playground", "Get started") + `
<p>Need a hand? Just reply to this email and the {{site_name}} team will help.</p>`,
				},
				EmailLocaleChinese: {
					Subject:   "欢迎加入 {{site_name}}，{{name}}",
					Preheader: "一个账户，畅用数百个顶尖 AI 模型，几分钟即可上手。",
					Body: `<h1>欢迎你，{{name}}！</h1>
<p>感谢加入 {{site_name}}。一个账户即可使用全球领先的 AI 模型，覆盖对话、写作、编程、图像与视频。</p>
<h2>三步开始</h2>
<ul>
<li><strong>在 Playground 体验</strong>：无需安装，直接与多个模型对话。</li>
<li><strong>创建 API Key</strong>：把 {{site_name}} 接入你的应用、工具和代码。</li>
<li><strong>按需充值</strong>：用多少付多少。</li>
</ul>
` + brandButton("{{site_url}}/playground", "立即开始") + `
<p>需要帮助？直接回复这封邮件，{{site_name}} 团队随时为你服务。</p>`,
				},
			}},
		},
		{
			Key: "announcement", Name: "Product announcement", Category: "announcement",
			Content: model.EmailContent{DefaultLocale: EmailLocaleVietnamese, Locales: map[string]model.EmailLocaleContent{
				EmailLocaleVietnamese: {
					Subject:   "Mới trên {{site_name}}: [tên tính năng hoặc mô hình]",
					Preheader: "Tính năng mới đã sẵn sàng trong tài khoản của bạn.",
					Body: `<h1>[Tên tính năng hoặc mô hình] đã có trên {{site_name}}</h1>
<p>Xin chào {{name}},</p>
<p>Chúng tôi vừa ra mắt [mô tả ngắn gọn điều mới]. Tính năng này giúp bạn [lợi ích chính cho người dùng].</p>
<h2>Điểm nổi bật</h2>
<ul>
<li>[Điểm nổi bật 1]</li>
<li>[Điểm nổi bật 2]</li>
<li>[Điểm nổi bật 3]</li>
</ul>
` + brandButton("{{site_url}}/pricing", "Khám phá ngay") + `
<p>Cảm ơn bạn đã đồng hành cùng {{site_name}}.</p>`,
				},
				EmailLocaleEnglish: {
					Subject:   "New on {{site_name}}: [feature or model name]",
					Preheader: "Something new is ready in your account.",
					Body: `<h1>[Feature or model name] is now on {{site_name}}</h1>
<p>Hi {{name}},</p>
<p>We just launched [short description of what is new]. It helps you [main benefit for users].</p>
<h2>Highlights</h2>
<ul>
<li>[Highlight 1]</li>
<li>[Highlight 2]</li>
<li>[Highlight 3]</li>
</ul>
` + brandButton("{{site_url}}/pricing", "Explore now") + `
<p>Thanks for building with {{site_name}}.</p>`,
				},
				EmailLocaleChinese: {
					Subject:   "{{site_name}} 新上线：[功能或模型名称]",
					Preheader: "新功能已在你的账户中可用。",
					Body: `<h1>[功能或模型名称] 已登陆 {{site_name}}</h1>
<p>{{name}}，你好：</p>
<p>我们刚刚上线了 [新内容简介]，它能帮你 [对用户的核心价值]。</p>
<h2>亮点</h2>
<ul>
<li>[亮点 1]</li>
<li>[亮点 2]</li>
<li>[亮点 3]</li>
</ul>
` + brandButton("{{site_url}}/pricing", "立即了解") + `
<p>感谢你一路使用 {{site_name}}。</p>`,
				},
			}},
		},
		{
			Key: "promotion", Name: "Top-up promotion", Category: "promotion",
			Content: model.EmailContent{DefaultLocale: EmailLocaleVietnamese, Locales: map[string]model.EmailLocaleContent{
				EmailLocaleVietnamese: {
					Subject:   "{{name}} ơi, nạp tiền hôm nay được tặng thêm [X]%",
					Preheader: "Ưu đãi có hạn đến [ngày kết thúc]. Đừng bỏ lỡ!",
					Body: `<h1>Tặng thêm [X]% cho mỗi lần nạp</h1>
<p>Xin chào {{name}},</p>
<p>Từ nay đến hết <strong>[ngày kết thúc]</strong>, mỗi lần nạp tiền vào tài khoản {{site_name}} bạn sẽ được tặng thêm <strong>[X]%</strong> số dư để dùng cho mọi mô hình AI.</p>
<ul>
<li>Áp dụng cho mọi phương thức thanh toán.</li>
<li>Số dư tặng được cộng ngay sau khi thanh toán thành công.</li>
<li>[Điều kiện khác, nếu có]</li>
</ul>
` + brandButton("{{site_url}}/billing", "Nạp tiền ngay") + `
<p style="font-size:13px;color:#77767d;">Ưu đãi có thể kết thúc sớm hơn nếu hết ngân sách khuyến mãi.</p>`,
				},
				EmailLocaleEnglish: {
					Subject:   "{{name}}, get [X]% extra on every top-up",
					Preheader: "Limited-time offer until [end date].",
					Body: `<h1>Get [X]% extra on every top-up</h1>
<p>Hi {{name}},</p>
<p>Until <strong>[end date]</strong>, every top-up to your {{site_name}} account earns an extra <strong>[X]%</strong> balance you can spend on any AI model.</p>
<ul>
<li>Works with every payment method.</li>
<li>Bonus balance is added right after payment succeeds.</li>
<li>[Other conditions, if any]</li>
</ul>
` + brandButton("{{site_url}}/billing", "Top up now") + `
<p style="font-size:13px;color:#77767d;">The offer may end early once the promotion budget runs out.</p>`,
				},
				EmailLocaleChinese: {
					Subject:   "{{name}}，充值即享额外 [X]% 赠送",
					Preheader: "限时优惠，截止 [结束日期]。",
					Body: `<h1>每次充值额外赠送 [X]%</h1>
<p>{{name}}，你好：</p>
<p>即日起至 <strong>[结束日期]</strong>，每次为 {{site_name}} 账户充值，都将额外获得 <strong>[X]%</strong> 余额，可用于所有 AI 模型。</p>
<ul>
<li>适用于所有支付方式。</li>
<li>支付成功后赠送余额立即到账。</li>
<li>[其他条件（如有）]</li>
</ul>
` + brandButton("{{site_url}}/billing", "立即充值") + `
<p style="font-size:13px;color:#77767d;">活动预算用完后可能提前结束。</p>`,
				},
			}},
		},
		{
			Key: "reengagement", Name: "Win back inactive users", Category: "reengagement",
			Content: model.EmailContent{DefaultLocale: EmailLocaleVietnamese, Locales: map[string]model.EmailLocaleContent{
				EmailLocaleVietnamese: {
					Subject:   "{{name}}, đã lâu không gặp! Xem có gì mới trên {{site_name}}",
					Preheader: "Nhiều mô hình mới, nhanh hơn và tiết kiệm hơn đang chờ bạn.",
					Body: `<h1>Đã lâu không gặp, {{name}}!</h1>
<p>Kể từ lần cuối bạn ghé thăm, {{site_name}} đã có nhiều thay đổi:</p>
<ul>
<li>Thêm nhiều mô hình AI mới cho văn bản, hình ảnh và video.</li>
<li>Tốc độ phản hồi nhanh hơn và giá cạnh tranh hơn.</li>
<li>Playground được làm mới, dễ dùng ngay trên điện thoại.</li>
</ul>
<p>Tài khoản của bạn vẫn sẵn sàng. Quay lại và thử ngay hôm nay nhé.</p>
` + brandButton("{{site_url}}/playground", "Quay lại {{site_name}}"),
				},
				EmailLocaleEnglish: {
					Subject:   "{{name}}, it's been a while. See what's new on {{site_name}}",
					Preheader: "New models, faster responses, and better prices are waiting.",
					Body: `<h1>It's been a while, {{name}}!</h1>
<p>A lot has changed on {{site_name}} since your last visit:</p>
<ul>
<li>New AI models for text, images, and video.</li>
<li>Faster responses and more competitive prices.</li>
<li>A refreshed Playground that works great on your phone.</li>
</ul>
<p>Your account is ready whenever you are.</p>
` + brandButton("{{site_url}}/playground", "Come back to {{site_name}}"),
				},
				EmailLocaleChinese: {
					Subject:   "{{name}}，好久不见！看看 {{site_name}} 的新变化",
					Preheader: "更多新模型、更快的响应和更优惠的价格在等你。",
					Body: `<h1>好久不见，{{name}}！</h1>
<p>自你上次访问以来，{{site_name}} 有了不少变化：</p>
<ul>
<li>新增多款文本、图像与视频 AI 模型。</li>
<li>响应更快，价格更有竞争力。</li>
<li>全新 Playground，手机上也好用。</li>
</ul>
<p>你的账户随时可用，今天就回来试试吧。</p>
` + brandButton("{{site_url}}/playground", "回到 {{site_name}}"),
				},
			}},
		},
		{
			Key: "newsletter", Name: "Monthly newsletter", Category: "newsletter",
			Content: model.EmailContent{DefaultLocale: EmailLocaleVietnamese, Locales: map[string]model.EmailLocaleContent{
				EmailLocaleVietnamese: {
					Subject:   "Bản tin {{site_name}} tháng [tháng]",
					Preheader: "Tổng hợp mô hình mới, mẹo sử dụng và ưu đãi trong tháng.",
					Body: `<h1>Bản tin tháng [tháng]</h1>
<p>Xin chào {{name}}, đây là những điểm đáng chú ý trên {{site_name}} trong tháng qua.</p>
<h2>Mô hình mới</h2>
<p>[Giới thiệu các mô hình mới và điểm mạnh của chúng]</p>
<h2>Mẹo sử dụng</h2>
<p>[Một mẹo giúp người dùng làm việc hiệu quả hơn]</p>
<h2>Ưu đãi</h2>
<p>[Chương trình khuyến mãi đang diễn ra, nếu có]</p>
` + brandButton("{{site_url}}", "Truy cập {{site_name}}"),
				},
				EmailLocaleEnglish: {
					Subject:   "{{site_name}} newsletter: [month]",
					Preheader: "New models, tips, and offers from this month.",
					Body: `<h1>[Month] newsletter</h1>
<p>Hi {{name}}, here is what happened on {{site_name}} this month.</p>
<h2>New models</h2>
<p>[Introduce the new models and what they are good at]</p>
<h2>Tip of the month</h2>
<p>[One tip that helps users get more done]</p>
<h2>Offers</h2>
<p>[Running promotions, if any]</p>
` + brandButton("{{site_url}}", "Visit {{site_name}}"),
				},
				EmailLocaleChinese: {
					Subject:   "{{site_name}} [月份] 月刊",
					Preheader: "本月新模型、使用技巧与优惠汇总。",
					Body: `<h1>[月份] 月刊</h1>
<p>{{name}}，你好，以下是 {{site_name}} 本月的重点内容。</p>
<h2>新模型</h2>
<p>[介绍新模型及其优势]</p>
<h2>使用技巧</h2>
<p>[一个提升效率的小技巧]</p>
<h2>优惠活动</h2>
<p>[进行中的促销活动（如有）]</p>
` + brandButton("{{site_url}}", "访问 {{site_name}}"),
				},
			}},
		},
	}
}
