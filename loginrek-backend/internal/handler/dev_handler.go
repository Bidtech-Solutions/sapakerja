package handler

import (
	"net/http"
	"strconv"
	"strings"

	"loginrek-backend/internal/database"
	"loginrek-backend/internal/domain"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type DevHandler struct {
	db *gorm.DB
}

func NewDevHandler(db *gorm.DB) *DevHandler {
	return &DevHandler{db: db}
}

// ListUsers menampilkan jumlah & daftar seluruh pengguna SapaKerja (Operator & Super Admin, PRD 9).
func (h *DevHandler) ListUsers(c *gin.Context) {
	var users []domain.User
	if err := h.db.Order("id desc").Limit(200).Find(&users).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memuat daftar pengguna."})
		return
	}

	var total int64
	h.db.Model(&domain.User{}).Count(&total)

	out := make([]domain.UserResponse, 0, len(users))
	for _, u := range users {
		out = append(out, u.ToResponse())
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"total": total,
			"users": out,
		},
	})
}

// UserDetail menampilkan detail akun, metode login terhubung, dan perusahaan tempat user terdaftar (PRD 9).
// Setiap akses dicatat di log audit.
func (h *DevHandler) UserDetail(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	targetID, err := strconv.ParseUint(c.Param("userId"), 10, 64)
	if err != nil || targetID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID pengguna tidak valid."})
		return
	}

	var user domain.User
	if err := h.db.First(&user, uint(targetID)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Pengguna tidak ditemukan."})
		return
	}

	var identities []domain.UserIdentity
	h.db.Where("user_id = ?", user.ID).Find(&identities)

	var members []domain.CompanyMember
	h.db.Where("user_id = ? AND left_at IS NULL", user.ID).Preload("Company").Find(&members)

	type userComp struct {
		CompanyID   uint   `json:"companyId"`
		CompanyName string `json:"companyName"`
		CompanySlug string `json:"companySlug"`
		Role        string `json:"role"`
	}
	comps := make([]userComp, 0, len(members))
	for _, m := range members {
		if m.Company == nil {
			continue
		}
		comps = append(comps, userComp{
			CompanyID:   m.CompanyID,
			CompanyName: m.Company.Name,
			CompanySlug: m.Company.Slug,
			Role:        m.Role,
		})
	}

	_ = database.RecordAudit(h.db, actor.ID, nil, "platform", "dev.view_user_detail", "user", strconv.FormatUint(targetID, 10), c.ClientIP(), nil)

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"user":       user.ToResponse(),
			"identities": identities,
			"companies":  comps,
		},
	})
}

// ListCompanies menampilkan daftar perusahaan (termasuk yang dihapus), paket, jumlah karyawan,
// dan ringkasan tagihan (HANYA total & status, TANPA daftar nama karyawan/rincian anggota, PRD 9).
func (h *DevHandler) ListCompanies(c *gin.Context) {
	var companies []domain.Company
	if err := h.db.Unscoped().Preload("Plan").Order("id desc").Limit(200).Find(&companies).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memuat daftar perusahaan."})
		return
	}

	type invoiceSummary struct {
		ID            uint   `json:"id"`
		InvoiceNumber string `json:"invoiceNumber"`
		Type          string `json:"type"`
		TotalAmount   int64  `json:"totalAmount"`
		Status        string `json:"status"`
	}
	type companySummary struct {
		ID            uint             `json:"id"`
		Name          string           `json:"name"`
		Slug          string           `json:"slug"`
		PlanCode      string           `json:"planCode"`
		PlanName      string           `json:"planName"`
		MemberCount   int64            `json:"memberCount"`
		BillingStatus string           `json:"billingStatus"`
		IsDeleted     bool             `json:"isDeleted"`
		Invoices      []invoiceSummary `json:"invoices"`
	}

	out := make([]companySummary, 0, len(companies))
	for _, comp := range companies {
		var memberCount int64
		h.db.Model(&domain.CompanyMember{}).Where("company_id = ? AND left_at IS NULL", comp.ID).Count(&memberCount)

		var invs []domain.Invoice
		h.db.Where("company_id = ?", comp.ID).Order("id desc").Limit(5).Find(&invs)

		billingStatus := "Lunas"
		invSummaries := make([]invoiceSummary, 0, len(invs))
		for _, inv := range invs {
			invSummaries = append(invSummaries, invoiceSummary{
				ID:            inv.ID,
				InvoiceNumber: inv.InvoiceNumber,
				Type:          inv.Type,
				TotalAmount:   inv.TotalAmount,
				Status:        inv.Status,
			})
			if inv.Status == domain.InvoiceStatusOverdue {
				billingStatus = "Jatuh Tempo"
			} else if inv.Status == domain.InvoiceStatusUnpaid && billingStatus != "Jatuh Tempo" {
				billingStatus = "Belum Dibayar"
			}
		}

		planCode, planName := "", ""
		if comp.Plan != nil {
			planCode = comp.Plan.Code
			planName = comp.Plan.Name
		}

		out = append(out, companySummary{
			ID:            comp.ID,
			Name:          comp.Name,
			Slug:          comp.Slug,
			PlanCode:      planCode,
			PlanName:      planName,
			MemberCount:   memberCount,
			BillingStatus: billingStatus,
			IsDeleted:     comp.DeletedAt.Valid,
			Invoices:      invSummaries,
		})
	}

	c.JSON(http.StatusOK, gin.H{"data": out})
}

// ListOperators menampilkan seluruh akun dengan peran platform (khusus Super Admin, PRD 3.1 & 9).
func (h *DevHandler) ListOperators(c *gin.Context) {
	var users []domain.User
	h.db.Where("platform_role IN ?", []string{domain.PlatformRoleOperator, domain.PlatformRoleSuperAdmin}).
		Order("is_primary_super_admin desc, id asc").
		Find(&users)

	out := make([]domain.UserResponse, 0, len(users))
	for _, u := range users {
		out = append(out, u.ToResponse())
	}
	c.JSON(http.StatusOK, gin.H{"data": out})
}

// UpdatePlatformRole menetapkan, mengubah, atau mencabut peran Operator/Super Admin (khusus Super Admin, PRD 3.1).
// Peran Super Admin pertama TIDAK dapat dicabut/dinonaktifkan; akun yang dicabut tetap dapat login sebagai user biasa.
func (h *DevHandler) UpdatePlatformRole(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	targetID, err := strconv.ParseUint(c.Param("userId"), 10, 64)
	if err != nil || targetID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID pengguna tidak valid."})
		return
	}

	var req struct {
		PlatformRole string `json:"platformRole" binding:"required"` // super_admin | operator | none
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "platformRole wajib diisi."})
		return
	}
	newRole := strings.ToLower(strings.TrimSpace(req.PlatformRole))
	if newRole != domain.PlatformRoleSuperAdmin && newRole != domain.PlatformRoleOperator && newRole != domain.PlatformRoleNone {
		c.JSON(http.StatusBadRequest, gin.H{"message": "platformRole harus 'super_admin', 'operator', atau 'none'."})
		return
	}

	var target domain.User
	if err := h.db.First(&target, uint(targetID)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Pengguna tidak ditemukan."})
		return
	}
	if target.IsPrimarySuperAdmin && newRole != domain.PlatformRoleSuperAdmin {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "PRIMARY_SUPER_ADMIN_PROTECTED",
			"message": "Peran Super Admin pertama tidak dapat dicabut atau dinonaktifkan.",
		})
		return
	}

	oldRole := target.PlatformRole
	if err := h.db.Model(&target).Update("platform_role", newRole).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memperbarui peran platform."})
		return
	}
	target.PlatformRole = newRole

	_ = database.RecordAudit(h.db, actor.ID, nil, "platform", "dev.update_platform_role", "user", strconv.FormatUint(targetID, 10), c.ClientIP(), map[string]any{
		"oldRole": oldRole,
		"newRole": newRole,
	})

	c.JSON(http.StatusOK, gin.H{"data": target.ToResponse()})
}
