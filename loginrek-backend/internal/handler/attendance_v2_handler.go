package handler

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/export"
	"loginrek-backend/internal/schedule"
	"loginrek-backend/internal/storage"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func jakartaNow() time.Time {
	loc, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		loc = time.FixedZone("WIB", 7*3600)
	}
	return time.Now().In(loc)
}

func (h *AttendanceHandler) storeAttendancePhoto(c *gin.Context, photo, prefix string, userID uint, dateStr string) *string {
	if strings.TrimSpace(photo) == "" {
		return nil
	}
	if strings.HasPrefix(photo, "data:image/") || strings.Contains(photo, ";base64,") {
		if raw, err := storage.DecodeBase64OrBytes(photo); err == nil {
			if proc, err := storage.ProcessAndConvertToWebP(raw, h.cfg.ImageMaxWidth, h.cfg.ImageMaxHeight, h.cfg.ImageQuality); err == nil {
				monthFolder := dateStr
				if len(dateStr) >= 7 {
					monthFolder = dateStr[:7]
				}
				name := fmt.Sprintf("%s_%d_%d.webp", prefix, userID, time.Now().UnixMilli())
				if path, err := h.storage.UploadImage(c.Request.Context(), "attendances/"+monthFolder, name, proc.Data, proc.ContentType); err == nil {
					return &path
				}
			}
		}
	}
	return &photo
}

// CompanyCheckIn menangani absen masuk v2 dengan validasi radius GPS, hari libur, dan keterlambatan di SERVER (PRD 8).
func (h *AttendanceHandler) CompanyCheckIn(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		Date          string   `json:"date"`        // opsional (offline sync)
		ClientTime    string   `json:"clockInTime"` // dipakai hanya untuk offline sync; online memakai waktu server
		Photo         string   `json:"photo"`
		Latitude      *float64 `json:"latitude"`
		Longitude     *float64 `json:"longitude"`
		IsOfflineSync bool     `json:"isOfflineSync"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format data presensi tidak valid."})
		return
	}

	now := jakartaNow()
	dateStr := now.Format("2006-01-02")
	clockInDisplay := now.Format("15.04") + " WIB"
	if req.IsOfflineSync {
		if strings.TrimSpace(req.Date) != "" {
			dateStr = strings.TrimSpace(req.Date)
		}
		if strings.TrimSpace(req.ClientTime) != "" {
			clockInDisplay = strings.TrimSpace(req.ClientTime)
		}
	}

	// 1. Cek jadwal kerja hari itu -> tolak absen di hari libur (PRD 7.3).
	daySched, err := schedule.ResolveDay(h.db, company, dateStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": err.Error()})
		return
	}
	if !daySched.IsWorkday {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    "HOLIDAY_CHECKIN_DENIED",
			"message": "Absensi ditolak karena tanggal ini adalah hari libur.",
		})
		return
	}

	// 2. Validasi radius geofence WAJIB di server (PRD 8).
	distance := 0
	if company.Latitude != nil && company.Longitude != nil {
		if req.Latitude == nil || req.Longitude == nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Koordinat GPS wajib dikirim untuk validasi lokasi."})
			return
		}
		distance = schedule.HaversineMeters(*company.Latitude, *company.Longitude, *req.Latitude, *req.Longitude)
		radius := company.RadiusMeters
		if radius <= 0 {
			radius = 200
		}
		if distance > radius {
			c.JSON(http.StatusBadRequest, gin.H{
				"code":           "OUTSIDE_RADIUS",
				"distanceMeters": distance,
				"radiusMeters":   radius,
				"message":        fmt.Sprintf("Lokasi Anda berada %d meter dari kantor (batas maksimal %d meter).", distance, radius),
			})
			return
		}
	}

	// 3. Cek duplikat satu absen masuk per user per hari per perusahaan (bedakan dengan status Cuti/Sakit/Izin).
	var existing domain.Attendance
	if err := h.db.Where("company_id = ? AND user_id = ? AND date = ?", company.ID, user.ID, dateStr).First(&existing).Error; err == nil {
		stLower := strings.ToLower(strings.TrimSpace(existing.Status))
		if stLower == "cuti" || stLower == "sakit" || strings.HasPrefix(stLower, "izin") {
			c.JSON(http.StatusConflict, gin.H{
				"code":    "ON_LEAVE_TODAY",
				"status":  existing.Status,
				"message": fmt.Sprintf("Anda sedang berstatus %s hari ini sehingga tidak perlu melakukan presensi masuk.", existing.Status),
			})
			return
		}
		c.JSON(http.StatusConflict, gin.H{
			"code":    "ALREADY_CHECKED_IN",
			"message": "Presensi masuk hari ini sudah tercatat.",
		})
		return
	}

	// 4. Hitung status Tepat Waktu / Terlambat di server berdasarkan jadwal + toleransi.
	isLate := schedule.IsLateForSchedule(clockInDisplay, daySched.ClockIn, company.LateToleranceMinutes, daySched.CrossesMidnight)
	status := "Tepat Waktu"
	if isLate {
		status = "Terlambat"
	}

	photoPath := h.storeAttendancePhoto(c, req.Photo, "selfie", user.ID, dateStr)
	cid := company.ID
	att := domain.Attendance{
		CompanyID:      &cid,
		UserID:         user.ID,
		Date:           dateStr,
		ClockInTime:    clockInDisplay,
		Status:         status,
		IsLate:         isLate,
		PhotoPath:      photoPath,
		Latitude:       req.Latitude,
		Longitude:      req.Longitude,
		DistanceMeters: distance,
		OfficeName:     company.Name,
		IsOfflineSync:  req.IsOfflineSync,
	}
	if err := h.db.Create(&att).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan presensi masuk."})
		return
	}
	h.db.Preload("User").First(&att, att.ID)

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message":    "Presensi masuk berhasil dicatat.",
			"attendance": att.ToResponse(),
		},
	})
}

// CompanyCheckOut menangani absen pulang manual (selfie + GPS) bila auto_checkout_enabled = false (PRD 8).
func (h *AttendanceHandler) CompanyCheckOut(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	if company.AutoCheckoutEnabled {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    "AUTO_CHECKOUT_ENABLED",
			"message": "Perusahaan mengaktifkan checkout otomatis; absen pulang manual tidak diperlukan.",
		})
		return
	}

	var req struct {
		Date      string   `json:"date"`
		Photo     string   `json:"photo"`
		Latitude  *float64 `json:"latitude"`
		Longitude *float64 `json:"longitude"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format data absen pulang tidak valid."})
		return
	}

	now := jakartaNow()
	dateStr := strings.TrimSpace(req.Date)
	if dateStr == "" {
		dateStr = now.Format("2006-01-02")
	}

	var att domain.Attendance
	if err := h.db.Where("company_id = ? AND user_id = ? AND date = ?", company.ID, user.ID, dateStr).First(&att).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Belum ada presensi masuk untuk tanggal ini."})
		return
	}
	if att.ClockOutTime != nil || (att.ClockOutStatus != nil && *att.ClockOutStatus != "") {
		c.JSON(http.StatusConflict, gin.H{"message": "Absen pulang untuk tanggal ini sudah tercatat."})
		return
	}

	distance := 0
	if company.Latitude != nil && company.Longitude != nil {
		if req.Latitude == nil || req.Longitude == nil {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Koordinat GPS wajib dikirim untuk absen pulang."})
			return
		}
		distance = schedule.HaversineMeters(*company.Latitude, *company.Longitude, *req.Latitude, *req.Longitude)
		radius := company.RadiusMeters
		if radius <= 0 {
			radius = 200
		}
		if distance > radius {
			c.JSON(http.StatusBadRequest, gin.H{
				"code":           "OUTSIDE_RADIUS",
				"distanceMeters": distance,
				"radiusMeters":   radius,
				"message":        fmt.Sprintf("Lokasi Anda berada %d meter dari kantor (batas maksimal %d meter).", distance, radius),
			})
			return
		}
	}

	clockOutStr := now.Format("15.04") + " WIB"
	statusOut := "Tepat Waktu"
	photoPath := h.storeAttendancePhoto(c, req.Photo, "checkout", user.ID, dateStr)

	if err := h.db.Model(&att).Updates(map[string]any{
		"clock_out_time":       clockOutStr,
		"clock_out_status":     statusOut,
		"clock_out_photo_path": photoPath,
		"clock_out_lat":        req.Latitude,
		"clock_out_lng":        req.Longitude,
		"clock_out_distance":   distance,
		"is_auto_checkout":     false,
	}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan absen pulang."})
		return
	}
	h.db.Preload("User").First(&att, att.ID)

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"message":    "Absen pulang berhasil dicatat.",
			"attendance": att.ToResponse(),
		},
	})
}

// ProcessPendingCheckouts memproses checkout otomatis (pada jam pulang jadwal) dan menandai
// "Tidak absen pulang" bila checkout otomatis nonaktif & jadwal kerja berikutnya sudah dimulai (PRD 8).
func ProcessPendingCheckouts(db *gorm.DB, now time.Time) (autoCheckedOut int, missed int, err error) {
	var pending []domain.Attendance
	if err := db.Where("company_id IS NOT NULL AND clock_out_time IS NULL AND (clock_out_status IS NULL OR clock_out_status = '')").
		Find(&pending).Error; err != nil {
		return 0, 0, err
	}

	loc := now.Location()
	for _, att := range pending {
		var company domain.Company
		if err := db.First(&company, *att.CompanyID).Error; err != nil {
			continue
		}
		daySched, err := schedule.ResolveDay(db, company, att.Date)
		if err != nil {
			continue
		}
		baseDate, err := time.ParseInLocation("2006-01-02", att.Date, loc)
		if err != nil {
			continue
		}
		outMin, err := schedule.ParseHHMM(daySched.ClockOut)
		if err != nil {
			continue
		}
		checkoutDue := baseDate.Add(time.Duration(outMin) * time.Minute)
		if daySched.CrossesMidnight {
			checkoutDue = checkoutDue.Add(24 * time.Hour)
		}

		if company.AutoCheckoutEnabled {
			if !now.Before(checkoutDue) {
				outTime := strings.ReplaceAll(daySched.ClockOut, ":", ".") + " WIB"
				if err := db.Model(&att).Updates(map[string]any{
					"clock_out_time":   outTime,
					"clock_out_status": "Otomatis",
					"is_auto_checkout": true,
				}).Error; err == nil {
					autoCheckedOut++
				}
			}
			continue
		}

		// Checkout otomatis nonaktif -> cari jam mulai jadwal kerja berikutnya (PRD 8).
		var nextWorkStart *time.Time
		for offset := 1; offset <= 14; offset++ {
			candDate := baseDate.AddDate(0, 0, offset)
			candSched, err := schedule.ResolveDay(db, company, candDate.Format("2006-01-02"))
			if err == nil && candSched.IsWorkday {
				inMin, errIn := schedule.ParseHHMM(candSched.ClockIn)
				if errIn == nil {
					t := candDate.Add(time.Duration(inMin) * time.Minute)
					nextWorkStart = &t
					break
				}
			}
		}
		if nextWorkStart != nil && !now.Before(*nextWorkStart) {
			if err := db.Model(&att).Update("clock_out_status", "Tidak absen pulang").Error; err == nil {
				missed++
			}
		}
	}
	return autoCheckedOut, missed, nil
}

// CompanyAttendances mengembalikan rekap presensi milik perusahaan aktif (Owner/Admin).
func (h *AttendanceHandler) CompanyAttendances(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	dateFilter := strings.TrimSpace(c.Query("date"))
	monthFilter := strings.TrimSpace(c.Query("month"))

	q := h.db.Model(&domain.Attendance{}).Where("company_id = ?", company.ID).Preload("User").Order("date desc, id desc")
	if dateFilter != "" {
		q = q.Where("date = ?", dateFilter)
	}
	if monthFilter != "" {
		q = q.Where("date LIKE ?", monthFilter+"%")
	}

	var records []domain.Attendance
	if err := q.Limit(500).Find(&records).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal mengambil rekap presensi."})
		return
	}
	out := make([]domain.AttendanceItemResponse, 0, len(records))
	for _, r := range records {
		out = append(out, r.ToResponse())
	}
	c.JSON(http.StatusOK, gin.H{"data": out})
}

// ExportAttendancesXLSX mengekspor rekap & detail presensi perusahaan ke Excel (.xlsx) dengan format profesional (PRD 8.1).
func (h *AttendanceHandler) ExportAttendancesXLSX(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	monthStr := strings.TrimSpace(c.Query("month"))
	if monthStr == "" {
		today, _ := getJakartaToday()
		monthStr = today[:7]
	}
	firstDay, err := time.Parse("2006-01", monthStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format parameter month harus YYYY-MM."})
		return
	}
	nextMonth := firstDay.AddDate(0, 1, 0)

	// Hitung jumlah hari kerja dalam bulan tersebut.
	workdaysCount := 0
	for d := firstDay; d.Before(nextMonth); d = d.AddDate(0, 0, 1) {
		if res, err := schedule.ResolveDay(h.db, company, d.Format("2006-01-02")); err == nil && res.IsWorkday {
			workdaysCount++
		}
	}

	var members []domain.CompanyMember
	h.db.Where("company_id = ? AND left_at IS NULL", company.ID).Preload("User").Order("joined_at asc").Find(&members)

	var records []domain.Attendance
	h.db.Where("company_id = ? AND date LIKE ?", company.ID, monthStr+"%").Preload("User").Order("date asc, id asc").Find(&records)

	byUser := make(map[uint][]domain.Attendance)
	for _, r := range records {
		byUser[r.UserID] = append(byUser[r.UserID], r)
	}

	// Sheet 1: Rekap
	rekapRows := [][]export.Cell{
		{{Value: company.Name, Style: 1}},
		{{Value: "Alamat: " + company.Address, Style: 0}},
		{{Value: "Periode Rekap: " + monthStr + " | Diekspor: " + jakartaNow().Format("02 Jan 2006 15:04 WIB"), Style: 0}},
		{},
		{
			{Value: "Nama Karyawan", Style: 2},
			{Value: "Peran", Style: 2},
			{Value: "Hari Kerja", Style: 2},
			{Value: "Tepat Waktu", Style: 2},
			{Value: "Terlambat", Style: 2},
			{Value: "Izin Terlambat", Style: 2},
			{Value: "Cuti", Style: 2},
			{Value: "Sakit", Style: 2},
			{Value: "Izin Tidak Hadir", Style: 2},
			{Value: "Izin Lainnya", Style: 2},
			{Value: "Tidak Hadir", Style: 2},
			{Value: "Tidak Absen Pulang", Style: 2},
		},
	}

	for _, m := range members {
		name := "-"
		if m.User != nil {
			name = m.User.FullName
		}
		var onTime, late, izinLate, cuti, sakit, izinAbsen, izinLain, missedOut int
		for _, r := range byUser[m.UserID] {
			switch r.Status {
			case "Tepat Waktu":
				onTime++
			case "Terlambat":
				late++
			case "Izin Terlambat":
				izinLate++
			case "Cuti":
				cuti++
			case "Sakit":
				sakit++
			case "Izin Tidak Hadir":
				izinAbsen++
			case "Izin Lainnya":
				izinLain++
			}
			if r.ClockOutStatus != nil && *r.ClockOutStatus == "Tidak absen pulang" {
				missedOut++
			}
		}
		recorded := onTime + late + izinLate + cuti + sakit + izinAbsen + izinLain
		absent := workdaysCount - recorded
		if absent < 0 {
			absent = 0
		}
		lateStyle := 4
		if late > 0 {
			lateStyle = 3
		}
		rekapRows = append(rekapRows, []export.Cell{
			{Value: name, Style: 0},
			{Value: m.Role, Style: 4},
			{Value: strconv.Itoa(workdaysCount), Style: 4},
			{Value: strconv.Itoa(onTime), Style: 4},
			{Value: strconv.Itoa(late), Style: lateStyle},
			{Value: strconv.Itoa(izinLate), Style: 4},
			{Value: strconv.Itoa(cuti), Style: 4},
			{Value: strconv.Itoa(sakit), Style: 4},
			{Value: strconv.Itoa(izinAbsen), Style: 4},
			{Value: strconv.Itoa(izinLain), Style: 4},
			{Value: strconv.Itoa(absent), Style: 4},
			{Value: strconv.Itoa(missedOut), Style: 4},
		})
	}

	// Sheet 2: Detail
	detailRows := [][]export.Cell{
		{
			{Value: "Tanggal", Style: 2},
			{Value: "Nama Karyawan", Style: 2},
			{Value: "Jam Masuk", Style: 2},
			{Value: "Status Masuk", Style: 2},
			{Value: "Jam Pulang", Style: 2},
			{Value: "Status Pulang", Style: 2},
			{Value: "Jarak (m)", Style: 2},
		},
	}
	for _, r := range records {
		name := "-"
		if r.User != nil {
			name = r.User.FullName
		}
		outTime, outStatus := "-", "-"
		if r.ClockOutTime != nil {
			outTime = *r.ClockOutTime
		}
		if r.ClockOutStatus != nil {
			outStatus = *r.ClockOutStatus
		}
		stStyle := 0
		if r.Status == "Terlambat" {
			stStyle = 3
		}
		detailRows = append(detailRows, []export.Cell{
			{Value: r.Date, Style: 4},
			{Value: name, Style: 0},
			{Value: r.ClockInTime, Style: 4},
			{Value: r.Status, Style: stStyle},
			{Value: outTime, Style: 4},
			{Value: outStatus, Style: 0},
			{Value: strconv.Itoa(r.DistanceMeters), Style: 4},
		})
	}

	xlsxBytes, err := export.BuildXLSX([]export.Sheet{
		{
			Name:      "Rekap",
			FreezeRow: 5,
			ColWidths: []float64{26, 12, 12, 13, 12, 15, 10, 10, 16, 14, 13, 18},
			Rows:      rekapRows,
		},
		{
			Name:      "Detail",
			FreezeRow: 1,
			ColWidths: []float64{14, 26, 14, 18, 14, 20, 12},
			Rows:      detailRows,
		},
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyusun file Excel."})
		return
	}

	filename := fmt.Sprintf("rekap-absensi-%s-%s.xlsx", company.Slug, monthStr)
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsxBytes)
}

// ExportAttendancesPDF menghasilkan laporan rekap absensi bulanan dalam format PDF (Owner/Admin).
func (h *AttendanceHandler) ExportAttendancesPDF(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	monthStr := strings.TrimSpace(c.Query("month"))
	if len(monthStr) != 7 {
		monthStr = time.Now().Format("2006-01")
	}
	startStr := monthStr + "-01"
	startDate, err := time.Parse("2006-01-02", startStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format month harus YYYY-MM."})
		return
	}
	endDate := startDate.AddDate(0, 1, -1)
	endStr := endDate.Format("2006-01-02")

	var members []domain.CompanyMember
	h.db.Where("company_id = ?", company.ID).Preload("User").Order("joined_at asc").Find(&members)

	var records []domain.Attendance
	h.db.Where("company_id = ? AND date >= ? AND date <= ?", company.ID, startStr, endStr).
		Preload("User").
		Order("date asc, id asc").
		Find(&records)

	byUser := make(map[uint][]domain.Attendance)
	for _, r := range records {
		byUser[r.UserID] = append(byUser[r.UserID], r)
	}

	lines := []export.PDFLine{
		{Text: "LAPORAN REKAP ABSENSI - " + strings.ToUpper(company.Name), Bold: true, Size: 13},
		{Text: fmt.Sprintf("Periode: %s (%s s/d %s)", monthStr, startStr, endStr), Size: 10},
		{Text: fmt.Sprintf("Alamat: %s | Dicetak: %s", company.Address, time.Now().Format("2006-01-02 15:04")), Size: 9},
		{Text: "--------------------------------------------------------------------------------", Size: 9},
		{Text: "Nama Karyawan | Peran | Tepat Waktu | Terlambat | Izin/Cuti | Total Catatan", Bold: true, Size: 9},
	}

	for _, m := range members {
		name := "-"
		if m.User != nil {
			name = m.User.FullName
		}
		var onTime, late, izin int
		for _, r := range byUser[m.UserID] {
			switch r.Status {
			case "Tepat Waktu":
				onTime++
			case "Terlambat":
				late++
			default:
				izin++
			}
		}
		lines = append(lines, export.PDFLine{
			Text: fmt.Sprintf("%s | %s | %d | %d | %d | %d", name, m.Role, onTime, late, izin, len(byUser[m.UserID])),
			Size: 9,
		})
	}

	pdfBytes := export.BuildSimplePDF(lines)
	filename := fmt.Sprintf("rekap-absensi-%s-%s.pdf", company.Slug, monthStr)
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Data(http.StatusOK, "application/pdf", pdfBytes)
}
