package router_test

import (
	"net/http"
	"testing"
	"time"

	"loginrek-backend/internal/database"
	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/middleware"

	"golang.org/x/crypto/bcrypt"
)

func createTestUser(t *testing.T, e *env, email, password, platformRole string) domain.User {
	t.Helper()
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	u := domain.User{
		FullName:     email,
		Email:        email,
		Password:     string(hash),
		PlatformRole: platformRole,
	}
	if err := e.db.Create(&u).Error; err != nil {
		t.Fatalf("create user %s: %v", email, err)
	}
	return u
}

func TestPlansSeededAndModuleChecks(t *testing.T) {
	e := newEnv(t)

	var umkm, startup domain.Plan
	if err := e.db.Where("code = ?", domain.PlanCodeUMKM).First(&umkm).Error; err != nil {
		t.Fatalf("paket umkm harus ter-seed: %v", err)
	}
	if err := e.db.Where("code = ?", domain.PlanCodeStartUp).First(&startup).Error; err != nil {
		t.Fatalf("paket startup harus ter-seed: %v", err)
	}
	if umkm.PricePerEmployee != 2000 || umkm.FreeQuota != 5 {
		t.Fatalf("harga/kuota umkm salah: %+v", umkm)
	}
	if startup.PricePerEmployee != 5000 || startup.FreeQuota != 5 {
		t.Fatalf("harga/kuota startup salah: %+v", startup)
	}
	if !umkm.HasModule(domain.ModuleEmployees) || !umkm.HasModule(domain.ModuleAttendance) {
		t.Fatal("umkm harus punya modul employees & attendance")
	}
	if umkm.HasModule(domain.ModuleLeave) || umkm.HasModule(domain.ModulePayroll) {
		t.Fatal("umkm tidak boleh punya modul leave & payroll")
	}
	if !startup.HasModule(domain.ModuleLeave) || !startup.HasModule(domain.ModulePayroll) {
		t.Fatal("startup harus punya modul leave & payroll")
	}
}

func TestPrimarySuperAdminSeeded(t *testing.T) {
	e := newEnv(t)

	var admin domain.User
	if err := e.db.Where("email = ?", adminEmail).First(&admin).Error; err != nil {
		t.Fatalf("admin seed tidak ditemukan: %v", err)
	}
	if admin.PlatformRole != domain.PlatformRoleSuperAdmin || !admin.IsPrimarySuperAdmin {
		t.Fatalf("admin seed harus super_admin pertama: role=%s primary=%v", admin.PlatformRole, admin.IsPrimarySuperAdmin)
	}
}

func TestSessionRevocationOnLogoutAndRevokeAll(t *testing.T) {
	e := newEnv(t)
	tok1 := e.login(t, staffEmail, staffPassword)
	tok2 := e.login(t, staffEmail, staffPassword)

	// Logout tok1: tok1 harus ditolak, tok2 tetap valid.
	if code, _ := e.do(t, http.MethodPost, "/api/v1/auth/logout", tok1, nil); code != 200 {
		t.Fatalf("logout harus 200, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/auth/me", tok1, nil); code != 401 {
		t.Fatalf("token setelah logout harus 401, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/auth/me", tok2, nil); code != 200 {
		t.Fatalf("sesi perangkat lain harus tetap 200, dapat %d", code)
	}

	// RevokeAllUserSessions (saat reset kata sandi): tok2 juga harus 401.
	var staff domain.User
	e.db.Where("email = ?", staffEmail).First(&staff)
	if err := middleware.RevokeAllUserSessions(e.db, staff.ID); err != nil {
		t.Fatalf("RevokeAllUserSessions: %v", err)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/auth/me", tok2, nil); code != 401 {
		t.Fatalf("token setelah RevokeAllUserSessions harus 401, dapat %d", code)
	}
}

func TestMultiTenantIsolationAndRBAC(t *testing.T) {
	e := newEnv(t)

	var umkm, startup domain.Plan
	e.db.Where("code = ?", domain.PlanCodeUMKM).First(&umkm)
	e.db.Where("code = ?", domain.PlanCodeStartUp).First(&startup)

	ownerA := createTestUser(t, e, "owner-a@test.com", "pass-1234", domain.PlatformRoleNone)
	empA := createTestUser(t, e, "emp-a@test.com", "pass-1234", domain.PlatformRoleNone)
	lockedA := createTestUser(t, e, "locked-a@test.com", "pass-1234", domain.PlatformRoleNone)
	ownerB := createTestUser(t, e, "owner-b@test.com", "pass-1234", domain.PlatformRoleNone)
	operator := createTestUser(t, e, "operator@test.com", "pass-1234", domain.PlatformRoleOperator)

	compA := domain.Company{Name: "Perusahaan A", Slug: "perusahaan-a", PlanID: umkm.ID, OwnerID: ownerA.ID}
	compB := domain.Company{Name: "Perusahaan B", Slug: "perusahaan-b", PlanID: startup.ID, OwnerID: ownerB.ID}
	if err := e.db.Create(&compA).Error; err != nil {
		t.Fatal(err)
	}
	if err := e.db.Create(&compB).Error; err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	members := []domain.CompanyMember{
		{CompanyID: compA.ID, UserID: ownerA.ID, Role: domain.CompanyRoleOwner, JoinedAt: now},
		{CompanyID: compA.ID, UserID: empA.ID, Role: domain.CompanyRoleEmployee, JoinedAt: now.Add(time.Second)},
		{CompanyID: compA.ID, UserID: lockedA.ID, Role: domain.CompanyRoleEmployee, JoinedAt: now.Add(2 * time.Second), IsLocked: true},
		{CompanyID: compB.ID, UserID: ownerB.ID, Role: domain.CompanyRoleOwner, JoinedAt: now},
	}
	for _, m := range members {
		if err := e.db.Create(&m).Error; err != nil {
			t.Fatal(err)
		}
	}

	// Catat 1 audit log untuk menguji Mode Developer.
	_ = database.RecordAudit(e.db, operator.ID, nil, "platform", "test.action", "company", itoa(compA.ID), "127.0.0.1", map[string]any{"ok": true})

	superAdminTok := e.login(t, adminEmail, adminPassword)
	operatorTok := e.login(t, operator.Email, "pass-1234")
	ownerATok := e.login(t, ownerA.Email, "pass-1234")
	empATok := e.login(t, empA.Email, "pass-1234")
	lockedATok := e.login(t, lockedA.Email, "pass-1234")

	// 1. Owner A hanya bisa membaca anggota Perusahaan A (3 orang), tidak bisa mengakses Perusahaan B (403).
	code, out := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(compA.ID)+"/members", ownerATok, nil)
	if code != 200 {
		t.Fatalf("owner A baca anggota A harus 200, dapat %d (%v)", code, out)
	}
	if got := len(out["data"].([]any)); got != 3 {
		t.Fatalf("anggota perusahaan A harus 3, dapat %d", got)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(compB.ID)+"/members", ownerATok, nil); code != 403 {
		t.Fatalf("owner A akses perusahaan B harus 403 (isolasi tenant), dapat %d", code)
	}

	// 2. Karyawan biasa di Perusahaan A tidak boleh buka daftar anggota Mode Manajemen (403).
	if code, _ := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(compA.ID)+"/members", empATok, nil); code != 403 {
		t.Fatalf("karyawan akses /members harus 403, dapat %d", code)
	}

	// 3. Super Admin / Operator TIDAK punya akses ke data perusahaan pelanggan tanpa keanggotaan (PRD 3.1).
	if code, _ := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(compB.ID)+"/members", superAdminTok, nil); code != 403 {
		t.Fatalf("super admin bukan anggota perusahaan B harus 403, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(compA.ID)+"/members", operatorTok, nil); code != 403 {
		t.Fatalf("operator bukan anggota perusahaan A harus 403, dapat %d", code)
	}

	// 4. Mode Developer: Super Admin & Operator boleh akses /dev/audit-logs; Owner biasa ditolak (403).
	if code, out := e.do(t, http.MethodGet, "/api/v1/dev/audit-logs", superAdminTok, nil); code != 200 || len(out["data"].([]any)) == 0 {
		t.Fatalf("super admin akses /dev/audit-logs harus 200 berisi log, dapat %d (%v)", code, out)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/dev/audit-logs", operatorTok, nil); code != 200 {
		t.Fatalf("operator akses /dev/audit-logs harus 200, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/dev/audit-logs", ownerATok, nil); code != 403 {
		t.Fatalf("owner biasa akses /dev/audit-logs harus 403, dapat %d", code)
	}

	// 5. Anggota terkunci tetap bisa login & melihat /auth/context (isLocked=true), tapi ditolak masuk perusahaan (403).
	code, ctxOut := e.do(t, http.MethodGet, "/api/v1/auth/context", lockedATok, nil)
	if code != 200 {
		t.Fatalf("anggota terkunci akses /auth/context harus 200, dapat %d", code)
	}
	memberships := ctxOut["data"].(map[string]any)["memberships"].([]any)
	if len(memberships) != 1 || memberships[0].(map[string]any)["isLocked"] != true {
		t.Fatalf("context anggota terkunci harus memuat isLocked=true: %v", memberships)
	}
	code, lockedOut := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(compA.ID)+"/members", lockedATok, nil)
	if code != 403 || lockedOut["code"] != "MEMBERSHIP_LOCKED" {
		t.Fatalf("anggota terkunci akses perusahaan harus 403 MEMBERSHIP_LOCKED, dapat %d (%v)", code, lockedOut)
	}
}

func TestValidateSlug(t *testing.T) {
	validCases := map[string]string{
		"Toko Maju":   "toko-maju",
		"bidtech-123": "bidtech-123",
		"abc":         "abc",
	}
	for input, want := range validCases {
		got, err := domain.ValidateSlug(input)
		if err != nil || got != want {
			t.Fatalf("ValidateSlug(%q) = (%q, %v), ingin (%q, nil)", input, got, err, want)
		}
	}

	invalidCases := []string{
		"ab",                                // terlalu pendek
		"a123456789012345678901234567890",   // > 30 karakter
		"-toko",                             // diawali '-'
		"toko-",                             // diakhiri '-'
		"toko--maju",                        // '--' berurutan
		"toko_maju",                         // karakter tidak valid
		"admin",                             // kata dicadangkan
		"sapakerja",                         // kata dicadangkan
		"superadmin",                        // kata dicadangkan
	}
	for _, input := range invalidCases {
		if got, err := domain.ValidateSlug(input); err == nil {
			t.Fatalf("ValidateSlug(%q) seharusnya gagal, malah dapat %q", input, got)
		}
	}
}
