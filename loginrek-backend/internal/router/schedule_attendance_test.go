package router_test

import (
	"archive/zip"
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/handler"
	"loginrek-backend/internal/router"
	"loginrek-backend/internal/schedule"
	"loginrek-backend/internal/storage"

	"github.com/gin-gonic/gin"
)

type mockHolidayFetcher struct {
	items []domain.NationalHoliday
}

func (m *mockHolidayFetcher) Fetch(_ context.Context, _ int) ([]domain.NationalHoliday, error) {
	return m.items, nil
}

func TestSchedule_HolidaysBulkRecalcAndOvernight(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cfg := testConfig(t)
	db := openDB(t, cfg)
	fetcher := &mockHolidayFetcher{
		items: []domain.NationalHoliday{
			{Date: "2026-08-17", Name: "Hari Kemerdekaan RI", Source: "api"},
		},
	}
	e := &env{
		cfg:    cfg,
		db:     db,
		engine: router.NewWithDeps(cfg, db, storage.NewStorageService(cfg), router.Deps{HolidayFetcher: fetcher}),
	}

	superTok := e.login(t, adminEmail, adminPassword)
	owner := createTestUser(t, e, "sched-owner@test.com", "pass-1234", domain.PlatformRoleNone)
	ownerTok := e.login(t, owner.Email, "pass-1234")

	// 1. Mode Developer sync hari libur nasional.
	code, syncOut := e.do(t, http.MethodPost, "/api/v1/dev/holidays/sync?year=2026", superTok, nil)
	if code != 200 || syncOut["data"].(map[string]any)["synced"].(float64) != 1 {
		t.Fatalf("sync holidays harus 200 synced=1, dapat %d (%v)", code, syncOut)
	}

	lat, lng := 1.105925, 104.075342
	_, compOut := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "PT Jadwal", "slug": "pt-jadwal", "latitude": lat, "longitude": lng,
	})
	compID := uint(compOut["data"].(map[string]any)["id"].(float64))

	// Kalender Agustus 2026 harus menandai 2026-08-17 sebagai hari libur nasional.
	code, calOut := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(compID)+"/schedule?month=2026-08", ownerTok, nil)
	if code != 200 {
		t.Fatalf("GET /schedule harus 200, dapat %d", code)
	}
	foundHoliday := false
	for _, raw := range calOut["data"].([]any) {
		d := raw.(map[string]any)
		if d["date"] == "2026-08-17" && d["isWorkday"] == false && d["isNationalHoliday"] == true {
			foundHoliday = true
		}
	}
	if !foundHoliday {
		t.Fatal("2026-08-17 harus terdeteksi sebagai hari libur nasional di kalender perusahaan")
	}

	// 2. Uji preview & hitung ulang absensi masa lalu saat jadwal diubah (PRD 7.3).
	cid := compID
	e.db.Create(&domain.Attendance{
		CompanyID:   &cid,
		UserID:      owner.ID,
		Date:        "2026-08-18",
		ClockInTime: "08.10 WIB",
		Status:      "Tepat Waktu",
		IsLate:      false,
	})

	// DryRun ubah jam masuk ke 07:30 -> absensi 08.10 WIB akan berubah menjadi Terlambat (affected=1).
	end := "2026-08-31"
	code, dryOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/schedule/bulk", ownerTok, map[string]any{
		"startDate": "2026-08-01",
		"endDate":   end,
		"clockIn":   "07:30",
		"clockOut":  "16:30",
		"workDays":  []int{1, 2, 3, 4, 5},
		"dryRun":    true,
	})
	if code != 200 || dryOut["data"].(map[string]any)["affectedAttendanceCount"].(float64) != 1 {
		t.Fatalf("dryRun harus melaporkan 1 absensi terdampak, dapat %d (%v)", code, dryOut)
	}

	// Terapkan jadwal -> absensi 2026-08-18 otomatis dihitung ulang jadi Terlambat.
	code, bulkOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/schedule/bulk", ownerTok, map[string]any{
		"startDate": "2026-08-01",
		"endDate":   end,
		"clockIn":   "07:30",
		"clockOut":  "16:30",
		"workDays":  []int{1, 2, 3, 4, 5},
		"dryRun":    false,
	})
	if code != 201 || bulkOut["data"].(map[string]any)["recalculatedAttendances"].(float64) != 1 {
		t.Fatalf("bulk set harus 201 recalculated=1, dapat %d (%v)", code, bulkOut)
	}
	var updatedAtt domain.Attendance
	e.db.Where("company_id = ? AND date = ?", compID, "2026-08-18").First(&updatedAtt)
	if !updatedAtt.IsLate || updatedAtt.Status != "Terlambat" {
		t.Fatalf("absensi masa lalu harus berubah ke Terlambat, dapat status=%s isLate=%v", updatedAtt.Status, updatedAtt.IsLate)
	}

	// 3. Shift lintas tengah malam (22:00 -> 06:00).
	if !schedule.CrossesMidnight("22:00", "06:00") {
		t.Fatal("22:00 -> 06:00 harus terdeteksi lintas tengah malam")
	}
	if !schedule.IsLateForSchedule("00:10", "22:00", 15, true) {
		t.Fatal("absen 00:10 pada shift 22:00 harus Terlambat")
	}
	if schedule.IsLateForSchedule("22:10", "22:00", 15, true) {
		t.Fatal("absen 22:10 pada shift 22:00 dengan toleransi 15 menit harus Tepat Waktu")
	}
}

func TestAttendanceV2_GeofenceHolidayCheckoutAndXLSX(t *testing.T) {
	e, _, _ := newV2Env(t)

	owner := createTestUser(t, e, "att-owner@test.com", "pass-1234", domain.PlatformRoleNone)
	ownerTok := e.login(t, owner.Email, "pass-1234")

	officeLat, officeLng := 1.105925, 104.075342
	_, compOut := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "PT Absensi", "slug": "pt-absensi", "address": "Batam",
		"latitude": officeLat, "longitude": officeLng,
	})
	compID := uint(compOut["data"].(map[string]any)["id"].(float64))

	// 1. Tolak absen di hari libur (PRD 7.3).
	e.db.Create(&domain.NationalHoliday{Date: "2026-12-25", Name: "Hari Natal", Source: "manual"})
	code, holOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/attendances/check-in", ownerTok, map[string]any{
		"date":          "2026-12-25",
		"clockInTime":   "08.00 WIB",
		"isOfflineSync": true,
		"latitude":      officeLat,
		"longitude":     officeLng,
	})
	if code != 400 || holOut["code"] != "HOLIDAY_CHECKIN_DENIED" {
		t.Fatalf("absen di hari libur harus 400 HOLIDAY_CHECKIN_DENIED, dapat %d (%v)", code, holOut)
	}

	// 2. Tolak absen di luar radius 200m di server (PRD 8).
	code, radOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/attendances/check-in", ownerTok, map[string]any{
		"date":          "2026-11-18", // Rabu (hari kerja)
		"clockInTime":   "08.00 WIB",
		"isOfflineSync": true,
		"latitude":      officeLat + 0.01, // > 1 km
		"longitude":     officeLng,
	})
	if code != 400 || radOut["code"] != "OUTSIDE_RADIUS" {
		t.Fatalf("absen di luar radius harus 400 OUTSIDE_RADIUS, dapat %d (%v)", code, radOut)
	}

	// 3. Absen valid dalam radius (18 Nov 2026, Rabu).
	code, okOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/attendances/check-in", ownerTok, map[string]any{
		"date":          "2026-11-18",
		"clockInTime":   "08.05 WIB",
		"isOfflineSync": true,
		"latitude":      officeLat,
		"longitude":     officeLng,
	})
	if code != 200 {
		t.Fatalf("absen valid harus 200, dapat %d (%v)", code, okOut)
	}

	// 4. Checkout otomatis default aktif -> manual check-out ditolak 400, ProcessPendingCheckouts mencatat "Otomatis".
	if code, out := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/attendances/check-out", ownerTok, map[string]any{
		"date": "2026-11-18", "latitude": officeLat, "longitude": officeLng,
	}); code != 400 || out["code"] != "AUTO_CHECKOUT_ENABLED" {
		t.Fatalf("manual checkout saat autoCheckout aktif harus 400 AUTO_CHECKOUT_ENABLED, dapat %d (%v)", code, out)
	}

	loc, _ := time.LoadLocation("Asia/Jakarta")
	afterShift := time.Date(2026, 11, 18, 17, 5, 0, 0, loc)
	autoN, missedN, err := handler.ProcessPendingCheckouts(e.db, afterShift)
	if err != nil || autoN != 1 || missedN != 0 {
		t.Fatalf("ProcessPendingCheckouts harus auto=1 missed=0, dapat auto=%d missed=%d err=%v", autoN, missedN, err)
	}

	// 5. Nonaktifkan autoCheckout -> absen tgl 19 Nov, tidak absen pulang -> saat tgl 20 Nov 08:05 ditandai "Tidak absen pulang".
	e.do(t, http.MethodPut, "/api/v1/companies/"+itoa(compID), ownerTok, map[string]any{"autoCheckoutEnabled": false})
	e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(compID)+"/attendances/check-in", ownerTok, map[string]any{
		"date": "2026-11-19", "clockInTime": "08.00 WIB", "isOfflineSync": true, "latitude": officeLat, "longitude": officeLng,
	})
	nextShiftStart := time.Date(2026, 11, 20, 8, 5, 0, 0, loc)
	_, missedN, err = handler.ProcessPendingCheckouts(e.db, nextShiftStart)
	if err != nil || missedN != 1 {
		t.Fatalf("lupa absen pulang harus ditandai missed=1, dapat missed=%d err=%v", missedN, err)
	}

	// 6. Ekspor Excel (.xlsx) valid dengan 2 sheet (Rekap & Detail).
	req := httptest.NewRequest(http.MethodGet, "/api/v1/companies/"+itoa(compID)+"/attendances/export?month=2026-11", nil)
	req.Header.Set("Authorization", "Bearer "+ownerTok)
	w := httptest.NewRecorder()
	e.engine.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("export xlsx harus 200, dapat %d (%s)", w.Code, w.Body.String())
	}
	zr, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatalf("hasil export bukan file XLSX/ZIP yang valid: %v", err)
	}
	files := map[string]bool{}
	for _, f := range zr.File {
		files[f.Name] = true
	}
	for _, must := range []string{"xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"} {
		if !files[must] {
			t.Fatalf("file wajib %s tidak ditemukan di XLSX", must)
		}
	}
}
