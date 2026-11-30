package handler

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"loginrek-backend/internal/billing"
	"loginrek-backend/internal/config"
	"loginrek-backend/internal/database"
	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/mailer"
	"loginrek-backend/internal/middleware"
	"loginrek-backend/internal/push"
	"loginrek-backend/internal/storage"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

const (
	DeleteCompanyConfirmationText = "Saya bersedia menghapus profil perusahaan saya di SapaKerja, dan mengerti tidak dapat memulihkan lagi data perusahaan saya di SapaKerja jika telah saya hapus."
	TransferOwnerConfirmationText = "Saya bersedia memindahkan akses owner saya pada profil perusahaan saya di SapaKerja."
)

type CompanyHandler struct {
	db      *gorm.DB
	cfg     *config.Config
	storage storage.StorageService
	mailer  mailer.Sender
	xendit  billing.XenditClient
}

func NewCompanyHandler(db *gorm.DB, cfg *config.Config, store storage.StorageService, m mailer.Sender, x billing.XenditClient) *CompanyHandler {
	if m == nil {
		m = mailer.NewSender(cfg)
	}
	if x == nil {
		x = billing.NewXenditClient(cfg)
	}
	return &CompanyHandler{db: db, cfg: cfg, storage: store, mailer: m, xendit: x}
}

func randomHexToken(byteLen int) (string, error) {
	b := make([]byte, byteLen)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func (h *CompanyHandler) hashCreateAccountOTP(email, code string) string {
	mac := hmac.New(sha256.New, []byte(h.cfg.JWTSecret))
	mac.Write([]byte(domain.OTPPurposeCreateAccount + ":" + strings.ToLower(strings.TrimSpace(email)) + ":" + strings.TrimSpace(code)))
	return hex.EncodeToString(mac.Sum(nil))
}

func (h *CompanyHandler) hasLockedMembers(companyID uint) bool {
	var count int64
	h.db.Model(&domain.CompanyMember{}).
		Where("company_id = ? AND left_at IS NULL AND is_locked = ?", companyID, true).
		Count(&count)
	return count > 0
}

// ListPlans mengembalikan daftar paket aktif (UMKM, StartUp, dll.).
func (h *CompanyHandler) ListPlans(c *gin.Context) {
	var plans []domain.Plan
	if err := h.db.Where("is_active = ?", true).Order("price_per_employee asc").Find(&plans).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memuat daftar paket."})
		return
	}
	type planResp struct {
		ID               uint     `json:"id"`
		Code             string   `json:"code"`
		Name             string   `json:"name"`
		PricePerEmployee int64    `json:"pricePerEmployee"`
		FreeQuota        int      `json:"freeQuota"`
		Modules          []string `json:"modules"`
	}
	out := make([]planResp, 0, len(plans))
	for _, p := range plans {
		out = append(out, planResp{
			ID:               p.ID,
			Code:             p.Code,
			Name:             p.Name,
			PricePerEmployee: p.PricePerEmployee,
			FreeQuota:        p.FreeQuota,
			Modules:          p.Modules(),
		})
	}
	c.JSON(http.StatusOK, gin.H{"data": out})
}

// CreateCompany membuat profil perusahaan baru; pembuat otomatis menjadi Owner (PRD 6.1).
// Ditolak bila akun masih memiliki Personal Invoice belum lunas (PRD 3.2 & 6.6).
func (h *CompanyHandler) CreateCompany(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)

	var unpaidPersonal int64
	h.db.Model(&domain.Invoice{}).
		Where("owner_user_id = ? AND type = ? AND status IN ? AND total_amount > 0",
			user.ID, domain.InvoiceTypePersonal, []string{domain.InvoiceStatusUnpaid, domain.InvoiceStatusOverdue}).
		Count(&unpaidPersonal)
	if unpaidPersonal > 0 {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "UNPAID_PERSONAL_INVOICE",
			"message": "Anda masih memiliki Personal Invoice yang belum lunas. Lunasi tagihan pribadi terlebih dahulu sebelum membuat perusahaan baru.",
		})
		return
	}

	var req struct {
		Name                   string   `json:"name" binding:"required"`
		Slug                   string   `json:"slug" binding:"required"`
		Address                string   `json:"address"`
		Latitude               *float64 `json:"latitude"`
		Longitude              *float64 `json:"longitude"`
		PlanCode               string   `json:"planCode"`
		NPWP                   *string  `json:"npwp"`
		LogoURL                *string  `json:"logoUrl"`
		FollowNationalHolidays *bool    `json:"followNationalHolidays"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Nama dan slug perusahaan wajib diisi."})
		return
	}

	slug, err := domain.ValidateSlug(req.Slug)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
		return
	}

	// PRD 6.1: slug unik selamanya termasuk perusahaan yang sudah dihapus (Unscoped).
	var slugExists int64
	h.db.Unscoped().Model(&domain.Company{}).Where("slug = ?", slug).Count(&slugExists)
	if slugExists > 0 {
		c.JSON(http.StatusConflict, gin.H{"message": "Slug perusahaan sudah digunakan dan tidak dapat dipakai lagi."})
		return
	}

	planCode := strings.ToLower(strings.TrimSpace(req.PlanCode))
	if planCode == "" {
		planCode = domain.PlanCodeUMKM
	}
	var plan domain.Plan
	if err := h.db.Where("code = ? AND is_active = ?", planCode, true).First(&plan).Error; err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Paket tidak ditemukan atau tidak aktif."})
		return
	}

	followHolidays := true
	if req.FollowNationalHolidays != nil {
		followHolidays = *req.FollowNationalHolidays
	}

	var logoPtr *string
	if req.LogoURL != nil && strings.TrimSpace(*req.LogoURL) != "" {
		uploaded, err := h.processOptionalLogo(c, *req.LogoURL, slug)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
			return
		}
		logoPtr = uploaded
	}

	company := domain.Company{
		Name:                   strings.TrimSpace(req.Name),
		Slug:                   slug,
		Address:                strings.TrimSpace(req.Address),
		Latitude:               req.Latitude,
		Longitude:              req.Longitude,
		RadiusMeters:           200,
		Timezone:               "Asia/Jakarta",
		NPWP:                   req.NPWP,
		LogoURL:                logoPtr,
		FollowNationalHolidays: followHolidays,
		LateToleranceMinutes:   15,
		AutoCheckoutEnabled:    true,
		PlanID:                 plan.ID,
		OwnerID:                user.ID,
	}

	now := time.Now()
	todayStr, _ := getJakartaToday()
	err = h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&company).Error; err != nil {
			return err
		}
		member := domain.CompanyMember{
			CompanyID:    company.ID,
			UserID:       user.ID,
			Role:         domain.CompanyRoleOwner,
			EmployeeType: "Karyawan",
			JoinedAt:     now,
		}
		if err := tx.Create(&member).Error; err != nil {
			return err
		}
		return tx.Create(&domain.CompanyPlanHistory{
			CompanyID:       company.ID,
			PlanID:          plan.ID,
			EffectiveDate:   todayStr,
			ChangedByUserID: user.ID,
		}).Error
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat profil perusahaan."})
		return
	}

	company.Plan = &plan
	_ = database.RecordAudit(h.db, user.ID, &company.ID, "company", "company.create", "company", strconv.FormatUint(uint64(company.ID), 10), c.ClientIP(), map[string]any{
		"slug":     company.Slug,
		"planCode": plan.Code,
	})

	c.JSON(http.StatusCreated, gin.H{"data": company})
}

const maxCompanyLogoBytes = 5 << 20 // 5 MB

func (h *CompanyHandler) processLogoBytes(c *gin.Context, raw []byte, slug string) (string, error) {
	if len(raw) == 0 {
		return "", errors.New("File logo tidak boleh kosong.")
	}
	if len(raw) > maxCompanyLogoBytes {
		return "", errors.New("Ukuran gambar logo maksimal 5 MB.")
	}
	proc, err := storage.ProcessAndConvertToWebP(raw, h.cfg.ImageMaxWidth, h.cfg.ImageMaxHeight, h.cfg.ImageQuality)
	if err != nil {
		return "", errors.New("Format gambar logo tidak valid. Gunakan PNG, JPG, atau WEBP.")
	}
	name := fmt.Sprintf("logo_%s_%d.webp", slug, time.Now().UnixMilli())
	path, err := h.storage.UploadImage(c.Request.Context(), "logos", name, proc.Data, proc.ContentType)
	if err != nil {
		return "", errors.New("Gagal menyimpan logo perusahaan ke penyimpanan.")
	}
	return path, nil
}

func (h *CompanyHandler) processOptionalLogo(c *gin.Context, input, slug string) (*string, error) {
	trimmed := strings.TrimSpace(input)
	if trimmed == "" {
		return nil, nil
	}
	if strings.HasPrefix(trimmed, "data:image/") || strings.Contains(trimmed, ";base64,") {
		raw, err := storage.DecodeBase64OrBytes(trimmed)
		if err != nil {
			return nil, errors.New("Format data gambar logo tidak valid.")
		}
		path, err := h.processLogoBytes(c, raw, slug)
		if err != nil {
			return nil, err
		}
		return &path, nil
	}
	if strings.HasPrefix(trimmed, "/uploads/") || strings.HasPrefix(trimmed, "http://") || strings.HasPrefix(trimmed, "https://") {
		return &trimmed, nil
	}
	return nil, errors.New("Format logo perusahaan tidak didukung.")
}

// UploadLogo mengunggah atau mengganti logo profil perusahaan (Owner/Admin).
// Mendukung JSON ({ "logo": "data:image/..." } / { "logoUrl": "..." }) maupun multipart/form-data ("file" atau "logo").
func (h *CompanyHandler) UploadLogo(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var logoPath string
	ct := strings.ToLower(c.GetHeader("Content-Type"))
	if strings.HasPrefix(ct, "multipart/form-data") {
		fh, err := c.FormFile("file")
		if err != nil {
			fh, err = c.FormFile("logo")
		}
		if err != nil || fh == nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "File gambar logo wajib diunggah."})
			return
		}
		if fh.Size > maxCompanyLogoBytes {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Ukuran gambar logo maksimal 5 MB."})
			return
		}
		f, err := fh.Open()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Gagal membaca file logo."})
			return
		}
		defer f.Close()
		raw, err := io.ReadAll(io.LimitReader(f, maxCompanyLogoBytes+1))
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Gagal membaca file logo."})
			return
		}
		path, err := h.processLogoBytes(c, raw, company.Slug)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
			return
		}
		logoPath = path
	} else {
		var req struct {
			Logo    string `json:"logo"`
			LogoURL string `json:"logoUrl"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Payload logo tidak valid."})
			return
		}
		rawInput := strings.TrimSpace(req.Logo)
		if rawInput == "" {
			rawInput = strings.TrimSpace(req.LogoURL)
		}
		if rawInput == "" {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Gambar logo wajib diisi."})
			return
		}
		ptr, err := h.processOptionalLogo(c, rawInput, company.Slug)
		if err != nil || ptr == nil {
			msg := "Format gambar logo tidak valid."
			if err != nil {
				msg = err.Error()
			}
			c.JSON(http.StatusBadRequest, gin.H{"message": msg})
			return
		}
		logoPath = *ptr
	}

	if err := h.db.Model(&company).Update("logo_url", logoPath).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memperbarui logo perusahaan."})
		return
	}
	_ = database.RecordAudit(h.db, user.ID, &company.ID, "company", "company.logo.update", "company", strconv.FormatUint(uint64(company.ID), 10), c.ClientIP(), map[string]any{
		"logoUrl": logoPath,
	})

	h.db.Preload("Plan").First(&company, company.ID)
	c.JSON(http.StatusOK, gin.H{"data": company})
}

// DeleteLogo menghapus logo profil perusahaan sehingga kembali ke inisial (Owner/Admin).
func (h *CompanyHandler) DeleteLogo(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	if err := h.db.Model(&company).Update("logo_url", nil).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menghapus logo perusahaan."})
		return
	}
	_ = database.RecordAudit(h.db, user.ID, &company.ID, "company", "company.logo.delete", "company", strconv.FormatUint(uint64(company.ID), 10), c.ClientIP(), nil)

	h.db.Preload("Plan").First(&company, company.ID)
	c.JSON(http.StatusOK, gin.H{"data": company})
}

// GetCompany mengembalikan detail profil perusahaan pada konteks aktif.
func (h *CompanyHandler) GetCompany(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	c.JSON(http.StatusOK, gin.H{"data": company})
}

// UpdateCompany memperbarui profil perusahaan (Owner/Admin). Slug bersifat permanen dan ditolak bila diubah.
func (h *CompanyHandler) UpdateCompany(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		Name                   *string  `json:"name"`
		Slug                   *string  `json:"slug"`
		Address                *string  `json:"address"`
		Latitude               *float64 `json:"latitude"`
		Longitude              *float64 `json:"longitude"`
		NPWP                   *string  `json:"npwp"`
		LogoURL                *string  `json:"logoUrl"`
		RemoveLogo             bool     `json:"removeLogo"`
		FollowNationalHolidays *bool    `json:"followNationalHolidays"`
		LateToleranceMinutes   *int     `json:"lateToleranceMinutes"`
		AutoCheckoutEnabled    *bool    `json:"autoCheckoutEnabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format data tidak valid."})
		return
	}

	if req.Slug != nil && strings.TrimSpace(*req.Slug) != "" && strings.TrimSpace(*req.Slug) != company.Slug {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Slug perusahaan bersifat permanen dan tidak dapat diubah."})
		return
	}

	updates := map[string]any{}
	if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
		updates["name"] = strings.TrimSpace(*req.Name)
	}
	if req.Address != nil {
		updates["address"] = strings.TrimSpace(*req.Address)
	}
	if req.Latitude != nil {
		updates["latitude"] = *req.Latitude
	}
	if req.Longitude != nil {
		updates["longitude"] = *req.Longitude
	}
	if req.NPWP != nil {
		updates["npwp"] = req.NPWP
	}
	if req.RemoveLogo || (req.LogoURL != nil && strings.TrimSpace(*req.LogoURL) == "") {
		updates["logo_url"] = nil
	} else if req.LogoURL != nil {
		uploaded, err := h.processOptionalLogo(c, *req.LogoURL, company.Slug)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
			return
		}
		updates["logo_url"] = uploaded
	}
	if req.FollowNationalHolidays != nil {
		updates["follow_national_holidays"] = *req.FollowNationalHolidays
	}
	if req.LateToleranceMinutes != nil && *req.LateToleranceMinutes >= 0 && *req.LateToleranceMinutes <= 180 {
		updates["late_tolerance_minutes"] = *req.LateToleranceMinutes
	}
	if req.AutoCheckoutEnabled != nil {
		updates["auto_checkout_enabled"] = *req.AutoCheckoutEnabled
	}

	if len(updates) > 0 {
		if err := h.db.Model(&company).Updates(updates).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memperbarui profil perusahaan."})
			return
		}
		_ = database.RecordAudit(h.db, user.ID, &company.ID, "company", "company.update", "company", strconv.FormatUint(uint64(company.ID), 10), c.ClientIP(), updates)
	}

	h.db.Preload("Plan").First(&company, company.ID)
	c.JSON(http.StatusOK, gin.H{"data": company})
}

// DeleteCompany menghapus perusahaan secara soft-delete (slug tetap terkunci selamanya; wajib konfirmasi ketat PRD 3.2).
func (h *CompanyHandler) DeleteCompany(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		Confirmation string `json:"confirmation" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.Confirmation) != DeleteCompanyConfirmationText {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Kalimat konfirmasi penghapusan perusahaan tidak sesuai."})
		return
	}

	now := time.Now()
	// PRD 6.6: alihkan tagihan belum lunas & pemakaian bulan berjalan menjadi Personal Invoice atas akun Owner.
	personalInv, _ := billing.ConvertCompanyToPersonalInvoice(c.Request.Context(), h.db, h.xendit, company, now)

	err := h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&domain.CompanyMember{}).
			Where("company_id = ? AND left_at IS NULL", company.ID).
			Update("left_at", now).Error; err != nil {
			return err
		}
		return tx.Delete(&company).Error
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menghapus perusahaan."})
		return
	}

	_ = database.RecordAudit(h.db, user.ID, &company.ID, "company", "company.delete", "company", strconv.FormatUint(uint64(company.ID), 10), c.ClientIP(), map[string]any{
		"slug": company.Slug,
	})

	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"message":         "Perusahaan berhasil dihapus.",
		"personalInvoice": personalInv,
	}})
}

// TransferOwnership memindahkan peran Owner ke anggota aktif lain secara langsung; Owner lama menjadi Admin (PRD 3.2).
func (h *CompanyHandler) TransferOwnership(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)
	currentMember := c.MustGet("currentMember").(domain.CompanyMember)

	var req struct {
		TargetMemberID uint   `json:"targetMemberId" binding:"required"`
		Confirmation   string `json:"confirmation" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.Confirmation) != TransferOwnerConfirmationText {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Kalimat konfirmasi alih kepemilikan tidak sesuai."})
		return
	}

	var target domain.CompanyMember
	if err := h.db.Where("id = ? AND company_id = ? AND left_at IS NULL", req.TargetMemberID, company.ID).First(&target).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Anggota tujuan tidak ditemukan di perusahaan ini."})
		return
	}
	if target.ID == currentMember.ID {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Anda sudah menjadi Owner perusahaan ini."})
		return
	}

	err := h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&currentMember).Update("role", domain.CompanyRoleAdmin).Error; err != nil {
			return err
		}
		// Owner baru otomatis termasuk 5 karyawan pertama dan tidak terkunci (PRD 6.4).
		if err := tx.Model(&target).Updates(map[string]any{
			"role":      domain.CompanyRoleOwner,
			"is_locked": false,
		}).Error; err != nil {
			return err
		}
		// PRD 3.2: penagihan termasuk semua tagihan belum dibayar langsung berpindah ke Owner baru.
		if err := tx.Model(&domain.Invoice{}).
			Where("company_id = ? AND type = ? AND status IN ?", company.ID, domain.InvoiceTypeCorporate, []string{domain.InvoiceStatusUnpaid, domain.InvoiceStatusOverdue}).
			Update("owner_user_id", target.UserID).Error; err != nil {
			return err
		}
		return tx.Model(&company).Update("owner_id", target.UserID).Error
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengalihkan kepemilikan perusahaan."})
		return
	}

	_ = database.RecordAudit(h.db, user.ID, &company.ID, "company", "company.transfer_ownership", "company_member", strconv.FormatUint(uint64(target.ID), 10), c.ClientIP(), map[string]any{
		"oldOwnerUserId": user.ID,
		"newOwnerUserId": target.UserID,
	})

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message":        "Kepemilikan perusahaan berhasil dialihkan. Peran Anda kini menjadi Admin.",
			"newOwnerUserId": target.UserID,
		},
	})
}

// UpdateMemberRole mengangkat atau mencabut peran Admin (hanya Owner, PRD 3.2).
func (h *CompanyHandler) UpdateMemberRole(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	memberID, err := strconv.ParseUint(c.Param("memberId"), 10, 64)
	if err != nil || memberID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID anggota tidak valid."})
		return
	}

	var req struct {
		Role string `json:"role" binding:"required"` // admin | employee
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Peran wajib diisi."})
		return
	}
	newRole := strings.ToLower(strings.TrimSpace(req.Role))
	if newRole != domain.CompanyRoleAdmin && newRole != domain.CompanyRoleEmployee {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Peran hanya boleh 'admin' atau 'employee'."})
		return
	}

	var target domain.CompanyMember
	if err := h.db.Where("id = ? AND company_id = ? AND left_at IS NULL", uint(memberID), company.ID).First(&target).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Anggota tidak ditemukan."})
		return
	}
	if target.Role == domain.CompanyRoleOwner {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Peran Owner tidak dapat diubah lewat menu ini. Gunakan Alih Kepemilikan."})
		return
	}

	oldRole := target.Role
	if err := h.db.Model(&target).Update("role", newRole).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengubah peran anggota."})
		return
	}
	_ = database.RecordAudit(h.db, user.ID, &company.ID, "company", "member.update_role", "company_member", strconv.FormatUint(memberID, 10), c.ClientIP(), map[string]any{
		"oldRole": oldRole,
		"newRole": newRole,
	})

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"memberId": target.ID, "role": newRole}})
}

// RemoveMember mengeluarkan anggota dari perusahaan (PRD 3.2 & 5.3). Owner tidak dapat dikeluarkan.
func (h *CompanyHandler) RemoveMember(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	memberID, err := strconv.ParseUint(c.Param("memberId"), 10, 64)
	if err != nil || memberID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID anggota tidak valid."})
		return
	}

	var target domain.CompanyMember
	if err := h.db.Where("id = ? AND company_id = ? AND left_at IS NULL", uint(memberID), company.ID).First(&target).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Anggota tidak ditemukan."})
		return
	}
	if target.Role == domain.CompanyRoleOwner {
		c.JSON(http.StatusForbidden, gin.H{"message": "Owner tidak dapat dikeluarkan dari perusahaan."})
		return
	}

	now := time.Now()
	if err := h.db.Model(&target).Update("left_at", now).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengeluarkan anggota."})
		return
	}
	_ = database.RecordAudit(h.db, user.ID, &company.ID, "company", "member.remove", "company_member", strconv.FormatUint(memberID, 10), c.ClientIP(), map[string]any{
		"removedUserId": target.UserID,
	})

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Anggota berhasil dikeluarkan dari perusahaan."}})
}

// InviteByEmail mengirim undangan ke alamat email (Cara 1, PRD 5.3).
func (h *CompanyHandler) InviteByEmail(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	if h.hasLockedMembers(company.ID) {
		c.JSON(http.StatusForbidden, gin.H{"code": "BILLING_LOCKED", "message": "Tidak dapat menambah karyawan baru selama ada tagihan jatuh tempo yang belum lunas."})
		return
	}

	var req struct {
		Email string `json:"email" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email wajib diisi."})
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !strings.Contains(email, "@") || domain.IsCompanyAliasEmail(email) {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email tidak dapat menerima undangan email. Gunakan tautan undangan untuk akun internal perusahaan."})
		return
	}

	inv, err := h.createEmailInvitation(c, company, user.ID, email)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat undangan email."})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": inv})
}

func (h *CompanyHandler) buildInviteURL(token string) string {
	base := strings.TrimRight(strings.TrimSpace(h.cfg.AppWebURL), "/")
	if base == "" && len(h.cfg.CORSOrigins) > 0 {
		base = strings.TrimRight(strings.TrimSpace(h.cfg.CORSOrigins[0]), "/")
	}
	if base == "" {
		base = "http://localhost:5173"
	}
	return fmt.Sprintf("%s/invite/%s", base, token)
}

func (h *CompanyHandler) createEmailInvitation(c *gin.Context, company domain.Company, inviterID uint, email string) (*domain.CompanyInvitation, error) {
	tok, err := randomHexToken(24)
	if err != nil {
		return nil, err
	}
	inv := domain.CompanyInvitation{
		CompanyID:       company.ID,
		InvitedByUserID: inviterID,
		Type:            domain.InvitationTypeEmail,
		Email:           email,
		Token:           tok,
		InviteURL:       h.buildInviteURL(tok),
		Role:            domain.CompanyRoleEmployee,
		ExpiresAt:       time.Now().Add(7 * 24 * time.Hour),
	}
	if err := h.db.Create(&inv).Error; err != nil {
		return nil, err
	}
	_ = h.mailer.Send(
		c.Request.Context(),
		email,
		fmt.Sprintf("Undangan Bergabung ke %s di SapaKerja", company.Name),
		fmt.Sprintf(
			"Anda diundang bergabung ke perusahaan %s di SapaKerja.\n\nBuka tautan berikut untuk menerima undangan:\n%s\n\nJika Anda belum memiliki akun SapaKerja, silakan daftar menggunakan email ini dan Anda akan otomatis bergabung ke %s.",
			company.Name,
			inv.InviteURL,
			company.Name,
		),
	)

	// Bila penerima sudah memiliki akun SapaKerja, kirimkan juga notifikasi in-app & push notification.
	var invitedUser domain.User
	if err := h.db.Where("LOWER(email) = ?", email).First(&invitedUser).Error; err == nil {
		cid := company.ID
		title := fmt.Sprintf("Undangan Bergabung ke %s", company.Name)
		body := fmt.Sprintf("Anda diundang bergabung ke perusahaan %s di SapaKerja. Buka Notifikasi atau Ruang Kerja untuk menerima undangan.", company.Name)
		_ = h.db.Create(&domain.InAppNotification{
			UserID:    invitedUser.ID,
			CompanyID: &cid,
			Type:      domain.NotifTypeCompanyInvitation,
			Title:     title,
			Body:      body,
		}).Error
		push.SendAsync(invitedUser.ExpoPushToken, title, body, map[string]any{
			"type":      domain.NotifTypeCompanyInvitation,
			"companyId": company.ID,
			"token":     inv.Token,
		})
	}
	return &inv, nil
}

// CreateInviteLink membuat tautan undangan berlaku 1 hari & tidak dapat dicabut (Cara 2, PRD 5.3).
func (h *CompanyHandler) CreateInviteLink(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	if h.hasLockedMembers(company.ID) {
		c.JSON(http.StatusForbidden, gin.H{"code": "BILLING_LOCKED", "message": "Tidak dapat membuat tautan undangan selama ada tagihan jatuh tempo yang belum lunas."})
		return
	}

	tok, err := randomHexToken(24)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat token undangan."})
		return
	}
	inv := domain.CompanyInvitation{
		CompanyID:       company.ID,
		InvitedByUserID: user.ID,
		Type:            domain.InvitationTypeLink,
		Token:           tok,
		InviteURL:       h.buildInviteURL(tok),
		Role:            domain.CompanyRoleEmployee,
		ExpiresAt:       time.Now().Add(24 * time.Hour), // PRD 5.3: berlaku 1 hari
	}
	if err := h.db.Create(&inv).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan tautan undangan."})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": inv})
}

// ListInvitations menampilkan daftar undangan aktif milik perusahaan.
func (h *CompanyHandler) ListInvitations(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	var list []domain.CompanyInvitation
	h.db.Where("company_id = ? AND expires_at > ? AND declined_at IS NULL", company.ID, time.Now()).
		Order("id desc").
		Find(&list)
	for i := range list {
		list[i].InviteURL = h.buildInviteURL(list[i].Token)
	}
	c.JSON(http.StatusOK, gin.H{"data": list})
}

// ListMyInvitations menampilkan daftar undangan email aktif yang ditujukan ke akun user yang sedang login.
func (h *CompanyHandler) ListMyInvitations(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	email := strings.ToLower(strings.TrimSpace(user.Email))

	type incomingItem struct {
		ID              uint      `json:"id"`
		CompanyID       uint      `json:"companyId"`
		CompanyName     string    `json:"companyName"`
		CompanySlug     string    `json:"companySlug"`
		CompanyLogoURL  *string   `json:"companyLogoUrl"`
		Token           string    `json:"token"`
		InviteURL       string    `json:"inviteUrl"`
		Role            string    `json:"role"`
		ExpiresAt       time.Time `json:"expiresAt"`
		CreatedAt       time.Time `json:"createdAt"`
		IsBillingLocked bool      `json:"isBillingLocked"`
	}

	if email == "" || domain.IsCompanyAliasEmail(email) {
		c.JSON(http.StatusOK, gin.H{"data": []incomingItem{}})
		return
	}

	var list []domain.CompanyInvitation
	h.db.Preload("Company").
		Where("type = ? AND LOWER(email) = ? AND accepted_at IS NULL AND declined_at IS NULL AND expires_at > ?", domain.InvitationTypeEmail, email, time.Now()).
		Order("id desc").
		Find(&list)

	// Filter perusahaan yang sudah diikuti user (bila ada duplikat undangan) agar tidak membingungkan.
	var activeMembers []domain.CompanyMember
	h.db.Where("user_id = ? AND left_at IS NULL", user.ID).Find(&activeMembers)
	memberCompanySet := make(map[uint]struct{}, len(activeMembers))
	for _, m := range activeMembers {
		memberCompanySet[m.CompanyID] = struct{}{}
	}

	seenCompanies := make(map[uint]struct{})
	out := make([]incomingItem, 0, len(list))
	for _, inv := range list {
		if inv.Company == nil || inv.Company.DeletedAt.Valid {
			continue
		}
		if _, already := memberCompanySet[inv.CompanyID]; already {
			continue
		}
		if _, dup := seenCompanies[inv.CompanyID]; dup {
			continue
		}
		seenCompanies[inv.CompanyID] = struct{}{}
		out = append(out, incomingItem{
			ID:              inv.ID,
			CompanyID:       inv.Company.ID,
			CompanyName:     inv.Company.Name,
			CompanySlug:     inv.Company.Slug,
			CompanyLogoURL:  inv.Company.LogoURL,
			Token:           inv.Token,
			InviteURL:       h.buildInviteURL(inv.Token),
			Role:            inv.Role,
			ExpiresAt:       inv.ExpiresAt,
			CreatedAt:       inv.CreatedAt,
			IsBillingLocked: h.hasLockedMembers(inv.CompanyID),
		})
	}
	c.JSON(http.StatusOK, gin.H{"data": out})
}

// DeclineInvitation menolak undangan email masuk milik user yang sedang login.
func (h *CompanyHandler) DeclineInvitation(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	token := strings.TrimSpace(c.Param("token"))
	if token == "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Token undangan wajib diisi."})
		return
	}

	var inv domain.CompanyInvitation
	if err := h.db.Preload("Company").Where("token = ?", token).First(&inv).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Undangan tidak ditemukan."})
		return
	}
	if inv.Type != domain.InvitationTypeEmail {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Hanya undangan email yang dapat ditolak."})
		return
	}
	if !strings.EqualFold(inv.Email, user.Email) {
		c.JSON(http.StatusForbidden, gin.H{"message": "Undangan ini ditujukan untuk alamat email lain."})
		return
	}
	if inv.AcceptedAt != nil {
		c.JSON(http.StatusConflict, gin.H{"message": "Undangan ini sudah diterima."})
		return
	}

	compName := "perusahaan"
	if inv.Company != nil && strings.TrimSpace(inv.Company.Name) != "" {
		compName = inv.Company.Name
	}

	now := time.Now()
	_ = h.db.Transaction(func(tx *gorm.DB) error {
		// Tolak juga seluruh undangan email duplikat dari perusahaan yang sama untuk email ini.
		if err := tx.Model(&domain.CompanyInvitation{}).
			Where("company_id = ? AND type = ? AND LOWER(email) = ? AND accepted_at IS NULL AND declined_at IS NULL", inv.CompanyID, domain.InvitationTypeEmail, strings.ToLower(inv.Email)).
			Update("declined_at", now).Error; err != nil {
			return err
		}
		if err := tx.Model(&domain.InAppNotification{}).
			Where("user_id = ? AND company_id = ? AND type = ? AND read_at IS NULL", user.ID, inv.CompanyID, domain.NotifTypeCompanyInvitation).
			Update("read_at", now).Error; err != nil {
			return err
		}
		cid := inv.CompanyID
		return tx.Create(&domain.InAppNotification{
			UserID:    user.ID,
			CompanyID: &cid,
			Type:      domain.NotifTypeInvitationDeclined,
			Title:     fmt.Sprintf("Undangan Ditolak — %s", compName),
			Body:      fmt.Sprintf("Anda menolak undangan bergabung ke %s.", compName),
			ReadAt:    &now,
		}).Error
	})

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Undangan berhasil ditolak."}})
}

// PreviewInvitation mengembalikan info publik aman untuk halaman penerima tautan /invite/:token sebelum login.
func (h *CompanyHandler) PreviewInvitation(c *gin.Context) {
	token := strings.TrimSpace(c.Param("token"))
	if token == "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Token undangan tidak valid."})
		return
	}

	var inv domain.CompanyInvitation
	if err := h.db.Preload("Company").Where("token = ?", token).First(&inv).Error; err != nil || inv.Company == nil {
		c.JSON(http.StatusNotFound, gin.H{"code": "INVITATION_NOT_FOUND", "message": "Undangan tidak ditemukan."})
		return
	}
	if time.Now().After(inv.ExpiresAt) {
		c.JSON(http.StatusGone, gin.H{"code": "INVITATION_EXPIRED", "message": "Tautan undangan sudah kedaluwarsa."})
		return
	}
	if inv.Type == domain.InvitationTypeEmail && inv.DeclinedAt != nil {
		c.JSON(http.StatusGone, gin.H{"code": "INVITATION_DECLINED", "message": "Undangan email ini telah ditolak."})
		return
	}
	if inv.Type == domain.InvitationTypeEmail && inv.AcceptedAt != nil {
		c.JSON(http.StatusConflict, gin.H{"code": "INVITATION_ACCEPTED", "message": "Undangan email ini sudah digunakan."})
		return
	}
	if h.hasLockedMembers(inv.CompanyID) {
		c.JSON(http.StatusForbidden, gin.H{"code": "BILLING_LOCKED", "message": "Perusahaan ini sedang tidak dapat menerima anggota baru karena tagihan belum lunas."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"token":          inv.Token,
			"inviteUrl":      h.buildInviteURL(inv.Token),
			"type":           inv.Type,
			"invitedEmail":   inv.Email,
			"expiresAt":      inv.ExpiresAt,
			"companyId":      inv.Company.ID,
			"companyName":    inv.Company.Name,
			"companySlug":    inv.Company.Slug,
			"companyLogoUrl": inv.Company.LogoURL,
		},
	})
}

// JoinByInvitation menerima undangan (email maupun tautan) dan langsung bergabung ke perusahaan.
func (h *CompanyHandler) JoinByInvitation(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	token := strings.TrimSpace(c.Param("token"))
	if token == "" {
		var body struct {
			Token string `json:"token"`
		}
		_ = c.ShouldBindJSON(&body)
		token = strings.TrimSpace(body.Token)
	}
	if token == "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Token undangan wajib diisi."})
		return
	}

	var inv domain.CompanyInvitation
	if err := h.db.Preload("Company").Where("token = ?", token).First(&inv).Error; err != nil || inv.Company == nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Undangan tidak ditemukan."})
		return
	}
	if time.Now().After(inv.ExpiresAt) {
		c.JSON(http.StatusGone, gin.H{"message": "Undangan sudah kedaluwarsa."})
		return
	}
	if inv.Type == domain.InvitationTypeEmail {
		if !strings.EqualFold(inv.Email, user.Email) {
			c.JSON(http.StatusForbidden, gin.H{"message": "Undangan ini ditujukan untuk alamat email lain."})
			return
		}
		if inv.DeclinedAt != nil {
			c.JSON(http.StatusGone, gin.H{"code": "INVITATION_DECLINED", "message": "Undangan email ini telah ditolak."})
			return
		}
		if inv.AcceptedAt != nil {
			var existing domain.CompanyMember
			if err := h.db.Where("company_id = ? AND user_id = ? AND left_at IS NULL", inv.CompanyID, user.ID).First(&existing).Error; err == nil {
				c.JSON(http.StatusOK, gin.H{
					"data": gin.H{
						"member": existing,
						"company": gin.H{
							"id":      inv.Company.ID,
							"name":    inv.Company.Name,
							"slug":    inv.Company.Slug,
							"logoUrl": inv.Company.LogoURL,
						},
						"alreadyMember": true,
					},
				})
				return
			}
			c.JSON(http.StatusConflict, gin.H{"message": "Undangan email ini sudah digunakan."})
			return
		}
	}

	// PRD 6.4: tautan undangan yang masih berlaku tidak dapat dipakai selama ada keanggotaan terkunci.
	if h.hasLockedMembers(inv.CompanyID) {
		c.JSON(http.StatusForbidden, gin.H{"code": "BILLING_LOCKED", "message": "Perusahaan ini sedang tidak dapat menerima anggota baru karena tagihan belum lunas."})
		return
	}

	companyInfo := gin.H{
		"id":      inv.Company.ID,
		"name":    inv.Company.Name,
		"slug":    inv.Company.Slug,
		"logoUrl": inv.Company.LogoURL,
	}

	// Cek apakah sudah anggota aktif.
	var existing domain.CompanyMember
	if err := h.db.Where("company_id = ? AND user_id = ? AND left_at IS NULL", inv.CompanyID, user.ID).First(&existing).Error; err == nil {
		c.JSON(http.StatusOK, gin.H{"data": gin.H{"member": existing, "company": companyInfo, "alreadyMember": true}})
		return
	}

	now := time.Now()
	member := domain.CompanyMember{
		CompanyID:    inv.CompanyID,
		UserID:       user.ID,
		Role:         domain.CompanyRoleEmployee,
		EmployeeType: "Karyawan",
		JoinedAt:     now,
	}
	type managerPush struct {
		token *string
		title string
		body  string
	}
	var linkPushes []managerPush

	err := h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&member).Error; err != nil {
			return err
		}
		if inv.Type == domain.InvitationTypeEmail {
			if err := tx.Model(&domain.CompanyInvitation{}).
				Where("company_id = ? AND type = ? AND LOWER(email) = ? AND accepted_at IS NULL AND declined_at IS NULL", inv.CompanyID, domain.InvitationTypeEmail, strings.ToLower(inv.Email)).
				Update("accepted_at", now).Error; err != nil {
				return err
			}
			_ = tx.Model(&domain.InAppNotification{}).
				Where("user_id = ? AND company_id = ? AND type = ? AND read_at IS NULL", user.ID, inv.CompanyID, domain.NotifTypeCompanyInvitation).
				Update("read_at", now).Error
		}
		// Simpan riwayat permanen penerimaan undangan di notifikasi penerima (email maupun tautan).
		cidSelf := inv.CompanyID
		_ = tx.Create(&domain.InAppNotification{
			UserID:    user.ID,
			CompanyID: &cidSelf,
			Type:      domain.NotifTypeInvitationAccepted,
			Title:     fmt.Sprintf("Undangan Diterima — %s", inv.Company.Name),
			Body:      fmt.Sprintf("Anda telah bergabung ke %s sebagai Karyawan.", inv.Company.Name),
			ReadAt:    &now,
		}).Error
		// PRD 5.3: jika bergabung lewat tautan, beri notifikasi ke semua Owner & Admin.
		if inv.Type == domain.InvitationTypeLink {
			var managers []domain.CompanyMember
			tx.Preload("User").Where("company_id = ? AND left_at IS NULL AND role IN ?", inv.CompanyID, []string{domain.CompanyRoleOwner, domain.CompanyRoleAdmin}).
				Find(&managers)
			for _, mgr := range managers {
				cid := inv.CompanyID
				notifBody := fmt.Sprintf("%s (%s) bergabung ke %s melalui tautan undangan.", user.FullName, user.Email, inv.Company.Name)
				_ = tx.Create(&domain.InAppNotification{
					UserID:    mgr.UserID,
					CompanyID: &cid,
					Type:      domain.NotifTypeMemberJoinedLink,
					Title:     "Anggota Baru Bergabung via Tautan",
					Body:      notifBody,
				}).Error
				if mgr.User != nil && mgr.User.ExpoPushToken != nil {
					linkPushes = append(linkPushes, managerPush{
						token: mgr.User.ExpoPushToken,
						title: fmt.Sprintf("[%s] Anggota Baru Bergabung", inv.Company.Name),
						body:  notifBody,
					})
				}
			}
		}
		return nil
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal bergabung ke perusahaan."})
		return
	}
	for _, p := range linkPushes {
		push.SendAsyncWithChannel(p.token, push.ChannelAlarm, push.SoundAlarm, p.title, p.body, map[string]any{
			"type":      domain.NotifTypeMemberJoinedLink,
			"companyId": inv.CompanyID,
		})
	}

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"member": member, "company": companyInfo, "alreadyMember": false}})
}

// RequestCreateAccountOTP mengirim OTP verifikasi ke email umum karyawan saat Owner/Admin memakai "Buatkan akun" (PRD 5.3).
func (h *CompanyHandler) RequestCreateAccountOTP(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	if h.hasLockedMembers(company.ID) {
		c.JSON(http.StatusForbidden, gin.H{"code": "BILLING_LOCKED", "message": "Tidak dapat menambah karyawan baru selama ada tagihan jatuh tempo yang belum lunas."})
		return
	}

	var req struct {
		Email string `json:"email" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email wajib diisi."})
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !strings.Contains(email, "@") || domain.IsCompanyAliasEmail(email) {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Gunakan email umum yang valid."})
		return
	}

	var existing domain.User
	if err := h.db.Where("LOWER(email) = ?", email).First(&existing).Error; err == nil {
		c.JSON(http.StatusConflict, gin.H{"code": "USER_ALREADY_EXISTS", "message": "Email sudah terdaftar di SapaKerja. Gunakan pengiriman undangan."})
		return
	}

	code, err := generateNumericOTP()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat kode verifikasi."})
		return
	}
	now := time.Now()
	_ = h.db.Model(&domain.VerificationCode{}).
		Where("LOWER(email) = ? AND purpose = ? AND used_at IS NULL", email, domain.OTPPurposeCreateAccount).
		Update("used_at", now).Error

	rec := domain.VerificationCode{
		Email:     email,
		UserID:    &user.ID,
		Purpose:   domain.OTPPurposeCreateAccount,
		CodeHash:  h.hashCreateAccountOTP(email, code),
		ExpiresAt: now.Add(otpTTL),
	}
	if err := h.db.Create(&rec).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan kode verifikasi."})
		return
	}
	_ = h.mailer.Send(
		c.Request.Context(),
		email,
		fmt.Sprintf("Kode Verifikasi Pembuatan Akun SapaKerja (%s)", company.Name),
		fmt.Sprintf("Kode verifikasi pembuatan akun Anda oleh %s adalah: %s (berlaku 10 menit).", company.Name, code),
	)

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Kode verifikasi telah dikirim ke email karyawan."}})
}

// CreateMemberAccount membuatkan akun karyawan (Cara 3, PRD 5.3): email umum (wajib OTP) atau @[slug].sapakerja.com (tanpa OTP).
// Bila email sudah terdaftar, otomatis mengirim undangan email ke akun tersebut.
func (h *CompanyHandler) CreateMemberAccount(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	if h.hasLockedMembers(company.ID) {
		c.JSON(http.StatusForbidden, gin.H{"code": "BILLING_LOCKED", "message": "Tidak dapat menambah karyawan baru selama ada tagihan jatuh tempo yang belum lunas."})
		return
	}

	var req struct {
		FullName     string  `json:"fullName" binding:"required"`
		EmailType    string  `json:"emailType" binding:"required"` // general | company_alias
		Email        string  `json:"email"`                        // untuk general
		Username     string  `json:"username"`                     // untuk company_alias -> <username>@[slug].sapakerja.com
		Password     string  `json:"password" binding:"required"`
		OTPCode      string  `json:"otpCode"` // wajib untuk general
		JobTitle     *string `json:"jobTitle"`
		Department   *string `json:"department"`
		EmployeeType string  `json:"employeeType"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Data pembuatan akun tidak lengkap."})
		return
	}
	if len(req.Password) < 6 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Kata sandi pertama minimal 6 karakter."})
		return
	}

	emailType := strings.ToLower(strings.TrimSpace(req.EmailType))
	var targetEmail string
	var managedByCompanyID *uint

	switch emailType {
	case "company_alias":
		uname := strings.ToLower(strings.TrimSpace(req.Username))
		uname = strings.ReplaceAll(uname, " ", ".")
		if uname == "" || strings.Contains(uname, "@") {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Username untuk email perusahaan tidak valid."})
			return
		}
		targetEmail = fmt.Sprintf("%s@%s.sapakerja.com", uname, company.Slug)
		cid := company.ID
		managedByCompanyID = &cid
	case "general":
		targetEmail = strings.ToLower(strings.TrimSpace(req.Email))
		if !strings.Contains(targetEmail, "@") || domain.IsCompanyAliasEmail(targetEmail) {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Alamat email umum tidak valid."})
			return
		}
	default:
		c.JSON(http.StatusBadRequest, gin.H{"message": "emailType harus 'general' atau 'company_alias'."})
		return
	}

	// PRD 5.3: bila email sudah terdaftar, kirim undangan ke akun tersebut, bukan membuat akun baru.
	var existingUser domain.User
	if err := h.db.Where("LOWER(email) = ?", targetEmail).First(&existingUser).Error; err == nil {
		if emailType == "company_alias" {
			c.JSON(http.StatusConflict, gin.H{"message": "Email perusahaan tersebut sudah terdaftar."})
			return
		}
		inv, err := h.createEmailInvitation(c, company, actor.ID, targetEmail)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengirim undangan ke akun yang sudah terdaftar."})
			return
		}
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"action":     "invited_existing_user",
				"invitation": inv,
				"message":    "Email sudah memiliki akun SapaKerja. Undangan bergabung telah dikirim ke email tersebut.",
			},
		})
		return
	}

	// Bila email umum: wajib verifikasi OTP yang dimasukkan Owner/Admin.
	var verifiedAt *time.Time
	if emailType == "general" {
		if strings.TrimSpace(req.OTPCode) == "" {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Kode verifikasi email wajib diisi untuk pembuatan akun email umum."})
			return
		}
		var rec domain.VerificationCode
		err := h.db.Where("LOWER(email) = ? AND purpose = ? AND used_at IS NULL", targetEmail, domain.OTPPurposeCreateAccount).
			Order("id desc").
			First(&rec).Error
		if err != nil || time.Now().After(rec.ExpiresAt) || rec.Attempts >= otpMaxAttempts {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Kode verifikasi tidak valid atau sudah kedaluwarsa."})
			return
		}
		expected := h.hashCreateAccountOTP(targetEmail, req.OTPCode)
		if !hmac.Equal([]byte(rec.CodeHash), []byte(expected)) {
			_ = h.db.Model(&rec).Update("attempts", gorm.Expr("attempts + 1")).Error
			c.JSON(http.StatusBadRequest, gin.H{"message": "Kode verifikasi tidak cocok."})
			return
		}
		now := time.Now()
		_ = h.db.Model(&rec).Update("used_at", now).Error
		verifiedAt = &now
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memproses kata sandi."})
		return
	}

	empType := req.EmployeeType
	if empType == "" {
		empType = "Karyawan"
	}

	newUser := domain.User{
		FullName:           strings.TrimSpace(req.FullName),
		Email:              targetEmail,
		Password:           string(hash),
		EmployeeType:       empType,
		PlatformRole:       domain.PlatformRoleNone,
		EmailVerifiedAt:    verifiedAt,
		MustChangePassword: true, // PRD 5.3: wajib ganti kata sandi saat login pertama
		ManagedByCompanyID: managedByCompanyID,
	}

	var member domain.CompanyMember
	now := time.Now()
	err = h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&newUser).Error; err != nil {
			return err
		}
		member = domain.CompanyMember{
			CompanyID:    company.ID,
			UserID:       newUser.ID,
			Role:         domain.CompanyRoleEmployee,
			JobTitle:     req.JobTitle,
			Department:   req.Department,
			EmployeeType: empType,
			JoinedAt:     now,
		}
		return tx.Create(&member).Error
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat akun karyawan."})
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"data": gin.H{
			"action": "created_account",
			"user":   newUser.ToResponse(),
			"member": member,
		},
	})
}

// ResetMemberPassword mereset kata sandi akun @[slug].sapakerja.com oleh Owner/Admin perusahaan asal (PRD 5.3).
func (h *CompanyHandler) ResetMemberPassword(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	memberID, err := strconv.ParseUint(c.Param("memberId"), 10, 64)
	if err != nil || memberID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID anggota tidak valid."})
		return
	}
	var req struct {
		NewPassword string `json:"newPassword" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || len(req.NewPassword) < 6 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Kata sandi baru minimal 6 karakter."})
		return
	}

	var target domain.CompanyMember
	if err := h.db.Preload("User").Where("id = ? AND company_id = ? AND left_at IS NULL", uint(memberID), company.ID).First(&target).Error; err != nil || target.User == nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Anggota tidak ditemukan."})
		return
	}

	// PRD 5.3: hanya boleh bila email masih @[slug].sapakerja.com milik perusahaan asal & belum link Google/Apple.
	expectedSuffix := "@" + company.Slug + ".sapakerja.com"
	if !strings.HasSuffix(strings.ToLower(target.User.Email), expectedSuffix) ||
		target.User.ManagedByCompanyID == nil || *target.User.ManagedByCompanyID != company.ID {
		c.JSON(http.StatusForbidden, gin.H{"message": "Reset kata sandi oleh perusahaan tidak diizinkan untuk akun ini."})
		return
	}
	var linkedOAuth int64
	h.db.Model(&domain.UserIdentity{}).Where("user_id = ?", target.User.ID).Count(&linkedOAuth)
	if linkedOAuth > 0 {
		c.JSON(http.StatusForbidden, gin.H{"message": "Akun ini sudah menautkan Google/Apple sehingga reset kata sandi bersifat personal."})
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memproses kata sandi baru."})
		return
	}
	if err := h.db.Model(target.User).Updates(map[string]any{
		"password":             string(hash),
		"must_change_password": true,
	}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan kata sandi baru."})
		return
	}
	_ = middleware.RevokeAllUserSessions(h.db, target.User.ID)
	_ = database.RecordAudit(h.db, actor.ID, &company.ID, "company", "member.reset_password", "user", strconv.FormatUint(uint64(target.User.ID), 10), c.ClientIP(), nil)

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Kata sandi karyawan berhasil direset. Semua sesi lama telah dicabut."}})
}

// ListNotifications mengembalikan daftar notifikasi aplikasi untuk user aktif.
// Mendukung filter opsional ?companyId=<id> agar riwayat notifikasi terisolasi per perusahaan aktif.
func (h *CompanyHandler) ListNotifications(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	q := h.db.Preload("Company").Where("user_id = ?", user.ID)

	if cidStr := strings.TrimSpace(c.Query("companyId")); cidStr != "" {
		cid, err := strconv.ParseUint(cidStr, 10, 64)
		if err != nil || cid == 0 {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Parameter companyId tidak valid."})
			return
		}
		var member domain.CompanyMember
		if err := h.db.Where("company_id = ? AND user_id = ? AND left_at IS NULL", uint(cid), user.ID).First(&member).Error; err != nil {
			c.JSON(http.StatusForbidden, gin.H{"message": "Anda bukan anggota aktif perusahaan tersebut."})
			return
		}
		q = q.Where("company_id = ? OR company_id IS NULL", uint(cid))
	}

	var list []domain.InAppNotification
	q.Order("id desc").Limit(50).Find(&list)
	for i := range list {
		if list[i].Company != nil {
			list[i].CompanyName = list[i].Company.Name
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": list})
}

// MarkNotificationRead menandai satu notifikasi aplikasi milik user aktif sebagai sudah dibaca.
func (h *CompanyHandler) MarkNotificationRead(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	id, err := strconv.ParseUint(c.Param("notificationId"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID notifikasi tidak valid."})
		return
	}
	now := time.Now()
	_ = h.db.Model(&domain.InAppNotification{}).
		Where("id = ? AND user_id = ? AND read_at IS NULL", uint(id), user.ID).
		Update("read_at", now).Error
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"id": uint(id), "readAt": now}})
}
