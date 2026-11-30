package handler

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"loginrek-backend/internal/config"
	"loginrek-backend/internal/database"
	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/push"
	"loginrek-backend/internal/storage"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type LeaveHandler struct {
	db      *gorm.DB
	cfg     *config.Config
	storage storage.StorageService
}

func NewLeaveHandler(db *gorm.DB, cfg *config.Config, store storage.StorageService) *LeaveHandler {
	return &LeaveHandler{db: db, cfg: cfg, storage: store}
}

func (h *LeaveHandler) storeLeavePhoto(c *gin.Context, photo string, userID uint) string {
	if strings.HasPrefix(photo, "data:image/") || strings.Contains(photo, ";base64,") {
		if raw, err := storage.DecodeBase64OrBytes(photo); err == nil {
			if proc, err := storage.ProcessAndConvertToWebP(raw, h.cfg.ImageMaxWidth, h.cfg.ImageMaxHeight, h.cfg.ImageQuality); err == nil {
				name := fmt.Sprintf("leave_%d_%d.webp", userID, time.Now().UnixMilli())
				if path, err := h.storage.UploadImage(c.Request.Context(), "leaves", name, proc.Data, proc.ContentType); err == nil {
					return path
				}
			}
		}
	}
	return strings.TrimSpace(photo)
}

// Create membuat pengajuan izin/cuti baru (Mode Umum, foto bukti opsional, tidak bisa ditarik, PRD 6.3).
func (h *LeaveHandler) Create(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		Type        string `json:"type" binding:"required"`
		StartDate   string `json:"startDate" binding:"required"`
		EndDate     string `json:"endDate" binding:"required"`
		Description string `json:"description" binding:"required"`
		Photo       string `json:"photo"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Jenis izin, rentang tanggal, dan deskripsi wajib diisi."})
		return
	}

	leaveType := strings.ToLower(strings.TrimSpace(req.Type))
	if _, ok := domain.LeaveTypeToAttendanceStatus(leaveType); !ok {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Jenis izin tidak valid (cuti, tidak_hadir, terlambat, sakit, lainnya)."})
		return
	}
	startT, errS := time.Parse("2006-01-02", req.StartDate)
	endT, errE := time.Parse("2006-01-02", req.EndDate)
	if errS != nil || errE != nil || endT.Before(startT) {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Rentang tanggal izin tidak valid (YYYY-MM-DD)."})
		return
	}

	photoPath := ""
	if strings.TrimSpace(req.Photo) != "" {
		photoPath = h.storeLeavePhoto(c, req.Photo, user.ID)
	}
	rec := domain.LeaveRequest{
		CompanyID:   company.ID,
		UserID:      user.ID,
		Type:        leaveType,
		StartDate:   req.StartDate,
		EndDate:     req.EndDate,
		Description: strings.TrimSpace(req.Description),
		PhotoPath:   photoPath,
		Status:      domain.LeaveStatusPending,
	}
	if err := h.db.Create(&rec).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan pengajuan izin."})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": rec})
}

// MyHistory mengembalikan riwayat perizinan pribadi karyawan di perusahaan aktif.
func (h *LeaveHandler) MyHistory(c *gin.Context) {
	user := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var list []domain.LeaveRequest
	h.db.Where("company_id = ? AND user_id = ?", company.ID, user.ID).
		Order("id desc").
		Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

// CompanyList mengembalikan seluruh pengajuan izin perusahaan (Owner/Admin).
func (h *LeaveHandler) CompanyList(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	statusFilter := strings.TrimSpace(c.Query("status"))

	q := h.db.Where("company_id = ?", company.ID).Preload("User").Order("id desc")
	if statusFilter != "" {
		q = q.Where("status = ?", statusFilter)
	}
	var list []domain.LeaveRequest
	q.Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

// Review menyetujui atau menolak pengajuan izin (Owner/Admin).
// Efek ke absensi HANYA terjadi setelah status menjadi 'approved' (PRD 6.3).
func (h *LeaveHandler) Review(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	leaveID, err := strconv.ParseUint(c.Param("leaveId"), 10, 64)
	if err != nil || leaveID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID pengajuan tidak valid."})
		return
	}

	var req struct {
		Decision string `json:"decision" binding:"required"` // approved | rejected
		Note     string `json:"note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Keputusan persetujuan wajib diisi."})
		return
	}
	decision := strings.ToLower(strings.TrimSpace(req.Decision))
	if decision != domain.LeaveStatusApproved && decision != domain.LeaveStatusRejected {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Keputusan harus 'approved' atau 'rejected'."})
		return
	}

	var rec domain.LeaveRequest
	if err := h.db.Where("id = ? AND company_id = ?", uint(leaveID), company.ID).First(&rec).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "Pengajuan izin tidak ditemukan."})
		return
	}
	if rec.Status != domain.LeaveStatusPending {
		c.JSON(http.StatusConflict, gin.H{"message": "Pengajuan izin ini sudah diproses sebelumnya."})
		return
	}

	now := time.Now()
	err = h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&rec).Updates(map[string]any{
			"status":              decision,
			"reviewed_by_user_id": actor.ID,
			"reviewed_at":         now,
			"review_note":         strings.TrimSpace(req.Note),
		}).Error; err != nil {
			return err
		}

		if decision == domain.LeaveStatusApproved {
			attStatus, _ := domain.LeaveTypeToAttendanceStatus(rec.Type)
			startT, _ := time.Parse("2006-01-02", rec.StartDate)
			endT, _ := time.Parse("2006-01-02", rec.EndDate)
			cid := company.ID

			for d := startT; !d.After(endT); d = d.AddDate(0, 0, 1) {
				dateStr := d.Format("2006-01-02")
				var att domain.Attendance
				if err := tx.Where("company_id = ? AND user_id = ? AND date = ?", company.ID, rec.UserID, dateStr).First(&att).Error; err == nil {
					if err := tx.Model(&att).Updates(map[string]any{
						"status":  attStatus,
						"is_late": false,
					}).Error; err != nil {
						return err
					}
				} else {
					newAtt := domain.Attendance{
						CompanyID:   &cid,
						UserID:      rec.UserID,
						Date:        dateStr,
						ClockInTime: "-",
						Status:      attStatus,
						IsLate:      false,
						OfficeName:  company.Name,
					}
					if err := tx.Create(&newAtt).Error; err != nil {
						return err
					}
				}
			}
		}
		return nil
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal memproses persetujuan izin."})
		return
	}

	_ = database.RecordAudit(h.db, actor.ID, &company.ID, "company", "leave.review", "leave_request", strconv.FormatUint(leaveID, 10), c.ClientIP(), map[string]any{
		"decision": decision,
		"type":     rec.Type,
	})

	// Simpan InAppNotification terikat perusahaan & kirim push notification (channel alarm + suara custom).
	var targetUser domain.User
	if err := h.db.First(&targetUser, rec.UserID).Error; err == nil {
		statusLabel := "Disetujui"
		if decision == domain.LeaveStatusRejected {
			statusLabel = "Ditolak"
		}
		cid := company.ID
		notifTitle := fmt.Sprintf("[%s] Pengajuan Izin %s", company.Name, statusLabel)
		notifBody := fmt.Sprintf("Pengajuan %s (%s s/d %s) di %s telah %s.", rec.Type, rec.StartDate, rec.EndDate, company.Name, strings.ToLower(statusLabel))
		_ = h.db.Create(&domain.InAppNotification{
			UserID:    targetUser.ID,
			CompanyID: &cid,
			Type:      domain.NotifTypeLeaveReviewed,
			Title:     "Status Pengajuan Izin: " + statusLabel,
			Body:      notifBody,
		}).Error
		push.SendAsyncWithChannel(
			targetUser.ExpoPushToken,
			push.ChannelAlarm,
			push.SoundAlarm,
			notifTitle,
			notifBody,
			map[string]any{
				"type":      domain.NotifTypeLeaveReviewed,
				"companyId": company.ID,
				"leaveId":   rec.ID,
				"status":    decision,
			},
		)
	}

	h.db.First(&rec, rec.ID)
	c.JSON(http.StatusOK, gin.H{"data": rec})
}
