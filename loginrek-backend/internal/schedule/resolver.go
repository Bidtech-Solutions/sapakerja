package schedule

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"loginrek-backend/internal/domain"

	"gorm.io/gorm"
)

const (
	DefaultClockIn  = "08:00"
	DefaultClockOut = "17:00"
)

// ResolvedDay merepresentasikan jadwal efektif pada satu tanggal untuk sebuah perusahaan.
type ResolvedDay struct {
	Date              string `json:"date"`
	IsWorkday         bool   `json:"isWorkday"`
	IsNationalHoliday bool   `json:"isNationalHoliday"`
	HolidayName       string `json:"holidayName,omitempty"`
	ClockIn           string `json:"clockIn"`
	ClockOut          string `json:"clockOut"`
	CrossesMidnight   bool   `json:"crossesMidnight"`
	Source            string `json:"source"` // override | rule | default
}

// ParseHHMM mengubah string "08:00", "08.05 WIB", atau "22:30" menjadi total menit dari 00:00.
func ParseHHMM(raw string) (int, error) {
	s := strings.TrimSpace(raw)
	s = strings.TrimSuffix(s, "WIB")
	s = strings.TrimSuffix(s, "WITA")
	s = strings.TrimSuffix(s, "WIT")
	s = strings.TrimSpace(s)
	s = strings.ReplaceAll(s, ".", ":")
	parts := strings.Split(s, ":")
	if len(parts) < 2 {
		return 0, fmt.Errorf("format jam tidak valid: %s", raw)
	}
	h, errH := strconv.Atoi(strings.TrimSpace(parts[0]))
	m, errM := strconv.Atoi(strings.TrimSpace(parts[1]))
	if errH != nil || errM != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, fmt.Errorf("nilai jam tidak valid: %s", raw)
	}
	return h*60 + m, nil
}

// CrossesMidnight mengembalikan true bila jam pulang lebih kecil dari jam masuk (mis. 22:00 -> 06:00).
func CrossesMidnight(clockIn, clockOut string) bool {
	inMin, err1 := ParseHHMM(clockIn)
	outMin, err2 := ParseHHMM(clockOut)
	if err1 != nil || err2 != nil {
		return false
	}
	return outMin < inMin
}

// IsLateForSchedule menentukan apakah jam absen masuk melewati batas (jam masuk jadwal + toleransi).
// Mendukung shift lintas tengah malam (PRD 7.3).
func IsLateForSchedule(actualClockIn, scheduleClockIn string, toleranceMinutes int, crossesMidnight bool) bool {
	actualMin, err1 := ParseHHMM(actualClockIn)
	schedMin, err2 := ParseHHMM(scheduleClockIn)
	if err1 != nil || err2 != nil {
		return false
	}
	diff := actualMin - schedMin
	if crossesMidnight && diff < -12*60 {
		// Absen masuk melewati tengah malam untuk shift malam (mis. jadwal 22:00, absen 00:10 -> +130 menit).
		diff += 24 * 60
	}
	return diff > toleranceMinutes
}

func containsWeekday(workDaysCSV string, wd time.Weekday) bool {
	target := strconv.Itoa(int(wd))
	for _, p := range strings.Split(workDaysCSV, ",") {
		if strings.TrimSpace(p) == target {
			return true
		}
	}
	return false
}

// ResolveDay menghitung jadwal efektif pada tanggal YYYY-MM-DD (override > rule terbaru > default, PRD 7.1-7.4).
func ResolveDay(db *gorm.DB, company domain.Company, dateStr string) (ResolvedDay, error) {
	parsedDate, err := time.Parse("2006-01-02", dateStr)
	if err != nil {
		return ResolvedDay{}, fmt.Errorf("tanggal tidak valid (gunakan YYYY-MM-DD): %w", err)
	}

	var holiday domain.NationalHoliday
	hasHoliday := db.Where("date = ?", dateStr).First(&holiday).Error == nil

	// 1. Cek override satu hari (prioritas tertinggi).
	var ov domain.CompanyScheduleOverride
	if err := db.Where("company_id = ? AND date = ?", company.ID, dateStr).First(&ov).Error; err == nil {
		res := ResolvedDay{
			Date:              dateStr,
			IsWorkday:         ov.IsWorkday,
			IsNationalHoliday: hasHoliday && !ov.IsWorkday,
			ClockIn:           ov.ClockIn,
			ClockOut:          ov.ClockOut,
			CrossesMidnight:   CrossesMidnight(ov.ClockIn, ov.ClockOut),
			Source:            "override",
		}
		if hasHoliday {
			res.HolidayName = holiday.Name
		}
		return res, nil
	}

	// 2. Cek aturan bulk terbaru yang mencakup tanggal tersebut.
	var rule domain.CompanyScheduleRule
	err = db.Where("company_id = ? AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)", company.ID, dateStr, dateStr).
		Order("id desc").
		First(&rule).Error

	clockIn := DefaultClockIn
	clockOut := DefaultClockOut
	workDaysCSV := "1,2,3,4,5"
	followHolidays := company.FollowNationalHolidays
	source := "default"

	if err == nil {
		clockIn = rule.ClockIn
		clockOut = rule.ClockOut
		workDaysCSV = rule.WorkDaysCSV
		followHolidays = rule.FollowNationalHolidays
		source = "rule"
	}

	isWorkday := containsWeekday(workDaysCSV, parsedDate.Weekday())
	isNatHol := false
	holName := ""
	if hasHoliday && followHolidays {
		isWorkday = false
		isNatHol = true
		holName = holiday.Name
	}

	return ResolvedDay{
		Date:              dateStr,
		IsWorkday:         isWorkday,
		IsNationalHoliday: isNatHol,
		HolidayName:       holName,
		ClockIn:           clockIn,
		ClockOut:          clockOut,
		CrossesMidnight:   CrossesMidnight(clockIn, clockOut),
		Source:            source,
	}, nil
}

// RecalculatePastAttendances menghitung berapa presensi pada rentang [startDate, endDate]
// yang statusnya (Tepat Waktu <-> Terlambat) berubah terhadap jadwal efektif, dan memperbaruinya bila apply=true.
func RecalculatePastAttendances(db *gorm.DB, company domain.Company, startDate, endDate string, apply bool) (int, error) {
	q := db.Where("company_id = ? AND date >= ?", company.ID, startDate)
	if endDate != "" {
		q = q.Where("date <= ?", endDate)
	}
	var records []domain.Attendance
	if err := q.Find(&records).Error; err != nil {
		return 0, err
	}

	changed := 0
	for _, rec := range records {
		// Jangan timpa status izin yang sudah disetujui (Cuti, Sakit, Izin ...).
		if rec.Status != "Tepat Waktu" && rec.Status != "Terlambat" {
			continue
		}
		day, err := ResolveDay(db, company, rec.Date)
		if err != nil {
			continue
		}
		newLate := IsLateForSchedule(rec.ClockInTime, day.ClockIn, company.LateToleranceMinutes, day.CrossesMidnight)
		newStatus := "Tepat Waktu"
		if newLate {
			newStatus = "Terlambat"
		}
		if rec.IsLate != newLate || rec.Status != newStatus {
			changed++
			if apply {
				_ = db.Model(&rec).Updates(map[string]any{
					"is_late": newLate,
					"status":  newStatus,
				}).Error
			}
		}
	}
	return changed, nil
}

// HaversineMeters menghitung jarak dua titik GPS dalam meter di server (PRD 8).
func HaversineMeters(lat1, lng1, lat2, lng2 float64) int {
	const earthRadiusM = 6371000.0
	toRad := func(deg float64) float64 { return deg * math.Pi / 180.0 }
	dLat := toRad(lat2 - lat1)
	dLng := toRad(lng2 - lng1)
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(toRad(lat1))*math.Cos(toRad(lat2))*
			math.Sin(dLng/2)*math.Sin(dLng/2)
	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
	return int(math.Round(earthRadiusM * c))
}
