package middleware

import (
	"net/http"
	"strconv"
	"strings"

	"loginrek-backend/internal/domain"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// RequirePlatformRole meloloskan user dengan peran platform yang diizinkan (Mode Developer).
// Sesuai PRD 3.1, Super Admin memiliki semua wewenang Operator.
func RequirePlatformRole(allowed ...string) gin.HandlerFunc {
	allowedSet := make(map[string]struct{}, len(allowed))
	for _, r := range allowed {
		allowedSet[r] = struct{}{}
	}
	return func(c *gin.Context) {
		val, exists := c.Get("currentUser")
		if !exists {
			c.JSON(http.StatusUnauthorized, gin.H{"errors": []gin.H{{"message": "Unauthorized"}}})
			c.Abort()
			return
		}
		user, ok := val.(domain.User)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"errors": []gin.H{{"message": "Unauthorized"}}})
			c.Abort()
			return
		}

		role := user.PlatformRole
		if _, direct := allowedSet[role]; direct {
			c.Next()
			return
		}
		// Super Admin selalu mewarisi akses Operator.
		if role == domain.PlatformRoleSuperAdmin {
			if _, wantsOperator := allowedSet[domain.PlatformRoleOperator]; wantsOperator {
				c.Next()
				return
			}
		}

		c.JSON(http.StatusForbidden, gin.H{
			"errors": []gin.H{
				{"message": "Akses Mode Developer ditolak"},
			},
		})
		c.Abort()
	}
}

// RequireCompanyMember memverifikasi bahwa user adalah anggota aktif perusahaan target
// (berdasarkan path param :companyId atau header X-Company-ID) dan keanggotaannya tidak terkunci.
// Peran platform (Super Admin/Operator) TIDAK memberi akses ke perusahaan mana pun (PRD 3.1).
func RequireCompanyMember(db *gorm.DB) gin.HandlerFunc {
	return func(c *gin.Context) {
		val, exists := c.Get("currentUser")
		if !exists {
			c.JSON(http.StatusUnauthorized, gin.H{"errors": []gin.H{{"message": "Unauthorized"}}})
			c.Abort()
			return
		}
		user, ok := val.(domain.User)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"errors": []gin.H{{"message": "Unauthorized"}}})
			c.Abort()
			return
		}

		rawCompanyID := strings.TrimSpace(c.Param("companyId"))
		if rawCompanyID == "" {
			rawCompanyID = strings.TrimSpace(c.GetHeader("X-Company-ID"))
		}
		companyID64, err := strconv.ParseUint(rawCompanyID, 10, 64)
		if err != nil || companyID64 == 0 {
			c.JSON(http.StatusBadRequest, gin.H{
				"errors": []gin.H{
					{"message": "ID perusahaan tidak valid"},
				},
			})
			c.Abort()
			return
		}
		companyID := uint(companyID64)

		var company domain.Company
		if err := db.Preload("Plan").First(&company, companyID).Error; err != nil {
			c.JSON(http.StatusForbidden, gin.H{
				"errors": []gin.H{
					{"message": "Akses perusahaan ditolak"},
				},
			})
			c.Abort()
			return
		}

		var member domain.CompanyMember
		err = db.Where("company_id = ? AND user_id = ? AND left_at IS NULL", companyID, user.ID).
			First(&member).Error
		if err != nil {
			c.JSON(http.StatusForbidden, gin.H{
				"errors": []gin.H{
					{"message": "Anda bukan anggota aktif perusahaan ini"},
				},
			})
			c.Abort()
			return
		}

		if member.IsLocked {
			c.JSON(http.StatusForbidden, gin.H{
				"code": "MEMBERSHIP_LOCKED",
				"errors": []gin.H{
					{"message": "Keanggotaan Anda pada perusahaan ini sedang terkunci karena tagihan belum dibayar"},
				},
			})
			c.Abort()
			return
		}

		c.Set("currentCompany", company)
		c.Set("companyId", company.ID)
		c.Set("currentMember", member)
		c.Next()
	}
}

// RequireCompanyRole memeriksa peran perusahaan (owner | admin | employee). Pasang SETELAH RequireCompanyMember.
func RequireCompanyRole(allowed ...string) gin.HandlerFunc {
	allowedSet := make(map[string]struct{}, len(allowed))
	for _, r := range allowed {
		allowedSet[r] = struct{}{}
	}
	return func(c *gin.Context) {
		val, exists := c.Get("currentMember")
		if !exists {
			c.JSON(http.StatusForbidden, gin.H{"errors": []gin.H{{"message": "Konteks perusahaan tidak ditemukan"}}})
			c.Abort()
			return
		}
		member, ok := val.(domain.CompanyMember)
		if !ok {
			c.JSON(http.StatusForbidden, gin.H{"errors": []gin.H{{"message": "Konteks perusahaan tidak valid"}}})
			c.Abort()
			return
		}
		if _, match := allowedSet[member.Role]; !match {
			c.JSON(http.StatusForbidden, gin.H{
				"errors": []gin.H{
					{"message": "Peran Anda tidak memiliki izin untuk tindakan ini"},
				},
			})
			c.Abort()
			return
		}
		c.Next()
	}
}

// RequireCompanyModule memastikan paket aktif perusahaan mencakup modul tertentu (mis. leave, payroll).
// Pasang SETELAH RequireCompanyMember.
func RequireCompanyModule(module string) gin.HandlerFunc {
	return func(c *gin.Context) {
		val, exists := c.Get("currentCompany")
		if !exists {
			c.JSON(http.StatusForbidden, gin.H{"errors": []gin.H{{"message": "Konteks perusahaan tidak ditemukan"}}})
			c.Abort()
			return
		}
		company, ok := val.(domain.Company)
		if !ok || company.Plan == nil || !company.Plan.HasModule(module) {
			c.JSON(http.StatusForbidden, gin.H{
				"code": "MODULE_NOT_IN_PLAN",
				"errors": []gin.H{
					{"message": "Modul ini tidak tersedia pada paket perusahaan saat ini"},
				},
			})
			c.Abort()
			return
		}
		c.Next()
	}
}
