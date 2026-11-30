package router_test

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"testing"

	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/oauth"
	"loginrek-backend/internal/router"
	"loginrek-backend/internal/storage"

	"github.com/gin-gonic/gin"
)

type sentMail struct {
	To, Subject, Body string
}

type spyMailer struct {
	mails []sentMail
}

func (s *spyMailer) Send(_ context.Context, to, subject, body string) error {
	s.mails = append(s.mails, sentMail{To: to, Subject: subject, Body: body})
	return nil
}

func (s *spyMailer) lastOTP(t *testing.T, to string) string {
	t.Helper()
	re := regexp.MustCompile(`\b(\d{6})\b`)
	for i := len(s.mails) - 1; i >= 0; i-- {
		if s.mails[i].To == to {
			if m := re.FindStringSubmatch(s.mails[i].Body); len(m) == 2 {
				return m[1]
			}
		}
	}
	t.Fatalf("tidak ditemukan OTP untuk %s (total email=%d)", to, len(s.mails))
	return ""
}

type mockOAuth struct {
	tokens map[string]*oauth.Profile
}

func (m *mockOAuth) VerifyGoogle(_ context.Context, idToken string) (*oauth.Profile, error) {
	if p, ok := m.tokens["google:"+idToken]; ok {
		return p, nil
	}
	return nil, errors.New("token Google tidak valid")
}

func (m *mockOAuth) VerifyApple(_ context.Context, idToken string) (*oauth.Profile, error) {
	if p, ok := m.tokens["apple:"+idToken]; ok {
		return p, nil
	}
	return nil, errors.New("token Apple tidak valid")
}

func newV2Env(t *testing.T) (*env, *spyMailer, *mockOAuth) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	cfg := testConfig(t)
	db := openDB(t, cfg)
	m := &spyMailer{}
	v := &mockOAuth{tokens: make(map[string]*oauth.Profile)}
	engine := router.NewWithDeps(cfg, db, storage.NewStorageService(cfg), router.Deps{Mailer: m, OAuth: v})
	return &env{cfg: cfg, db: db, engine: engine}, m, v
}

func TestAuthV2_RegisterAndVerifyEmail(t *testing.T) {
	e, m, _ := newV2Env(t)

	code, out := e.do(t, http.MethodPost, "/api/v1/auth/register", "", map[string]any{
		"fullName": "Rina Kartika",
		"email":    "rina@example.com",
		"password": "password123",
	})
	if code != 201 {
		t.Fatalf("register harus 201, dapat %d (%v)", code, out)
	}

	otp := m.lastOTP(t, "rina@example.com")
	code, out = e.do(t, http.MethodPost, "/api/v1/auth/verify-email", "", map[string]any{
		"email": "rina@example.com",
		"code":  otp,
	})
	if code != 200 {
		t.Fatalf("verify-email harus 200, dapat %d (%v)", code, out)
	}
	tok := out["data"].(map[string]any)["token"].(string)
	if code, _ := e.do(t, http.MethodGet, "/api/v1/auth/me", tok, nil); code != 200 {
		t.Fatalf("token setelah verify-email harus valid (200), dapat %d", code)
	}

	// OTP sekali pakai: tidak boleh dipakai ulang.
	if code, _ := e.do(t, http.MethodPost, "/api/v1/auth/verify-email", "", map[string]any{
		"email": "rina@example.com",
		"code":  otp,
	}); code != 400 {
		t.Fatalf("OTP bekas harus ditolak (400), dapat %d", code)
	}
}

func TestAuthV2_LoginCodeAndAliasEmailNoMail(t *testing.T) {
	e, m, _ := newV2Env(t)

	// Akun normal menerima OTP login.
	if code, _ := e.do(t, http.MethodPost, "/api/v1/auth/login-code/request", "", map[string]any{"email": staffEmail}); code != 200 {
		t.Fatalf("login-code request harus 200, dapat %d", code)
	}
	otp := m.lastOTP(t, staffEmail)
	code, out := e.do(t, http.MethodPost, "/api/v1/auth/login-code/verify", "", map[string]any{
		"email": staffEmail,
		"code":  otp,
	})
	if code != 200 || out["data"].(map[string]any)["token"].(string) == "" {
		t.Fatalf("login-code verify harus 200 dengan token, dapat %d (%v)", code, out)
	}

	// Akun @[slug].sapakerja.com tidak menerima email, namun respons tetap 200 seragam.
	before := len(m.mails)
	createTestUser(t, e, "karyawan@toko-maju.sapakerja.com", "pass-1234", domain.PlatformRoleNone)
	if code, _ := e.do(t, http.MethodPost, "/api/v1/auth/login-code/request", "", map[string]any{"email": "karyawan@toko-maju.sapakerja.com"}); code != 200 {
		t.Fatalf("login-code alias email harus 200 seragam, dapat %d", code)
	}
	if len(m.mails) != before {
		t.Fatal("email tidak boleh dikirim ke alamat @[slug].sapakerja.com")
	}
}

func TestAuthV2_ForgotResetPasswordRevokesAllSessions(t *testing.T) {
	e, m, _ := newV2Env(t)
	tok1 := e.login(t, staffEmail, staffPassword)
	tok2 := e.login(t, staffEmail, staffPassword)

	if code, _ := e.do(t, http.MethodPost, "/api/v1/auth/password/forgot", "", map[string]any{"email": staffEmail}); code != 200 {
		t.Fatalf("forgot password harus 200, dapat %d", code)
	}
	otp := m.lastOTP(t, staffEmail)

	if code, out := e.do(t, http.MethodPost, "/api/v1/auth/password/reset", "", map[string]any{
		"email":       staffEmail,
		"code":        otp,
		"newPassword": "new-secure-password",
	}); code != 200 {
		t.Fatalf("reset password harus 200, dapat %d (%v)", code, out)
	}

	// PRD 5.6: semua sesi lama harus dicabut.
	if code, _ := e.do(t, http.MethodGet, "/api/v1/auth/me", tok1, nil); code != 401 {
		t.Fatalf("sesi 1 setelah reset password harus 401, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/auth/me", tok2, nil); code != 401 {
		t.Fatalf("sesi 2 setelah reset password harus 401, dapat %d", code)
	}

	// Login dengan password baru berhasil.
	e.login(t, staffEmail, "new-secure-password")
}

func TestAuthV2_OAuthSubMatchingAndConflict(t *testing.T) {
	e, _, v := newV2Env(t)

	v.tokens["google:tok-g1"] = &oauth.Profile{
		Provider: "google",
		Sub:      "google-sub-1",
		Email:    "dina@gmail.com",
		FullName: "Dina Putri",
	}
	v.tokens["google:tok-g1-new-email"] = &oauth.Profile{
		Provider: "google",
		Sub:      "google-sub-1",
		Email:    "dina.baru@gmail.com",
		FullName: "Dina Putri",
	}
	v.tokens["google:tok-conflict"] = &oauth.Profile{
		Provider: "google",
		Sub:      "google-sub-other",
		Email:    staffEmail,
		FullName: "Duplikat",
	}
	v.tokens["apple:tok-apple-relay"] = &oauth.Profile{
		Provider: "apple",
		Sub:      "apple-sub-1",
		Email:    "xyz123@privaterelay.appleid.com",
	}

	// 1. Pendaftaran pertama via Google -> 201.
	code, out := e.do(t, http.MethodPost, "/api/v1/auth/oauth/google", "", map[string]any{"idToken": "tok-g1"})
	if code != 201 {
		t.Fatalf("daftar Google pertama harus 201, dapat %d (%v)", code, out)
	}
	userID1 := out["data"].(map[string]any)["user"].(map[string]any)["id"].(float64)

	// 2. Login ulang dengan sub yang sama meski email Google berubah -> tetap masuk akun yang sama (PRD 5.1).
	code, out = e.do(t, http.MethodPost, "/api/v1/auth/oauth/google", "", map[string]any{"idToken": "tok-g1-new-email"})
	if code != 200 {
		t.Fatalf("login Google sub sama harus 200, dapat %d (%v)", code, out)
	}
	if out["data"].(map[string]any)["user"].(map[string]any)["id"].(float64) != userID1 {
		t.Fatal("login Google harus mencocokkan sub ke akun yang sama")
	}

	// 3. Pendaftaran OAuth dengan email yang sudah jadi email utama akun lain -> ditolak 409.
	code, out = e.do(t, http.MethodPost, "/api/v1/auth/oauth/google", "", map[string]any{"idToken": "tok-conflict"})
	if code != 409 || out["code"] != "EMAIL_ALREADY_REGISTERED" {
		t.Fatalf("email OAuth duplikat harus 409 EMAIL_ALREADY_REGISTERED, dapat %d (%v)", code, out)
	}

	// 4. Apple Sign-In dengan email relay & nama di login pertama.
	code, out = e.do(t, http.MethodPost, "/api/v1/auth/oauth/apple", "", map[string]any{
		"idToken":  "tok-apple-relay",
		"fullName": "Budi Apple",
	})
	if code != 201 {
		t.Fatalf("daftar Apple relay harus 201, dapat %d (%v)", code, out)
	}
	uApple := out["data"].(map[string]any)["user"].(map[string]any)
	if uApple["fullName"] != "Budi Apple" || uApple["email"] != "xyz123@privaterelay.appleid.com" {
		t.Fatalf("data akun Apple relay tidak sesuai: %v", uApple)
	}
}

func TestAuthV2_LinkUnlinkAndCompanyAliasReplace(t *testing.T) {
	e, _, v := newV2Env(t)

	v.tokens["google:g-signup"] = &oauth.Profile{Provider: "google", Sub: "g-sub-10", Email: "sari@gmail.com", FullName: "Sari"}
	v.tokens["apple:a-second"] = &oauth.Profile{Provider: "apple", Sub: "a-sub-10", Email: "sari.apple@icloud.com"}
	v.tokens["google:g-alias"] = &oauth.Profile{Provider: "google", Sub: "g-sub-20", Email: "budi.pribadi@gmail.com"}

	// Akun daftar via Google -> tidak boleh unlink Google, boleh link & unlink Apple (PRD 5.2).
	_, out := e.do(t, http.MethodPost, "/api/v1/auth/oauth/google", "", map[string]any{"idToken": "g-signup"})
	tok := out["data"].(map[string]any)["token"].(string)

	if code, _ := e.do(t, http.MethodDelete, "/api/v1/auth/identities/google", tok, nil); code != 400 {
		t.Fatalf("unlink provider pendaftar harus 400, dapat %d", code)
	}
	code, linkOut := e.do(t, http.MethodPost, "/api/v1/auth/identities/link", tok, map[string]any{
		"provider": "apple",
		"idToken":  "a-second",
	})
	if code != 200 || linkOut["data"].(map[string]any)["emailReplaced"] != false {
		t.Fatalf("link Apple untuk akun biasa harus 200 tanpa ganti email utama, dapat %d (%v)", code, linkOut)
	}
	if code, _ := e.do(t, http.MethodDelete, "/api/v1/auth/identities/apple", tok, nil); code != 200 {
		t.Fatalf("unlink provider kedua (Apple) harus 200, dapat %d", code)
	}

	// Akun @[slug].sapakerja.com yang link Google -> otomatis ganti email utama (PRD 5.3).
	aliasUser := createTestUser(t, e, "budi@bidtech.sapakerja.com", "pass-1234", domain.PlatformRoleNone)
	compID := uint(99)
	e.db.Model(&aliasUser).Update("managed_by_company_id", compID)
	aliasTok := e.login(t, aliasUser.Email, "pass-1234")

	code, linkOut = e.do(t, http.MethodPost, "/api/v1/auth/identities/link", aliasTok, map[string]any{
		"provider": "google",
		"idToken":  "g-alias",
	})
	if code != 200 || linkOut["data"].(map[string]any)["emailReplaced"] != true {
		t.Fatalf("link Google pada akun @[slug].sapakerja.com harus mengganti email utama, dapat %d (%v)", code, linkOut)
	}
	var updated domain.User
	e.db.First(&updated, aliasUser.ID)
	if updated.Email != "budi.pribadi@gmail.com" || updated.ManagedByCompanyID != nil {
		t.Fatalf("email utama harus berubah dan managed_by_company_id=nil, dapat email=%s managed=%v", updated.Email, updated.ManagedByCompanyID)
	}
}

func TestAuthV2_ChangePrimaryEmailAndDeleteAccount(t *testing.T) {
	e, m, _ := newV2Env(t)

	u := createTestUser(t, e, "lama@example.com", "pass-1234", domain.PlatformRoleNone)
	tok := e.login(t, u.Email, "pass-1234")

	// Ubah email utama -> OTP ke email baru -> verifikasi -> notif ke email lama (PRD 5.5).
	if code, out := e.do(t, http.MethodPost, "/api/v1/auth/email/change-request", tok, map[string]any{"newEmail": "baru@example.com"}); code != 200 {
		t.Fatalf("change-request harus 200, dapat %d (%v)", code, out)
	}
	otp := m.lastOTP(t, "baru@example.com")
	if code, out := e.do(t, http.MethodPost, "/api/v1/auth/email/change-verify", tok, map[string]any{
		"newEmail": "baru@example.com",
		"code":     otp,
	}); code != 200 {
		t.Fatalf("change-verify harus 200, dapat %d (%v)", code, out)
	}
	notifiedOld := false
	for _, mail := range m.mails {
		if mail.To == "lama@example.com" {
			notifiedOld = true
		}
	}
	if !notifiedOld {
		t.Fatal("email lama harus menerima notifikasi perubahan email utama")
	}

	// Hapus akun ditolak (409) bila masih menjadi Owner perusahaan aktif.
	var umkm domain.Plan
	e.db.Where("code = ?", domain.PlanCodeUMKM).First(&umkm)
	comp := domain.Company{Name: "Usaha X", Slug: "usaha-x", PlanID: umkm.ID, OwnerID: u.ID}
	e.db.Create(&comp)

	if code, _ := e.do(t, http.MethodDelete, "/api/v1/auth/account", tok, nil); code != 409 {
		t.Fatalf("hapus akun owner perusahaan aktif harus 409, dapat %d", code)
	}

	// Setelah perusahaan dihapus, akun bisa dihapus dan sesi dicabut.
	e.db.Delete(&comp)
	if code, out := e.do(t, http.MethodDelete, "/api/v1/auth/account", tok, nil); code != 200 {
		t.Fatalf("hapus akun harus 200, dapat %d (%v)", code, out)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/auth/me", tok, nil); code != 401 {
		t.Fatalf("token setelah hapus akun harus 401, dapat %d", code)
	}
}
