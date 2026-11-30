package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"loginrek-backend/internal/database"
	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/schedule"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// HolidayFetcher memungkinkan injeksi sumber API hari libur nasional (SKB 3 Menteri) untuk testing.
type HolidayFetcher interface {
	Fetch(ctx context.Context, year int) ([]domain.NationalHoliday, error)
}

type DefaultHolidayFetcher struct {
	client *http.Client
}

func NewDefaultHolidayFetcher() HolidayFetcher {
	return &DefaultHolidayFetcher{client: &http.Client{Timeout: 10 * time.Second}}
}

// Fetch mengambil daftar hari libur Indonesia dari API publik (api-harilibur.vercel.app).
func (f *DefaultHolidayFetcher) Fetch(ctx context.Context, year int) ([]domain.NationalHoliday, error) {
	url := fmt.Sprintf("https://api-harilibur.vercel.app/api?year=%d", year)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := f.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("API hari libur membalas status %d", resp.StatusCode)
	}
	var items []struct {
		Date       string `json:"holiday_date"`
		Name       string `json:"holiday_name"`
		IsNational bool   `json:"is_national_holiday"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		return nil, err
	}
	out := make([]domain.NationalHoliday, 0, len(items))
	for _, it := range items {
		if !it.IsNational || len(it.Date) < 10 {
			continue
		}
		isCuti := strings.Contains(strings.ToLower(it.Name), "cuti bersama")
		out = append(out, domain.NationalHoliday{
			Date:          it.Date[:10],
			Name:          strings.TrimSpace(it.Name),
			IsCutiBersama: isCuti,
			Source:        "api",
		})
	}
	return out, nil
}

type ScheduleHandler struct {
	db      *gorm.DB
	fetcher HolidayFetcher
}

func NewScheduleHandler(db *gorm.DB, fetcher HolidayFetcher) *ScheduleHandler {
	if fetcher == nil {
		fetcher = NewDefaultHolidayFetcher()
	}
	return &ScheduleHandler{db: db, fetcher: fetcher}
}

// MonthlyCalendar mengembalikan kalender jadwal kerja bulanan (?month=YYYY-MM, PRD 7).
func (h *ScheduleHandler) MonthlyCalendar(c *gin.Context) {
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
	days := make([]schedule.ResolvedDay, 0, 31)
	for d := firstDay; d.Before(nextMonth); d = d.AddDate(0, 0, 1) {
		res, err := schedule.ResolveDay(h.db, company, d.Format("2006-01-02"))
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyusun kalender jadwal."})
			return
		}
		days = append(days, res)
	}
	c.JSON(http.StatusOK, gin.H{"data": days})
}

// BulkSetSchedule menangani "Atur Jadwal Banyak" (PRD 7.1, 7.2, 7.3).
// Mendukung dryRun=true untuk menampilkan peringatan jumlah override manual & absensi masa lalu yang terdampak.
func (h *ScheduleHandler) BulkSetSchedule(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		StartDate              string  `json:"startDate"`
		EndDate                *string `json:"endDate"` // nil = seterusnya
		ClockIn                string  `json:"clockIn" binding:"required"`
		ClockOut               string  `json:"clockOut" binding:"required"`
		WorkDays               []int   `json:"workDays" binding:"required"` // 0=Min..6=Sab
		FollowNationalHolidays *bool   `json:"followNationalHolidays"`
		DryRun                 bool    `json:"dryRun"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Jam masuk, jam pulang, dan hari kerja wajib diisi."})
		return
	}

	today, _ := getJakartaToday()
	startDate := strings.TrimSpace(req.StartDate)
	if startDate == "" {
		startDate = today
	}
	if _, err := time.Parse("2006-01-02", startDate); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format startDate harus YYYY-MM-DD."})
		return
	}
	endDateStr := ""
	if req.EndDate != nil && strings.TrimSpace(*req.EndDate) != "" {
		endDateStr = strings.TrimSpace(*req.EndDate)
		if _, err := time.Parse("2006-01-02", endDateStr); err != nil || endDateStr < startDate {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Format endDate tidak valid atau lebih kecil dari startDate."})
			return
		}
	}
	if _, err := schedule.ParseHHMM(req.ClockIn); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format clockIn tidak valid (HH:MM)."})
		return
	}
	if _, err := schedule.ParseHHMM(req.ClockOut); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format clockOut tidak valid (HH:MM)."})
		return
	}

	dayParts := make([]string, 0, len(req.WorkDays))
	for _, wd := range req.WorkDays {
		if wd < 0 || wd > 6 {
			c.JSON(http.StatusBadRequest, gin.H{"message": "Hari kerja harus bernilai 0 (Minggu) hingga 6 (Sabtu)."})
			return
		}
		dayParts = append(dayParts, strconv.Itoa(wd))
	}
	workDaysCSV := strings.Join(dayParts, ",")
	followHol := true
	if req.FollowNationalHolidays != nil {
		followHol = *req.FollowNationalHolidays
	}

	// Hitung override manual yang akan ditimpa dalam rentang tanggal (PRD 7.2).
	ovQuery := h.db.Model(&domain.CompanyScheduleOverride{}).Where("company_id = ? AND date >= ?", company.ID, startDate)
	if endDateStr != "" {
		ovQuery = ovQuery.Where("date <= ?", endDateStr)
	}
	var overwrittenOverrides int64
	ovQuery.Count(&overwrittenOverrides)

	var endPtr *string
	if endDateStr != "" {
		endPtr = &endDateStr
	}

	if req.DryRun {
		// Simulasi dalam transaksi yang di-rollback agar akurat 100% tanpa mengubah DB.
		var affected int
		_ = h.db.Transaction(func(tx *gorm.DB) error {
			delQ := tx.Where("company_id = ? AND date >= ?", company.ID, startDate)
			if endDateStr != "" {
				delQ = delQ.Where("date <= ?", endDateStr)
			}
			_ = delQ.Delete(&domain.CompanyScheduleOverride{}).Error
			_ = tx.Create(&domain.CompanyScheduleRule{
				CompanyID:              company.ID,
				StartDate:              startDate,
				EndDate:                endPtr,
				ClockIn:                req.ClockIn,
				ClockOut:               req.ClockOut,
				WorkDaysCSV:            workDaysCSV,
				FollowNationalHolidays: followHol,
				CreatedByUserID:        actor.ID,
			}).Error
			affected, _ = schedule.RecalculatePastAttendances(tx, company, startDate, endDateStr, false)
			return fmt.Errorf("rollback_dry_run")
		})
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"dryRun":                 true,
				"affectsPastDates":       startDate < today,
				"overwrittenManualDays":  overwrittenOverrides,
				"affectedAttendanceCount": affected,
			},
		})
		return
	}

	var rule domain.CompanyScheduleRule
	var recalculated int
	err := h.db.Transaction(func(tx *gorm.DB) error {
		delQ := tx.Where("company_id = ? AND date >= ?", company.ID, startDate)
		if endDateStr != "" {
			delQ = delQ.Where("date <= ?", endDateStr)
		}
		if err := delQ.Delete(&domain.CompanyScheduleOverride{}).Error; err != nil {
			return err
		}
		rule = domain.CompanyScheduleRule{
			CompanyID:              company.ID,
			StartDate:              startDate,
			EndDate:                endPtr,
			ClockIn:                req.ClockIn,
			ClockOut:               req.ClockOut,
			WorkDaysCSV:            workDaysCSV,
			FollowNationalHolidays: followHol,
			CreatedByUserID:        actor.ID,
		}
		if err := tx.Create(&rule).Error; err != nil {
			return err
		}
		var errRec error
		recalculated, errRec = schedule.RecalculatePastAttendances(tx, company, startDate, endDateStr, true)
		return errRec
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan jadwal kerja."})
		return
	}

	_ = database.RecordAudit(h.db, actor.ID, &company.ID, "company", "schedule.bulk_set", "company_schedule_rule", strconv.FormatUint(uint64(rule.ID), 10), c.ClientIP(), map[string]any{
		"startDate":               startDate,
		"endDate":                 endDateStr,
		"clockIn":                 req.ClockIn,
		"clockOut":                req.ClockOut,
		"overwrittenManualDays":   overwrittenOverrides,
		"recalculatedAttendances": recalculated,
	})

	c.JSON(http.StatusCreated, gin.H{
		"data": gin.H{
			"rule":                    rule,
			"overwrittenManualDays":   overwrittenOverrides,
			"recalculatedAttendances": recalculated,
		},
	})
}

// SetDayOverride menangani "Ubah Satu Hari" di kalender jadwal kerja (PRD 7.2 & 7.3).
func (h *ScheduleHandler) SetDayOverride(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)
	dateStr := strings.TrimSpace(c.Param("date"))
	if _, err := time.Parse("2006-01-02", dateStr); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format tanggal harus YYYY-MM-DD."})
		return
	}

	var req struct {
		IsWorkday bool   `json:"isWorkday"`
		ClockIn   string `json:"clockIn"`
		ClockOut  string `json:"clockOut"`
		Note      string `json:"note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format data tidak valid."})
		return
	}
	if req.ClockIn == "" {
		req.ClockIn = schedule.DefaultClockIn
	}
	if req.ClockOut == "" {
		req.ClockOut = schedule.DefaultClockOut
	}
	if _, err := schedule.ParseHHMM(req.ClockIn); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format clockIn tidak valid (HH:MM)."})
		return
	}
	if _, err := schedule.ParseHHMM(req.ClockOut); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format clockOut tidak valid (HH:MM)."})
		return
	}

	var ov domain.CompanyScheduleOverride
	var recalculated int
	err := h.db.Transaction(func(tx *gorm.DB) error {
		err := tx.Where("company_id = ? AND date = ?", company.ID, dateStr).First(&ov).Error
		if err != nil {
			ov = domain.CompanyScheduleOverride{
				CompanyID:       company.ID,
				Date:            dateStr,
				IsWorkday:       req.IsWorkday,
				ClockIn:         req.ClockIn,
				ClockOut:        req.ClockOut,
				Note:            strings.TrimSpace(req.Note),
				UpdatedByUserID: actor.ID,
			}
			if err := tx.Create(&ov).Error; err != nil {
				return err
			}
		} else {
			if err := tx.Model(&ov).Updates(map[string]any{
				"is_workday":         req.IsWorkday,
				"clock_in":           req.ClockIn,
				"clock_out":          req.ClockOut,
				"note":               strings.TrimSpace(req.Note),
				"updated_by_user_id": actor.ID,
			}).Error; err != nil {
				return err
			}
		}
		var errRec error
		recalculated, errRec = schedule.RecalculatePastAttendances(tx, company, dateStr, dateStr, true)
		return errRec
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan perubahan jadwal hari."})
		return
	}

	_ = database.RecordAudit(h.db, actor.ID, &company.ID, "company", "schedule.day_override", "company_schedule_override", dateStr, c.ClientIP(), map[string]any{
		"isWorkday":               req.IsWorkday,
		"clockIn":                 req.ClockIn,
		"clockOut":                req.ClockOut,
		"recalculatedAttendances": recalculated,
	})

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"override":                ov,
			"recalculatedAttendances": recalculated,
		},
	})
}

/* ---- Mode Developer: Hari Libur Nasional (SKB 3 Menteri, PRD 7.4 & 9) ---- */

func (h *ScheduleHandler) ListHolidays(c *gin.Context) {
	year := strings.TrimSpace(c.Query("year"))
	q := h.db.Model(&domain.NationalHoliday{}).Order("date asc")
	if year != "" {
		q = q.Where("date LIKE ?", year+"-%")
	}
	var list []domain.NationalHoliday
	q.Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

func (h *ScheduleHandler) UpsertHoliday(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	var req struct {
		Date          string `json:"date" binding:"required"`
		Name          string `json:"name" binding:"required"`
		IsCutiBersama bool   `json:"isCutiBersama"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Tanggal dan nama hari libur wajib diisi."})
		return
	}
	if _, err := time.Parse("2006-01-02", req.Date); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format tanggal harus YYYY-MM-DD."})
		return
	}

	var hol domain.NationalHoliday
	if err := h.db.Where("date = ?", req.Date).First(&hol).Error; err != nil {
		hol = domain.NationalHoliday{
			Date:          req.Date,
			Name:          strings.TrimSpace(req.Name),
			IsCutiBersama: req.IsCutiBersama,
			Source:        "manual",
		}
		if err := h.db.Create(&hol).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan hari libur nasional."})
			return
		}
	} else {
		_ = h.db.Model(&hol).Updates(map[string]any{
			"name":            strings.TrimSpace(req.Name),
			"is_cuti_bersama": req.IsCutiBersama,
			"source":          "manual",
		}).Error
	}

	_ = database.RecordAudit(h.db, actor.ID, nil, "platform", "dev.holiday_upsert", "national_holiday", req.Date, c.ClientIP(), req)
	c.JSON(http.StatusOK, gin.H{"data": hol})
}

func (h *ScheduleHandler) DeleteHoliday(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	dateStr := strings.TrimSpace(c.Param("date"))
	if err := h.db.Where("date = ?", dateStr).Delete(&domain.NationalHoliday{}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menghapus hari libur."})
		return
	}
	_ = database.RecordAudit(h.db, actor.ID, nil, "platform", "dev.holiday_delete", "national_holiday", dateStr, c.ClientIP(), nil)
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Hari libur dihapus."}})
}

func (h *ScheduleHandler) SyncHolidays(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	yearStr := strings.TrimSpace(c.DefaultQuery("year", strconv.Itoa(time.Now().Year())))
	year, err := strconv.Atoi(yearStr)
	if err != nil || year < 2020 || year > 2100 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Tahun tidak valid."})
		return
	}

	items, err := h.fetcher.Fetch(c.Request.Context(), year)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"message": "Gagal mengambil data dari API hari libur: " + err.Error()})
		return
	}

	synced := 0
	for _, it := range items {
		var existing domain.NationalHoliday
		if err := h.db.Where("date = ?", it.Date).First(&existing).Error; err != nil {
			if err := h.db.Create(&it).Error; err == nil {
				synced++
			}
		} else if existing.Source == "api" {
			_ = h.db.Model(&existing).Updates(map[string]any{
				"name":            it.Name,
				"is_cuti_bersama": it.IsCutiBersama,
			}).Error
			synced++
		}
	}

	_ = database.RecordAudit(h.db, actor.ID, nil, "platform", "dev.holiday_sync", "national_holiday", yearStr, c.ClientIP(), map[string]any{"synced": synced})
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"year": year, "synced": synced}})
}
