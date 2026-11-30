package router_test

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"loginrek-backend/internal/domain"
)

func TestStartupModules_PlanGatingLeaveAndPayrollPDF(t *testing.T) {
	e, _, _ := newV2Env(t)

	owner := createTestUser(t, e, "startup-owner@test.com", "pass-1234", domain.PlatformRoleNone)
	emp1 := createTestUser(t, e, "startup-emp1@test.com", "pass-1234", domain.PlatformRoleNone)
	emp2 := createTestUser(t, e, "startup-emp2@test.com", "pass-1234", domain.PlatformRoleNone)

	ownerTok := e.login(t, owner.Email, "pass-1234")
	emp1Tok := e.login(t, emp1.Email, "pass-1234")
	emp2Tok := e.login(t, emp2.Email, "pass-1234")

	// 1. Perusahaan UMKM -> modul leave & payroll ditolak 403 MODULE_NOT_IN_PLAN.
	_, umkmOut := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "Toko UMKM", "slug": "toko-umkm-mod", "planCode": "umkm",
	})
	umkmID := uint(umkmOut["data"].(map[string]any)["id"].(float64))

	if code, out := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(umkmID)+"/leaves/my", ownerTok, nil); code != 403 || out["code"] != "MODULE_NOT_IN_PLAN" {
		t.Fatalf("paket UMKM akses /leaves harus 403 MODULE_NOT_IN_PLAN, dapat %d (%v)", code, out)
	}
	if code, out := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(umkmID)+"/payslips/my", ownerTok, nil); code != 403 || out["code"] != "MODULE_NOT_IN_PLAN" {
		t.Fatalf("paket UMKM akses /payslips harus 403 MODULE_NOT_IN_PLAN, dapat %d (%v)", code, out)
	}

	// 2. Perusahaan StartUp -> masukkan emp1 & emp2 via link.
	_, stOut := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "PT StartUp Hebat", "slug": "pt-startup-hebat", "address": "Jl. Batam 99", "npwp": "1000000007573369", "planCode": "startup",
	})
	stID := uint(stOut["data"].(map[string]any)["id"].(float64))
	_, linkOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(stID)+"/invitations/link", ownerTok, nil)
	linkTok := linkOut["data"].(map[string]any)["token"].(string)
	e.do(t, http.MethodPost, "/api/v1/invitations/join/"+linkTok, emp1Tok, nil)
	e.do(t, http.MethodPost, "/api/v1/invitations/join/"+linkTok, emp2Tok, nil)

	// 3. Perizinan: tanpa deskripsi ditolak 400, tanpa foto diperbolehkan 201 (foto opsional).
	if code, _ := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(stID)+"/leaves", emp1Tok, map[string]any{
		"type": "cuti", "startDate": "2026-11-25", "endDate": "2026-11-26",
	}); code != 400 {
		t.Fatalf("pengajuan izin tanpa deskripsi harus 400, dapat %d", code)
	}
	if code, out := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(stID)+"/leaves", emp1Tok, map[string]any{
		"type": "cuti", "startDate": "2026-11-25", "endDate": "2026-11-26", "description": "Cuti keluarga",
	}); code != 201 {
		t.Fatalf("pengajuan izin tanpa foto (opsional) harus 201, dapat %d (%v)", code, out)
	}

	// Catat absensi Terlambat untuk emp1 pada 2026-11-24, lalu emp1 ajukan izin 'terlambat'.
	cid := stID
	e.db.Create(&domain.Attendance{
		CompanyID: &cid, UserID: emp1.ID, Date: "2026-11-24", ClockInTime: "08.45 WIB", Status: "Terlambat", IsLate: true,
	})
	code, leaveOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(stID)+"/leaves", emp1Tok, map[string]any{
		"type": "terlambat", "startDate": "2026-11-24", "endDate": "2026-11-24", "description": "Ban bocor", "photo": "leaves/bukti.webp",
	})
	if code != 201 {
		t.Fatalf("pengajuan izin valid harus 201, dapat %d (%v)", code, leaveOut)
	}
	leaveID := uint(leaveOut["data"].(map[string]any)["id"].(float64))

	// Sebelum disetujui, status absensi tetap Terlambat.
	var attCheck domain.Attendance
	e.db.Where("company_id = ? AND user_id = ? AND date = ?", stID, emp1.ID, "2026-11-24").First(&attCheck)
	if attCheck.Status != "Terlambat" {
		t.Fatalf("selama pending status absensi harus tetap Terlambat, dapat %s", attCheck.Status)
	}

	// Owner menyetujui -> status absensi otomatis berubah menjadi "Izin Terlambat".
	if code, out := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(stID)+"/leaves/"+itoa(leaveID)+"/review", ownerTok, map[string]any{
		"decision": "approved", "note": "Disetujui",
	}); code != 200 {
		t.Fatalf("review izin harus 200, dapat %d (%v)", code, out)
	}
	e.db.Where("company_id = ? AND user_id = ? AND date = ?", stID, emp1.ID, "2026-11-24").First(&attCheck)
	if attCheck.Status != "Izin Terlambat" || attCheck.IsLate {
		t.Fatalf("setelah izin terlambat disetujui status harus Izin Terlambat (isLate=false), dapat %s (%v)", attCheck.Status, attCheck.IsLate)
	}

	// 4. Penggajian: buat template -> terbitkan slip -> cek perhitungan & unduh PDF.
	code, tplOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(stID)+"/payroll/templates", ownerTok, map[string]any{
		"name": "Template Staff",
		"items": []map[string]any{
			{"kind": "earning", "calcType": "fixed", "name": "Gaji Pokok", "amount": 5000000},
			{"kind": "earning", "calcType": "fixed", "name": "Tunjangan Transport", "amount": 1000000},
			{"kind": "deduction", "calcType": "percentage", "name": "Pajak", "percentage": 5},
			{"kind": "deduction", "calcType": "fixed", "name": "Denda Terlambat", "amount": 50000},
		},
	})
	if code != 201 {
		t.Fatalf("buat template gaji harus 201, dapat %d (%v)", code, tplOut)
	}
	tplID := uint(tplOut["data"].(map[string]any)["id"].(float64))

	code, slipOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(stID)+"/payslips", ownerTok, map[string]any{
		"userId":     emp1.ID,
		"period":     "2026-11",
		"templateId": tplID,
	})
	if code != 201 {
		t.Fatalf("buat slip gaji dari template harus 201, dapat %d (%v)", code, slipOut)
	}
	slipData := slipOut["data"].(map[string]any)
	// Total pendapatan = 6.000.000; Potongan = 5% (300.000) + 50.000 = 350.000; Gaji bersih = 5.650.000.
	if slipData["totalEarnings"].(float64) != 6000000 || slipData["totalDeductions"].(float64) != 350000 || slipData["netSalary"].(float64) != 5650000 {
		t.Fatalf("perhitungan slip gaji salah: %v", slipData)
	}
	slipID := uint(slipData["id"].(float64))

	// Karyawan pemilik slip boleh unduh PDF; karyawan lain (emp2) ditolak 403.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/companies/"+itoa(stID)+"/payslips/"+itoa(slipID)+"/pdf", nil)
	req.Header.Set("Authorization", "Bearer "+emp1Tok)
	w := httptest.NewRecorder()
	e.engine.ServeHTTP(w, req)
	if w.Code != http.StatusOK || !bytes.HasPrefix(w.Body.Bytes(), []byte("%PDF-1.4")) {
		t.Fatalf("unduh PDF slip gaji harus 200 dengan header %%PDF-1.4, dapat %d", w.Code)
	}
	if !bytes.Contains(w.Body.Bytes(), []byte("PT StartUp Hebat")) || !bytes.Contains(w.Body.Bytes(), []byte("Rp5.650.000")) {
		t.Fatal("isi PDF slip gaji harus memuat nama perusahaan dan gaji bersih Rp5.650.000")
	}

	if code, _ := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(stID)+"/payslips/"+itoa(slipID)+"/pdf", emp2Tok, nil); code != 403 {
		t.Fatalf("karyawan lain unduh slip gaji emp1 harus 403, dapat %d", code)
	}
}
