package router_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"loginrek-backend/internal/config"
	"loginrek-backend/internal/database"
	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/router"
	"loginrek-backend/internal/storage"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

const (
	adminEmail    = "hr@loginrek.test"
	adminPassword = "admin-pass-123"
	staffEmail    = "staff@loginrek.test"
	staffPassword = "staff-pass-123"
)

func testConfig(t *testing.T) *config.Config {
	t.Helper()
	return &config.Config{
		AppEnv:               "development",
		DBDriver:             "sqlite",
		SQLitePath:           filepath.Join(t.TempDir(), "db.sqlite3"),
		JWTSecret:            "test-secret-test-secret-test-secret-0123456789",
		CORSOrigins:          []string{"http://localhost:5173"},
		SeedAdminEmail:       adminEmail,
		SeedAdminPassword:    adminPassword,
		SeedEmployeeEmail:    staffEmail,
		SeedEmployeePassword: staffPassword,
		ImageMaxWidth:        1280,
		ImageMaxHeight:       720,
		ImageQuality:         80,
	}
}

// openDB membuka database dan menutupnya sebelum direktori sementara dihapus (Windows mengunci file SQLite).
func openDB(t *testing.T, cfg *config.Config) *gorm.DB {
	t.Helper()
	db, err := database.InitDB(cfg)
	if err != nil {
		t.Fatalf("InitDB: %v", err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	return db
}

type env struct {
	cfg    *config.Config
	db     *gorm.DB
	engine *gin.Engine
}

func newEnv(t *testing.T) *env {
	t.Helper()
	gin.SetMode(gin.TestMode)
	cfg := testConfig(t)
	db := openDB(t, cfg)
	return &env{cfg: cfg, db: db, engine: router.New(cfg, db, storage.NewStorageService(cfg))}
}

func (e *env) do(t *testing.T, method, path, token string, body any) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	e.engine.ServeHTTP(w, req)

	var out map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func (e *env) login(t *testing.T, email, password string) string {
	t.Helper()
	code, out := e.do(t, http.MethodPost, "/api/v1/auth/login", "", map[string]any{"email": email, "password": password})
	if code != http.StatusOK {
		t.Fatalf("login %s: status %d, body %v", email, code, out)
	}
	return out["data"].(map[string]any)["token"].(string)
}

func TestSeeder_CreatesAdminAndEmployeeOnlyWhenEmpty(t *testing.T) {
	e := newEnv(t)

	var admin, staff domain.User
	if err := e.db.Where("email = ?", adminEmail).First(&admin).Error; err != nil || !admin.IsAdmin {
		t.Fatalf("admin seed harus ada dan is_admin=true: err=%v admin=%+v", err, admin)
	}
	if err := e.db.Where("email = ?", staffEmail).First(&staff).Error; err != nil || staff.IsAdmin {
		t.Fatalf("karyawan seed harus ada dan is_admin=false: err=%v staff=%+v", err, staff)
	}

	// HR menghapus karyawan, server restart: karyawan tidak boleh muncul lagi.
	if err := e.db.Unscoped().Delete(&staff).Error; err != nil {
		t.Fatal(err)
	}
	openDB(t, e.cfg)
	var n int64
	e.db.Model(&domain.User{}).Where("email = ?", staffEmail).Count(&n)
	if n != 0 {
		t.Fatal("seeder tidak boleh membuat ulang akun saat tabel users sudah berisi")
	}
}

func TestSeeder_ProductionRequiresAdminCredentials(t *testing.T) {
	cfg := testConfig(t)
	cfg.AppEnv = "production"
	cfg.SeedAdminPassword = "CHANGE_ME"
	if db, err := database.InitDB(cfg); err == nil {
		if sqlDB, e2 := db.DB(); e2 == nil {
			_ = sqlDB.Close()
		}
		t.Fatal("production tanpa SEED_ADMIN_PASSWORD yang valid harus gagal")
	}

	cfg = testConfig(t)
	cfg.AppEnv = "production"
	db := openDB(t, cfg)
	var n int64
	db.Model(&domain.User{}).Where("email = ?", staffEmail).Count(&n)
	if n != 0 {
		t.Fatal("karyawan uji tidak boleh dibuat di production")
	}
}

func TestAccessControl(t *testing.T) {
	e := newEnv(t)
	adminTok := e.login(t, adminEmail, adminPassword)
	staffTok := e.login(t, staffEmail, staffPassword)

	cases := []struct {
		name, method, path, token string
		want                      int
	}{
		{"employees tanpa token", "GET", "/api/v1/employees", "", 401},
		{"employees token palsu token-usr-1", "GET", "/api/v1/employees", "token-usr-1", 401},
		{"employees token palsu token-usr-achul-1", "GET", "/api/v1/auth/me", "token-usr-achul-1", 401},
		{"employees karyawan", "GET", "/api/v1/employees", staffTok, 403},
		{"employees admin", "GET", "/api/v1/employees", adminTok, 200},
		{"attendances rekap karyawan", "GET", "/api/v1/attendances", staffTok, 403},
		{"attendances rekap admin", "GET", "/api/v1/attendances", adminTok, 200},
		{"attendances rekap tanpa token", "GET", "/api/v1/attendances", "", 401},
		{"me karyawan", "GET", "/api/v1/auth/me", staffTok, 200},
		{"today karyawan", "GET", "/api/v1/attendances/today", staffTok, 200},
		{"today tanpa token", "GET", "/api/v1/attendances/today", "", 401},
		{"my attendances karyawan", "GET", "/api/v1/attendances/my", staffTok, 200},
		{"my attendances tanpa token", "GET", "/api/v1/attendances/my", "", 401},
		{"delete karyawan oleh karyawan", "DELETE", "/api/v1/employees/1", staffTok, 403},
		{"create karyawan oleh karyawan", "POST", "/api/v1/employees", staffTok, 403},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, out := e.do(t, tc.method, tc.path, tc.token, nil)
			if code != tc.want {
				t.Fatalf("status %d, ingin %d (body %v)", code, tc.want, out)
			}
		})
	}
}

func TestLogin_IsAdminFlagAndUniformErrors(t *testing.T) {
	e := newEnv(t)

	_, adminOut := e.do(t, "POST", "/api/v1/auth/login", "", map[string]any{"email": adminEmail, "password": adminPassword})
	if adminOut["data"].(map[string]any)["user"].(map[string]any)["isAdmin"] != true {
		t.Fatal("login admin harus mengembalikan isAdmin=true")
	}
	_, staffOut := e.do(t, "POST", "/api/v1/auth/login", "", map[string]any{"email": staffEmail, "password": staffPassword})
	if staffOut["data"].(map[string]any)["user"].(map[string]any)["isAdmin"] != false {
		t.Fatal("login karyawan harus mengembalikan isAdmin=false")
	}

	// Email tak terdaftar vs password salah: respons identik (mencegah penebakan akun).
	c1, o1 := e.do(t, "POST", "/api/v1/auth/login", "", map[string]any{"email": "tidak-ada@loginrek.test", "password": "apa-saja"})
	c2, o2 := e.do(t, "POST", "/api/v1/auth/login", "", map[string]any{"email": adminEmail, "password": "salah"})
	if c1 != 401 || c2 != 401 || o1["message"] != o2["message"] {
		t.Fatalf("respons harus identik: (%d %v) vs (%d %v)", c1, o1, c2, o2)
	}
}

func TestLogin_NoLegacyBackdoors(t *testing.T) {
	e := newEnv(t)

	hash, _ := bcrypt.GenerateFromPassword([]byte("password-asli-1"), bcrypt.MinCost)
	for _, email := range []string{"telaviv@loginrek.com", "mariotelaviv@loginrek.com", "wicaksono@loginrek.com"} {
		if err := e.db.Create(&domain.User{FullName: email, Email: email, Password: string(hash)}).Error; err != nil {
			t.Fatal(err)
		}
		for _, pw := range []string{"mario123", "telaviv123", "wicaksono123", "password123"} {
			if code, _ := e.do(t, "POST", "/api/v1/auth/login", "", map[string]any{"email": email, "password": pw}); code != 401 {
				t.Fatalf("%s + %s harus ditolak, status %d", email, pw, code)
			}
		}
	}

	// Satu-satunya aturan pencarian: email persis; input tanpa "@" dilengkapi @loginrek.com.
	if code, _ := e.do(t, "POST", "/api/v1/auth/login", "", map[string]any{"email": "telaviv", "password": "password-asli-1"}); code != 200 {
		t.Fatalf("username tanpa domain harus dilengkapi @loginrek.com, status %d", code)
	}
	if code, _ := e.do(t, "POST", "/api/v1/auth/login", "", map[string]any{"email": "Karyawan Uji", "password": staffPassword}); code != 401 {
		t.Fatal("login lewat nama lengkap harus ditolak")
	}
}

func TestUpdateProfile_OnlyOwnAccountAndNeedsCurrentPassword(t *testing.T) {
	e := newEnv(t)
	staffTok := e.login(t, staffEmail, staffPassword)

	// Mencoba menyasar akun admin lewat field email: diabaikan; tanpa currentPassword ditolak.
	code, _ := e.do(t, "PUT", "/api/v1/auth/profile", staffTok, map[string]any{
		"email": adminEmail, "newPassword": "diretas-123",
	})
	if code != 400 {
		t.Fatalf("ganti password tanpa currentPassword harus 400, dapat %d", code)
	}
	code, _ = e.do(t, "PUT", "/api/v1/auth/profile", staffTok, map[string]any{
		"email": adminEmail, "currentPassword": "salah-banget", "newPassword": "diretas-123",
	})
	if code != 400 {
		t.Fatalf("currentPassword salah harus 400, dapat %d", code)
	}
	e.login(t, adminEmail, adminPassword) // admin masih bisa login dengan password asli

	// Dengan currentPassword benar yang berubah hanyalah akun pemilik token.
	code, _ = e.do(t, "PUT", "/api/v1/auth/profile", staffTok, map[string]any{
		"email": adminEmail, "currentPassword": staffPassword, "newPassword": "password-baru-1",
	})
	if code != 200 {
		t.Fatalf("ganti password valid harus 200, dapat %d", code)
	}
	e.login(t, staffEmail, "password-baru-1")
	e.login(t, adminEmail, adminPassword)
}

func TestEmployeeAPI_CannotCreateAdminAndAdminsAreProtected(t *testing.T) {
	e := newEnv(t)
	adminTok := e.login(t, adminEmail, adminPassword)

	code, out := e.do(t, "POST", "/api/v1/employees", adminTok, map[string]any{
		"fullName": "Budi", "role": "admin", "password": "rahasia-1", "email": "budi@loginrek.test", "isAdmin": true,
	})
	if code != 201 {
		t.Fatalf("buat karyawan: %d %v", code, out)
	}
	var budi domain.User
	e.db.Where("email = ?", "budi@loginrek.test").First(&budi)
	if budi.IsAdmin {
		t.Fatal("API tidak boleh bisa membuat akun admin (jabatan 'admin' hanyalah teks)")
	}

	// Admin tidak tampil di daftar karyawan & tidak bisa dihapus.
	var admin domain.User
	e.db.Where("email = ?", adminEmail).First(&admin)
	if code, _ := e.do(t, "DELETE", "/api/v1/employees/"+itoa(admin.ID), adminTok, nil); code != 400 {
		t.Fatalf("hapus admin harus 400, dapat %d", code)
	}
}

func itoa(n uint) string {
	b, _ := json.Marshal(n)
	return string(b)
}

func TestInitDB_PostgresDownFallbackOnlyOutsideProduction(t *testing.T) {
	cfg := testConfig(t)
	cfg.DBDriver = "postgres"
	cfg.DBHost, cfg.DBPort = "127.0.0.1", "1" // tidak ada PostgreSQL di port ini
	cfg.DBUser, cfg.DBPassword, cfg.DBName, cfg.DBSSLMode = "x", "x", "x", "disable"

	cfg.AppEnv = "production"
	if db, err := database.InitDB(cfg); err == nil {
		if sqlDB, e := db.DB(); e == nil {
			_ = sqlDB.Close()
		}
		t.Fatal("production tidak boleh beralih diam-diam ke SQLite")
	}

	cfg.AppEnv = "development"
	db := openDB(t, cfg) // development: fallback SQLite agar mudah dicoba lokal
	var n int64
	db.Model(&domain.User{}).Count(&n)
	if n == 0 {
		t.Fatal("seeder harus berjalan pada database fallback")
	}
}

func TestAttendance_MyHistoryIsolation(t *testing.T) {
	e := newEnv(t)
	staffTok := e.login(t, staffEmail, staffPassword)

	var staff domain.User
	e.db.Where("email = ?", staffEmail).First(&staff)
	var admin domain.User
	e.db.Where("email = ?", adminEmail).First(&admin)

	// Buat data presensi untuk staff dan admin
	e.db.Create(&domain.Attendance{
		UserID:      staff.ID,
		Date:        "2026-11-01",
		ClockInTime: "08:00 WIB",
		Status:      "Tepat Waktu",
	})
	e.db.Create(&domain.Attendance{
		UserID:      admin.ID,
		Date:        "2026-11-01",
		ClockInTime: "08:15 WIB",
		Status:      "Terlambat",
		IsLate:      true,
	})

	// Staff hanya boleh melihat presensinya sendiri
	code, out := e.do(t, "GET", "/api/v1/attendances/my", staffTok, nil)
	if code != 200 {
		t.Fatalf("my history staff harus 200, dapat %d", code)
	}
	items := out["data"].([]any)
	if len(items) != 1 {
		t.Fatalf("staff harus memiliki tepat 1 riwayat, dapat %d", len(items))
	}
	item := items[0].(map[string]any)
	if item["userId"].(float64) != float64(staff.ID) {
		t.Fatalf("userId pada riwayat harus milik staff (%d), dapat %v", staff.ID, item["userId"])
	}
}

func TestCompanyLogo_UploadDeleteAndContextExposure(t *testing.T) {
	e := newEnv(t)
	ownerTok := e.login(t, adminEmail, adminPassword)
	staffTok := e.login(t, staffEmail, staffPassword)

	// 1x1 PNG valid (transparan) untuk pengujian konversi WebP & upload storage.
	const tinyPNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

	code, out := e.do(t, "POST", "/api/v1/companies", ownerTok, map[string]any{
		"name":    "PT Logo Test",
		"slug":    "pt-logo-test",
		"logoUrl": tinyPNG,
	})
	if code != 201 {
		t.Fatalf("buat perusahaan dengan logo harus 201, dapat %d %v", code, out)
	}
	comp := out["data"].(map[string]any)
	compID := uint(comp["id"].(float64))
	initialLogo, _ := comp["logoUrl"].(string)
	if initialLogo == "" || initialLogo == tinyPNG {
		t.Fatalf("logoUrl harus disimpan sebagai path file, bukan kosong/base64 mentah: %q", initialLogo)
	}

	// GET /auth/context wajib mengekspose companyLogoUrl
	code, ctxOut := e.do(t, "GET", "/api/v1/auth/context", ownerTok, nil)
	if code != 200 {
		t.Fatalf("auth/context harus 200, dapat %d", code)
	}
	ctxData := ctxOut["data"].(map[string]any)
	memberships := ctxData["memberships"].([]any)
	foundLogo := ""
	for _, raw := range memberships {
		m := raw.(map[string]any)
		if uint(m["companyId"].(float64)) == compID {
			foundLogo, _ = m["companyLogoUrl"].(string)
		}
	}
	if foundLogo != initialLogo {
		t.Fatalf("companyLogoUrl di /auth/context harus %q, dapat %q", initialLogo, foundLogo)
	}

	// Non-anggota tidak boleh upload logo (403)
	if code, _ := e.do(t, "POST", "/api/v1/companies/"+itoa(compID)+"/logo", staffTok, map[string]any{"logo": tinyPNG}); code != 403 {
		t.Fatalf("non-anggota upload logo harus 403, dapat %d", code)
	}

	// Upload logo invalid harus ditolak 400
	if code, _ := e.do(t, "POST", "/api/v1/companies/"+itoa(compID)+"/logo", ownerTok, map[string]any{"logo": "not-an-image"}); code != 400 {
		t.Fatalf("logo tidak valid harus 400, dapat %d", code)
	}

	// Upload logo baru via POST /companies/:id/logo -> 200
	code, upOut := e.do(t, "POST", "/api/v1/companies/"+itoa(compID)+"/logo", ownerTok, map[string]any{"logo": tinyPNG})
	if code != 200 {
		t.Fatalf("upload logo valid harus 200, dapat %d %v", code, upOut)
	}
	upComp := upOut["data"].(map[string]any)
	newLogo, _ := upComp["logoUrl"].(string)
	if newLogo == "" {
		t.Fatal("logoUrl setelah upload tidak boleh kosong")
	}

	// Hapus logo via DELETE /companies/:id/logo -> 200 & logoUrl nil
	code, delOut := e.do(t, "DELETE", "/api/v1/companies/"+itoa(compID)+"/logo", ownerTok, nil)
	if code != 200 {
		t.Fatalf("hapus logo harus 200, dapat %d %v", code, delOut)
	}
	delComp := delOut["data"].(map[string]any)
	if delComp["logoUrl"] != nil {
		t.Fatalf("logoUrl setelah hapus harus nil, dapat %v", delComp["logoUrl"])
	}
}

type capturedEmail struct {
	to      string
	subject string
	body    string
}

type captureMailer struct {
	emails []capturedEmail
}

func (m *captureMailer) Send(_ context.Context, to, subject, body string) error {
	m.emails = append(m.emails, capturedEmail{to: to, subject: subject, body: body})
	return nil
}

func TestInvitationLinkPreviewAndAutoAcceptOnRegister(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cfg := testConfig(t)
	cfg.AppWebURL = "https://sapakerja.test"
	db := openDB(t, cfg)
	cm := &captureMailer{}
	e := &env{
		cfg:    cfg,
		db:     db,
		engine: router.NewWithDeps(cfg, db, storage.NewStorageService(cfg), router.Deps{Mailer: cm}),
	}

	ownerTok := e.login(t, adminEmail, adminPassword)

	// 1. Buat perusahaan sebagai Owner
	code, compOut := e.do(t, "POST", "/api/v1/companies", ownerTok, map[string]any{
		"name": "PT Undangan Jaya",
		"slug": "undangan-jaya",
	})
	if code != 201 {
		t.Fatalf("buat perusahaan harus 201, dapat %d %v", code, compOut)
	}
	compID := uint(compOut["data"].(map[string]any)["id"].(float64))

	// 2. Buat tautan 24 jam -> wajib mengembalikan inviteUrl lengkap
	code, linkOut := e.do(t, "POST", "/api/v1/companies/"+itoa(compID)+"/invitations/link", ownerTok, nil)
	if code != 201 {
		t.Fatalf("buat tautan undangan harus 201, dapat %d %v", code, linkOut)
	}
	linkData := linkOut["data"].(map[string]any)
	linkTok, _ := linkData["token"].(string)
	linkURL, _ := linkData["inviteUrl"].(string)
	expectedLinkURL := "https://sapakerja.test/invite/" + linkTok
	if linkTok == "" || linkURL != expectedLinkURL {
		t.Fatalf("inviteUrl harus %q, dapat %q", expectedLinkURL, linkURL)
	}

	// 3. Preview tautan undangan secara publik (tanpa JWT)
	code, prevOut := e.do(t, "GET", "/api/v1/invitations/preview/"+linkTok, "", nil)
	if code != 200 {
		t.Fatalf("preview tautan publik harus 200, dapat %d %v", code, prevOut)
	}
	prevData := prevOut["data"].(map[string]any)
	if prevData["companyName"] != "PT Undangan Jaya" || prevData["type"] != "link" {
		t.Fatalf("preview tautan tidak sesuai: %v", prevData)
	}

	// 4. Kirim undangan via email -> email wajib memuat URL link penuh
	invitedEmail := "calon.karyawan@example.com"
	code, emailInvOut := e.do(t, "POST", "/api/v1/companies/"+itoa(compID)+"/invitations/email", ownerTok, map[string]any{
		"email": invitedEmail,
	})
	if code != 201 {
		t.Fatalf("undang email harus 201, dapat %d %v", code, emailInvOut)
	}
	emailInvData := emailInvOut["data"].(map[string]any)
	emailTok, _ := emailInvData["token"].(string)
	emailURL, _ := emailInvData["inviteUrl"].(string)
	if emailURL != "https://sapakerja.test/invite/"+emailTok {
		t.Fatalf("email inviteUrl salah: %q", emailURL)
	}
	if len(cm.emails) == 0 || !strings.Contains(cm.emails[len(cm.emails)-1].body, emailURL) {
		t.Fatalf("body email undangan harus mengandung link %q, dapat %+v", emailURL, cm.emails)
	}

	// 5. Preview undangan email (publik) mengembalikan invitedEmail
	code, prevEmailOut := e.do(t, "GET", "/api/v1/invitations/preview/"+emailTok, "", nil)
	if code != 200 {
		t.Fatalf("preview undangan email harus 200, dapat %d %v", code, prevEmailOut)
	}
	if prevEmailOut["data"].(map[string]any)["invitedEmail"] != invitedEmail {
		t.Fatalf("invitedEmail tidak cocok: %v", prevEmailOut)
	}

	// 6. User baru mendaftar sendiri dengan email terundang + verifikasi OTP -> otomatis bergabung (PRD 5.3)
	code, regOut := e.do(t, "POST", "/api/v1/auth/register", "", map[string]any{
		"fullName": "Calon Karyawan",
		"email":    invitedEmail,
		"password": "password123",
	})
	if code != 201 {
		t.Fatalf("register harus 201, dapat %d %v", code, regOut)
	}
	otpBody := cm.emails[len(cm.emails)-1].body
	otpMatch := regexp.MustCompile(`\b(\d{6})\b`).FindStringSubmatch(otpBody)
	if len(otpMatch) < 2 {
		t.Fatalf("OTP 6 digit tidak ditemukan di body email: %q", otpBody)
	}

	code, verOut := e.do(t, "POST", "/api/v1/auth/verify-email", "", map[string]any{
		"email": invitedEmail,
		"code":  otpMatch[1],
	})
	if code != 200 {
		t.Fatalf("verify-email harus 200, dapat %d %v", code, verOut)
	}
	newUserTok := verOut["data"].(map[string]any)["token"].(string)

	// Pastikan otomatis terdaftar di memberships (/auth/context)
	code, ctxOut := e.do(t, "GET", "/api/v1/auth/context", newUserTok, nil)
	if code != 200 {
		t.Fatalf("auth/context user baru harus 200, dapat %d", code)
	}
	mems := ctxOut["data"].(map[string]any)["memberships"].([]any)
	if len(mems) != 1 || uint(mems[0].(map[string]any)["companyId"].(float64)) != compID {
		t.Fatalf("user baru harus otomatis tergabung ke companyId %d, dapat %v", compID, mems)
	}

	// 7. Bila user yang sama diarahkan ke POST /invitations/join/:emailTok -> 200 alreadyMember: true (idempoten)
	code, joinAgainOut := e.do(t, "POST", "/api/v1/invitations/join/"+emailTok, newUserTok, nil)
	if code != 200 || joinAgainOut["data"].(map[string]any)["alreadyMember"] != true {
		t.Fatalf("re-join oleh user terundang harus 200 alreadyMember=true, dapat %d %v", code, joinAgainOut)
	}

	// 8. Preview undangan email yang sudah dipakai mengembalikan 409
	if code, _ := e.do(t, "GET", "/api/v1/invitations/preview/"+emailTok, "", nil); code != 409 {
		t.Fatalf("preview undangan email sudah terpakai harus 409, dapat %d", code)
	}
}

func TestEmailInvitation_InAppNotificationListAcceptAndDecline(t *testing.T) {
	e := newEnv(t)
	ownerTok := e.login(t, adminEmail, adminPassword)
	staffTok := e.login(t, staffEmail, staffPassword)

	// 1. Owner buat perusahaan
	code, compOut := e.do(t, "POST", "/api/v1/companies", ownerTok, map[string]any{
		"name": "PT Notif Undangan",
		"slug": "notif-undangan",
	})
	if code != 201 {
		t.Fatalf("buat perusahaan harus 201, dapat %d %v", code, compOut)
	}
	compID := uint(compOut["data"].(map[string]any)["id"].(float64))

	// 2. Owner undang staffEmail (user sudah punya akun) -> wajib buat InAppNotification + muncul di /invitations/my
	code, invOut := e.do(t, "POST", "/api/v1/companies/"+itoa(compID)+"/invitations/email", ownerTok, map[string]any{
		"email": staffEmail,
	})
	if code != 201 {
		t.Fatalf("undang email harus 201, dapat %d %v", code, invOut)
	}
	tok1 := invOut["data"].(map[string]any)["token"].(string)

	// Cek GET /notifications sebagai staffEmail
	code, notifOut := e.do(t, "GET", "/api/v1/notifications", staffTok, nil)
	if code != 200 {
		t.Fatalf("GET /notifications harus 200, dapat %d", code)
	}
	notifs := notifOut["data"].([]any)
	foundInviteNotif := false
	for _, raw := range notifs {
		n := raw.(map[string]any)
		if n["type"] == domain.NotifTypeCompanyInvitation {
			foundInviteNotif = true
		}
	}
	if !foundInviteNotif {
		t.Fatalf("undangan ke akun terdaftar harus membuat InAppNotification %q, dapat %v", domain.NotifTypeCompanyInvitation, notifs)
	}

	// Cek GET /invitations/my sebagai staffEmail
	code, myInvOut := e.do(t, "GET", "/api/v1/invitations/my", staffTok, nil)
	if code != 200 {
		t.Fatalf("GET /invitations/my harus 200, dapat %d", code)
	}
	myInvs := myInvOut["data"].([]any)
	if len(myInvs) != 1 || myInvs[0].(map[string]any)["companyName"] != "PT Notif Undangan" {
		t.Fatalf("GET /invitations/my harus mengembalikan 1 undangan untuk PT Notif Undangan, dapat %v", myInvs)
	}

	// 3. Staff menolak undangan pertama -> hilang dari /invitations/my dan preview -> 410
	if code, out := e.do(t, "POST", "/api/v1/invitations/decline/"+tok1, staffTok, nil); code != 200 {
		t.Fatalf("decline undangan harus 200, dapat %d %v", code, out)
	}
	if code, _ := e.do(t, "GET", "/api/v1/invitations/preview/"+tok1, "", nil); code != 410 {
		t.Fatalf("preview undangan yang ditolak harus 410, dapat %d", code)
	}
	code, myInvAfterDecline := e.do(t, "GET", "/api/v1/invitations/my", staffTok, nil)
	if code != 200 || len(myInvAfterDecline["data"].([]any)) != 0 {
		t.Fatalf("/invitations/my setelah decline harus kosong, dapat %v", myInvAfterDecline)
	}

	// 4. Owner undang ulang -> Staff terima undangan -> menjadi anggota aktif & hilang dari /invitations/my
	code, inv2Out := e.do(t, "POST", "/api/v1/companies/"+itoa(compID)+"/invitations/email", ownerTok, map[string]any{
		"email": staffEmail,
	})
	if code != 201 {
		t.Fatalf("undang ulang harus 201, dapat %d", code)
	}
	tok2 := inv2Out["data"].(map[string]any)["token"].(string)

	code, joinOut := e.do(t, "POST", "/api/v1/invitations/join/"+tok2, staffTok, nil)
	if code != 200 {
		t.Fatalf("terima undangan harus 200, dapat %d %v", code, joinOut)
	}
	code, myInvAfterJoin := e.do(t, "GET", "/api/v1/invitations/my", staffTok, nil)
	if code != 200 || len(myInvAfterJoin["data"].([]any)) != 0 {
		t.Fatalf("/invitations/my setelah join harus kosong, dapat %v", myInvAfterJoin)
	}

	// 5. Pastikan riwayat notifikasi undangan (ditolak & diterima) tetap tersimpan permanen di GET /notifications
	code, finalNotifOut := e.do(t, "GET", "/api/v1/notifications", staffTok, nil)
	if code != 200 {
		t.Fatalf("GET /notifications akhir harus 200, dapat %d", code)
	}
	var hasDeclinedHistory, hasAcceptedHistory bool
	for _, raw := range finalNotifOut["data"].([]any) {
		n := raw.(map[string]any)
		if n["type"] == domain.NotifTypeInvitationDeclined {
			hasDeclinedHistory = true
		}
		if n["type"] == domain.NotifTypeInvitationAccepted {
			hasAcceptedHistory = true
		}
	}
	if !hasDeclinedHistory || !hasAcceptedHistory {
		t.Fatalf("riwayat notifikasi harus menyimpan invitation_declined=%v dan invitation_accepted=%v, dapat %v", hasDeclinedHistory, hasAcceptedHistory, finalNotifOut)
	}
}

func TestNotifications_IsolatedPerCompany(t *testing.T) {
	e := newEnv(t)
	ownerTok := e.login(t, adminEmail, adminPassword)
	staffTok := e.login(t, staffEmail, staffPassword)

	// Buat 2 perusahaan: PT Alpha dan PT Beta
	code, compAOut := e.do(t, "POST", "/api/v1/companies", ownerTok, map[string]any{"name": "PT Alpha", "slug": "pt-alpha-notif"})
	if code != 201 {
		t.Fatalf("buat PT Alpha harus 201, dapat %d", code)
	}
	compAID := uint(compAOut["data"].(map[string]any)["id"].(float64))

	code, compBOut := e.do(t, "POST", "/api/v1/companies", ownerTok, map[string]any{"name": "PT Beta", "slug": "pt-beta-notif"})
	if code != 201 {
		t.Fatalf("buat PT Beta harus 201, dapat %d", code)
	}
	compBID := uint(compBOut["data"].(map[string]any)["id"].(float64))

	// Staff gabung ke kedua perusahaan lewat tautan undangan
	_, linkA := e.do(t, "POST", "/api/v1/companies/"+itoa(compAID)+"/invitations/link", ownerTok, nil)
	_, linkB := e.do(t, "POST", "/api/v1/companies/"+itoa(compBID)+"/invitations/link", ownerTok, nil)
	if c, _ := e.do(t, "POST", "/api/v1/invitations/join/"+linkA["data"].(map[string]any)["token"].(string), staffTok, nil); c != 200 {
		t.Fatalf("join PT Alpha harus 200, dapat %d", c)
	}
	if c, _ := e.do(t, "POST", "/api/v1/invitations/join/"+linkB["data"].(map[string]any)["token"].(string), staffTok, nil); c != 200 {
		t.Fatalf("join PT Beta harus 200, dapat %d", c)
	}

	// Buat pengumuman berbeda di masing-masing perusahaan
	if c, _ := e.do(t, "POST", "/api/v1/companies/"+itoa(compAID)+"/announcements", ownerTok, map[string]any{"title": "Info Khusus Alpha", "body": "Hanya untuk Alpha"}); c != 201 {
		t.Fatalf("pengumuman Alpha harus 201, dapat %d", c)
	}
	if c, _ := e.do(t, "POST", "/api/v1/companies/"+itoa(compBID)+"/announcements", ownerTok, map[string]any{"title": "Info Khusus Beta", "body": "Hanya untuk Beta"}); c != 201 {
		t.Fatalf("pengumuman Beta harus 201, dapat %d", c)
	}

	// Query notifikasi untuk PT Alpha -> hanya boleh memuat notifikasi Alpha, tidak boleh bocor Beta
	code, notifA := e.do(t, "GET", "/api/v1/notifications?companyId="+itoa(compAID), staffTok, nil)
	if code != 200 {
		t.Fatalf("GET notifications Alpha harus 200, dapat %d", code)
	}
	sawAlpha := false
	for _, raw := range notifA["data"].([]any) {
		n := raw.(map[string]any)
		if n["title"] == "Info Khusus Alpha" {
			sawAlpha = true
		}
		if n["title"] == "Info Khusus Beta" || (n["companyId"] != nil && uint(n["companyId"].(float64)) == compBID) {
			t.Fatalf("notifikasi PT Beta tidak boleh bocor ke filter PT Alpha: %v", n)
		}
	}
	if !sawAlpha {
		t.Fatalf("notifikasi PT Alpha harus memuat 'Info Khusus Alpha', dapat %v", notifA)
	}

	// Query notifikasi untuk perusahaan yang bukan anggotanya -> 403
	if code, _ := e.do(t, "GET", "/api/v1/notifications?companyId=99999", staffTok, nil); code != 403 {
		t.Fatalf("filter companyId bukan anggota harus 403, dapat %d", code)
	}
}
