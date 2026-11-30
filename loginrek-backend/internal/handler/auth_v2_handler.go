package handler

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"time"

	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/middleware"
	"loginrek-backend/internal/oauth"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

const (
	otpTTL         = 10 * time.Minute
	otpMaxAttempts = 5
)

func (h *AuthHandler) hashOTP(purpose, email, code string) string {
	mac := hmac.New(sha256.New, []byte(h.cfg.JWTSecret))
	mac.Write([]byte(purpose + ":" + strings.ToLower(strings.TrimSpace(email)) + ":" + strings.TrimSpace(code)))
	return hex.EncodeToString(mac.Sum(nil))
}

func generateNumericOTP() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func (h *AuthHandler) issueOTP(c *gin.Context, email string, userID *uint, purpose, newEmail, subject, bodyTemplate string) error {
	code, err := generateNumericOTP()
	if err != nil {
		return err
	}
	email = strings.ToLower(strings.TrimSpace(email))
	now := time.Now()
	// Nonaktifkan kode lama untuk (email, purpose) yang belum terpakai.
	_ = h.db.Model(&domain.VerificationCode{}).
		Where("LOWER(email) = ? AND purpose = ? AND used_at IS NULL", email, purpose).
		Update("used_at", now).Error

	rec := domain.VerificationCode{
		Email:     email,
		UserID:    userID,
		Purpose:   purpose,
		CodeHash:  h.hashOTP(purpose, email, code),
		NewEmail:  strings.ToLower(strings.TrimSpace(newEmail)),
		ExpiresAt: now.Add(otpTTL),
	}
	if err := h.db.Create(&rec).Error; err != nil {
		return err
	}
	return h.mailer.Send(c.Request.Context(), email, subject, fmt.Sprintf(bodyTemplate, code))
}

var errOTPAlreadyUsed = errors.New("otp already used")

func sanitizeOTPCode(code string) string {
	return strings.ReplaceAll(strings.TrimSpace(code), " ", "")
}

func (h *AuthHandler) verifyOTPRecord(email, purpose, code string) (*domain.VerificationCode, string) {
	email = strings.ToLower(strings.TrimSpace(email))
	code = sanitizeOTPCode(code)
	if email == "" || code == "" {
		return nil, "Email dan kode verifikasi wajib diisi."
	}

	var rec domain.VerificationCode
	err := h.db.Where("LOWER(email) = ? AND purpose = ? AND used_at IS NULL", email, purpose).
		Order("id desc").
		First(&rec).Error
	if err != nil {
		return nil, "Kode verifikasi tidak valid atau sudah kedaluwarsa."
	}
	if time.Now().After(rec.ExpiresAt) {
		return nil, "Kode verifikasi sudah kedaluwarsa."
	}
	if rec.Attempts >= otpMaxAttempts {
		return nil, "Terlalu banyak percobaan kode yang salah. Silakan minta kode baru."
	}

	expected := h.hashOTP(purpose, email, code)
	if !hmac.Equal([]byte(rec.CodeHash), []byte(expected)) {
		_ = h.db.Model(&rec).Update("attempts", gorm.Expr("attempts + 1")).Error
		return nil, "Kode verifikasi tidak valid."
	}

	return &rec, ""
}

func (h *AuthHandler) consumeOTP(email, purpose, code string) (*domain.VerificationCode, string) {
	rec, errMsg := h.verifyOTPRecord(email, purpose, code)
	if errMsg != "" {
		return nil, errMsg
	}

	now := time.Now()
	res := h.db.Model(&domain.VerificationCode{}).
		Where("id = ? AND used_at IS NULL", rec.ID).
		Update("used_at", now)
	if res.Error != nil {
		return nil, "Gagal memverifikasi kode."
	}
	if res.RowsAffected == 0 {
		return nil, "Kode verifikasi tidak valid atau sudah kedaluwarsa."
	}
	rec.UsedAt = &now
	return rec, ""
}

// Register mendaftarkan akun SapaKerja baru via email + kata sandi dan mengirim OTP verifikasi email (PRD 5.1).
func (h *AuthHandler) Register(c *gin.Context) {
	var req struct {
		FullName string `json:"fullName" binding:"required"`
		Email    string `json:"email" binding:"required"`
		Password string `json:"password" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Nama lengkap, email, dan kata sandi wajib diisi."})
		return
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !strings.Contains(email, "@") || domain.IsCompanyAliasEmail(email) {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Gunakan alamat email pribadi yang valid."})
		return
	}
	if len(req.Password) < 6 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Kata sandi minimal 6 karakter."})
		return
	}

	var existing domain.User
	if err := h.db.Where("LOWER(email) = ?", email).First(&existing).Error; err == nil {
		c.JSON(http.StatusConflict, gin.H{"message": "Email sudah terdaftar. Silakan masuk ke akun Anda."})
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memproses kata sandi."})
		return
	}

	user := domain.User{
		FullName:     strings.TrimSpace(req.FullName),
		Email:        email,
		Password:     string(hash),
		EmployeeType: "Karyawan",
		PlatformRole: domain.PlatformRoleNone,
	}
	if err := h.db.Create(&user).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat akun."})
		return
	}

	if err := h.issueOTP(
		c,
		user.Email,
		&user.ID,
		domain.OTPPurposeRegisterVerify,
		"",
		"Kode Verifikasi Email SapaKerja",
		"Kode verifikasi email SapaKerja Anda adalah: %s (berlaku 10 menit).",
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengirim kode verifikasi email."})
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"data": gin.H{
			"message": "Pendaftaran berhasil. Masukkan kode verifikasi yang dikirim ke email Anda.",
			"email":   user.Email,
		},
	})
}

// autoAcceptPendingEmailInvitations menerima otomatis undangan email aktif yang cocok
// dengan alamat email akun yang baru saja mendaftar/terverifikasi (PRD 5.3).
func (h *AuthHandler) autoAcceptPendingEmailInvitations(user domain.User) []uint {
	email := strings.ToLower(strings.TrimSpace(user.Email))
	if email == "" || domain.IsCompanyAliasEmail(email) {
		return nil
	}

	now := time.Now()
	var pending []domain.CompanyInvitation
	if err := h.db.Preload("Company").
		Where("type = ? AND LOWER(email) = ? AND accepted_at IS NULL AND declined_at IS NULL AND expires_at > ?", domain.InvitationTypeEmail, email, now).
		Order("id asc").
		Find(&pending).Error; err != nil || len(pending) == 0 {
		return nil
	}

	var joinedCompanyIDs []uint
	for _, inv := range pending {
		if inv.Company == nil {
			continue
		}
		// PRD 6.4: jangan auto-join ke perusahaan yang sedang terkunci tagihan.
		var lockedCount int64
		h.db.Model(&domain.CompanyMember{}).
			Where("company_id = ? AND left_at IS NULL AND is_locked = ?", inv.CompanyID, true).
			Count(&lockedCount)
		if lockedCount > 0 {
			continue
		}

		err := h.db.Transaction(func(tx *gorm.DB) error {
			var existing domain.CompanyMember
			if err := tx.Where("company_id = ? AND user_id = ? AND left_at IS NULL", inv.CompanyID, user.ID).First(&existing).Error; err != nil {
				member := domain.CompanyMember{
					CompanyID:    inv.CompanyID,
					UserID:       user.ID,
					Role:         domain.CompanyRoleEmployee,
					EmployeeType: "Karyawan",
					JoinedAt:     now,
				}
				if err := tx.Create(&member).Error; err != nil {
					return err
				}
			}
			if err := tx.Model(&domain.CompanyInvitation{}).
				Where("id = ? AND accepted_at IS NULL", inv.ID).
				Update("accepted_at", now).Error; err != nil {
				return err
			}
			cid := inv.CompanyID
			return tx.Create(&domain.InAppNotification{
				UserID:    user.ID,
				CompanyID: &cid,
				Type:      domain.NotifTypeInvitationAccepted,
				Title:     fmt.Sprintf("Undangan Diterima — %s", inv.Company.Name),
				Body:      fmt.Sprintf("Anda otomatis bergabung ke %s sebagai Karyawan setelah pendaftaran.", inv.Company.Name),
			}).Error
		})
		if err == nil {
			joinedCompanyIDs = append(joinedCompanyIDs, inv.CompanyID)
		}
	}
	return joinedCompanyIDs
}

// VerifyEmail memverifikasi OTP pendaftaran, menandai email terverifikasi, dan langsung login (PRD 5.1).
func (h *AuthHandler) VerifyEmail(c *gin.Context) {
	var req struct {
		Email      string `json:"email" binding:"required"`
		Code       string `json:"code" binding:"required"`
		DeviceName string `json:"deviceName"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email dan kode verifikasi wajib diisi."})
		return
	}

	rec, errMsg := h.consumeOTP(req.Email, domain.OTPPurposeRegisterVerify, req.Code)
	if errMsg != "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": errMsg})
		return
	}

	var user domain.User
	if err := h.db.Where("LOWER(email) = ?", rec.Email).First(&user).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Akun tidak ditemukan."})
		return
	}

	now := time.Now()
	user.EmailVerifiedAt = &now
	_ = h.db.Model(&user).Update("email_verified_at", now).Error

	joinedCompanyIDs := h.autoAcceptPendingEmailInvitations(user)

	token, expiresAt, err := middleware.GenerateSessionToken(h.db, user.ID, user.Email, req.DeviceName, h.cfg.JWTSecret)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat sesi login."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"token":                token,
			"user":                 user.ToResponse(),
			"expiresAt":            expiresAt,
			"autoJoinedCompanyIds": joinedCompanyIDs,
		},
	})
}

// OAuthGoogle menangani daftar/masuk Google (mencocokkan HANYA sub, PRD 5.1).
func (h *AuthHandler) OAuthGoogle(c *gin.Context) {
	h.handleOAuthLogin(c, "google")
}

// OAuthApple menangani daftar/masuk Apple (mencocokkan HANYA sub, mendukung email relay & nama login pertama, PRD 5.1).
func (h *AuthHandler) OAuthApple(c *gin.Context) {
	h.handleOAuthLogin(c, "apple")
}

func (h *AuthHandler) verifyOAuthToken(c *gin.Context, provider, idToken string) (*oauth.Profile, error) {
	switch provider {
	case "google":
		return h.oauth.VerifyGoogle(c.Request.Context(), idToken)
	case "apple":
		return h.oauth.VerifyApple(c.Request.Context(), idToken)
	default:
		return nil, fmt.Errorf("penyedia OAuth tidak didukung: %s", provider)
	}
}

func (h *AuthHandler) handleOAuthLogin(c *gin.Context, provider string) {
	var req struct {
		IDToken    string `json:"idToken" binding:"required"`
		FullName   string `json:"fullName"`
		DeviceName string `json:"deviceName"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Token OAuth wajib diisi."})
		return
	}

	profile, err := h.verifyOAuthToken(c, provider, req.IDToken)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"message": err.Error()})
		return
	}

	// 1. Cocokkan HANYA berdasarkan (provider, provider_sub) — bukan email (PRD 5.1).
	var identity domain.UserIdentity
	err = h.db.Where("provider = ? AND provider_sub = ?", provider, profile.Sub).First(&identity).Error
	if err == nil {
		var user domain.User
		if err := h.db.First(&user, identity.UserID).Error; err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{"message": "Akun tidak ditemukan."})
			return
		}
		token, expiresAt, err := middleware.GenerateSessionToken(h.db, user.ID, user.Email, req.DeviceName, h.cfg.JWTSecret)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat sesi login."})
			return
		}
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"token":     token,
				"user":      user.ToResponse(),
				"expiresAt": expiresAt,
				"isNewUser": false,
			},
		})
		return
	}

	// 2. Belum terhubung -> perlakukan sebagai pendaftaran akun baru.
	email := strings.ToLower(strings.TrimSpace(profile.Email))
	if email == "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email dari penyedia OAuth tidak tersedia."})
		return
	}

	// Tolak bila email sudah menjadi email utama akun SapaKerja lain (PRD 5.1).
	var conflict domain.User
	if err := h.db.Where("LOWER(email) = ?", email).First(&conflict).Error; err == nil {
		c.JSON(http.StatusConflict, gin.H{
			"code":    "EMAIL_ALREADY_REGISTERED",
			"message": "Email ini sudah terdaftar di akun SapaKerja lain. Masuk ke akun tersebut lalu hubungkan akun Google/Apple dari halaman profil.",
		})
		return
	}

	fullName := strings.TrimSpace(profile.FullName)
	if fullName == "" {
		fullName = strings.TrimSpace(req.FullName)
	}
	if fullName == "" {
		fullName = strings.Split(email, "@")[0]
	}

	randomPw := make([]byte, 24)
	_, _ = rand.Read(randomPw)
	pwHash, _ := bcrypt.GenerateFromPassword([]byte(hex.EncodeToString(randomPw)), bcrypt.DefaultCost)

	now := time.Now()
	var avatarPtr *string
	if profile.AvatarURL != "" {
		avatarPtr = &profile.AvatarURL
	}

	user := domain.User{
		FullName:        fullName,
		Email:           email,
		Password:        string(pwHash),
		EmployeeType:    "Karyawan",
		PlatformRole:    domain.PlatformRoleNone,
		EmailVerifiedAt: &now,
		AvatarURL:       avatarPtr,
	}

	err = h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&user).Error; err != nil {
			return err
		}
		idRec := domain.UserIdentity{
			UserID:           user.ID,
			Provider:         provider,
			ProviderSub:      profile.Sub,
			ProviderEmail:    email,
			IsSignupProvider: true,
		}
		return tx.Create(&idRec).Error
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mendaftarkan akun OAuth."})
		return
	}

	joinedCompanyIDs := h.autoAcceptPendingEmailInvitations(user)

	token, expiresAt, err := middleware.GenerateSessionToken(h.db, user.ID, user.Email, req.DeviceName, h.cfg.JWTSecret)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat sesi login."})
		return
	}
	c.JSON(http.StatusCreated, gin.H{
		"data": gin.H{
			"token":                token,
			"user":                 user.ToResponse(),
			"expiresAt":            expiresAt,
			"isNewUser":            true,
			"autoJoinedCompanyIds": joinedCompanyIDs,
		},
	})
}

// RequestLoginCode mengirim kode login sekali pakai ke email utama (respons seragam, PRD 5.4).
func (h *AuthHandler) RequestLoginCode(c *gin.Context) {
	var req struct {
		Email string `json:"email" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email wajib diisi."})
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))

	// Akun @[slug].sapakerja.com tidak menerima email; respons tetap seragam agar tidak membocorkan status akun.
	if !domain.IsCompanyAliasEmail(email) {
		var user domain.User
		if err := h.db.Where("LOWER(email) = ?", email).First(&user).Error; err == nil {
			_ = h.issueOTP(
				c,
				user.Email,
				&user.ID,
				domain.OTPPurposeLoginCode,
				"",
				"Kode Masuk SapaKerja",
				"Kode masuk sekali pakai SapaKerja Anda: %s (berlaku 10 menit).",
			)
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message": "Jika email terdaftar dan dapat menerima email, kode masuk telah dikirim.",
		},
	})
}

// VerifyLoginCode memverifikasi OTP login dan membuat sesi JWT (PRD 5.4).
func (h *AuthHandler) VerifyLoginCode(c *gin.Context) {
	var req struct {
		Email      string `json:"email" binding:"required"`
		Code       string `json:"code" binding:"required"`
		DeviceName string `json:"deviceName"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email dan kode masuk wajib diisi."})
		return
	}

	rec, errMsg := h.consumeOTP(req.Email, domain.OTPPurposeLoginCode, req.Code)
	if errMsg != "" {
		c.JSON(http.StatusUnauthorized, gin.H{"message": errMsg})
		return
	}

	var user domain.User
	if err := h.db.Where("LOWER(email) = ?", rec.Email).First(&user).Error; err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Kode masuk tidak valid."})
		return
	}

	token, expiresAt, err := middleware.GenerateSessionToken(h.db, user.ID, user.Email, req.DeviceName, h.cfg.JWTSecret)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal membuat sesi login."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"token":     token,
			"user":      user.ToResponse(),
			"expiresAt": expiresAt,
		},
	})
}

// ForgotPassword mengirim OTP reset kata sandi ke email utama (respons seragam, PRD 5.4).
func (h *AuthHandler) ForgotPassword(c *gin.Context) {
	var req struct {
		Email string `json:"email" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email wajib diisi."})
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))

	if !domain.IsCompanyAliasEmail(email) {
		var user domain.User
		if err := h.db.Where("LOWER(email) = ?", email).First(&user).Error; err == nil {
			_ = h.issueOTP(
				c,
				user.Email,
				&user.ID,
				domain.OTPPurposePasswordReset,
				"",
				"Kode Reset Kata Sandi SapaKerja",
				"Kode reset kata sandi SapaKerja Anda: %s (berlaku 10 menit).",
			)
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message": "Jika email terdaftar dan dapat menerima email, kode reset kata sandi telah dikirim.",
		},
	})
}

// ResetPassword memverifikasi OTP, mengganti kata sandi, dan mencabut SELURUH sesi aktif di semua perangkat (PRD 5.4 & 5.6).
func (h *AuthHandler) ResetPassword(c *gin.Context) {
	var req struct {
		Email       string `json:"email" binding:"required"`
		Code        string `json:"code" binding:"required"`
		NewPassword string `json:"newPassword" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email, kode verifikasi, dan kata sandi baru wajib diisi."})
		return
	}
	if len(req.NewPassword) < 6 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Kata sandi baru minimal 6 karakter."})
		return
	}

	rec, errMsg := h.verifyOTPRecord(req.Email, domain.OTPPurposePasswordReset, req.Code)
	if errMsg != "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": errMsg})
		return
	}

	var user domain.User
	if err := h.db.Where("LOWER(email) = ?", rec.Email).First(&user).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Akun tidak ditemukan."})
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memproses kata sandi baru."})
		return
	}

	now := time.Now()
	err = h.db.Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&domain.VerificationCode{}).
			Where("id = ? AND used_at IS NULL", rec.ID).
			Update("used_at", now)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return errOTPAlreadyUsed
		}
		if err := tx.Model(&user).Updates(map[string]any{
			"password":             string(hash),
			"must_change_password": false,
		}).Error; err != nil {
			return err
		}
		// PRD 5.6: saat kata sandi direset, akun otomatis keluar dari semua perangkat.
		return middleware.RevokeAllUserSessions(tx, user.ID)
	})
	if err != nil {
		if errors.Is(err, errOTPAlreadyUsed) {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Kode verifikasi tidak valid atau sudah kedaluwarsa."})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan kata sandi baru."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message": "Kata sandi berhasil direset. Silakan masuk kembali di semua perangkat.",
		},
	})
}

// ListIdentities menampilkan daftar akun Google/Apple yang terhubung ke user aktif.
func (h *AuthHandler) ListIdentities(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	var identities []domain.UserIdentity
	if err := h.db.Where("user_id = ?", user.ID).Order("id asc").Find(&identities).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memuat akun terhubung."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": identities})
}

// LinkIdentity menghubungkan Google/Apple ke akun yang sedang login (PRD 5.2 & 5.3).
func (h *AuthHandler) LinkIdentity(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	var req struct {
		Provider string `json:"provider" binding:"required"`
		IDToken  string `json:"idToken" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Penyedia dan token OAuth wajib diisi."})
		return
	}
	provider := strings.ToLower(strings.TrimSpace(req.Provider))
	profile, err := h.verifyOAuthToken(c, provider, req.IDToken)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"message": err.Error()})
		return
	}

	// Satu akun Google/Apple hanya dapat terhubung ke satu akun SapaKerja (PRD 5.2).
	var existingID domain.UserIdentity
	if err := h.db.Where("provider = ? AND provider_sub = ?", provider, profile.Sub).First(&existingID).Error; err == nil {
		c.JSON(http.StatusConflict, gin.H{"message": "Akun " + provider + " ini sudah terhubung ke akun SapaKerja."})
		return
	}

	// Tidak boleh dihubungkan bila emailnya sudah jadi email utama akun SapaKerja LAIN (PRD 5.2).
	if profile.Email != "" {
		var other domain.User
		if err := h.db.Where("LOWER(email) = ? AND id <> ?", profile.Email, user.ID).First(&other).Error; err == nil {
			c.JSON(http.StatusConflict, gin.H{"message": "Email akun " + provider + " sudah terdaftar sebagai email utama akun SapaKerja lain."})
			return
		}
	}

	idRec := domain.UserIdentity{
		UserID:           user.ID,
		Provider:         provider,
		ProviderSub:      profile.Sub,
		ProviderEmail:    profile.Email,
		IsSignupProvider: false,
	}

	emailReplaced := false
	err = h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&idRec).Error; err != nil {
			return err
		}
		// Pengecualian PRD 5.3: akun @[slug].sapakerja.com otomatis mengganti email utama ke email Google/Apple.
		if domain.IsCompanyAliasEmail(user.Email) && profile.Email != "" {
			now := time.Now()
			if err := tx.Model(&user).Updates(map[string]any{
				"email":                 profile.Email,
				"email_verified_at":     now,
				"managed_by_company_id": nil,
			}).Error; err != nil {
				return err
			}
			user.Email = profile.Email
			user.ManagedByCompanyID = nil
			emailReplaced = true
		}
		return nil
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menghubungkan akun " + provider + "."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"identity":      idRec,
			"emailReplaced": emailReplaced,
			"user":          user.ToResponse(),
		},
	})
}

// UnlinkIdentity memutus tautan Google/Apple yang dihubungkan belakangan; provider pendaftar ditolak (PRD 5.2).
func (h *AuthHandler) UnlinkIdentity(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	provider := strings.ToLower(strings.TrimSpace(c.Param("provider")))

	var idRec domain.UserIdentity
	if err := h.db.Where("user_id = ? AND provider = ?", user.ID, provider).First(&idRec).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Tautan akun " + provider + " tidak ditemukan."})
		return
	}
	if idRec.IsSignupProvider {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Akun " + provider + " yang dipakai untuk mendaftar tidak dapat diputus."})
		return
	}
	if err := h.db.Delete(&idRec).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memutus tautan akun."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Tautan akun " + provider + " berhasil diputus."}})
}

// RequestEmailChange mengirim OTP verifikasi ke email tujuan (PRD 5.5).
func (h *AuthHandler) RequestEmailChange(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	var req struct {
		NewEmail string `json:"newEmail" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email baru wajib diisi."})
		return
	}
	newEmail := strings.ToLower(strings.TrimSpace(req.NewEmail))
	if !strings.Contains(newEmail, "@") || domain.IsCompanyAliasEmail(newEmail) {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Gunakan alamat email pribadi yang valid."})
		return
	}
	if strings.EqualFold(newEmail, user.Email) {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email baru sama dengan email saat ini."})
		return
	}
	var conflict domain.User
	if err := h.db.Where("LOWER(email) = ?", newEmail).First(&conflict).Error; err == nil {
		c.JSON(http.StatusConflict, gin.H{"message": "Email tujuan sudah digunakan akun lain."})
		return
	}

	if err := h.issueOTP(
		c,
		newEmail,
		&user.ID,
		domain.OTPPurposeEmailChange,
		newEmail,
		"Kode Verifikasi Ubah Email SapaKerja",
		"Kode konfirmasi perubahan email utama SapaKerja Anda: %s (berlaku 10 menit).",
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengirim kode verifikasi ke email tujuan."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message":  "Kode verifikasi telah dikirim ke email tujuan.",
			"newEmail": newEmail,
		},
	})
}

// VerifyEmailChange mengonfirmasi OTP email tujuan, mengubah email utama, dan memberi notifikasi ke email lama (PRD 5.5).
func (h *AuthHandler) VerifyEmailChange(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	var req struct {
		NewEmail string `json:"newEmail" binding:"required"`
		Code     string `json:"code" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Email tujuan dan kode verifikasi wajib diisi."})
		return
	}
	newEmail := strings.ToLower(strings.TrimSpace(req.NewEmail))
	rec, errMsg := h.consumeOTP(newEmail, domain.OTPPurposeEmailChange, req.Code)
	if errMsg != "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": errMsg})
		return
	}
	if rec.UserID == nil || *rec.UserID != user.ID {
		c.JSON(http.StatusForbidden, gin.H{"message": "Kode verifikasi tidak cocok dengan akun Anda."})
		return
	}

	var conflict domain.User
	if err := h.db.Where("LOWER(email) = ? AND id <> ?", newEmail, user.ID).First(&conflict).Error; err == nil {
		c.JSON(http.StatusConflict, gin.H{"message": "Email tujuan sudah digunakan akun lain."})
		return
	}

	oldEmail := user.Email
	now := time.Now()
	if err := h.db.Model(&user).Updates(map[string]any{
		"email":                 newEmail,
		"email_verified_at":     now,
		"managed_by_company_id": nil,
	}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengubah email utama."})
		return
	}
	user.Email = newEmail
	user.ManagedByCompanyID = nil

	// Pemberitahuan keamanan ke email lama (bila bukan @[slug].sapakerja.com).
	if !domain.IsCompanyAliasEmail(oldEmail) {
		_ = h.mailer.Send(
			c.Request.Context(),
			oldEmail,
			"Email Utama SapaKerja Anda Diubah",
			fmt.Sprintf("Email utama akun SapaKerja Anda telah diubah dari %s menjadi %s.", oldEmail, newEmail),
		)
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message": "Email utama berhasil diubah.",
			"user":    user.ToResponse(),
		},
	})
}

// DeleteAccount menghapus akun pribadi (soft-delete + cabut seluruh sesi & tautan OAuth, PRD 12).
// Ditolak bila user masih menjadi Owner perusahaan aktif (harus alih kepemilikan atau hapus perusahaan dulu).
func (h *AuthHandler) DeleteAccount(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	if user.IsPrimarySuperAdmin {
		c.JSON(http.StatusForbidden, gin.H{"message": "Akun Super Admin pertama tidak dapat dihapus."})
		return
	}

	var ownedCount int64
	h.db.Model(&domain.Company{}).Where("owner_id = ?", user.ID).Count(&ownedCount)
	if ownedCount > 0 {
		c.JSON(http.StatusConflict, gin.H{
			"code":    "MUST_TRANSFER_OR_DELETE_COMPANIES",
			"message": "Anda masih menjadi Owner perusahaan aktif. Alihkan kepemilikan atau hapus perusahaan terlebih dahulu sebelum menghapus akun.",
		})
		return
	}

	now := time.Now()
	err := h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&domain.CompanyMember{}).
			Where("user_id = ? AND left_at IS NULL", user.ID).
			Update("left_at", now).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&domain.UserIdentity{}).Error; err != nil {
			return err
		}
		if err := tx.Delete(&user).Error; err != nil {
			return err
		}
		return middleware.RevokeAllUserSessions(tx, user.ID)
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menghapus akun."})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message": "Akun berhasil dihapus.",
		},
	})
}

// UpdatePushToken menyimpan Expo Push Token perangkat pengguna untuk notifikasi izin & slip gaji.
func (h *AuthHandler) UpdatePushToken(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	var req struct {
		Token string `json:"token"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Payload push token tidak valid."})
		return
	}
	trimmed := strings.TrimSpace(req.Token)
	var ptr *string
	if trimmed != "" {
		ptr = &trimmed
	}
	if err := h.db.Model(&user).Update("expo_push_token", ptr).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan push token."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Push token diperbarui."}})
}
