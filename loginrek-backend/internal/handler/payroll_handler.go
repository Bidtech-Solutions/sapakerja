package handler

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"

	"loginrek-backend/internal/database"
	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/export"
	"loginrek-backend/internal/push"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type PayrollHandler struct {
	db *gorm.DB
}

func NewPayrollHandler(db *gorm.DB) *PayrollHandler {
	return &PayrollHandler{db: db}
}

type payrollItemInput struct {
	Kind        string  `json:"kind"`        // earning | deduction
	CalcType    string  `json:"calcType"`    // fixed | percentage
	Name        string  `json:"name"`
	Description string  `json:"description"`
	Amount      int64   `json:"amount"`     // rupiah untuk fixed
	Percentage  float64 `json:"percentage"` // persen untuk percentage (dihitung dari total pendapatan)
}

func (h *PayrollHandler) ListTemplates(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	var list []domain.PayrollTemplate
	h.db.Where("company_id = ?", company.ID).Order("id desc").Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

func (h *PayrollHandler) CreateTemplate(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		Name  string             `json:"name" binding:"required"`
		Items []payrollItemInput `json:"items" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || len(req.Items) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Nama template dan minimal 1 komponen gaji wajib diisi."})
		return
	}

	raw, err := json.Marshal(req.Items)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format komponen gaji tidak valid."})
		return
	}

	tpl := domain.PayrollTemplate{
		CompanyID:       company.ID,
		Name:            strings.TrimSpace(req.Name),
		ItemsJSON:       string(raw),
		CreatedByUserID: actor.ID,
	}
	if err := h.db.Create(&tpl).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan template penggajian."})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": tpl})
}

func (h *PayrollHandler) DeleteTemplate(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	tplID, err := strconv.ParseUint(c.Param("templateId"), 10, 64)
	if err != nil || tplID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID template tidak valid."})
		return
	}
	h.db.Where("id = ? AND company_id = ?", uint(tplID), company.ID).Delete(&domain.PayrollTemplate{})
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Template penggajian dihapus."}})
}

// CreatePayslip membuat slip gaji bulanan (bisa dari komponen langsung atau templateId, PRD 6.3).
func (h *PayrollHandler) CreatePayslip(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		UserID     uint               `json:"userId" binding:"required"`
		Period     string             `json:"period" binding:"required"` // YYYY-MM
		TemplateID *uint              `json:"templateId"`
		Items      []payrollItemInput `json:"items"`
		Notes      string             `json:"notes"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "userId dan period (YYYY-MM) wajib diisi."})
		return
	}
	if len(req.Period) != 7 || req.Period[4] != '-' {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format period harus YYYY-MM."})
		return
	}

	// Pastikan target adalah anggota perusahaan ini (isolasi tenant).
	var member domain.CompanyMember
	if err := h.db.Where("company_id = ? AND user_id = ?", company.ID, req.UserID).First(&member).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Karyawan tidak terdaftar di perusahaan ini."})
		return
	}

	itemsInput := req.Items
	if len(itemsInput) == 0 && req.TemplateID != nil {
		var tpl domain.PayrollTemplate
		if err := h.db.Where("id = ? AND company_id = ?", *req.TemplateID, company.ID).First(&tpl).Error; err != nil {
			c.JSON(http.StatusNotFound, gin.H{"message": "Template penggajian tidak ditemukan."})
			return
		}
		if err := json.Unmarshal([]byte(tpl.ItemsJSON), &itemsInput); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Data template rusak."})
			return
		}
	}
	if len(itemsInput) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Minimal satu komponen pendapatan/potongan wajib diisi."})
		return
	}

	// 1. Hitung total pendapatan dulu (potongan persentase dihitung dari total pendapatan, PRD 6.3).
	var totalEarnings int64
	built := make([]domain.PayslipItem, 0, len(itemsInput))
	for _, it := range itemsInput {
		kind := strings.ToLower(strings.TrimSpace(it.Kind))
		calcType := strings.ToLower(strings.TrimSpace(it.CalcType))
		if calcType == "" {
			calcType = "fixed"
		}
		if kind == "earning" {
			amt := it.Amount
			if amt < 0 {
				amt = 0
			}
			totalEarnings += amt
			built = append(built, domain.PayslipItem{
				Kind:        "earning",
				CalcType:    "fixed",
				Name:        strings.TrimSpace(it.Name),
				Description: strings.TrimSpace(it.Description),
				Amount:      amt,
			})
		}
	}

	var totalDeductions int64
	for _, it := range itemsInput {
		kind := strings.ToLower(strings.TrimSpace(it.Kind))
		if kind != "deduction" {
			continue
		}
		calcType := strings.ToLower(strings.TrimSpace(it.CalcType))
		if calcType == "" {
			calcType = "fixed"
		}
		var amt int64
		if calcType == "percentage" {
			amt = int64(math.Round(float64(totalEarnings) * it.Percentage / 100.0))
		} else {
			amt = it.Amount
		}
		if amt < 0 {
			amt = 0
		}
		totalDeductions += amt
		built = append(built, domain.PayslipItem{
			Kind:        "deduction",
			CalcType:    calcType,
			Name:        strings.TrimSpace(it.Name),
			Description: strings.TrimSpace(it.Description),
			Percentage:  it.Percentage,
			Amount:      amt,
		})
	}

	slip := domain.Payslip{
		CompanyID:       company.ID,
		UserID:          req.UserID,
		Period:          req.Period,
		TotalEarnings:   totalEarnings,
		TotalDeductions: totalDeductions,
		NetSalary:       totalEarnings - totalDeductions,
		Notes:           strings.TrimSpace(req.Notes),
		CreatedByUserID: actor.ID,
		Items:           built,
	}
	if err := h.db.Create(&slip).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat slip gaji."})
		return
	}

	_ = database.RecordAudit(h.db, actor.ID, &company.ID, "company", "payroll.create_payslip", "payslip", strconv.FormatUint(uint64(slip.ID), 10), c.ClientIP(), map[string]any{
		"userId":    req.UserID,
		"period":    req.Period,
		"netSalary": slip.NetSalary,
	})

	h.db.Preload("User").Preload("Items").First(&slip, slip.ID)
	if slip.User != nil {
		push.SendAsync(
			slip.User.ExpoPushToken,
			"Slip Gaji Baru Tersedia",
			fmt.Sprintf("Slip gaji periode %s dari %s sudah terbit (Gaji Bersih: %s).", slip.Period, company.Name, formatRupiah(slip.NetSalary)),
			map[string]any{"type": "payslip_created", "payslipId": slip.ID, "period": slip.Period},
		)
	}
	c.JSON(http.StatusCreated, gin.H{"data": slip})
}

func (h *PayrollHandler) CompanyList(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	period := strings.TrimSpace(c.Query("period"))
	q := h.db.Where("company_id = ?", company.ID).Preload("User").Preload("Items").Order("period desc, id desc")
	if period != "" {
		q = q.Where("period = ?", period)
	}
	var list []domain.Payslip
	q.Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

func (h *PayrollHandler) MyPayslips(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)
	var list []domain.Payslip
	h.db.Where("company_id = ? AND user_id = ?", company.ID, user.ID).
		Preload("Items").
		Order("period desc, id desc").
		Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

func formatRupiah(n int64) string {
	neg := n < 0
	if neg {
		n = -n
	}
	s := strconv.FormatInt(n, 10)
	var out []byte
	for i, ch := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			out = append(out, '.')
		}
		out = append(out, byte(ch))
	}
	if neg {
		return "-Rp" + string(out)
	}
	return "Rp" + string(out)
}

// DownloadPDF menghasilkan slip gaji PDF resmi (kop perusahaan, NPWP, alamat, logo usaha/SapaKerja, rincian, PRD 6.3).
func (h *PayrollHandler) DownloadPDF(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)
	member := c.MustGet("currentMember").(domain.CompanyMember)

	slipID, err := strconv.ParseUint(c.Param("payslipId"), 10, 64)
	if err != nil || slipID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID slip gaji tidak valid."})
		return
	}

	var slip domain.Payslip
	if err := h.db.Where("id = ? AND company_id = ?", uint(slipID), company.ID).
		Preload("User").
		Preload("Items").
		First(&slip).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Slip gaji tidak ditemukan."})
		return
	}

	// Hanya pemilik slip atau Owner/Admin perusahaan yang boleh mengunduh.
	if slip.UserID != user.ID && member.Role != domain.CompanyRoleOwner && member.Role != domain.CompanyRoleAdmin {
		c.JSON(http.StatusForbidden, gin.H{"message": "Anda tidak memiliki izin mengunduh slip gaji ini."})
		return
	}

	logoLabel := "Logo: SapaKerja"
	if company.LogoURL != nil && strings.TrimSpace(*company.LogoURL) != "" {
		logoLabel = "Logo Usaha: " + *company.LogoURL
	}
	npwpLine := "NPWP: -"
	if company.NPWP != nil && strings.TrimSpace(*company.NPWP) != "" {
		npwpLine = "NPWP: " + *company.NPWP
	}
	empName, empEmail := "-", "-"
	if slip.User != nil {
		empName = slip.User.FullName
		empEmail = slip.User.Email
	}

	lines := []export.PDFLine{
		{Text: company.Name, Bold: true, Size: 16},
		{Text: company.Address, Size: 10},
		{Text: npwpLine + " | " + logoLabel, Size: 9},
		{Text: "--------------------------------------------------------------------------------", Size: 10},
		{Text: "SLIP GAJI KARYAWAN - PERIODE " + slip.Period, Bold: true, Size: 13},
		{Text: fmt.Sprintf("Nama: %s | Email: %s", empName, empEmail), Size: 11},
		{Text: " ", Size: 8},
		{Text: "PENDAPATAN", Bold: true, Size: 11},
	}

	for _, it := range slip.Items {
		if it.Kind == "earning" {
			lines = append(lines, export.PDFLine{
				Text: fmt.Sprintf("  - %s: %s", it.Name, formatRupiah(it.Amount)),
				Size: 10,
			})
		}
	}
	lines = append(lines, export.PDFLine{
		Text: "Total Pendapatan: " + formatRupiah(slip.TotalEarnings),
		Bold: true,
		Size: 11,
	})
	lines = append(lines, export.PDFLine{Text: " ", Size: 8})
	lines = append(lines, export.PDFLine{Text: "POTONGAN", Bold: true, Size: 11})

	for _, it := range slip.Items {
		if it.Kind == "deduction" {
			label := it.Name
			if it.CalcType == "percentage" {
				label = fmt.Sprintf("%s (%.2f%%)", it.Name, it.Percentage)
			}
			lines = append(lines, export.PDFLine{
				Text: fmt.Sprintf("  - %s: %s", label, formatRupiah(it.Amount)),
				Size: 10,
			})
		}
	}
	lines = append(lines, export.PDFLine{
		Text: "Total Potongan: " + formatRupiah(slip.TotalDeductions),
		Bold: true,
		Size: 11,
	})
	lines = append(lines, export.PDFLine{Text: "--------------------------------------------------------------------------------", Size: 10})
	lines = append(lines, export.PDFLine{
		Text: "GAJI BERSIH (TAKE HOME PAY): " + formatRupiah(slip.NetSalary),
		Bold: true,
		Size: 13,
	})
	if slip.Notes != "" {
		lines = append(lines, export.PDFLine{Text: "Catatan: " + slip.Notes, Size: 10})
	}

	pdfBytes := export.BuildSimplePDF(lines)
	filename := fmt.Sprintf("slip-gaji-%s-%s.pdf", company.Slug, slip.Period)
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Data(http.StatusOK, "application/pdf", pdfBytes)
}
