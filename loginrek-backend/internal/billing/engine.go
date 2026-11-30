package billing

import (
	"context"
	"fmt"
	"math"
	"sort"
	"time"

	"loginrek-backend/internal/domain"

	"gorm.io/gorm"
)

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

// resolvePlanOnDate memilih paket aktif pada tanggal YYYY-MM-DD (hari pergantian ditagih paket baru, PRD 6.5).
func resolvePlanOnDate(histories []domain.CompanyPlanHistory, fallback domain.Plan, dateStr string) domain.Plan {
	chosen := fallback
	for _, h := range histories {
		if h.EffectiveDate <= dateStr && h.Plan != nil {
			chosen = *h.Plan
		}
	}
	return chosen
}

// CalculatePeriodUsage menghitung tagihan prorata harian untuk rentang [periodStart, periodEnd]
// beserta rincian per anggota, 5 karyawan gratis (Owner + 4 paling awal), dan biaya pembulatan (PRD 6.4 & 6.5).
func CalculatePeriodUsage(
	db *gorm.DB,
	company domain.Company,
	periodStart, periodEnd string,
	daysInMonth int,
) (subtotal float64, roundingFee float64, total int64, items []domain.InvoiceLineItem, err error) {
	startT, err := time.Parse("2006-01-02", periodStart)
	if err != nil {
		return 0, 0, 0, nil, err
	}
	endT, err := time.Parse("2006-01-02", periodEnd)
	if err != nil {
		return 0, 0, 0, nil, err
	}
	if daysInMonth <= 0 {
		daysInMonth = 30
	}

	var fallbackPlan domain.Plan
	if company.Plan != nil {
		fallbackPlan = *company.Plan
	} else if err := db.First(&fallbackPlan, company.PlanID).Error; err != nil {
		return 0, 0, 0, nil, err
	}

	var histories []domain.CompanyPlanHistory
	db.Where("company_id = ?", company.ID).Preload("Plan").Order("effective_date asc, id asc").Find(&histories)

	var allMembers []domain.CompanyMember
	db.Where("company_id = ?", company.ID).Preload("User").Order("joined_at asc, id asc").Find(&allMembers)

	type segKey struct {
		userID   uint
		planCode string
		isFree   bool
		isLocked bool
	}
	activeSegs := make(map[segKey]*domain.InvoiceLineItem)
	allSegs := make([]*domain.InvoiceLineItem, 0)

	for d := startT; !d.After(endT); d = d.AddDate(0, 0, 1) {
		dateStr := d.Format("2006-01-02")
		dayEnd := d.Add(24*time.Hour - time.Nanosecond)
		plan := resolvePlanOnDate(histories, fallbackPlan, dateStr)
		dailyRate := float64(plan.PricePerEmployee) / float64(daysInMonth)

		// Filter anggota yang aktif pada hari ini.
		dayMembers := make([]domain.CompanyMember, 0)
		for _, m := range allMembers {
			if m.JoinedAt.After(dayEnd) {
				continue
			}
			if m.LeftAt != nil && m.LeftAt.Before(d) {
				continue
			}
			dayMembers = append(dayMembers, m)
		}

		// Urutkan untuk menentukan 5 karyawan gratis: Owner selalu pertama, diikuti anggota terlama (PRD 6.4).
		sort.SliceStable(dayMembers, func(i, j int) bool {
			iOwner := dayMembers[i].UserID == company.OwnerID || dayMembers[i].Role == domain.CompanyRoleOwner
			jOwner := dayMembers[j].UserID == company.OwnerID || dayMembers[j].Role == domain.CompanyRoleOwner
			if iOwner != jOwner {
				return iOwner
			}
			if !dayMembers[i].JoinedAt.Equal(dayMembers[j].JoinedAt) {
				return dayMembers[i].JoinedAt.Before(dayMembers[j].JoinedAt)
			}
			return dayMembers[i].ID < dayMembers[j].ID
		})

		freeQuota := plan.FreeQuota
		if freeQuota <= 0 {
			freeQuota = 5
		}

		for idx, m := range dayMembers {
			isFree := idx < freeQuota
			isLocked := !isFree && m.IsLocked
			key := segKey{userID: m.UserID, planCode: plan.Code, isFree: isFree, isLocked: isLocked}

			seg, ok := activeSegs[key]
			if !ok {
				name := "-"
				if m.User != nil {
					name = m.User.FullName
				}
				seg = &domain.InvoiceLineItem{
					UserID:         m.UserID,
					MemberName:     name,
					MemberRole:     m.Role,
					PeriodStart:    dateStr,
					PeriodEnd:      dateStr,
					PlanCode:       plan.Code,
					PlanName:       plan.Name,
					DailyRate:      round2(dailyRate),
					IsFreeQuota:    isFree,
					IsLockedPeriod: isLocked,
				}
				activeSegs[key] = seg
				allSegs = append(allSegs, seg)
			}

			seg.PeriodEnd = dateStr
			seg.Days++
			seg.NormalSubtotal += dailyRate
			if !isFree && !isLocked {
				seg.ChargedSubtotal += dailyRate
				subtotal += dailyRate
			}
		}
	}

	items = make([]domain.InvoiceLineItem, 0, len(allSegs))
	for _, s := range allSegs {
		s.NormalSubtotal = round2(s.NormalSubtotal)
		s.ChargedSubtotal = round2(s.ChargedSubtotal)
		items = append(items, *s)
	}

	subtotal = round2(subtotal)
	total = int64(math.Ceil(subtotal))
	roundingFee = round2(float64(total) - subtotal)
	return subtotal, roundingFee, total, items, nil
}

// GenerateMonthlyInvoice menerbitkan Corporate Invoice pascabayar (PRD 6.4).
// Invoice Rp0 otomatis berstatus Lunas tanpa membuat invoice di Xendit.
func GenerateMonthlyInvoice(
	ctx context.Context,
	db *gorm.DB,
	xendit XenditClient,
	company domain.Company,
	year int,
	month time.Month,
	issuedAt time.Time,
) (*domain.Invoice, error) {
	firstDay := time.Date(year, month, 1, 0, 0, 0, 0, time.UTC)
	lastDay := firstDay.AddDate(0, 1, -1)
	daysInMonth := lastDay.Day()

	subtotal, rounding, total, items, err := CalculatePeriodUsage(
		db,
		company,
		firstDay.Format("2006-01-02"),
		lastDay.Format("2006-01-02"),
		daysInMonth,
	)
	if err != nil {
		return nil, err
	}

	var owner domain.User
	_ = db.First(&owner, company.OwnerID).Error

	invNum := fmt.Sprintf("INV-%04d%02d-%d-%d", year, int(month), company.ID, issuedAt.Unix()%10000)
	cid := company.ID
	npwp := ""
	if company.NPWP != nil {
		npwp = *company.NPWP
	}

	inv := domain.Invoice{
		InvoiceNumber:   invNum,
		Type:            domain.InvoiceTypeCorporate,
		CompanyID:       &cid,
		CompanyName:     company.Name,
		CompanyAddress:  company.Address,
		CompanyNPWP:     npwp,
		OwnerUserID:     company.OwnerID,
		OwnerName:       owner.FullName,
		PeriodStart:     firstDay.Format("2006-01-02"),
		PeriodEnd:       lastDay.Format("2006-01-02"),
		SubtotalDecimal: subtotal,
		RoundingFee:     rounding,
		TotalAmount:     total,
		DueDate:         issuedAt.AddDate(0, 1, 0), // jatuh tempo 1 bulan setelah terbit
		Items:           items,
	}

	if total == 0 {
		now := issuedAt
		inv.Status = domain.InvoiceStatusPaid
		inv.PaidAt = &now
	} else {
		inv.Status = domain.InvoiceStatusUnpaid
		if xendit != nil {
			xid, url, errX := xendit.CreateQRISInvoice(ctx, invNum, total, owner.Email, fmt.Sprintf("Tagihan SapaKerja %s (%04d-%02d)", company.Name, year, int(month)))
			if errX == nil {
				inv.XenditInvoiceID = &xid
				inv.XenditCheckoutURL = &url
			}
		}
	}

	if err := db.Create(&inv).Error; err != nil {
		return nil, err
	}
	return &inv, nil
}

// EnforceOverdueInvoices menandai invoice lewat jatuh tempo sebagai 'overdue' dan mengunci
// keanggotaan di luar 5 karyawan pertama (Owner + 4 anggota terlama, PRD 6.4).
func EnforceOverdueInvoices(db *gorm.DB, now time.Time) (lockedCount int, err error) {
	var overdue []domain.Invoice
	if err := db.Where("type = ? AND status IN ? AND due_date < ? AND total_amount > 0",
		domain.InvoiceTypeCorporate,
		[]string{domain.InvoiceStatusUnpaid, domain.InvoiceStatusOverdue},
		now,
	).Find(&overdue).Error; err != nil {
		return 0, err
	}

	for _, inv := range overdue {
		if inv.Status != domain.InvoiceStatusOverdue {
			_ = db.Model(&inv).Update("status", domain.InvoiceStatusOverdue).Error
		}
		if inv.CompanyID == nil {
			continue
		}
		var company domain.Company
		if err := db.Preload("Plan").First(&company, *inv.CompanyID).Error; err != nil {
			continue
		}
		freeQuota := 5
		if company.Plan != nil && company.Plan.FreeQuota > 0 {
			freeQuota = company.Plan.FreeQuota
		}

		var members []domain.CompanyMember
		db.Where("company_id = ? AND left_at IS NULL", company.ID).Order("joined_at asc, id asc").Find(&members)
		sort.SliceStable(members, func(i, j int) bool {
			iOwner := members[i].UserID == company.OwnerID || members[i].Role == domain.CompanyRoleOwner
			jOwner := members[j].UserID == company.OwnerID || members[j].Role == domain.CompanyRoleOwner
			if iOwner != jOwner {
				return iOwner
			}
			return members[i].JoinedAt.Before(members[j].JoinedAt)
		})

		for idx, m := range members {
			shouldLock := idx >= freeQuota
			if m.IsLocked != shouldLock {
				if err := db.Model(&m).Update("is_locked", shouldLock).Error; err == nil && shouldLock {
					lockedCount++
				}
			}
		}
	}
	return lockedCount, nil
}

// MarkInvoicePaid menandai invoice lunas dan otomatis membuka kunci keanggotaan perusahaan bila semua tagihan lunas (PRD 6.4).
func MarkInvoicePaid(db *gorm.DB, inv *domain.Invoice, paidAt time.Time) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(inv).Updates(map[string]any{
			"status":  domain.InvoiceStatusPaid,
			"paid_at": paidAt,
		}).Error; err != nil {
			return err
		}
		if inv.Type == domain.InvoiceTypeCorporate && inv.CompanyID != nil {
			var remainingOverdue int64
			tx.Model(&domain.Invoice{}).
				Where("company_id = ? AND type = ? AND status = ? AND id <> ?", *inv.CompanyID, domain.InvoiceTypeCorporate, domain.InvoiceStatusOverdue, inv.ID).
				Count(&remainingOverdue)
			if remainingOverdue == 0 {
				if err := tx.Model(&domain.CompanyMember{}).
					Where("company_id = ? AND is_locked = ?", *inv.CompanyID, true).
					Update("is_locked", false).Error; err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// ConvertCompanyToPersonalInvoice mengalihkan tagihan belum lunas + pemakaian bulan berjalan
// menjadi Personal Invoice atas akun Owner saat perusahaan dihapus (langsung jatuh tempo, PRD 6.6).
func ConvertCompanyToPersonalInvoice(ctx context.Context, db *gorm.DB, xendit XenditClient, company domain.Company, deletedAt time.Time) (*domain.Invoice, error) {
	// 1. Cari semua Corporate Invoice belum lunas & expire invoice Xendit lama.
	var unpaid []domain.Invoice
	db.Where("company_id = ? AND type = ? AND status IN ?", company.ID, domain.InvoiceTypeCorporate, []string{domain.InvoiceStatusUnpaid, domain.InvoiceStatusOverdue}).
		Find(&unpaid)

	var carriedAmount float64
	for _, old := range unpaid {
		if old.XenditInvoiceID != nil && xendit != nil {
			_ = xendit.ExpireInvoice(ctx, *old.XenditInvoiceID)
		}
		carriedAmount += float64(old.TotalAmount)
		_ = db.Model(&old).Update("status", domain.InvoiceStatusVoid).Error
	}

	// 2. Hitung pemakaian bulan berjalan sampai hari penghapusan.
	firstOfMonth := time.Date(deletedAt.Year(), deletedAt.Month(), 1, 0, 0, 0, 0, time.UTC)
	lastOfMonth := firstOfMonth.AddDate(0, 1, -1)
	curSub, _, _, items, err := CalculatePeriodUsage(
		db,
		company,
		firstOfMonth.Format("2006-01-02"),
		deletedAt.Format("2006-01-02"),
		lastOfMonth.Day(),
	)
	if err != nil {
		return nil, err
	}

	combinedSub := round2(carriedAmount + curSub)
	total := int64(math.Ceil(combinedSub))
	if total == 0 {
		return nil, nil
	}
	rounding := round2(float64(total) - combinedSub)

	var owner domain.User
	_ = db.First(&owner, company.OwnerID).Error

	invNum := fmt.Sprintf("PINV-%s-%d-%d", deletedAt.Format("20060102"), company.ID, deletedAt.Unix()%10000)
	cid := company.ID
	pInv := domain.Invoice{
		InvoiceNumber:   invNum,
		Type:            domain.InvoiceTypePersonal,
		CompanyID:       &cid,
		CompanyName:     company.Name,
		CompanyAddress:  company.Address,
		OwnerUserID:     company.OwnerID,
		OwnerName:       owner.FullName,
		PeriodStart:     firstOfMonth.Format("2006-01-02"),
		PeriodEnd:       deletedAt.Format("2006-01-02"),
		SubtotalDecimal: combinedSub,
		RoundingFee:     rounding,
		TotalAmount:     total,
		Status:          domain.InvoiceStatusOverdue, // PRD 6.6: langsung jatuh tempo saat penghapusan
		DueDate:         deletedAt,
		Items:           items,
	}
	if xendit != nil {
		xid, url, errX := xendit.CreateQRISInvoice(ctx, invNum, total, owner.Email, fmt.Sprintf("Personal Invoice SapaKerja (%s)", company.Name))
		if errX == nil {
			pInv.XenditInvoiceID = &xid
			pInv.XenditCheckoutURL = &url
		}
	}
	if err := db.Create(&pInv).Error; err != nil {
		return nil, err
	}
	return &pInv, nil
}
