package router_test

import (
	"net/http"
	"testing"
	"time"

	"loginrek-backend/internal/domain"
)

func TestDevMode_PrivacyBoundariesAndOperatorGovernance(t *testing.T) {
	e, _, _ := newV2Env(t)

	superTok := e.login(t, adminEmail, adminPassword)
	operator := createTestUser(t, e, "op-dev@test.com", "pass-1234", domain.PlatformRoleOperator)
	secondSuper := createTestUser(t, e, "super2@test.com", "pass-1234", domain.PlatformRoleSuperAdmin)
	owner := createTestUser(t, e, "cust-owner@test.com", "pass-1234", domain.PlatformRoleNone)

	opTok := e.login(t, operator.Email, "pass-1234")
	ownerTok := e.login(t, owner.Email, "pass-1234")

	// Buat perusahaan pelanggan + 1 invoice.
	_, compOut := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "PT Pelanggan Privasi", "slug": "pt-privasi", "planCode": "umkm",
	})
	compID := uint(compOut["data"].(map[string]any)["id"].(float64))
	cid := compID
	e.db.Create(&domain.Invoice{
		InvoiceNumber: "INV-PRIV-1",
		Type:          domain.InvoiceTypeCorporate,
		CompanyID:     &cid,
		CompanyName:   "PT Pelanggan Privasi",
		OwnerUserID:   owner.ID,
		PeriodStart:   "2026-11-01",
		PeriodEnd:     "2026-11-30",
		TotalAmount:   4000,
		Status:        domain.InvoiceStatusUnpaid,
		DueDate:       time.Now().Add(24 * time.Hour),
	})

	// 1. Operator & Super Admin bisa lihat daftar user, detail user (termasuk perusahaannya), dan daftar perusahaan (tanpa daftar karyawan).
	if code, out := e.do(t, http.MethodGet, "/api/v1/dev/users", opTok, nil); code != 200 || out["data"].(map[string]any)["total"].(float64) < 4 {
		t.Fatalf("operator GET /dev/users harus 200, dapat %d (%v)", code, out)
	}
	code, detailOut := e.do(t, http.MethodGet, "/api/v1/dev/users/"+itoa(owner.ID), opTok, nil)
	if code != 200 || len(detailOut["data"].(map[string]any)["companies"].([]any)) != 1 {
		t.Fatalf("detail user harus menampilkan perusahaan tempat user terdaftar, dapat %d (%v)", code, detailOut)
	}

	code, compsOut := e.do(t, http.MethodGet, "/api/v1/dev/companies", opTok, nil)
	if code != 200 {
		t.Fatalf("operator GET /dev/companies harus 200, dapat %d", code)
	}
	compRow := compsOut["data"].([]any)[0].(map[string]any)
	if _, leakedMembers := compRow["members"]; leakedMembers {
		t.Fatal("Mode Developer TIDAK boleh membocorkan daftar anggota perusahaan")
	}
	if compRow["billingStatus"] != "Belum Dibayar" {
		t.Fatalf("status tagihan perusahaan harus Belum Dibayar, dapat %v", compRow["billingStatus"])
	}

	// 2. Kelola Operator khusus Super Admin: Operator ditolak 403.
	if code, _ := e.do(t, http.MethodGet, "/api/v1/dev/operators", opTok, nil); code != 403 {
		t.Fatalf("operator akses /dev/operators harus 403, dapat %d", code)
	}
	if code, _ := e.do(t, http.MethodPut, "/api/v1/dev/operators/"+itoa(owner.ID)+"/role", opTok, map[string]any{"platformRole": "operator"}); code != 403 {
		t.Fatalf("operator ubah peran platform harus 403, dapat %d", code)
	}

	// 3. Super Admin pertama TIDAK bisa dicabut perannya (403 PRIMARY_SUPER_ADMIN_PROTECTED, PRD 3.1).
	var primarySuper domain.User
	e.db.Where("email = ?", adminEmail).First(&primarySuper)
	if code, out := e.do(t, http.MethodPut, "/api/v1/dev/operators/"+itoa(primarySuper.ID)+"/role", superTok, map[string]any{"platformRole": "none"}); code != 403 || out["code"] != "PRIMARY_SUPER_ADMIN_PROTECTED" {
		t.Fatalf("cabut Super Admin pertama harus 403 PRIMARY_SUPER_ADMIN_PROTECTED, dapat %d (%v)", code, out)
	}

	// 4. Super Admin kedua (bukan pertama) BOLEH dicabut perannya -> akun tetap ada & tetap bisa login biasa (PRD 3.1).
	if code, _ := e.do(t, http.MethodPut, "/api/v1/dev/operators/"+itoa(secondSuper.ID)+"/role", superTok, map[string]any{"platformRole": "none"}); code != 200 {
		t.Fatalf("cabut Super Admin kedua harus 200, dapat %d", code)
	}
	secondTok := e.login(t, secondSuper.Email, "pass-1234")
	if code, _ := e.do(t, http.MethodGet, "/api/v1/dev/users", secondTok, nil); code != 403 {
		t.Fatalf("mantan Super Admin tidak boleh lagi mengakses Mode Developer (403), dapat %d", code)
	}
}
