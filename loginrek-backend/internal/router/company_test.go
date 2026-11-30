package router_test

import (
	"net/http"
	"testing"

	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/handler"
	"loginrek-backend/internal/oauth"
)

func TestCompany_CreateUpdateSlugImmutableAndDeleteForeverSlug(t *testing.T) {
	e, _, _ := newV2Env(t)

	// Daftar paket publik.
	code, plansOut := e.do(t, http.MethodGet, "/api/v1/plans", "", nil)
	if code != 200 || len(plansOut["data"].([]any)) < 2 {
		t.Fatalf("GET /plans harus 200 dengan minimal 2 paket, dapat %d (%v)", code, plansOut)
	}

	owner := createTestUser(t, e, "owner1@test.com", "pass-1234", domain.PlatformRoleNone)
	ownerTok := e.login(t, owner.Email, "pass-1234")

	// Buat perusahaan -> slug otomatis dinormalisasi ("Toko Maju" -> "toko-maju").
	code, out := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name":     "Toko Maju Jaya",
		"slug":     "Toko Maju",
		"address":  "Jl. Batam No. 1",
		"planCode": "umkm",
	})
	if code != 201 {
		t.Fatalf("buat perusahaan harus 201, dapat %d (%v)", code, out)
	}
	compData := out["data"].(map[string]any)
	compID := uint(compData["id"].(float64))
	if compData["slug"] != "toko-maju" || compData["radiusMeters"].(float64) != 200 || compData["lateToleranceMinutes"].(float64) != 15 {
		t.Fatalf("default profil perusahaan tidak sesuai: %v", compData)
	}

	// Slug tidak boleh diubah.
	if code, _ := e.do(t, http.MethodPut, "/api/v1/companies/"+itoa(compID), ownerTok, map[string]any{"slug": "toko-lain"}); code != 400 {
		t.Fatalf("ubah slug harus ditolak 400, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodPut, "/api/v1/companies/"+itoa(compID), ownerTok, map[string]any{"name": "Toko Maju Baru", "lateToleranceMinutes": 10}); code != 200 {
		t.Fatalf("ubah profil valid harus 200, dapat %d", code)
	}

	// Hapus perusahaan wajib konfirmasi kalimat persis PRD 3.2.
	if code, _ := e.do(t, http.MethodDelete, "/api/v1/companies/"+itoa(compID), ownerTok, map[string]any{"confirmation": "hapus"}); code != 400 {
		t.Fatalf("hapus dengan konfirmasi salah harus 400, dapat %d", code)
	}
	if code, out := e.do(t, http.MethodDelete, "/api/v1/companies/"+itoa(compID), ownerTok, map[string]any{
		"confirmation": handler.DeleteCompanyConfirmationText,
	}); code != 200 {
		t.Fatalf("hapus dengan konfirmasi benar harus 200, dapat %d (%v)", code, out)
	}

	// PRD 6.1: slug perusahaan yang sudah dihapus tetap unik selamanya (tidak boleh dipakai lagi).
	if code, _ := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "Toko Baru",
		"slug": "toko-maju",
	}); code != 409 {
		t.Fatalf("reuse slug perusahaan terhapus harus ditolak 409, dapat %d", code)
	}
}

func TestCompany_TransferOwnershipAndRoleProtection(t *testing.T) {
	e, _, _ := newV2Env(t)

	owner := createTestUser(t, e, "owner2@test.com", "pass-1234", domain.PlatformRoleNone)
	memberUser := createTestUser(t, e, "member2@test.com", "pass-1234", domain.PlatformRoleNone)
	ownerTok := e.login(t, owner.Email, "pass-1234")
	memberTok := e.login(t, memberUser.Email, "pass-1234")

	_, out := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "PT Maju", "slug": "pt-maju",
	})
	compID := uint(out["data"].(map[string]any)["id"].(float64))

	// Masukkan member lewat link.
	_, linkOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/invitations/link", ownerTok, nil)
	linkToken := linkOut["data"].(map[string]any)["token"].(string)
	_, joinOut := e.do(t, http.MethodPost, "/api/v1/invitations/join/"+linkToken, memberTok, nil)
	targetMemberID := uint(joinOut["data"].(map[string]any)["member"].(map[string]any)["id"].(float64))

	// Owner mengangkat member menjadi Admin.
	if code, _ := e.do(t, http.MethodPut, "/api/v1/companies/"+itoa(compID)+"/members/"+itoa(targetMemberID)+"/role", ownerTok, map[string]any{"role": "admin"}); code != 200 {
		t.Fatalf("owner angkat admin harus 200, dapat %d", code)
	}

	// Admin TIDAK boleh mengeluarkan Owner (403).
	var ownerMember domain.CompanyMember
	e.db.Where("company_id = ? AND user_id = ?", compID, owner.ID).First(&ownerMember)
	if code, _ := e.do(t, http.MethodDelete, "/api/v1/companies/"+itoa(compID)+"/members/"+itoa(ownerMember.ID), memberTok, nil); code != 403 {
		t.Fatalf("admin keluarkan owner harus 403, dapat %d", code)
	}

	// Alih kepemilikan: Owner lama otomatis menjadi Admin, target langsung menjadi Owner (PRD 3.2).
	if code, out := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/transfer-ownership", ownerTok, map[string]any{
		"targetMemberId": targetMemberID,
		"confirmation":   handler.TransferOwnerConfirmationText,
	}); code != 200 {
		t.Fatalf("transfer ownership harus 200, dapat %d (%v)", code, out)
	}

	var updatedOld, updatedNew domain.CompanyMember
	e.db.First(&updatedOld, ownerMember.ID)
	e.db.First(&updatedNew, targetMemberID)
	if updatedOld.Role != domain.CompanyRoleAdmin || updatedNew.Role != domain.CompanyRoleOwner {
		t.Fatalf("peran pasca transfer salah: old=%s new=%s", updatedOld.Role, updatedNew.Role)
	}
}

func TestCompany_ThreeOnboardingFlowsAndAliasPasswordReset(t *testing.T) {
	e, m, v := newV2Env(t)

	owner := createTestUser(t, e, "owner3@test.com", "pass-1234", domain.PlatformRoleNone)
	existingUser := createTestUser(t, e, "sudahada@test.com", "pass-1234", domain.PlatformRoleNone)
	linkJoiner := createTestUser(t, e, "joiner@test.com", "pass-1234", domain.PlatformRoleNone)

	ownerTok := e.login(t, owner.Email, "pass-1234")
	existingTok := e.login(t, existingUser.Email, "pass-1234")
	joinerTok := e.login(t, linkJoiner.Email, "pass-1234")

	_, out := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "Bidtech", "slug": "bidtech", "planCode": "startup",
	})
	compID := uint(out["data"].(map[string]any)["id"].(float64))

	// Cara 1: Undangan via email.
	code, invOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/invitations/email", ownerTok, map[string]any{
		"email": existingUser.Email,
	})
	if code != 201 {
		t.Fatalf("invite email harus 201, dapat %d (%v)", code, invOut)
	}
	invTok := invOut["data"].(map[string]any)["token"].(string)
	if code, _ := e.do(t, http.MethodPost, "/api/v1/invitations/accept", existingTok, map[string]any{"token": invTok}); code != 200 {
		t.Fatalf("accept email invite harus 200, dapat %d", code)
	}

	// Cara 2: Tautan undangan -> gabung langsung + Owner mendapat notifikasi (PRD 5.3).
	_, linkOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/invitations/link", ownerTok, nil)
	linkTok := linkOut["data"].(map[string]any)["token"].(string)
	if code, _ := e.do(t, http.MethodPost, "/api/v1/invitations/join/"+linkTok, joinerTok, nil); code != 200 {
		t.Fatalf("join via link harus 200, dapat %d", code)
	}
	_, notifOut := e.do(t, http.MethodGet, "/api/v1/notifications", ownerTok, nil)
	if len(notifOut["data"].([]any)) == 0 {
		t.Fatal("owner harus menerima notifikasi saat ada anggota baru lewat tautan undangan")
	}

	// Cara 3a: Buatkan akun dengan email umum (wajib OTP).
	if code, _ := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/members/create-account/request-otp", ownerTok, map[string]any{
		"email": "baru.umum@test.com",
	}); code != 200 {
		t.Fatalf("request OTP buatkan akun harus 200, dapat %d", code)
	}
	otp := m.lastOTP(t, "baru.umum@test.com")
	code, createOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/members/create-account", ownerTok, map[string]any{
		"fullName":  "Karyawan Umum",
		"emailType": "general",
		"email":     "baru.umum@test.com",
		"password":  "awal-1234",
		"otpCode":   otp,
	})
	if code != 201 {
		t.Fatalf("buatkan akun email umum harus 201, dapat %d (%v)", code, createOut)
	}
	if createOut["data"].(map[string]any)["user"].(map[string]any)["mustChangePassword"] != true {
		t.Fatal("akun yang dibuatkan harus mustChangePassword=true")
	}

	// Cara 3b: Buatkan akun dengan @[slug].sapakerja.com (tanpa OTP) + reset password oleh Owner.
	code, aliasOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/members/create-account", ownerTok, map[string]any{
		"fullName":  "Karyawan Alias",
		"emailType": "company_alias",
		"username":  "achul",
		"password":  "awal-1234",
	})
	if code != 201 {
		t.Fatalf("buatkan akun alias harus 201, dapat %d (%v)", code, aliasOut)
	}
	aliasEmail := aliasOut["data"].(map[string]any)["user"].(map[string]any)["email"].(string)
	if aliasEmail != "achul@bidtech.sapakerja.com" {
		t.Fatalf("email alias harus achul@bidtech.sapakerja.com, dapat %s", aliasEmail)
	}
	aliasMemberID := uint(aliasOut["data"].(map[string]any)["member"].(map[string]any)["id"].(float64))
	aliasTok := e.login(t, aliasEmail, "awal-1234")

	// Owner reset password akun alias -> sesi lama dicabut.
	if code, _ := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/members/"+itoa(aliasMemberID)+"/reset-password", ownerTok, map[string]any{
		"newPassword": "reset-1234",
	}); code != 200 {
		t.Fatalf("reset password akun alias oleh owner harus 200, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodGet, "/api/v1/auth/me", aliasTok, nil); code != 401 {
		t.Fatalf("sesi akun alias setelah reset password harus 401, dapat %d", code)
	}

	// Setelah akun alias menautkan Google -> email utama berganti, Owner TIDAK bisa lagi reset password (403).
	aliasTok2 := e.login(t, aliasEmail, "reset-1234")
	v.tokens["google:g-achul"] = &oauth.Profile{Provider: "google", Sub: "g-achul-sub", Email: "achul.personal@gmail.com"}
	if code, _ := e.do(t, http.MethodPost, "/api/v1/auth/identities/link", aliasTok2, map[string]any{
		"provider": "google", "idToken": "g-achul",
	}); code != 200 {
		t.Fatalf("link google akun alias harus 200, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/members/"+itoa(aliasMemberID)+"/reset-password", ownerTok, map[string]any{
		"newPassword": "reset-lagi",
	}); code != 403 {
		t.Fatalf("owner reset password setelah link Google harus ditolak 403, dapat %d", code)
	}

	// PRD 6.4: bila ada keanggotaan terkunci di perusahaan, tambah karyawan / pakai tautan ditolak 403 BILLING_LOCKED.
	e.db.Model(&domain.CompanyMember{}).Where("id = ?", aliasMemberID).Update("is_locked", true)
	anotherUser := createTestUser(t, e, "tertolak@test.com", "pass-1234", domain.PlatformRoleNone)
	anotherTok := e.login(t, anotherUser.Email, "pass-1234")
	if code, joinLockedOut := e.do(t, http.MethodPost, "/api/v1/invitations/join/"+linkTok, anotherTok, nil); code != 403 || joinLockedOut["code"] != "BILLING_LOCKED" {
		t.Fatalf("join via link saat ada anggota terkunci harus 403 BILLING_LOCKED, dapat %d (%v)", code, joinLockedOut)
	}
}
