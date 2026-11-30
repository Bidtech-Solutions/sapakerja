package handler

import (
	"net/http"
	"strconv"

	"loginrek-backend/internal/domain"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type TenantHandler struct {
	db *gorm.DB
}

func NewTenantHandler(db *gorm.DB) *TenantHandler {
	return &TenantHandler{db: db}
}

// CompanyMembers mengembalikan daftar anggota aktif milik perusahaan pada konteks aktif (terisolasi per company_id).
func (h *TenantHandler) CompanyMembers(c *gin.Context) {
	companyIDVal, exists := c.Get("companyId")
	if !exists {
		c.JSON(http.StatusForbidden, gin.H{"errors": []gin.H{{"message": "Konteks perusahaan tidak ditemukan"}}})
		return
	}
	companyID := companyIDVal.(uint)

	var members []domain.CompanyMember
	if err := h.db.
		Where("company_id = ? AND left_at IS NULL", companyID).
		Preload("User").
		Order("joined_at asc, id asc").
		Find(&members).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengambil daftar anggota perusahaan."})
		return
	}

	type memberItem struct {
		ID           uint    `json:"id"`
		CompanyID    uint    `json:"companyId"`
		UserID       uint    `json:"userId"`
		FullName     string  `json:"fullName"`
		Email        string  `json:"email"`
		Role         string  `json:"role"`
		JobTitle     *string `json:"jobTitle"`
		Department   *string `json:"department"`
		EmployeeType string  `json:"employeeType"`
		IsLocked     bool    `json:"isLocked"`
		JoinedAt     string  `json:"joinedAt"`
	}

	out := make([]memberItem, 0, len(members))
	for _, m := range members {
		fullName, email := "", ""
		if m.User != nil {
			fullName = m.User.FullName
			email = m.User.Email
		}
		out = append(out, memberItem{
			ID:           m.ID,
			CompanyID:    m.CompanyID,
			UserID:       m.UserID,
			FullName:     fullName,
			Email:        email,
			Role:         m.Role,
			JobTitle:     m.JobTitle,
			Department:   m.Department,
			EmployeeType: m.EmployeeType,
			IsLocked:     m.IsLocked,
			JoinedAt:     m.JoinedAt.Format("2006-01-02T15:04:05Z07:00"),
		})
	}

	c.JSON(http.StatusOK, gin.H{"data": out})
}

// AuditLogs mengembalikan daftar log audit untuk Mode Developer (Operator & Super Admin).
func (h *TenantHandler) AuditLogs(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if limit < 1 || limit > 200 {
		limit = 50
	}

	var logs []domain.AuditLog
	if err := h.db.
		Order("id desc").
		Limit(limit).
		Find(&logs).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengambil log audit."})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": logs})
}
