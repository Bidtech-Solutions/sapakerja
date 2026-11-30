package domain

import "time"

// NationalHoliday menyimpan hari libur nasional & cuti bersama (SKB 3 Menteri, PRD 7.4).
type NationalHoliday struct {
	ID            uint      `gorm:"primaryKey" json:"id"`
	Date          string    `gorm:"type:varchar(10);uniqueIndex;not null" json:"date"` // YYYY-MM-DD
	Name          string    `gorm:"type:varchar(200);not null" json:"name"`
	IsCutiBersama bool      `gorm:"not null;default:false" json:"isCutiBersama"`
	Source        string    `gorm:"type:varchar(30);not null;default:'manual'" json:"source"` // api | manual
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

// CompanyScheduleRule menyimpan aturan "Atur Jadwal Banyak" (bulk) perusahaan (PRD 7.1).
// ClockOut boleh lebih kecil dari ClockIn untuk jadwal lintas tengah malam (mis. 22:00 -> 06:00).
type CompanyScheduleRule struct {
	ID                     uint      `gorm:"primaryKey" json:"id"`
	CompanyID              uint      `gorm:"not null;index" json:"companyId"`
	StartDate              string    `gorm:"type:varchar(10);not null;index" json:"startDate"` // YYYY-MM-DD
	EndDate                *string   `gorm:"type:varchar(10);index" json:"endDate,omitempty"`  // nil = seterusnya
	ClockIn                string    `gorm:"type:varchar(5);not null;default:'08:00'" json:"clockIn"`
	ClockOut               string    `gorm:"type:varchar(5);not null;default:'17:00'" json:"clockOut"`
	WorkDaysCSV            string    `gorm:"type:varchar(30);not null;default:'1,2,3,4,5'" json:"workDaysCsv"` // 0=Min..6=Sab
	FollowNationalHolidays bool      `gorm:"not null;default:true" json:"followNationalHolidays"`
	CreatedByUserID        uint      `gorm:"not null" json:"createdByUserId"`
	CreatedAt              time.Time `json:"createdAt"`
}

// CompanyScheduleOverride menyimpan perubahan jadwal satu hari tertentu (PRD 7.2).
type CompanyScheduleOverride struct {
	ID              uint      `gorm:"primaryKey" json:"id"`
	CompanyID       uint      `gorm:"not null;uniqueIndex:idx_company_override_date" json:"companyId"`
	Date            string    `gorm:"type:varchar(10);not null;uniqueIndex:idx_company_override_date" json:"date"` // YYYY-MM-DD
	IsWorkday       bool      `gorm:"not null;default:true" json:"isWorkday"`
	ClockIn         string    `gorm:"type:varchar(5);not null;default:'08:00'" json:"clockIn"`
	ClockOut        string    `gorm:"type:varchar(5);not null;default:'17:00'" json:"clockOut"`
	Note            string    `gorm:"type:varchar(255)" json:"note,omitempty"`
	UpdatedByUserID uint      `gorm:"not null" json:"updatedByUserId"`
	UpdatedAt       time.Time `json:"updatedAt"`
}
