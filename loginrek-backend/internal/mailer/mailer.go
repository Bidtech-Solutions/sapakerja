package mailer

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"fmt"
	"log"
	"net/smtp"
	"strings"
	"time"

	"loginrek-backend/internal/config"
)

// Sender adalah antarmuka pengiriman email transaksional (OTP, notifikasi perubahan email, tagihan).
type Sender interface {
	Send(ctx context.Context, to, subject, body string) error
}

// NewSender memilih SMTPMailer bila SMTP_HOST / MAIL_HOST terisi, atau fallback ke LogMailer untuk dev lokal.
func NewSender(cfg *config.Config) Sender {
	if strings.TrimSpace(cfg.SMTPHost) != "" {
		log.Printf("[Mailer] SMTP aktif via %s:%s (user=%s, from=%s)", cfg.SMTPHost, cfg.SMTPPort, cfg.SMTPUser, cfg.SMTPFrom)
		return &SMTPMailer{
			host:     strings.TrimSpace(cfg.SMTPHost),
			port:     strings.TrimSpace(cfg.SMTPPort),
			user:     strings.TrimSpace(cfg.SMTPUser),
			password: cfg.SMTPPassword,
			from:     strings.TrimSpace(cfg.SMTPFrom),
			fromName: strings.TrimSpace(cfg.SMTPFromName),
		}
	}
	log.Printf("[Mailer] SMTP_HOST/MAIL_HOST kosong — fallback ke LogMailer (kode OTP dicetak di log backend)")
	return &LogMailer{}
}

type LogMailer struct{}

func (m *LogMailer) Send(_ context.Context, to, subject, body string) error {
	log.Printf("[Mailer:DEV] To=%s | Subject=%s | Body=%s", to, subject, body)
	return nil
}

type SMTPMailer struct {
	host     string
	port     string
	user     string
	password string
	from     string
	fromName string
}

func (m *SMTPMailer) Send(_ context.Context, to, subject, body string) error {
	port := m.port
	if port == "" {
		port = "587"
	}
	fromAddr := m.from
	if fromAddr == "" {
		fromAddr = "no-reply@sapakerja.com"
	}
	fromName := strings.Trim(strings.TrimSpace(m.fromName), "\"'")
	fromHeader := fromAddr
	if fromName != "" {
		fromHeader = fmt.Sprintf("%s <%s>", fromName, fromAddr)
	}

	msgDomain := "sapakerja.com"
	if parts := strings.SplitN(fromAddr, "@", 2); len(parts) == 2 && strings.TrimSpace(parts[1]) != "" {
		msgDomain = strings.TrimSpace(parts[1])
	}
	idBytes := make([]byte, 12)
	_, _ = rand.Read(idBytes)
	messageID := fmt.Sprintf("<%d.%s@%s>", time.Now().UnixNano(), hex.EncodeToString(idBytes), msgDomain)
	dateHeader := time.Now().Format(time.RFC1123Z)
	normalizedBody := strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\n", "\r\n")

	addr := fmt.Sprintf("%s:%s", m.host, port)
	msg := []byte(fmt.Sprintf(
		"From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMessage-ID: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n",
		fromHeader, to, subject, dateHeader, messageID, normalizedBody,
	))

	var auth smtp.Auth
	if m.user != "" {
		auth = smtp.PlainAuth("", m.user, m.password, m.host)
	}

	var sendErr error
	// Port 465 memakai implicit TLS (SMTPS); port lain (587) memakai STARTTLS standar.
	if port == "465" {
		sendErr = m.sendImplicitTLS(addr, auth, fromAddr, to, msg)
	} else {
		sendErr = smtp.SendMail(addr, auth, fromAddr, []string{to}, msg)
	}

	if sendErr != nil {
		log.Printf("[Mailer:SMTP] gagal mengirim ke %s via %s: %v", to, addr, sendErr)
		return sendErr
	}
	log.Printf("[Mailer:SMTP] terkirim ke %s (subject=%q)", to, subject)
	return nil
}

func (m *SMTPMailer) sendImplicitTLS(addr string, auth smtp.Auth, fromAddr, to string, msg []byte) error {
	conn, err := tls.Dial("tcp", addr, &tls.Config{ServerName: m.host})
	if err != nil {
		return err
	}
	client, err := smtp.NewClient(conn, m.host)
	if err != nil {
		_ = conn.Close()
		return err
	}
	defer func() { _ = client.Close() }()
	if auth != nil {
		if err := client.Auth(auth); err != nil {
			return err
		}
	}
	if err := client.Mail(fromAddr); err != nil {
		return err
	}
	if err := client.Rcpt(to); err != nil {
		return err
	}
	w, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(msg); err != nil {
		_ = w.Close()
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return client.Quit()
}
