package domain

import "time"

// Announcement menyimpan pengumuman internal perusahaan yang tampil di Beranda Mobile & Dashboard.
type Announcement struct {
	ID              uint      `gorm:"primaryKey" json:"id"`
	CompanyID       uint      `gorm:"not null;index" json:"companyId"`
	Title           string    `gorm:"type:varchar(200);not null" json:"title"`
	Body            string    `gorm:"type:text;not null" json:"body"`
	CreatedByUserID uint      `gorm:"not null" json:"createdByUserId"`
	CreatedByName   string    `gorm:"type:varchar(150);not null" json:"createdByName"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}
