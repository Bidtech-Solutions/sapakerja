package domain

import "time"

const (
	InvitationTypeEmail = "email"
	InvitationTypeLink  = "link"

	NotifTypeMemberJoinedLink   = "member_joined_via_link"
	NotifTypeBillingReminder    = "billing_reminder"
	NotifTypeCompanyInvitation  = "company_invitation"
	NotifTypeInvitationAccepted = "invitation_accepted"
	NotifTypeInvitationDeclined = "invitation_declined"
	NotifTypeAnnouncement       = "announcement"
	NotifTypeLeaveReviewed      = "leave_reviewed"
)

// CompanyInvitation menyimpan undangan email atau tautan undangan (berlaku 1 hari, tidak dapat dicabut).
type CompanyInvitation struct {
	ID              uint       `gorm:"primaryKey" json:"id"`
	CompanyID       uint       `gorm:"not null;index" json:"companyId"`
	Company         *Company   `gorm:"foreignKey:CompanyID" json:"company,omitempty"`
	InvitedByUserID uint       `gorm:"not null;index" json:"invitedByUserId"`
	Type            string     `gorm:"type:varchar(20);not null;index" json:"type"` // email | link
	Email           string     `gorm:"type:varchar(255);index" json:"email,omitempty"`
	Token           string     `gorm:"type:varchar(128);uniqueIndex;not null" json:"token"`
	InviteURL       string     `gorm:"-" json:"inviteUrl,omitempty"`
	Role            string     `gorm:"type:varchar(20);not null;default:'employee'" json:"role"`
	ExpiresAt       time.Time  `gorm:"not null;index" json:"expiresAt"`
	AcceptedAt      *time.Time `gorm:"index" json:"acceptedAt,omitempty"`
	DeclinedAt      *time.Time `gorm:"index" json:"declinedAt,omitempty"`
	CreatedAt       time.Time  `json:"createdAt"`
}

// InAppNotification menyimpan notifikasi aplikasi (anggota baru via tautan, pengingat tagihan, dll.).
type InAppNotification struct {
	ID          uint       `gorm:"primaryKey" json:"id"`
	UserID      uint       `gorm:"not null;index" json:"userId"`
	CompanyID   *uint      `gorm:"index" json:"companyId,omitempty"`
	Company     *Company   `gorm:"foreignKey:CompanyID" json:"-"`
	CompanyName string     `gorm:"-" json:"companyName,omitempty"`
	Type        string     `gorm:"type:varchar(50);not null;index" json:"type"`
	Title       string     `gorm:"type:varchar(200);not null" json:"title"`
	Body        string     `gorm:"type:text;not null" json:"body"`
	ReadAt      *time.Time `gorm:"index" json:"readAt,omitempty"`
	CreatedAt   time.Time  `gorm:"index" json:"createdAt"`
}
