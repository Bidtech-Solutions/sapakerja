package handler

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/push"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

type AnnouncementHandler struct {
	db *gorm.DB
}

func NewAnnouncementHandler(db *gorm.DB) *AnnouncementHandler {
	return &AnnouncementHandler{db: db}
}

func (h *AnnouncementHandler) List(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	var list []domain.Announcement
	h.db.Where("company_id = ?", company.ID).Order("id desc").Limit(20).Find(&list)
	c.JSON(http.StatusOK, gin.H{"data": list})
}

func (h *AnnouncementHandler) Create(c *gin.Context) {
	actor := c.MustGet("currentUser").(domain.User)
	company := c.MustGet("currentCompany").(domain.Company)

	var req struct {
		Title string `json:"title" binding:"required"`
		Body  string `json:"body" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Judul dan isi pengumuman wajib diisi."})
		return
	}
	title := strings.TrimSpace(req.Title)
	body := strings.TrimSpace(req.Body)
	if title == "" || body == "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Judul dan isi pengumuman wajib diisi."})
		return
	}

	rec := domain.Announcement{
		CompanyID:       company.ID,
		Title:           title,
		Body:            body,
		CreatedByUserID: actor.ID,
		CreatedByName:   actor.FullName,
	}
	if err := h.db.Create(&rec).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "Gagal menyimpan pengumuman."})
		return
	}

	// Simpan notifikasi in-app & kirim Expo Push (channel info + suara custom) ke seluruh anggota aktif perusahaan.
	var members []domain.CompanyMember
	h.db.Preload("User").Where("company_id = ? AND left_at IS NULL", company.ID).Find(&members)
	cid := company.ID
	pushTitle := fmt.Sprintf("[%s] %s", company.Name, title)
	for _, m := range members {
		if m.UserID == actor.ID {
			continue
		}
		_ = h.db.Create(&domain.InAppNotification{
			UserID:    m.UserID,
			CompanyID: &cid,
			Type:      domain.NotifTypeAnnouncement,
			Title:     title,
			Body:      body,
		}).Error
		if m.User != nil {
			push.SendAsyncWithChannel(
				m.User.ExpoPushToken,
				push.ChannelInfo,
				push.SoundInfo,
				pushTitle,
				body,
				map[string]any{
					"type":           domain.NotifTypeAnnouncement,
					"companyId":      company.ID,
					"announcementId": rec.ID,
				},
			)
		}
	}

	c.JSON(http.StatusCreated, gin.H{"data": rec})
}

func (h *AnnouncementHandler) Delete(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)
	id, err := strconv.ParseUint(c.Param("announcementId"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "ID pengumuman tidak valid."})
		return
	}
	h.db.Where("id = ? AND company_id = ?", uint(id), company.ID).Delete(&domain.Announcement{})
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"message": "Pengumuman dihapus."}})
}

// ImportMembers mengimpor daftar karyawan massal dari file .csv atau .xlsx (Owner/Admin).
// Kolom yang didukung: fullName (atau nama), username/email, password (opsional, default 'sapakerja123'), department, role/jabatan.
func (h *AnnouncementHandler) ImportMembers(c *gin.Context) {
	company := c.MustGet("currentCompany").(domain.Company)

	// Tolak bila perusahaan sedang memiliki keanggotaan terkunci (tagihan jatuh tempo, PRD 6.4).
	var lockedCount int64
	h.db.Model(&domain.CompanyMember{}).Where("company_id = ? AND is_locked = ?", company.ID, true).Count(&lockedCount)
	if lockedCount > 0 {
		c.JSON(http.StatusForbidden, gin.H{"message": "Tidak dapat menambah karyawan baru selama ada tagihan jatuh tempo."})
		return
	}

	fileHeader, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "File CSV atau Excel (.xlsx) wajib diunggah pada field 'file'."})
		return
	}
	f, err := fileHeader.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Gagal membaca file unggahan."})
		return
	}
	defer func() { _ = f.Close() }()

	raw, err := io.ReadAll(io.LimitReader(f, 5<<20))
	if err != nil || len(raw) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "File kosong atau terlalu besar (maks 5 MB)."})
		return
	}

	var rows [][]string
	lowerName := strings.ToLower(fileHeader.Filename)
	if strings.HasSuffix(lowerName, ".xlsx") {
		rows, err = parseSimpleXLSXRows(raw)
	} else {
		r := csv.NewReader(bytes.NewReader(raw))
		r.FieldsPerRecord = -1
		rows, err = r.ReadAll()
	}
	if err != nil || len(rows) < 2 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Format file tidak valid atau tidak ada baris data. Pastikan baris pertama adalah header (nama, username/email, password, divisi, jabatan)."})
		return
	}

	// Petakan header kolom secara fleksibel (Indonesia / Inggris).
	idxName, idxEmail, idxPass, idxDept, idxJob := -1, -1, -1, -1, -1
	for i, col := range rows[0] {
		k := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(col, "\ufeff")))
		switch {
		case strings.Contains(k, "nama") || strings.Contains(k, "name"):
			idxName = i
		case strings.Contains(k, "email") || strings.Contains(k, "user"):
			idxEmail = i
		case strings.Contains(k, "pass") || strings.Contains(k, "sandi"):
			idxPass = i
		case strings.Contains(k, "dep") || strings.Contains(k, "divisi"):
			idxDept = i
		case strings.Contains(k, "jabatan") || strings.Contains(k, "role") || strings.Contains(k, "posisi"):
			idxJob = i
		}
	}
	if idxName < 0 {
		idxName = 0
	}
	if idxEmail < 0 && len(rows[0]) > 1 {
		idxEmail = 1
	}

	cellAt := func(row []string, idx int) string {
		if idx < 0 || idx >= len(row) {
			return ""
		}
		return strings.TrimSpace(row[idx])
	}

	createdCount := 0
	skipped := make([]string, 0)
	now := time.Now()
	companyID := company.ID

	for lineNo, row := range rows[1:] {
		fullName := cellAt(row, idxName)
		ident := strings.ToLower(cellAt(row, idxEmail))
		if fullName == "" || ident == "" {
			skipped = append(skipped, fmt.Sprintf("Baris %d: nama atau email/username kosong", lineNo+2))
			continue
		}

		email := ident
		isAlias := false
		if !strings.Contains(ident, "@") {
			cleanUser := strings.Map(func(r rune) rune {
				if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '.' || r == '_' || r == '-' {
					return r
				}
				return -1
			}, ident)
			if cleanUser == "" {
				skipped = append(skipped, fmt.Sprintf("Baris %d: username tidak valid", lineNo+2))
				continue
			}
			email = fmt.Sprintf("%s@%s.sapakerja.com", cleanUser, company.Slug)
			isAlias = true
		}

		pass := cellAt(row, idxPass)
		if len(pass) < 6 {
			pass = "sapakerja123"
		}
		dept := cellAt(row, idxDept)
		job := cellAt(row, idxJob)

		var user domain.User
		err := h.db.Where("LOWER(email) = ?", email).First(&user).Error
		if err != nil {
			hash, errHash := bcrypt.GenerateFromPassword([]byte(pass), bcrypt.DefaultCost)
			if errHash != nil {
				skipped = append(skipped, fmt.Sprintf("Baris %d: gagal membuat kata sandi", lineNo+2))
				continue
			}
			var deptPtr, jobPtr *string
			if dept != "" {
				deptPtr = &dept
			}
			if job != "" {
				jobPtr = &job
			}
			user = domain.User{
				FullName:           fullName,
				Email:              email,
				Password:           string(hash),
				Department:         deptPtr,
				Role:               jobPtr,
				EmployeeType:       "Karyawan",
				EmailVerifiedAt:    &now,
				MustChangePassword: true,
			}
			if isAlias {
				user.ManagedByCompanyID = &companyID
			}
			if err := h.db.Create(&user).Error; err != nil {
				skipped = append(skipped, fmt.Sprintf("Baris %d (%s): gagal membuat akun", lineNo+2, email))
				continue
			}
		}

		var existingMember domain.CompanyMember
		if err := h.db.Where("company_id = ? AND user_id = ?", company.ID, user.ID).First(&existingMember).Error; err == nil {
			skipped = append(skipped, fmt.Sprintf("Baris %d (%s): sudah menjadi anggota", lineNo+2, email))
			continue
		}

		var deptPtr, jobPtr *string
		if dept != "" {
			d := dept
			deptPtr = &d
		}
		if job != "" {
			j := job
			jobPtr = &j
		}
		member := domain.CompanyMember{
			CompanyID:    company.ID,
			UserID:       user.ID,
			Role:         domain.CompanyRoleEmployee,
			JobTitle:     jobPtr,
			Department:   deptPtr,
			EmployeeType: "Karyawan",
			JoinedAt:     now,
		}
		if err := h.db.Create(&member).Error; err != nil {
			skipped = append(skipped, fmt.Sprintf("Baris %d (%s): gagal menambahkan ke perusahaan", lineNo+2, email))
			continue
		}
		createdCount++
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"imported": createdCount,
			"skipped":  len(skipped),
			"details":  skipped,
		},
	})
}

// parseSimpleXLSXRows membaca sheet pertama dari file .xlsx (OOXML) menggunakan stdlib Go.
func parseSimpleXLSXRows(raw []byte) ([][]string, error) {
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return nil, err
	}
	var shared []string
	var sheetBytes []byte
	for _, f := range zr.File {
		switch f.Name {
		case "xl/sharedStrings.xml":
			rc, err := f.Open()
			if err == nil {
				b, _ := io.ReadAll(rc)
				_ = rc.Close()
				var sst struct {
					SI []struct {
						T string `xml:"t"`
						R []struct {
							T string `xml:"t"`
						} `xml:"r"`
					} `xml:"si"`
				}
				if xml.Unmarshal(b, &sst) == nil {
					for _, si := range sst.SI {
						if si.T != "" {
							shared = append(shared, si.T)
						} else {
							var sb strings.Builder
							for _, r := range si.R {
								sb.WriteString(r.T)
							}
							shared = append(shared, sb.String())
						}
					}
				}
			}
		case "xl/worksheets/sheet1.xml":
			rc, err := f.Open()
			if err == nil {
				sheetBytes, _ = io.ReadAll(rc)
				_ = rc.Close()
			}
		}
	}
	if len(sheetBytes) == 0 {
		return nil, fmt.Errorf("sheet1 tidak ditemukan")
	}
	var ws struct {
		Rows []struct {
			Cells []struct {
				Type string `xml:"t,attr"`
				V    string `xml:"v"`
				IS   struct {
					T string `xml:"t"`
				} `xml:"is"`
			} `xml:"c"`
		} `xml:"sheetData>row"`
	}
	if err := xml.Unmarshal(sheetBytes, &ws); err != nil {
		return nil, err
	}
	out := make([][]string, 0, len(ws.Rows))
	for _, r := range ws.Rows {
		row := make([]string, 0, len(r.Cells))
		for _, c := range r.Cells {
			val := c.V
			if c.Type == "s" {
				if idx, err := strconv.Atoi(c.V); err == nil && idx >= 0 && idx < len(shared) {
					val = shared[idx]
				}
			} else if c.Type == "inlineStr" {
				val = c.IS.T
			}
			row = append(row, val)
		}
		out = append(out, row)
	}
	return out, nil
}
