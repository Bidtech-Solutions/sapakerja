package domain

import (
	"strings"
	"time"
)

// Konstanta tujuan kode verifikasi (OTP).
const (
	OTPPurposeRegisterVerify = "register_verify"
	OTPPurposeLoginCode      = "login_code"
	OTPPurposePasswordReset  = "password_reset"
	OTPPurposeEmailChange    = "email_change"
	OTPPurposeCreateAccount  = "create_account_verify"
)

// VerificationCode menyimpan kode OTP sekali pakai (kedaluwarsa 10 menit, dibatasi percobaan).
type VerificationCode struct {
	ID        uint       `gorm:"primaryKey" json:"id"`
	Email     string     `gorm:"type:varchar(255);not null;index" json:"email"`
	UserID    *uint      `gorm:"index" json:"userId,omitempty"`
	Purpose   string     `gorm:"type:varchar(40);not null;index" json:"purpose"`
	CodeHash  string     `gorm:"type:varchar(128);not null" json:"-"`
	NewEmail  string     `gorm:"type:varchar(255)" json:"-"`
	Attempts  int        `gorm:"not null;default:0" json:"attempts"`
	ExpiresAt time.Time  `gorm:"not null;index" json:"expiresAt"`
	UsedAt    *time.Time `gorm:"index" json:"usedAt,omitempty"`
	CreatedAt time.Time  `json:"createdAt"`
}

// IsCompanyAliasEmail memeriksa apakah email merupakan alamat login internal perusahaan
// berformat @[slug].sapakerja.com (tidak menerima email masuk, PRD 5.3).
func IsCompanyAliasEmail(email string) bool {
	e := strings.ToLower(strings.TrimSpace(email))
	at := strings.LastIndex(e, "@")
	if at < 0 {
		return false
	}
	domainPart := e[at+1:]
	return strings.HasSuffix(domainPart, ".sapakerja.com") && len(domainPart) > len(".sapakerja.com")
}
