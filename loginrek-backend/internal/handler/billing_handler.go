package handler

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"loginrek-backend/internal/billing"
	"loginrek-backend/internal/config"
	"loginrek-backend/internal/database"
	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/export"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type BillingHandler struct {
	db     *gorm.DB
	cfg    *config.Config
	xendit billing.XenditClient
}

func NewBillingHandler(db *gorm.DB, cfg *config.Config, x billing.XenditClient) *BillingHandler {
	if x == nil {
		x = billing.NewXenditClient(cfg)
	}
	return &BillingHandler{db: db, cfg: cfg, xendit: x}
}

// PlanChangeConfirmationText menghasilkan kalimat konfirmasi wajib ganti paket sesuai PRD 3.2.
func PlanChangeConfirmationText(newPlanName string, isMoreExpensive bool) string {
	dir := "murah"
	if isMoreExpensive {
		dir = "mahal"
	}
	return fmt.Sprintf(
		"Saya mengganti paket menjadi paket %s dan mengetahui akan dikenakan skema pembayaran yang baru, dengan tagihan yang lebih %s dari paket saya sebelumnya.",
		newPlanName,
		dir,
	)
}

// ChangePlan mengganti paket perusahaan (naik/turun) oleh Owner dengan konfirmasi ketat (PRD 3.2 & 6.5).
func (h *BillingHandler) ChangePlan(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		PlanCode     string `json:"planCode" binding:"required"`
		Confirmation string `json:"confirmation" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "planCode dan kalimat konfirmasi wajib diisi."})
		return
	}

	var currentPlan domain.Plan
	if company.Plan != nil {
		currentPlan = *company.Plan
	} else {
		h.db.First(&currentPlan, company.PlanID)
	}

	var newPlan domain.Plan
	if err := h.db.Where("code = ? AND is_active = ?", strings.ToLower(strings.TrimSpace(req.PlanCode)), true).First(&newPlan).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Paket tujuan tidak ditemukan."})
		return
	}
	if newPlan.ID == currentPlan.ID {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Perusahaan sudah menggunakan paket tersebut."})
		return
	}

	expectedConfirm := PlanChangeConfirmationText(newPlan.Name, newPlan.PricePerEmployee > currentPlan.PricePerEmployee)
	if strings.TrimSpace(req.Confirmation) != expectedConfirm {
		c.JSON(http.StatusBadRequest, gin.H{
			"message":              "Kalimat konfirmasi ganti paket tidak sesuai.",
			"expectedConfirmation": expectedConfirm,
		})
		return
	}

	today, _ := getJakartaToday()
	err := h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&company).Update("plan_id", newPlan.ID).Error; err != nil {
			return err
		}
		// Hari terjadinya pergantian paket ditagih dengan harga paket baru (PRD 6.5).
		return tx.Create(&domain.CompanyPlanHistory{
			CompanyID:       company.ID,
			PlanID:          newPlan.ID,
			EffectiveDate:   today,
			ChangedByUserID: actor.ID,
		}).Error
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengganti paket perusahaan."})
		return
	}

	_ = database.RecordAudit(h.db, actor.ID, &company.ID, "company", "company.change_plan", "company", strconv.FormatUint(uint64(company.ID), 10), c.ClientIP(), map[string]any{
		"oldPlan": currentPlan.Code,
		"newPlan": newPlan.Code,
	})

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message": "Paket perusahaan berhasil diperbarui.",
			"plan":    newPlan,
		},
	})
}

// CompanyInvoices menampilkan daftar Corporate Invoice milik perusahaan (Owner/Admin).
func (h *BillingHandler) CompanyInvoices(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	var list []domain.Invoice
	h.db.Where("company_id = ? AND type = ?", company.ID, domain.InvoiceTypeCorporate).
		Preload("Items").
		Order("id desc").
		Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

// BillingBanner mengembalikan status banner tagihan untuk semua anggota perusahaan (PRD 6.4).
func (h *BillingHandler) BillingBanner(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	var unpaid domain.Invoice
	err := h.db.Where("company_id = ? AND type = ? AND status IN ? AND total_amount > 0",
		company.ID,
		domain.InvoiceTypeCorporate,
		[]string{domain.InvoiceStatusUnpaid, domain.InvoiceStatusOverdue},
	).Order("due_date asc").First(&unpaid).Error
	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"showBanner":           false,
				"devSimulationEnabled": h.isDevSimulationAllowed(),
				"xenditMode":           h.xenditMode(),
				"xenditSandbox":        h.isXenditSandbox(),
			},
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"showBanner":           true,
			"invoiceId":            unpaid.ID,
			"invoiceNumber":        unpaid.InvoiceNumber,
			"status":               unpaid.Status,
			"totalAmount":          unpaid.TotalAmount,
			"dueDate":              unpaid.DueDate.Format(time.RFC3339),
			"devSimulationEnabled": h.isDevSimulationAllowed(),
			"xenditMode":           h.xenditMode(),
			"xenditSandbox":        h.isXenditSandbox(),
		},
	})
}

func (h *BillingHandler) isDevSimulationAllowed() bool {
	return !strings.EqualFold(strings.TrimSpace(h.cfg.AppEnv), "production")
}

func (h *BillingHandler) xenditMode() string {
	if strings.TrimSpace(h.cfg.XenditSecretKey) != "" {
		return "xendit"
	}
	return "mock"
}

func (h *BillingHandler) isXenditSandbox() bool {
	return strings.HasPrefix(strings.TrimSpace(h.cfg.XenditSecretKey), "xnd_development_")
}

func (h *BillingHandler) canAccessInvoice(user domain.User, inv domain.Invoice) bool {
	if inv.OwnerUserID == user.ID {
		return true
	}
	if inv.CompanyID != nil {
		var mem domain.CompanyMember
		if err := h.db.Where("company_id = ? AND user_id = ? AND left_at IS NULL AND role IN ?",
			*inv.CompanyID, user.ID, []string{domain.CompanyRoleOwner, domain.CompanyRoleAdmin},
		).First(&mem).Error; err == nil {
			return true
		}
	}
	return false
}

func (h *BillingHandler) invoiceRedirectURLs(invoiceID uint) (string, string) {
	base := strings.TrimRight(strings.TrimSpace(h.cfg.AppWebURL), "/")
	if base == "" {
		return "", ""
	}
	return fmt.Sprintf("%s/billing?paid_invoice=%d", base, invoiceID),
		fmt.Sprintf("%s/billing?failed_invoice=%d", base, invoiceID)
}

// CreateInvoiceCheckout membuat atau memperbarui tautan pembayaran QRIS Xendit untuk tagihan belum lunas.
func (h *BillingHandler) CreateInvoiceCheckout(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	invID, err := strconv.ParseUint(c.Param("invoiceId"), 10, 64)
	if err != nil || invID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID invoice tidak valid."})
		return
	}

	var inv domain.Invoice
	if err := h.db.First(&inv, uint(invID)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Invoice tidak ditemukan."})
		return
	}
	if !h.canAccessInvoice(user, inv) {
		c.JSON(http.StatusForbidden, gin.H{"message": "Anda tidak memiliki izin mengakses tagihan ini."})
		return
	}
	if inv.Status == domain.InvoiceStatusPaid || inv.TotalAmount <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Tagihan ini sudah lunas."})
		return
	}

	var req struct {
		Refresh bool `json:"refresh"`
	}
	_ = c.ShouldBindJSON(&req)

	// Jika sudah ada checkout URL valid yang belum expired (dan bukan mock saat Xendit aktif), pakai ulang kecuali diminta refresh.
	if !req.Refresh && inv.XenditInvoiceID != nil && *inv.XenditInvoiceID != "" && inv.XenditCheckoutURL != nil && *inv.XenditCheckoutURL != "" {
		isMockID := strings.HasPrefix(*inv.XenditInvoiceID, "xnd_dev_")
		if h.xenditMode() == "mock" && isMockID {
			c.JSON(http.StatusOK, gin.H{
				"data": gin.H{
					"invoiceId":         inv.ID,
					"invoiceNumber":     inv.InvoiceNumber,
					"xenditInvoiceId":   *inv.XenditInvoiceID,
					"xenditCheckoutUrl": *inv.XenditCheckoutURL,
					"xenditMode":        h.xenditMode(),
				},
			})
			return
		}
		if h.xenditMode() == "xendit" && !isMockID {
			if status, liveURL, errS := h.xendit.GetInvoiceStatus(c.Request.Context(), *inv.XenditInvoiceID); errS == nil {
				if status == "PAID" || status == "SETTLED" {
					_ = billing.MarkInvoicePaid(h.db, &inv, time.Now())
					c.JSON(http.StatusOK, gin.H{
						"data": gin.H{
							"invoiceId":     inv.ID,
							"invoiceNumber": inv.InvoiceNumber,
							"alreadyPaid":   true,
							"status":        domain.InvoiceStatusPaid,
							"xenditMode":    h.xenditMode(),
						},
					})
					return
				}
				if status == "PENDING" && liveURL != "" {
					c.JSON(http.StatusOK, gin.H{
						"data": gin.H{
							"invoiceId":         inv.ID,
							"invoiceNumber":     inv.InvoiceNumber,
							"xenditInvoiceId":   *inv.XenditInvoiceID,
							"xenditCheckoutUrl": liveURL,
							"xenditMode":        h.xenditMode(),
						},
					})
					return
				}
			}
		}
	}

	var payerEmail string
	var owner domain.User
	if err := h.db.First(&owner, inv.OwnerUserID).Error; err == nil && strings.TrimSpace(owner.Email) != "" {
		payerEmail = owner.Email
	} else {
		payerEmail = user.Email
	}

	extID := inv.InvoiceNumber
	if inv.XenditInvoiceID != nil && *inv.XenditInvoiceID != "" {
		_ = h.xendit.ExpireInvoice(c.Request.Context(), *inv.XenditInvoiceID)
		extID = fmt.Sprintf("%s-R%d", inv.InvoiceNumber, time.Now().Unix()%100000)
	}
	desc := fmt.Sprintf("Tagihan SapaKerja %s (%s s/d %s)", inv.CompanyName, inv.PeriodStart, inv.PeriodEnd)
	if inv.Type == domain.InvoiceTypePersonal {
		desc = fmt.Sprintf("Personal Invoice SapaKerja (%s)", inv.CompanyName)
	}
	successURL, failureURL := h.invoiceRedirectURLs(inv.ID)

	xid, checkoutURL, errX := h.xendit.CreateQRISInvoiceWithRedirect(
		c.Request.Context(),
		extID,
		inv.TotalAmount,
		payerEmail,
		desc,
		successURL,
		failureURL,
	)
	if errX != nil {
		c.JSON(http.StatusBadGateway, gin.H{"message": "Gagal membuat tautan pembayaran Xendit: " + errX.Error()})
		return
	}

	if err := h.db.Model(&inv).Updates(map[string]any{
		"xendit_invoice_id":   xid,
		"xendit_checkout_url": checkoutURL,
	}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan tautan pembayaran."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"invoiceId":         inv.ID,
			"invoiceNumber":     inv.InvoiceNumber,
			"xenditInvoiceId":   xid,
			"xenditCheckoutUrl": checkoutURL,
			"xenditMode":        h.xenditMode(),
		},
	})
}

// SyncInvoiceStatus memeriksa status pembayaran langsung ke API Xendit dan melunasi invoice bila PAID/SETTLED.
// Berguna sebagai fallback webhook di production sekaligus memungkinkan uji Xendit Sandbox di localhost tanpa tunnel.
// CreateInvoiceQRIS membuat atau mengambil kode QRIS dinamis Xendit (2022-07-31) + gambar PNG base64 untuk tampilan QRIS kustom.
func (h *BillingHandler) CreateInvoiceQRIS(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	invID, err := strconv.ParseUint(c.Param("invoiceId"), 10, 64)
	if err != nil || invID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID invoice tidak valid."})
		return
	}

	var inv domain.Invoice
	if err := h.db.First(&inv, uint(invID)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Invoice tidak ditemukan."})
		return
	}
	if !h.canAccessInvoice(user, inv) {
		c.JSON(http.StatusForbidden, gin.H{"message": "Anda tidak memiliki izin mengakses tagihan ini."})
		return
	}
	if inv.Status == domain.InvoiceStatusPaid || inv.TotalAmount <= 0 {
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"invoiceId":     inv.ID,
				"invoiceNumber": inv.InvoiceNumber,
				"companyName":   inv.CompanyName,
				"merchantName":  domain.BillingIssuerName,
				"totalAmount":   inv.TotalAmount,
				"status":        domain.InvoiceStatusPaid,
				"alreadyPaid":   true,
				"paidAt":        inv.PaidAt,
				"xenditMode":    h.xenditMode(),
				"xenditSandbox": h.isXenditSandbox(),
			},
		})
		return
	}

	var req struct {
		Refresh bool `json:"refresh"`
	}
	_ = c.ShouldBindJSON(&req)

	now := time.Now().UTC()
	// Pakai ulang QRIS yang masih aktif jika tidak diminta refresh dan mode xendit/mock sesuai.
	if !req.Refresh &&
		inv.XenditQRID != nil && strings.TrimSpace(*inv.XenditQRID) != "" &&
		inv.XenditQRString != nil && strings.TrimSpace(*inv.XenditQRString) != "" &&
		inv.XenditQRExpiresAt != nil && inv.XenditQRExpiresAt.After(now.Add(30*time.Second)) {

		isMockQR := strings.HasPrefix(strings.TrimSpace(*inv.XenditQRID), "qr_dev_")
		modeMatches := (h.xenditMode() == "mock" && isMockQR) || (h.xenditMode() == "xendit" && !isMockQR)
		if modeMatches {
			canReuse := true
			if h.xenditMode() == "xendit" {
				if st, paid, errS := h.xendit.GetQRCodeStatus(c.Request.Context(), *inv.XenditQRID); errS == nil {
					if paid {
						_ = billing.MarkInvoicePaid(h.db, &inv, time.Now())
						c.JSON(http.StatusOK, gin.H{
							"data": gin.H{
								"invoiceId":     inv.ID,
								"invoiceNumber": inv.InvoiceNumber,
								"companyName":   inv.CompanyName,
								"merchantName":  domain.BillingIssuerName,
								"totalAmount":   inv.TotalAmount,
								"status":        domain.InvoiceStatusPaid,
								"alreadyPaid":   true,
								"xenditMode":    h.xenditMode(),
								"xenditSandbox": h.isXenditSandbox(),
							},
						})
						return
					}
					if st == "INACTIVE" || st == "EXPIRED" {
						canReuse = false
					}
				}
			}
			if canReuse {
				dataURL, errImg := billing.EncodeQRISDataURL(*inv.XenditQRString)
				if errImg == nil {
					c.JSON(http.StatusOK, gin.H{
						"data": gin.H{
							"invoiceId":      inv.ID,
							"invoiceNumber":  inv.InvoiceNumber,
							"companyName":    inv.CompanyName,
							"merchantName":   domain.BillingIssuerName,
							"totalAmount":    inv.TotalAmount,
							"status":         inv.Status,
							"qrId":           *inv.XenditQRID,
							"qrString":       *inv.XenditQRString,
							"qrImageDataUrl": dataURL,
							"expiresAt":      inv.XenditQRExpiresAt.UTC().Format(time.RFC3339),
							"xenditMode":     h.xenditMode(),
							"xenditSandbox":  h.isXenditSandbox(),
						},
					})
					return
				}
			}
		}
	}

	refID := inv.InvoiceNumber
	if inv.XenditQRID != nil && strings.TrimSpace(*inv.XenditQRID) != "" {
		refID = fmt.Sprintf("%s-QR%s", inv.InvoiceNumber, nextDevInvoiceSuffix(now))
	}
	expiresAt := now.Add(24 * time.Hour)
	qrRes, errQR := h.xendit.CreateDynamicQRIS(c.Request.Context(), refID, inv.TotalAmount, expiresAt)
	if errQR != nil {
		c.JSON(http.StatusBadGateway, gin.H{"message": "Gagal membuat kode QRIS Xendit: " + errQR.Error()})
		return
	}

	dataURL, errImg := billing.EncodeQRISDataURL(qrRes.QRString)
	if errImg != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal merender gambar QRIS."})
		return
	}

	if err := h.db.Model(&inv).Updates(map[string]any{
		"xendit_qr_id":         qrRes.ID,
		"xendit_qr_string":     qrRes.QRString,
		"xendit_qr_expires_at": qrRes.ExpiresAt,
	}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan data QRIS."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"invoiceId":      inv.ID,
			"invoiceNumber":  inv.InvoiceNumber,
			"companyName":    inv.CompanyName,
			"merchantName":   domain.BillingIssuerName,
			"totalAmount":    inv.TotalAmount,
			"status":         inv.Status,
			"qrId":           qrRes.ID,
			"qrString":       qrRes.QRString,
			"qrImageDataUrl": dataURL,
			"expiresAt":      qrRes.ExpiresAt.UTC().Format(time.RFC3339),
			"xenditMode":     h.xenditMode(),
			"xenditSandbox":  h.isXenditSandbox(),
		},
	})
}

// DownloadInvoiceQRISPNG mengembalikan file gambar QRIS PNG 512x512 untuk diunduh/disimpan pengguna.
func (h *BillingHandler) DownloadInvoiceQRISPNG(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	invID, err := strconv.ParseUint(c.Param("invoiceId"), 10, 64)
	if err != nil || invID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID invoice tidak valid."})
		return
	}

	var inv domain.Invoice
	if err := h.db.First(&inv, uint(invID)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Invoice tidak ditemukan."})
		return
	}
	if !h.canAccessInvoice(user, inv) {
		c.JSON(http.StatusForbidden, gin.H{"message": "Anda tidak memiliki izin mengakses QRIS tagihan ini."})
		return
	}
	if inv.XenditQRString == nil || strings.TrimSpace(*inv.XenditQRString) == "" {
		c.JSON(http.StatusNotFound, gin.H{"message": "Kode QRIS belum dibuat untuk tagihan ini."})
		return
	}

	pngBytes, err := billing.EncodeQRISPNG(*inv.XenditQRString, 512)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat gambar PNG QRIS."})
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="QRIS-%s.png"`, inv.InvoiceNumber))
	c.Data(http.StatusOK, "image/png", pngBytes)
}

// SyncInvoiceStatus memeriksa status pembayaran langsung ke API Xendit (QRIS v2 atau Invoice) dan melunasi invoice bila PAID/COMPLETED.
// Berguna sebagai fallback webhook di production sekaligus memungkinkan uji Xendit Sandbox di localhost tanpa tunnel.
func (h *BillingHandler) SyncInvoiceStatus(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	invID, err := strconv.ParseUint(c.Param("invoiceId"), 10, 64)
	if err != nil || invID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID invoice tidak valid."})
		return
	}

	var inv domain.Invoice
	if err := h.db.Preload("Items").First(&inv, uint(invID)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Invoice tidak ditemukan."})
		return
	}
	if !h.canAccessInvoice(user, inv) {
		c.JSON(http.StatusForbidden, gin.H{"message": "Anda tidak memiliki izin memeriksa tagihan ini."})
		return
	}
	if inv.Status == domain.InvoiceStatusPaid {
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"invoice":      inv,
				"xenditStatus": "PAID",
				"synced":       true,
				"message":      "Tagihan sudah berstatus Lunas.",
			},
		})
		return
	}

	// Prioritaskan pengecekan Xendit QR Codes API v2 bila QRIS kustom sudah dibuat.
	if inv.XenditQRID != nil && strings.TrimSpace(*inv.XenditQRID) != "" {
		qrID := strings.TrimSpace(*inv.XenditQRID)
		qrStatus, paid, errQR := h.xendit.GetQRCodeStatus(c.Request.Context(), qrID)
		if errQR != nil {
			c.JSON(http.StatusBadGateway, gin.H{"message": "Gagal memeriksa status QRIS ke Xendit: " + errQR.Error()})
			return
		}
		if paid {
			if err := billing.MarkInvoicePaid(h.db, &inv, time.Now()); err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memperbarui status pembayaran."})
				return
			}
			_ = h.db.Preload("Items").First(&inv, inv.ID).Error
			c.JSON(http.StatusOK, gin.H{
				"data": gin.H{
					"invoice":      inv,
					"xenditStatus": qrStatus,
					"synced":       true,
					"message":      "Pembayaran QRIS terkonfirmasi Lunas! Keanggotaan terkunci telah dibuka otomatis.",
				},
			})
			return
		}
		isExpired := qrStatus == "EXPIRED" || qrStatus == "INACTIVE" ||
			(inv.XenditQRExpiresAt != nil && inv.XenditQRExpiresAt.Before(time.Now()))
		if isExpired {
			c.JSON(http.StatusOK, gin.H{
				"data": gin.H{
					"invoice":      inv,
					"xenditStatus": "EXPIRED",
					"synced":       false,
					"expired":      true,
					"message":      "Kode QRIS sudah kedaluwarsa. Klik Buat QRIS Baru untuk melanjutkan pembayaran.",
				},
			})
			return
		}

		msg := fmt.Sprintf("Menunggu pembayaran QRIS di Xendit (status: %s).", qrStatus)
		if strings.HasPrefix(qrID, "qr_dev_") {
			msg = "QRIS ini memakai mode mock lokal (XENDIT_SECRET_KEY kosong). Isi XENDIT_SECRET_KEY Sandbox di .env atau gunakan tombol Simulasikan Bayar QRIS."
		}
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"invoice":      inv,
				"xenditStatus": qrStatus,
				"synced":       false,
				"message":      msg,
			},
		})
		return
	}

	if inv.XenditInvoiceID == nil || strings.TrimSpace(*inv.XenditInvoiceID) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Kode QRIS / tautan pembayaran Xendit belum dibuat untuk tagihan ini."})
		return
	}

	xStatus, liveURL, errX := h.xendit.GetInvoiceStatus(c.Request.Context(), *inv.XenditInvoiceID)
	if errX != nil {
		c.JSON(http.StatusBadGateway, gin.H{"message": "Gagal memeriksa status ke Xendit: " + errX.Error()})
		return
	}

	if xStatus == "PAID" || xStatus == "SETTLED" {
		if err := billing.MarkInvoicePaid(h.db, &inv, time.Now()); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memperbarui status pembayaran."})
			return
		}
		_ = h.db.Preload("Items").First(&inv, inv.ID).Error
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"invoice":      inv,
				"xenditStatus": xStatus,
				"synced":       true,
				"message":      "Pembayaran terkonfirmasi Lunas! Keanggotaan terkunci telah dibuka otomatis.",
			},
		})
		return
	}

	if xStatus == "EXPIRED" {
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"invoice":      inv,
				"xenditStatus": xStatus,
				"synced":       false,
				"expired":      true,
				"message":      "Tautan QRIS Xendit sudah kedaluwarsa. Klik Bayar QRIS untuk membuat tautan baru.",
			},
		})
		return
	}

	if liveURL != "" && (inv.XenditCheckoutURL == nil || *inv.XenditCheckoutURL != liveURL) {
		_ = h.db.Model(&inv).Update("xendit_checkout_url", liveURL).Error
		inv.XenditCheckoutURL = &liveURL
	}

	msg := fmt.Sprintf("Pembayaran belum diterima Xendit (status: %s).", xStatus)
	if strings.HasPrefix(*inv.XenditInvoiceID, "xnd_dev_") {
		msg = "Tagihan ini masih memakai mode mock lokal (XENDIT_SECRET_KEY kosong). Isi XENDIT_SECRET_KEY Sandbox di .env atau gunakan tombol Simulasikan Lunas."
	}
	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"invoice":      inv,
			"xenditStatus": xStatus,
			"synced":       false,
			"message":      msg,
		},
	})
}

var devInvoiceSeq uint64

func nextDevInvoiceSuffix(now time.Time) string {
	seq := atomic.AddUint64(&devInvoiceSeq, 1)
	return fmt.Sprintf("%d-%d", now.Unix()%100000, seq)
}

// DevGenerateInvoice menerbitkan invoice uji di lingkungan development (diblokir 403 di production).
func (h *BillingHandler) DevGenerateInvoice(c *gin.Context) {
	if !h.isDevSimulationAllowed() {
		c.JSON(http.StatusForbidden, gin.H{"message": "Simulasi tagihan hanya tersedia pada lingkungan development."})
		return
	}
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		Mode   string `json:"mode"`   // "sample" (default) | "prorata"
		Amount int64  `json:"amount"` // nominal untuk mode sample (default Rp10.000)
	}
	_ = c.ShouldBindJSON(&req)
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" {
		mode = "sample"
	}

	now := time.Now()
	firstOfMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	lastOfMonth := firstOfMonth.AddDate(0, 1, -1)
	periodStart := firstOfMonth.Format("2006-01-02")
	periodEnd := now.Format("2006-01-02")

	var owner domain.User
	_ = h.db.First(&owner, company.OwnerID).Error

	cid := company.ID
	npwp := ""
	if company.NPWP != nil {
		npwp = *company.NPWP
	}
	planCode := domain.PlanCodeUMKM
	planName := "UMKM"
	if company.Plan != nil {
		planCode = company.Plan.Code
		planName = company.Plan.Name
	}

	var inv domain.Invoice
	if mode == "prorata" {
		sub, rounding, total, items, err := billing.CalculatePeriodUsage(h.db, company, periodStart, periodEnd, lastOfMonth.Day())
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menghitung prorata: " + err.Error()})
			return
		}
		invNum := fmt.Sprintf("INV-DEV-%s-%d-%s", now.Format("20060102"), company.ID, nextDevInvoiceSuffix(now))
		inv = domain.Invoice{
			InvoiceNumber:   invNum,
			Type:            domain.InvoiceTypeCorporate,
			CompanyID:       &cid,
			CompanyName:     company.Name,
			CompanyAddress:  company.Address,
			CompanyNPWP:     npwp,
			OwnerUserID:     company.OwnerID,
			OwnerName:       owner.FullName,
			PeriodStart:     periodStart,
			PeriodEnd:       periodEnd,
			SubtotalDecimal: sub,
			RoundingFee:     rounding,
			TotalAmount:     total,
			DueDate:         now.AddDate(0, 1, 0),
			Items:           items,
		}
		if total == 0 {
			paidAt := now
			inv.Status = domain.InvoiceStatusPaid
			inv.PaidAt = &paidAt
		} else {
			inv.Status = domain.InvoiceStatusUnpaid
		}
	} else {
		amount := req.Amount
		if amount < 1500 {
			amount = 10000
		}
		if amount > 10000000 {
			amount = 10000000
		}

		// Muat anggota aktif (hingga 5 gratis dicoret Rp0) + 1 baris uji berbayar agar invoice terlihat utuh.
		var members []domain.CompanyMember
		h.db.Where("company_id = ? AND left_at IS NULL", company.ID).Preload("User").Order("joined_at asc, id asc").Limit(5).Find(&members)
		items := make([]domain.InvoiceLineItem, 0, len(members)+1)
		for _, m := range members {
			name := "Anggota"
			if m.User != nil {
				name = m.User.FullName
			}
			items = append(items, domain.InvoiceLineItem{
				UserID:          m.UserID,
				MemberName:      name,
				MemberRole:      m.Role,
				PeriodStart:     periodStart,
				PeriodEnd:       periodEnd,
				PlanCode:        planCode,
				PlanName:        planName,
				Days:            now.Day(),
				DailyRate:       0,
				NormalSubtotal:  0,
				ChargedSubtotal: 0,
				IsFreeQuota:     true,
			})
		}
		items = append(items, domain.InvoiceLineItem{
			UserID:          company.OwnerID,
			MemberName:      "Simulasi Karyawan Berbayar (Uji Pembayaran QRIS)",
			MemberRole:      domain.CompanyRoleEmployee,
			PeriodStart:     periodStart,
			PeriodEnd:       periodEnd,
			PlanCode:        planCode,
			PlanName:        planName,
			Days:            lastOfMonth.Day(),
			DailyRate:       float64(amount) / float64(lastOfMonth.Day()),
			NormalSubtotal:  float64(amount),
			ChargedSubtotal: float64(amount),
			IsFreeQuota:     false,
		})

		invNum := fmt.Sprintf("INV-UJI-%s-%d-%s", now.Format("20060102"), company.ID, nextDevInvoiceSuffix(now))
		inv = domain.Invoice{
			InvoiceNumber:   invNum,
			Type:            domain.InvoiceTypeCorporate,
			CompanyID:       &cid,
			CompanyName:     company.Name,
			CompanyAddress:  company.Address,
			CompanyNPWP:     npwp,
			OwnerUserID:     company.OwnerID,
			OwnerName:       owner.FullName,
			PeriodStart:     periodStart,
			PeriodEnd:       periodEnd,
			SubtotalDecimal: float64(amount),
			RoundingFee:     0,
			TotalAmount:     amount,
			Status:          domain.InvoiceStatusUnpaid,
			DueDate:         now.AddDate(0, 1, 0),
			Items:           items,
		}
	}

	if err := h.db.Create(&inv).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan tagihan uji."})
		return
	}

	xenditErrMsg := ""
	if inv.TotalAmount > 0 && inv.Status != domain.InvoiceStatusPaid && h.xendit != nil {
		successURL, failureURL := h.invoiceRedirectURLs(inv.ID)
		xid, checkoutURL, errX := h.xendit.CreateQRISInvoiceWithRedirect(
			c.Request.Context(),
			inv.InvoiceNumber,
			inv.TotalAmount,
			owner.Email,
			fmt.Sprintf("Tagihan SapaKerja %s (%s s/d %s)", company.Name, inv.PeriodStart, inv.PeriodEnd),
			successURL,
			failureURL,
		)
		if errX != nil {
			xenditErrMsg = errX.Error()
		} else {
			inv.XenditInvoiceID = &xid
			inv.XenditCheckoutURL = &checkoutURL
			_ = h.db.Model(&inv).Updates(map[string]any{
				"xendit_invoice_id":   xid,
				"xendit_checkout_url": checkoutURL,
			}).Error
		}
	}

	// Catat notifikasi tagihan terbit untuk Owner & Admin.
	if inv.TotalAmount > 0 {
		var managers []domain.CompanyMember
		h.db.Where("company_id = ? AND left_at IS NULL AND role IN ?", company.ID, []string{domain.CompanyRoleOwner, domain.CompanyRoleAdmin}).Find(&managers)
		for _, m := range managers {
			_ = h.db.Create(&domain.InAppNotification{
				UserID:    m.UserID,
				CompanyID: &cid,
				Type:      domain.NotifTypeBillingReminder,
				Title:     "Tagihan Baru Terbit",
				Body:      fmt.Sprintf("Tagihan %s untuk %s sebesar %s telah diterbitkan.", inv.InvoiceNumber, company.Name, formatRupiah(inv.TotalAmount)),
			}).Error
		}
	}

	c.JSON(http.StatusCreated, gin.H{
		"data": gin.H{
			"invoice":     inv,
			"xenditMode":  h.xenditMode(),
			"xenditError": xenditErrMsg,
		},
	})
}

// DevEnforceOverdue mensimulasikan tagihan melewati jatuh tempo dan mengunci anggota > 5 (dev only).
func (h *BillingHandler) DevEnforceOverdue(c *gin.Context) {
	if !h.isDevSimulationAllowed() {
		c.JSON(http.StatusForbidden, gin.H{"message": "Simulasi tagihan hanya tersedia pada lingkungan development."})
		return
	}
	company := c.MustGet("currentCompany").(domain.Company)

	var inv domain.Invoice
	if err := h.db.Where("company_id = ? AND type = ? AND status IN ? AND total_amount > 0",
		company.ID, domain.InvoiceTypeCorporate, []string{domain.InvoiceStatusUnpaid, domain.InvoiceStatusOverdue},
	).Order("id desc").First(&inv).Error; err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Belum ada tagihan belum lunas pada perusahaan ini. Terbitkan tagihan uji terlebih dahulu."})
		return
	}

	now := time.Now()
	pastDue := now.Add(-24 * time.Hour)
	_ = h.db.Model(&inv).Update("due_date", pastDue).Error

	lockedCount, err := billing.EnforceOverdueInvoices(h.db, now)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menjalankan penguncian jatuh tempo."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"invoiceNumber": inv.InvoiceNumber,
			"lockedCount":   lockedCount,
			"message":       fmt.Sprintf("Tagihan %s ditandai jatuh tempo. %d anggota di luar 5 pertama dikunci.", inv.InvoiceNumber, lockedCount),
		},
	})
}

// DevSimulatePaid mensimulasikan pelunasan webhook Xendit di lingkungan development (diblokir 403 di production).
func (h *BillingHandler) DevSimulatePaid(c *gin.Context) {
	if !h.isDevSimulationAllowed() {
		c.JSON(http.StatusForbidden, gin.H{"message": "Simulasi tagihan hanya tersedia pada lingkungan development."})
		return
	}
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		InvoiceID uint `json:"invoiceId"`
	}
	_ = c.ShouldBindJSON(&req)

	var inv domain.Invoice
	if req.InvoiceID > 0 {
		if err := h.db.First(&inv, req.InvoiceID).Error; err != nil {
			c.JSON(http.StatusNotFound, gin.H{"message": "Tagihan tidak ditemukan."})
			return
		}
		belongsToCompany := inv.CompanyID != nil && *inv.CompanyID == company.ID
		belongsToPersonal := inv.Type == domain.InvoiceTypePersonal && inv.OwnerUserID == actor.ID
		if !belongsToCompany && !belongsToPersonal {
			c.JSON(http.StatusForbidden, gin.H{"message": "Tagihan bukan milik perusahaan atau akun ini."})
			return
		}
	} else {
		if err := h.db.Where("company_id = ? AND type = ? AND status IN ? AND total_amount > 0",
			company.ID, domain.InvoiceTypeCorporate, []string{domain.InvoiceStatusUnpaid, domain.InvoiceStatusOverdue},
		).Order("id desc").First(&inv).Error; err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Tidak ada tagihan belum lunas untuk disimulasikan."})
			return
		}
	}

	// Bila Xendit Sandbox (xnd_development_...) aktif, pastikan QRIS Sandbox sudah terbuat lalu picu endpoint /payments/simulate resmi Xendit.
	xenditSimulated := false
	xenditSimError := ""
	if h.isXenditSandbox() && inv.TotalAmount > 0 {
		now := time.Now().UTC()
		qrID := ""
		if inv.XenditQRID != nil {
			qrID = strings.TrimSpace(*inv.XenditQRID)
		}
		needCreateQR := qrID == "" || strings.HasPrefix(qrID, "qr_dev_") ||
			(inv.XenditQRExpiresAt != nil && inv.XenditQRExpiresAt.Before(now.Add(30*time.Second)))
		if needCreateQR {
			refID := inv.InvoiceNumber
			if qrID != "" {
				refID = fmt.Sprintf("%s-QR%s", inv.InvoiceNumber, nextDevInvoiceSuffix(now))
			}
			qrRes, errQR := h.xendit.CreateDynamicQRIS(c.Request.Context(), refID, inv.TotalAmount, now.Add(24*time.Hour))
			if errQR != nil {
				xenditSimError = errQR.Error()
			} else {
				qrID = qrRes.ID
				inv.XenditQRID = &qrRes.ID
				inv.XenditQRString = &qrRes.QRString
				inv.XenditQRExpiresAt = &qrRes.ExpiresAt
				_ = h.db.Model(&inv).Updates(map[string]any{
					"xendit_qr_id":         qrRes.ID,
					"xendit_qr_string":     qrRes.QRString,
					"xendit_qr_expires_at": qrRes.ExpiresAt,
				}).Error
			}
		}
		if xenditSimError == "" && qrID != "" && !strings.HasPrefix(qrID, "qr_dev_") {
			if errSim := h.xendit.SimulateQRCodePayment(c.Request.Context(), qrID, inv.TotalAmount); errSim != nil {
				xenditSimError = errSim.Error()
			} else {
				xenditSimulated = true
			}
		}
	}

	if err := billing.MarkInvoicePaid(h.db, &inv, time.Now()); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal melunasi tagihan simulasi."})
		return
	}
	_ = h.db.Preload("Items").First(&inv, inv.ID).Error

	msg := fmt.Sprintf("Simulasi lunas berhasil untuk %s. Keanggotaan terkunci telah dibuka.", inv.InvoiceNumber)
	if xenditSimulated {
		msg = fmt.Sprintf("Simulasi pembayaran QRIS Xendit Sandbox berhasil untuk %s! Keanggotaan terkunci telah dibuka.", inv.InvoiceNumber)
	} else if xenditSimError != "" {
		msg = fmt.Sprintf("Tagihan %s dilunasi secara lokal, namun simulasi API Xendit Sandbox gagal: %s", inv.InvoiceNumber, xenditSimError)
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"invoice":         inv,
			"xenditMode":      h.xenditMode(),
			"xenditSandbox":   h.isXenditSandbox(),
			"xenditSimulated": xenditSimulated,
			"xenditSimError":  xenditSimError,
			"message":         msg,
		},
	})
}

// PersonalInvoices mengembalikan daftar Personal Invoice milik akun aktif (PRD 6.6).
func (h *BillingHandler) PersonalInvoices(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	var list []domain.Invoice
	h.db.Where("owner_user_id = ? AND type = ?", user.ID, domain.InvoiceTypePersonal).
		Preload("Items").
		Order("id desc").
		Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

// DownloadInvoicePDF menghasilkan Invoice / Kuitansi PDF resmi atas nama PT Solusi Bisnis Jalanin Aja Dulu (PRD 6.4).
func (h *BillingHandler) DownloadInvoicePDF(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	invID, err := strconv.ParseUint(c.Param("invoiceId"), 10, 64)
	if err != nil || invID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID invoice tidak valid."})
		return
	}

	var inv domain.Invoice
	if err := h.db.Preload("Items").First(&inv, uint(invID)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Invoice tidak ditemukan."})
		return
	}

	// Cek hak akses: pemilik Personal Invoice, atau Owner/Admin perusahaan terkait.
	allowed := inv.OwnerUserID == user.ID
	if !allowed && inv.CompanyID != nil {
		var mem domain.CompanyMember
		if err := h.db.Where("company_id = ? AND user_id = ? AND left_at IS NULL AND role IN ?",
			*inv.CompanyID, user.ID, []string{domain.CompanyRoleOwner, domain.CompanyRoleAdmin},
		).First(&mem).Error; err == nil {
			allowed = true
		}
	}
	if !allowed {
		c.JSON(http.StatusForbidden, gin.H{"message": "Anda tidak memiliki izin melihat invoice ini."})
		return
	}

	docTitle := "INVOICE TAGIHAN SAPAKERJA"
	if inv.Status == domain.InvoiceStatusPaid {
		docTitle = "KUITANSI PEMBAYARAN SAPAKERJA (LUNAS)"
	}
	if inv.Type == domain.InvoiceTypePersonal {
		docTitle += " - PERSONAL INVOICE"
	}

	lines := []export.PDFLine{
		{Text: domain.BillingIssuerName, Bold: true, Size: 15},
		{Text: "NIB: " + domain.BillingIssuerNIB + " | NPWP: " + domain.BillingIssuerNPWP, Size: 9},
		{Text: domain.BillingIssuerAddress, Size: 9},
		{Text: "--------------------------------------------------------------------------------", Size: 10},
		{Text: docTitle, Bold: true, Size: 13},
		{Text: fmt.Sprintf("No: %s | Periode: %s s/d %s | Status: %s", inv.InvoiceNumber, inv.PeriodStart, inv.PeriodEnd, strings.ToUpper(inv.Status)), Size: 10},
		{Text: fmt.Sprintf("Pelanggan: %s (Owner: %s)", inv.CompanyName, inv.OwnerName), Size: 10},
		{Text: fmt.Sprintf("Alamat: %s | NPWP Pelanggan: %s", inv.CompanyAddress, inv.CompanyNPWP), Size: 9},
		{Text: " ", Size: 8},
		{Text: "RINCIAN PEMAKAIAN ANGGOTA", Bold: true, Size: 11},
	}

	for _, it := range inv.Items {
		tag := ""
		if it.IsFreeQuota {
			tag = " [GRATIS - Kuota 5 Pertama -> Rp0]"
		} else if it.IsLockedPeriod {
			tag = " [TERKUNCI -> Rp0]"
		}
		lines = append(lines, export.PDFLine{
			Text: fmt.Sprintf("  - %s (%s) | %s..%s | %s (%d hr x Rp%.2f) = Rp%.2f%s",
				it.MemberName, it.MemberRole, it.PeriodStart, it.PeriodEnd, it.PlanName, it.Days, it.DailyRate, it.ChargedSubtotal, tag),
			Size: 9,
		})
	}

	lines = append(lines,
		export.PDFLine{Text: "--------------------------------------------------------------------------------", Size: 10},
		export.PDFLine{Text: fmt.Sprintf("Subtotal: Rp%.2f", inv.SubtotalDecimal), Size: 10},
		export.PDFLine{Text: fmt.Sprintf("Biaya Pembulatan: Rp%.2f", inv.RoundingFee), Size: 10},
		export.PDFLine{Text: "TOTAL TAGIHAN: " + formatRupiah(inv.TotalAmount), Bold: true, Size: 13},
	)

	pdfBytes := export.BuildSimplePDF(lines)
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.pdf"`, inv.InvoiceNumber))
	c.Data(http.StatusOK, "application/pdf", pdfBytes)
}

// XenditWebhook memproses callback pembayaran dari Xendit (QR Codes API `qr.payment` maupun Invoice v2) dengan verifikasi x-callback-token (PRD 6.4 & 12).
func (h *BillingHandler) XenditWebhook(c *gin.Context) {
	if expected := strings.TrimSpace(h.cfg.XenditCallbackToken); expected != "" {
		if c.GetHeader("x-callback-token") != expected {
			c.JSON(http.StatusUnauthorized, gin.H{"message": "Invalid Xendit callback token"})
			return
		}
	}

	var payload struct {
		// Format Invoice API v2
		ID         string `json:"id"`
		ExternalID string `json:"external_id"`
		Status     string `json:"status"`
		// Format QR Codes API v2 (api-version: 2022-07-31)
		Event string `json:"event"`
		Data  *struct {
			QRID        string `json:"qr_id"`
			ReferenceID string `json:"reference_id"`
			Status      string `json:"status"`
		} `json:"data"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Invalid webhook payload"})
		return
	}

	var inv domain.Invoice
	var paidStatus string

	if strings.EqualFold(strings.TrimSpace(payload.Event), "qr.payment") && payload.Data != nil {
		qrID := strings.TrimSpace(payload.Data.QRID)
		refID := strings.TrimSpace(payload.Data.ReferenceID)
		paidStatus = strings.ToUpper(strings.TrimSpace(payload.Data.Status))
		q := h.db.Model(&domain.Invoice{})
		if qrID != "" && refID != "" {
			q = q.Where("xendit_qr_id = ? OR invoice_number = ?", qrID, refID)
		} else if qrID != "" {
			q = q.Where("xendit_qr_id = ?", qrID)
		} else {
			q = q.Where("invoice_number = ?", refID)
		}
		if err := q.First(&inv).Error; err != nil {
			c.JSON(http.StatusNotFound, gin.H{"message": "Invoice QRIS tidak ditemukan"})
			return
		}
	} else {
		paidStatus = strings.ToUpper(strings.TrimSpace(payload.Status))
		q := h.db.Model(&domain.Invoice{})
		if payload.ID != "" {
			q = q.Where("xendit_invoice_id = ? OR invoice_number = ?", payload.ID, payload.ExternalID)
		} else {
			q = q.Where("invoice_number = ?", payload.ExternalID)
		}
		if err := q.First(&inv).Error; err != nil {
			c.JSON(http.StatusNotFound, gin.H{"message": "Invoice tidak ditemukan"})
			return
		}
	}

	if paidStatus == "PAID" || paidStatus == "SETTLED" || paidStatus == "COMPLETED" || paidStatus == "SUCCEEDED" {
		if err := billing.MarkInvoicePaid(h.db, &inv, time.Now()); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memperbarui status pembayaran"})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"received": true, "invoiceNumber": inv.InvoiceNumber}})
}
