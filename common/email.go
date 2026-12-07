package common

import (
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/smtp"
	"net/textproto"
	"slices"
	"sort"
	"strings"
	"time"
)

// ErrEmailRecipientRejected marks a delivery the mail system refused because of
// the recipient address itself (unknown mailbox, permanent bounce). Retrying
// cannot succeed, so bulk senders suppress the address instead.
var ErrEmailRecipientRejected = errors.New("email recipient rejected")

func generateMessageID() (string, error) {
	split := strings.Split(SMTPFrom, "@")
	if len(split) < 2 {
		return "", fmt.Errorf("invalid SMTP account")
	}
	domain := strings.Split(SMTPFrom, "@")[1]
	return fmt.Sprintf("<%d.%s@%s>", time.Now().UnixNano(), GetRandomString(12), domain), nil
}

func shouldUseSMTPLoginAuth() bool {
	if SMTPForceAuthLogin {
		return true
	}
	return strings.Contains(SMTPAccount, "outlook") || strings.Contains(SMTPAccount, "onmicrosoft") || slices.Contains(EmailLoginAuthServerList, SMTPServer)
}

func getSMTPAuth() smtp.Auth {
	return AutoSMTPAuth(SMTPAccount, SMTPToken)
}

func shouldAuthenticateSMTP() bool {
	return SMTPAccount != "" && SMTPToken != ""
}

func smtpTLSConfig() *tls.Config {
	return &tls.Config{
		ServerName:         SMTPServer,
		InsecureSkipVerify: SMTPInsecureSkipVerify, // #nosec G402 -- admin-controlled SMTP compatibility option.
	}
}

func newSMTPClient(addr string) (*smtp.Client, error) {
	// Bound the entire SMTP exchange, not only connection setup, so a stalled
	// server cannot strand a durable notification worker or outlive its lease.
	conn, err := net.DialTimeout("tcp", addr, 10*time.Second)
	if err != nil {
		return nil, err
	}
	if err := conn.SetDeadline(time.Now().Add(45 * time.Second)); err != nil {
		_ = conn.Close()
		return nil, err
	}
	if SMTPSSLEnabled || (SMTPPort == 465 && !SMTPStartTLSEnabled) {
		conn = tls.Client(conn, smtpTLSConfig())
	}

	client, err := smtp.NewClient(conn, SMTPServer)
	if err != nil {
		_ = conn.Close()
		return nil, err
	}

	if SMTPStartTLSEnabled && !SMTPSSLEnabled {
		startTLSSupported, _ := client.Extension("STARTTLS")
		if !startTLSSupported {
			_ = client.Close()
			return nil, fmt.Errorf("SMTP server does not support STARTTLS")
		}
		if err := client.StartTLS(smtpTLSConfig()); err != nil {
			_ = client.Close()
			return nil, err
		}
	}

	return client, nil
}

func SendEmail(subject string, receiver string, content string) error {
	return SendEmailWithHeaders(subject, receiver, content, nil)
}

// SendEmailWithHeaders sends an HTML email with extra headers such as
// List-Unsubscribe. Header names and values must not contain line breaks.
func SendEmailWithHeaders(subject string, receiver string, content string, headers map[string]string) error {
	headerNames := make([]string, 0, len(headers))
	for name, value := range headers {
		if name == "" || strings.ContainsAny(name+value, "\r\n") {
			return fmt.Errorf("invalid email header %q", name)
		}
		headerNames = append(headerNames, name)
	}
	sort.Strings(headerNames)
	if SMTPFrom == "" { // for compatibility
		SMTPFrom = SMTPAccount
	}
	id, err2 := generateMessageID()
	if err2 != nil {
		return err2
	}
	if SMTPServer == "" && SMTPAccount == "" {
		return fmt.Errorf("SMTP 服务器未配置")
	}
	// Cloudflare's SMTP submission port is blocked on some hosting networks.
	// Its HTTPS API uses the same scoped sending token and delivery pipeline.
	if strings.EqualFold(strings.TrimSuffix(SMTPServer, "."), "smtp.mx.cloudflare.net") {
		return sendCloudflareEmail(subject, receiver, content, headers)
	}
	encodedSubject := fmt.Sprintf("=?UTF-8?B?%s?=", base64.StdEncoding.EncodeToString([]byte(subject)))
	var extraHeaders strings.Builder
	for _, name := range headerNames {
		extraHeaders.WriteString(name + ": " + headers[name] + "\r\n")
	}
	mail := []byte(fmt.Sprintf("To: %s\r\n"+
		"From: %s <%s>\r\n"+
		"Subject: %s\r\n"+
		"Date: %s\r\n"+
		"Message-ID: %s\r\n"+ // 添加 Message-ID 头
		"%s"+
		"Content-Type: text/html; charset=UTF-8\r\n\r\n%s\r\n",
		receiver, SystemName, SMTPFrom, encodedSubject, time.Now().Format(time.RFC1123Z), id, extraHeaders.String(), content))
	auth := getSMTPAuth()
	addr := fmt.Sprintf("%s:%d", SMTPServer, SMTPPort)
	to := strings.Split(receiver, ";")
	var err error
	client, err := newSMTPClient(addr)
	if err != nil {
		return err
	}
	defer client.Close()
	if shouldAuthenticateSMTP() {
		if err = client.Auth(auth); err != nil {
			return err
		}
	}
	if err = client.Mail(SMTPFrom); err != nil {
		return err
	}
	for _, receiver := range to {
		if err = client.Rcpt(receiver); err != nil {
			// 501 (bad address syntax) and 55x (mailbox unavailable, not local,
			// over storage, name not allowed, rejected) refuse this address for
			// good; other codes such as 530 point at the sender configuration.
			var replyErr *textproto.Error
			if errors.As(err, &replyErr) && (replyErr.Code == 501 || (replyErr.Code >= 550 && replyErr.Code < 560)) {
				return fmt.Errorf("%w: %v", ErrEmailRecipientRejected, err)
			}
			return err
		}
	}
	w, err := client.Data()
	if err != nil {
		return err
	}
	_, err = w.Write(mail)
	if err != nil {
		return err
	}
	err = w.Close()
	if err != nil {
		return err
	}
	err = client.Quit()
	if err != nil {
		SysError(fmt.Sprintf("failed to send email to %s: %v", receiver, err))
	}
	return err
}
