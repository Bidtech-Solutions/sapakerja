package domain

import (
	"errors"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Konstanta peran platform (lapis 1: melekat pada akun).
const (
	PlatformRoleNone       = "none"
	PlatformRoleOperator   = "operator"
	PlatformRoleSuperAdmin = "super_admin"
)

// Konstanta peran perusahaan (lapis 2: melekat pada keanggotaan di satu perusahaan).
const (
	CompanyRoleOwner    = "owner"
	CompanyRoleAdmin    = "admin"
	CompanyRoleEmployee = "employee"
)

// Konstanta kode paket & modul SapaKerja v2.
const (
	PlanCodeUMKM    = "umkm"
	PlanCodeStartUp = "startup"

	ModuleEmployees  = "employees"
	ModuleAttendance = "attendance"
	ModuleLeave      = "leave"
	ModulePayroll    = "payroll"
)

// Kata yang dicadangkan dan tidak boleh dipakai sebagai slug perusahaan (PRD 6.1).
var reservedSlugs = map[string]struct{}{
	"www":           {},
	"web":           {},
	"mail":          {},
	"api":           {},
	"admin":         {},
	"dashboard":     {},
	"app":           {},
	"sapakerja-api": {},
	"api-sapakerja": {},
	"sapakerja":     {},
	"sk":            {},
	"operator":      {},
	"superadmin":    {},
	"karyawan":      {},
	"owner":         {},
}

var slugFormatRe = regexp.MustCompile(`^[a-z0-9-]+$`)

// ValidateSlug menormalisasi dan memvalidasi slug perusahaan sesuai PRD 6.1:
// huruf kecil a-z, angka 0-9, tanda hubung '-', spasi diganti '-', panjang 3-30,
// tidak diawali/diakhiri '-', tidak ada '--', dan bukan kata dicadangkan.
func ValidateSlug(raw string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, " ", "-")
	if len(s) < 3 || len(s) > 30 {
		return "", errors.New("slug perusahaan harus 3–30 karakter")
	}
	if !slugFormatRe.MatchString(s) {
		return "", errors.New("slug hanya boleh berisi huruf kecil, angka, dan tanda hubung (-)")
	}
	if strings.HasPrefix(s, "-") || strings.HasSuffix(s, "-") {
		return "", errors.New("slug tidak boleh diawali atau diakhiri tanda hubung (-)")
	}
	if strings.Contains(s, "--") {
		return "", errors.New("slug tidak boleh mengandung tanda hubung berurutan (--)")
	}
	if _, reserved := reservedSlugs[s]; reserved {
		return "", errors.New("slug ini dicadangkan oleh sistem dan tidak dapat digunakan")
	}
	return s, nil
}

// Plan menyimpan definisi paket langganan secara data-driven agar paket baru
// dapat ditambahkan tanpa mengubah kode (PRD 6.2).
type Plan struct {
	ID               uint      `gorm:"primaryKey" json:"id"`
	Code             string    `gorm:"type:varchar(40);uniqueIndex;not null" json:"code"`
	Name             string    `gorm:"type:varchar(100);not null" json:"name"`
	PricePerEmployee int64     `gorm:"not null;default:0" json:"pricePerEmployee"`
	FreeQuota        int       `gorm:"not null;default:5" json:"freeQuota"`
	ModulesCSV       string    `gorm:"type:varchar(255);not null" json:"-"`
	IsActive         bool      `gorm:"default:true" json:"isActive"`
	CreatedAt        time.Time `json:"createdAt"`
	UpdatedAt        time.Time `json:"updatedAt"`
}

func (p *Plan) Modules() []string {
	if strings.TrimSpace(p.ModulesCSV) == "" {
		return []string{}
	}
	parts := strings.Split(p.ModulesCSV, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func (p *Plan) HasModule(module string) bool {
	target := strings.ToLower(strings.TrimSpace(module))
	for _, m := range p.Modules() {
		if strings.ToLower(m) == target {
			return true
		}
	}
	return false
}

// Company adalah tenant perusahaan B2B (1 profil perusahaan = 1 lokasi kantor).
// Slug bersifat unik selamanya (termasuk setelah perusahaan dihapus secara soft-delete).
type Company struct {
	ID                     uint           `gorm:"primaryKey" json:"id"`
	Name                   string         `gorm:"type:varchar(255);not null" json:"name"`
	Slug                   string         `gorm:"type:varchar(50);uniqueIndex;not null" json:"slug"`
	Address                string         `gorm:"type:text" json:"address"`
	Latitude               *float64       `json:"latitude"`
	Longitude              *float64       `json:"longitude"`
	RadiusMeters           int            `gorm:"not null;default:200" json:"radiusMeters"`
	Timezone               string         `gorm:"type:varchar(64);not null;default:'Asia/Jakarta'" json:"timezone"`
	NPWP                   *string        `gorm:"type:varchar(50)" json:"npwp"`
	LogoURL                *string        `gorm:"type:text" json:"logoUrl"`
	FollowNationalHolidays bool           `gorm:"not null;default:true" json:"followNationalHolidays"`
	LateToleranceMinutes   int            `gorm:"not null;default:15" json:"lateToleranceMinutes"`
	AutoCheckoutEnabled    bool           `gorm:"not null;default:true" json:"autoCheckoutEnabled"`
	PlanID                 uint           `gorm:"not null;index" json:"planId"`
	Plan                   *Plan          `gorm:"foreignKey:PlanID" json:"plan,omitempty"`
	OwnerID                uint           `gorm:"not null;index" json:"ownerId"`
	Owner                  *User          `gorm:"foreignKey:OwnerID" json:"owner,omitempty"`
	CreatedAt              time.Time      `json:"createdAt"`
	UpdatedAt              time.Time      `json:"updatedAt"`
	DeletedAt              gorm.DeletedAt `gorm:"index" json:"deletedAt,omitempty"`
}

// CompanyMember menyimpan keanggotaan user pada sebuah perusahaan beserta perannya.
type CompanyMember struct {
	ID           uint       `gorm:"primaryKey" json:"id"`
	CompanyID    uint       `gorm:"not null;index" json:"companyId"`
	Company      *Company   `gorm:"foreignKey:CompanyID" json:"company,omitempty"`
	UserID       uint       `gorm:"not null;index" json:"userId"`
	User         *User      `gorm:"foreignKey:UserID" json:"user,omitempty"`
	Role         string     `gorm:"type:varchar(20);not null;default:'employee';index" json:"role"` // owner | admin | employee
	JobTitle     *string    `gorm:"type:varchar(100)" json:"jobTitle"`
	Department   *string    `gorm:"type:varchar(100)" json:"department"`
	EmployeeType string     `gorm:"type:varchar(50);not null;default:'Karyawan'" json:"employeeType"`
	JoinedAt     time.Time  `gorm:"not null;index" json:"joinedAt"`
	LeftAt       *time.Time `gorm:"index" json:"leftAt,omitempty"`
	IsLocked     bool       `gorm:"not null;default:false;index" json:"isLocked"`
	CreatedAt    time.Time  `json:"createdAt"`
	UpdatedAt    time.Time  `json:"updatedAt"`
}

func (m *CompanyMember) IsActive() bool {
	return m.LeftAt == nil
}

// UserIdentity menyimpan tautan OAuth (Google / Apple) berdasarkan sub penyedia.
type UserIdentity struct {
	ID               uint      `gorm:"primaryKey" json:"id"`
	UserID           uint      `gorm:"not null;index" json:"userId"`
	User             *User     `gorm:"foreignKey:UserID" json:"-"`
	Provider         string    `gorm:"type:varchar(20);not null;uniqueIndex:idx_provider_sub" json:"provider"` // google | apple
	ProviderSub      string    `gorm:"type:varchar(255);not null;uniqueIndex:idx_provider_sub" json:"providerSub"`
	ProviderEmail    string    `gorm:"type:varchar(255)" json:"providerEmail"`
	IsSignupProvider bool      `gorm:"not null;default:false" json:"isSignupProvider"`
	CreatedAt        time.Time `json:"createdAt"`
	UpdatedAt        time.Time `json:"updatedAt"`
}

// AuditLog mencatat tindakan penting (Mode Developer, perubahan peran, jadwal masa lalu, absensi, penggajian).
type AuditLog struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	ActorUserID  uint      `gorm:"not null;index" json:"actorUserId"`
	Actor        *User     `gorm:"foreignKey:ActorUserID" json:"actor,omitempty"`
	CompanyID    *uint     `gorm:"index" json:"companyId,omitempty"`
	Scope        string    `gorm:"type:varchar(20);not null;index" json:"scope"` // platform | company
	Action       string    `gorm:"type:varchar(100);not null;index" json:"action"`
	TargetType   string    `gorm:"type:varchar(60)" json:"targetType"`
	TargetID     string    `gorm:"type:varchar(64)" json:"targetId"`
	MetadataJSON string    `gorm:"type:text" json:"metadataJson,omitempty"`
	IPAddress    string    `gorm:"type:varchar(64)" json:"ipAddress,omitempty"`
	CreatedAt    time.Time `gorm:"index" json:"createdAt"`
}

// CompanyMembershipSummary adalah ringkasan keanggotaan perusahaan untuk Company/Mode Switcher.
type CompanyMembershipSummary struct {
	MemberID       uint     `json:"memberId"`
	CompanyID      uint     `json:"companyId"`
	CompanyName    string   `json:"companyName"`
	CompanySlug    string   `json:"companySlug"`
	CompanyLogoURL *string  `json:"companyLogoUrl"`
	Role           string   `json:"role"`
	IsLocked       bool     `json:"isLocked"`
	PlanCode       string   `json:"planCode"`
	PlanName       string   `json:"planName"`
	Modules        []string `json:"modules"`
}
