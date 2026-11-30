package domain

import "time"

// Konstanta jenis & status perizinan (PRD 6.3).
const (
	LeaveTypeCuti       = "cuti"
	LeaveTypeTidakHadir = "tidak_hadir"
	LeaveTypeTerlambat  = "terlambat"
	LeaveTypeSakit      = "sakit"
	LeaveTypeLainnya    = "lainnya"

	LeaveStatusPending  = "pending"
	LeaveStatusApproved = "approved"
	LeaveStatusRejected = "rejected"
)

// LeaveTypeToAttendanceStatus memetakan jenis izin ke status absensi saat disetujui (PRD 6.3).
func LeaveTypeToAttendanceStatus(leaveType string) (string, bool) {
	switch leaveType {
	case LeaveTypeCuti:
		return "Cuti", true
	case LeaveTypeSakit:
		return "Sakit", true
	case LeaveTypeTidakHadir:
		return "Izin Tidak Hadir", true
	case LeaveTypeTerlambat:
		return "Izin Terlambat", true
	case LeaveTypeLainnya:
		return "Izin Lainnya", true
	default:
		return "", false
	}
}

// LeaveRequest menyimpan pengajuan izin/cuti karyawan (paket StartUp, PRD 6.3).
type LeaveRequest struct {
	ID               uint       `gorm:"primaryKey" json:"id"`
	CompanyID        uint       `gorm:"not null;index" json:"companyId"`
	UserID           uint       `gorm:"not null;index" json:"userId"`
	User             *User      `gorm:"foreignKey:UserID" json:"user,omitempty"`
	Type             string     `gorm:"type:varchar(30);not null;index" json:"type"`
	StartDate        string     `gorm:"type:varchar(10);not null;index" json:"startDate"` // YYYY-MM-DD
	EndDate          string     `gorm:"type:varchar(10);not null;index" json:"endDate"`   // YYYY-MM-DD
	Description      string     `gorm:"type:text;not null" json:"description"`
	PhotoPath        string     `gorm:"type:text;not null;default:''" json:"photoPath"`
	Status           string     `gorm:"type:varchar(20);not null;default:'pending';index" json:"status"`
	ReviewedByUserID *uint      `gorm:"index" json:"reviewedByUserId,omitempty"`
	ReviewedAt       *time.Time `json:"reviewedAt,omitempty"`
	ReviewNote       string     `gorm:"type:text" json:"reviewNote,omitempty"`
	CreatedAt        time.Time  `json:"createdAt"`
	UpdatedAt        time.Time  `json:"updatedAt"`
}

// PayrollTemplate menyimpan susunan komponen pendapatan & potongan agar dapat dipakai ulang (PRD 6.3).
type PayrollTemplate struct {
	ID              uint      `gorm:"primaryKey" json:"id"`
	CompanyID       uint      `gorm:"not null;index" json:"companyId"`
	Name            string    `gorm:"type:varchar(150);not null" json:"name"`
	ItemsJSON       string    `gorm:"type:text;not null" json:"itemsJson"`
	CreatedByUserID uint      `gorm:"not null" json:"createdByUserId"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

// Payslip menyimpan slip gaji bulanan karyawan (paket StartUp, PRD 6.3).
type Payslip struct {
	ID              uint          `gorm:"primaryKey" json:"id"`
	CompanyID       uint          `gorm:"not null;index" json:"companyId"`
	UserID          uint          `gorm:"not null;index" json:"userId"`
	User            *User         `gorm:"foreignKey:UserID" json:"user,omitempty"`
	Period          string        `gorm:"type:varchar(7);not null;index" json:"period"` // YYYY-MM
	TotalEarnings   int64         `gorm:"not null;default:0" json:"totalEarnings"`
	TotalDeductions int64         `gorm:"not null;default:0" json:"totalDeductions"`
	NetSalary       int64         `gorm:"not null;default:0" json:"netSalary"`
	Notes           string        `gorm:"type:text" json:"notes,omitempty"`
	CreatedByUserID uint          `gorm:"not null" json:"createdByUserId"`
	Items           []PayslipItem `gorm:"foreignKey:PayslipID;constraint:OnDelete:CASCADE" json:"items,omitempty"`
	CreatedAt       time.Time     `json:"createdAt"`
	UpdatedAt       time.Time     `json:"updatedAt"`
}

// PayslipItem adalah satu baris pendapatan atau potongan (nominal atau persentase dari total pendapatan).
type PayslipItem struct {
	ID          uint    `gorm:"primaryKey" json:"id"`
	PayslipID   uint    `gorm:"not null;index" json:"payslipId"`
	Kind        string  `gorm:"type:varchar(20);not null" json:"kind"`     // earning | deduction
	CalcType    string  `gorm:"type:varchar(20);not null" json:"calcType"` // fixed | percentage
	Name        string  `gorm:"type:varchar(150);not null" json:"name"`
	Description string  `gorm:"type:text" json:"description,omitempty"`
	Percentage  float64 `gorm:"not null;default:0" json:"percentage"`
	Amount      int64   `gorm:"not null;default:0" json:"amount"`
}
