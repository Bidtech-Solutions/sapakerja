package billing

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"loginrek-backend/internal/config"
)

// QRCodeResult menyimpan hasil pembuatan QRIS dinamis dari Xendit QR Codes API (2022-07-31).
type QRCodeResult struct {
	ID          string
	ReferenceID string
	QRString    string
	Status      string
	ExpiresAt   time.Time
}

// XenditClient adalah antarmuka integrasi QRIS Xendit (QR Codes API 2022-07-31 + Invoice fallback).
type XenditClient interface {
	CreateQRISInvoice(ctx context.Context, externalID string, amount int64, payerEmail, description string) (xenditID, checkoutURL string, err error)
	CreateQRISInvoiceWithRedirect(ctx context.Context, externalID string, amount int64, payerEmail, description, successRedirectURL, failureRedirectURL string) (xenditID, checkoutURL string, err error)
	GetInvoiceStatus(ctx context.Context, xenditID string) (status, checkoutURL string, err error)
	ExpireInvoice(ctx context.Context, xenditID string) error
	CreateDynamicQRIS(ctx context.Context, referenceID string, amount int64, expiresAt time.Time) (QRCodeResult, error)
	GetQRCodeStatus(ctx context.Context, qrID string) (status string, paid bool, err error)
	SimulateQRCodePayment(ctx context.Context, qrID string, amount int64) error
}

type DefaultXenditClient struct {
	secretKey string
	client    *http.Client
}

func NewXenditClient(cfg *config.Config) XenditClient {
	return &DefaultXenditClient{
		secretKey: strings.TrimSpace(cfg.XenditSecretKey),
		client:    &http.Client{Timeout: 15 * time.Second},
	}
}

func (x *DefaultXenditClient) CreateQRISInvoice(ctx context.Context, externalID string, amount int64, payerEmail, description string) (string, string, error) {
	return x.CreateQRISInvoiceWithRedirect(ctx, externalID, amount, payerEmail, description, "", "")
}

func (x *DefaultXenditClient) CreateQRISInvoiceWithRedirect(ctx context.Context, externalID string, amount int64, payerEmail, description, successRedirectURL, failureRedirectURL string) (string, string, error) {
	if x.secretKey == "" {
		// Fallback development lokal bila XENDIT_SECRET_KEY belum diisi.
		mockID := "xnd_dev_" + externalID
		return mockID, "https://checkout.xendit.co/web/" + mockID, nil
	}

	payload := map[string]any{
		"external_id":      externalID,
		"amount":           amount,
		"payer_email":      payerEmail,
		"description":      description,
		"currency":         "IDR",
		"invoice_duration": 86400, // 24 jam per sesi checkout QRIS; dapat dibuat ulang kapan saja sebelum jatuh tempo
		"payment_methods":  []string{"QRIS"},
	}
	if strings.TrimSpace(successRedirectURL) != "" {
		payload["success_redirect_url"] = strings.TrimSpace(successRedirectURL)
	}
	if strings.TrimSpace(failureRedirectURL) != "" {
		payload["failure_redirect_url"] = strings.TrimSpace(failureRedirectURL)
	}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.xendit.co/v2/invoices", bytes.NewReader(bodyBytes))
	if err != nil {
		return "", "", err
	}
	auth := base64.StdEncoding.EncodeToString([]byte(x.secretKey + ":"))
	req.Header.Set("Authorization", "Basic "+auth)
	req.Header.Set("Content-Type", "application/json")

	resp, err := x.client.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()

	var out struct {
		ID         string `json:"id"`
		InvoiceURL string `json:"invoice_url"`
		Message    string `json:"message"`
		ErrorCode  string `json:"error_code"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", "", err
	}
	if resp.StatusCode >= 300 || out.ID == "" {
		msg := out.Message
		if msg == "" {
			msg = out.ErrorCode
		}
		return "", "", fmt.Errorf("xendit error (%d): %s", resp.StatusCode, msg)
	}
	return out.ID, out.InvoiceURL, nil
}

func (x *DefaultXenditClient) GetInvoiceStatus(ctx context.Context, xenditID string) (string, string, error) {
	trimmed := strings.TrimSpace(xenditID)
	if trimmed == "" {
		return "", "", fmt.Errorf("xendit invoice id kosong")
	}
	if x.secretKey == "" || strings.HasPrefix(trimmed, "xnd_dev_") {
		return "PENDING", "https://checkout.xendit.co/web/" + trimmed, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.xendit.co/v2/invoices/"+url.PathEscape(trimmed), nil)
	if err != nil {
		return "", "", err
	}
	auth := base64.StdEncoding.EncodeToString([]byte(x.secretKey + ":"))
	req.Header.Set("Authorization", "Basic "+auth)

	resp, err := x.client.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()

	var out struct {
		Status     string `json:"status"`
		InvoiceURL string `json:"invoice_url"`
		Message    string `json:"message"`
		ErrorCode  string `json:"error_code"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", "", err
	}
	if resp.StatusCode >= 300 || out.Status == "" {
		msg := out.Message
		if msg == "" {
			msg = out.ErrorCode
		}
		return "", "", fmt.Errorf("xendit status error (%d): %s", resp.StatusCode, msg)
	}
	return strings.ToUpper(strings.TrimSpace(out.Status)), out.InvoiceURL, nil
}

func (x *DefaultXenditClient) ExpireInvoice(ctx context.Context, xenditID string) error {
	if x.secretKey == "" || strings.TrimSpace(xenditID) == "" || strings.HasPrefix(strings.TrimSpace(xenditID), "xnd_dev_") {
		return nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.xendit.co/invoices/"+url.PathEscape(strings.TrimSpace(xenditID))+"/expire!", nil)
	if err != nil {
		return err
	}
	auth := base64.StdEncoding.EncodeToString([]byte(x.secretKey + ":"))
	req.Header.Set("Authorization", "Basic "+auth)
	resp, err := x.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return nil
}

const xenditQRAPIVersion = "2022-07-31"

// CreateDynamicQRIS membuat kode QRIS dinamis melalui Xendit QR Codes API v2 (api-version: 2022-07-31)
// untuk ditampilkan di tampilan QRIS kustom SapaKerja.
func (x *DefaultXenditClient) CreateDynamicQRIS(ctx context.Context, referenceID string, amount int64, expiresAt time.Time) (QRCodeResult, error) {
	if expiresAt.IsZero() {
		expiresAt = time.Now().UTC().Add(24 * time.Hour)
	}
	if x.secretKey == "" {
		mockID := "qr_dev_" + referenceID
		return QRCodeResult{
			ID:          mockID,
			ReferenceID: referenceID,
			QRString:    BuildMockQRISString(referenceID, "SAPAKERJA", amount),
			Status:      "ACTIVE",
			ExpiresAt:   expiresAt.UTC(),
		}, nil
	}

	payload := map[string]any{
		"reference_id": referenceID,
		"type":         "DYNAMIC",
		"currency":     "IDR",
		"amount":       amount,
		"expires_at":   expiresAt.UTC().Format(time.RFC3339),
	}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.xendit.co/qr_codes", bytes.NewReader(bodyBytes))
	if err != nil {
		return QRCodeResult{}, err
	}
	auth := base64.StdEncoding.EncodeToString([]byte(x.secretKey + ":"))
	req.Header.Set("Authorization", "Basic "+auth)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("api-version", xenditQRAPIVersion)

	resp, err := x.client.Do(req)
	if err != nil {
		return QRCodeResult{}, err
	}
	defer resp.Body.Close()

	var out struct {
		ID          string `json:"id"`
		ReferenceID string `json:"reference_id"`
		QRString    string `json:"qr_string"`
		Status      string `json:"status"`
		ExpiresAt   string `json:"expires_at"`
		Message     string `json:"message"`
		ErrorCode   string `json:"error_code"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return QRCodeResult{}, err
	}
	if resp.StatusCode >= 300 || out.ID == "" || out.QRString == "" {
		msg := out.Message
		if msg == "" {
			msg = out.ErrorCode
		}
		return QRCodeResult{}, fmt.Errorf("xendit qr error (%d): %s", resp.StatusCode, msg)
	}
	exp := expiresAt.UTC()
	if parsed, errP := time.Parse(time.RFC3339, out.ExpiresAt); errP == nil {
		exp = parsed.UTC()
	}
	return QRCodeResult{
		ID:          out.ID,
		ReferenceID: out.ReferenceID,
		QRString:    out.QRString,
		Status:      strings.ToUpper(strings.TrimSpace(out.Status)),
		ExpiresAt:   exp,
	}, nil
}

// GetQRCodeStatus mengecek transaksi pembayaran QRIS (GET /qr_codes/{id}/payments) dan status QR (GET /qr_codes/{id}).
func (x *DefaultXenditClient) GetQRCodeStatus(ctx context.Context, qrID string) (string, bool, error) {
	trimmed := strings.TrimSpace(qrID)
	if trimmed == "" {
		return "", false, fmt.Errorf("xendit qr id kosong")
	}
	if x.secretKey == "" || strings.HasPrefix(trimmed, "qr_dev_") {
		return "ACTIVE", false, nil
	}

	auth := base64.StdEncoding.EncodeToString([]byte(x.secretKey + ":"))

	// 1. Periksa daftar pembayaran QRIS terlebih dahulu.
	reqPay, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.xendit.co/qr_codes/"+url.PathEscape(trimmed)+"/payments", nil)
	if err == nil {
		reqPay.Header.Set("Authorization", "Basic "+auth)
		reqPay.Header.Set("api-version", xenditQRAPIVersion)
		if respPay, errDo := x.client.Do(reqPay); errDo == nil {
			defer respPay.Body.Close()
			if respPay.StatusCode < 300 {
				var payWrap struct {
					Data []struct {
						Status string `json:"status"`
					} `json:"data"`
				}
				if json.NewDecoder(respPay.Body).Decode(&payWrap) == nil {
					for _, p := range payWrap.Data {
						st := strings.ToUpper(strings.TrimSpace(p.Status))
						if st == "COMPLETED" || st == "SUCCEEDED" || st == "PAID" {
							return st, true, nil
						}
					}
				}
			}
		}
	}

	// 2. Periksa status QR code (ACTIVE / INACTIVE / kedaluwarsa).
	reqQR, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.xendit.co/qr_codes/"+url.PathEscape(trimmed), nil)
	if err != nil {
		return "", false, err
	}
	reqQR.Header.Set("Authorization", "Basic "+auth)
	reqQR.Header.Set("api-version", xenditQRAPIVersion)

	respQR, err := x.client.Do(reqQR)
	if err != nil {
		return "", false, err
	}
	defer respQR.Body.Close()

	var out struct {
		Status    string `json:"status"`
		ExpiresAt string `json:"expires_at"`
		Message   string `json:"message"`
		ErrorCode string `json:"error_code"`
	}
	if err := json.NewDecoder(respQR.Body).Decode(&out); err != nil {
		return "", false, err
	}
	if respQR.StatusCode >= 300 || out.Status == "" {
		msg := out.Message
		if msg == "" {
			msg = out.ErrorCode
		}
		return "", false, fmt.Errorf("xendit qr status error (%d): %s", respQR.StatusCode, msg)
	}
	st := strings.ToUpper(strings.TrimSpace(out.Status))
	if exp, errP := time.Parse(time.RFC3339, out.ExpiresAt); errP == nil && exp.Before(time.Now()) {
		return "EXPIRED", false, nil
	}
	return st, false, nil
}

// SimulateQRCodePayment memicu simulasi pembayaran QRIS resmi pada Xendit Test Mode (Sandbox).
func (x *DefaultXenditClient) SimulateQRCodePayment(ctx context.Context, qrID string, amount int64) error {
	trimmed := strings.TrimSpace(qrID)
	if x.secretKey == "" || trimmed == "" || strings.HasPrefix(trimmed, "qr_dev_") {
		return nil
	}
	payload := map[string]any{}
	if amount > 0 {
		payload["amount"] = amount
	}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.xendit.co/qr_codes/"+url.PathEscape(trimmed)+"/payments/simulate", bytes.NewReader(bodyBytes))
	if err != nil {
		return err
	}
	auth := base64.StdEncoding.EncodeToString([]byte(x.secretKey + ":"))
	req.Header.Set("Authorization", "Basic "+auth)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("api-version", xenditQRAPIVersion)

	resp, err := x.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		var out struct {
			Message   string `json:"message"`
			ErrorCode string `json:"error_code"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		msg := out.Message
		if msg == "" {
			msg = out.ErrorCode
		}
		return fmt.Errorf("xendit qr simulate error (%d): %s", resp.StatusCode, msg)
	}
	return nil
}
