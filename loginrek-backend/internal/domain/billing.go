package domain

import "time"

const (
	InvoiceTypeCorporate = "corporate"
	InvoiceTypePersonal  = "personal"

	InvoiceStatusPaid    = "paid"
	InvoiceStatusUnpaid  = "unpaid"
	InvoiceStatusOverdue = "overdue"
	InvoiceStatusVoid    = "void"
)

// Identitas resmi penerbit invoice & kuitansi SapaKerja (PRD 6.4).
const (
	BillingIssuerName    = "PT Solusi Bisnis Jalanin Aja Dulu"
	BillingIssuerNIB     = "2503260016439"
	BillingIssuerNPWP    = "1000000007573369"
	BillingIssuerAddress = "King Business Centre, Blok A5 No.3, Kel. Belian, Kec. Batam Kota, Kota Batam, Kepulauan Riau 29464"
)

// CompanyPlanHistory mencatat riwayat pergantian paket harian (hari pergantian ditagih paket baru, PRD 6.5).
type CompanyPlanHistory struct {
	ID              uint      `gorm:"primaryKey" json:"id"`
	CompanyID       uint      `gorm:"not null;index" json:"companyId"`
	PlanID          uint      `gorm:"not null;index" json:"planId"`
	Plan            *Plan     `gorm:"foreignKey:PlanID" json:"plan,omitempty"`
	EffectiveDate   string    `gorm:"type:varchar(10);not null;index" json:"effectiveDate"` // YYYY-MM-DD
	ChangedByUserID uint      `gorm:"not null" json:"changedByUserId"`
	CreatedAt       time.Time `json:"createdAt"`
}

// Invoice menyimpan Corporate Invoice maupun Personal Invoice (PRD 6.4 & 6.6).
type Invoice struct {
	ID                uint              `gorm:"primaryKey" json:"id"`
	InvoiceNumber     string            `gorm:"type:varchar(64);uniqueIndex;not null" json:"invoiceNumber"`
	Type              string            `gorm:"type:varchar(20);not null;index" json:"type"` // corporate | personal
	CompanyID         *uint             `gorm:"index" json:"companyId,omitempty"`
	CompanyName       string            `gorm:"type:varchar(255)" json:"companyName"`
	CompanyAddress    string            `gorm:"type:text" json:"companyAddress"`
	CompanyNPWP       string            `gorm:"type:varchar(50)" json:"companyNpwp,omitempty"`
	OwnerUserID       uint              `gorm:"not null;index" json:"ownerUserId"`
	OwnerName         string            `gorm:"type:varchar(255)" json:"ownerName"`
	PeriodStart       string            `gorm:"type:varchar(10);not null" json:"periodStart"`
	PeriodEnd         string            `gorm:"type:varchar(10);not null" json:"periodEnd"`
	SubtotalDecimal   float64           `gorm:"not null;default:0" json:"subtotalDecimal"`
	RoundingFee       float64           `gorm:"not null;default:0" json:"roundingFee"`
	TotalAmount       int64             `gorm:"not null;default:0" json:"totalAmount"`
	Status            string            `gorm:"type:varchar(20);not null;default:'unpaid';index" json:"status"` // paid | unpaid | overdue | void
	DueDate           time.Time         `gorm:"not null;index" json:"dueDate"`
	XenditInvoiceID   *string           `gorm:"type:varchar(128);index" json:"xenditInvoiceId,omitempty"`
	XenditCheckoutURL *string           `gorm:"type:text" json:"xenditCheckoutUrl,omitempty"`
	XenditQRID        *string           `gorm:"type:varchar(128);index" json:"xenditQrId,omitempty"`
	XenditQRString    *string           `gorm:"type:text" json:"xenditQrString,omitempty"`
	XenditQRExpiresAt *time.Time        `json:"xenditQrExpiresAt,omitempty"`
	PaidAt            *time.Time        `json:"paidAt,omitempty"`
	Items             []InvoiceLineItem `gorm:"foreignKey:InvoiceID;constraint:OnDelete:CASCADE" json:"items,omitempty"`
	CreatedAt         time.Time         `json:"createdAt"`
	UpdatedAt         time.Time         `json:"updatedAt"`
}

// InvoiceLineItem menyimpan rincian tagihan per anggota per rentang paket (termasuk 5 gratis dicoret Rp0, PRD 6.4).
type InvoiceLineItem struct {
	ID              uint    `gorm:"primaryKey" json:"id"`
	InvoiceID       uint    `gorm:"not null;index" json:"invoiceId"`
	UserID          uint    `gorm:"not null" json:"userId"`
	MemberName      string  `gorm:"type:varchar(255);not null" json:"memberName"`
	MemberRole      string  `gorm:"type:varchar(30);not null" json:"memberRole"`
	PeriodStart     string  `gorm:"type:varchar(10);not null" json:"periodStart"`
	PeriodEnd       string  `gorm:"type:varchar(10);not null" json:"periodEnd"`
	PlanCode        string  `gorm:"type:varchar(40);not null" json:"planCode"`
	PlanName        string  `gorm:"type:varchar(100);not null" json:"planName"`
	Days            int     `gorm:"not null" json:"days"`
	DailyRate       float64 `gorm:"not null" json:"dailyRate"`
	NormalSubtotal  float64 `gorm:"not null" json:"normalSubtotal"`
	ChargedSubtotal float64 `gorm:"not null" json:"chargedSubtotal"`
	IsFreeQuota     bool    `gorm:"not null;default:false" json:"isFreeQuota"`
	IsLockedPeriod  bool    `gorm:"not null;default:false" json:"isLockedPeriod"`
}
