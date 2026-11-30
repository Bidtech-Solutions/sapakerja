package router_test

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"loginrek-backend/internal/billing"
	"loginrek-backend/internal/domain"
	"loginrek-backend/internal/handler"
	"loginrek-backend/internal/router"
	"loginrek-backend/internal/storage"

	"github.com/gin-gonic/gin"
)

func TestBilling_ProrataMidMonthPlanChangeLockWebhookAndPersonalInvoice(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cfg := testConfig(t)
	cfg.XenditCallbackToken = "xendit-secret-cb-token"
	db := openDB(t, cfg)
	xClient := billing.NewXenditClient(cfg)
	e := &env{
		cfg:    cfg,
		db:     db,
		engine: router.NewWithDeps(cfg, db, storage.NewStorageService(cfg), router.Deps{Xendit: xClient}),
	}

	var umkm, startup domain.Plan
	db.Where("code = ?", domain.PlanCodeUMKM).First(&umkm)
	db.Where("code = ?", domain.PlanCodeStartUp).First(&startup)

	owner := createTestUser(t, e, "bill-owner@test.com", "pass-1234", domain.PlatformRoleNone)
	ownerTok := e.login(t, owner.Email, "pass-1234")

	// 1. Perusahaan 13 anggota (5 gratis + 8 berbayar) di November 2026 (30 hari):
	//    Hari 1-10 StartUp (Rp5.000), hari 11-30 UMKM (Rp2.000) -> contoh persis PRD 6.5 = Rp24.000!
	comp := domain.Company{
		Name:    "PT Prorata Nusantara",
		Slug:    "pt-prorata",
		Address: "Batam Centre",
		PlanID:  umkm.ID,
		OwnerID: owner.ID,
	}
	db.Create(&comp)

	db.Create(&domain.CompanyPlanHistory{CompanyID: comp.ID, PlanID: startup.ID, EffectiveDate: "2026-11-01", ChangedByUserID: owner.ID})
	db.Create(&domain.CompanyPlanHistory{CompanyID: comp.ID, PlanID: umkm.ID, EffectiveDate: "2026-11-11", ChangedByUserID: owner.ID})

	joinBase := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	db.Create(&domain.CompanyMember{CompanyID: comp.ID, UserID: owner.ID, Role: domain.CompanyRoleOwner, JoinedAt: joinBase})
	for i := 1; i <= 12; i++ {
		u := createTestUser(t, e, fmt.Sprintf("bill-emp-%d@test.com", i), "pass-1234", domain.PlatformRoleNone)
		db.Create(&domain.CompanyMember{
			CompanyID: comp.ID,
			UserID:    u.ID,
			Role:      domain.CompanyRoleEmployee,
			JoinedAt:  joinBase.Add(time.Duration(i) * time.Hour),
		})
	}

	issuedAt := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	inv, err := billing.GenerateMonthlyInvoice(context.Background(), db, xClient, comp, 2026, time.November, issuedAt)
	if err != nil {
		t.Fatalf("GenerateMonthlyInvoice: %v", err)
	}
	if inv.TotalAmount != 24000 || inv.Status != domain.InvoiceStatusUnpaid {
		t.Fatalf("total prorata contoh PRD 6.5 harus Rp24.000 (unpaid), dapat total=%d status=%s sub=%.2f", inv.TotalAmount, inv.Status, inv.SubtotalDecimal)
	}

	// 2. Uji PDF resmi atas nama PT Solusi Bisnis Jalanin Aja Dulu.
	reqPDF := httptest.NewRequest(http.MethodGet, "/api/v1/invoices/"+itoa(inv.ID)+"/pdf", nil)
	reqPDF.Header.Set("Authorization", "Bearer "+ownerTok)
	wPDF := httptest.NewRecorder()
	e.engine.ServeHTTP(wPDF, reqPDF)
	if wPDF.Code != http.StatusOK || !bytes.Contains(wPDF.Body.Bytes(), []byte(domain.BillingIssuerName)) || !bytes.Contains(wPDF.Body.Bytes(), []byte(domain.BillingIssuerNIB)) {
		t.Fatalf("PDF invoice resmi gagal: code=%d", wPDF.Code)
	}

	// 3. Lewat jatuh tempo (2 Jan 2027) -> 8 anggota di luar 5 pertama terkunci otomatis (PRD 6.4).
	lockedCount, err := billing.EnforceOverdueInvoices(db, time.Date(2027, 1, 2, 0, 0, 0, 0, time.UTC))
	if err != nil || lockedCount != 8 {
		t.Fatalf("harus mengunci 8 anggota di luar 5 pertama, dapat locked=%d err=%v", lockedCount, err)
	}

	// 4. Webhook Xendit dengan token salah -> 401; token benar (PAID) -> 200 & otomatis buka kunci semua anggota!
	reqBad := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/xendit", bytes.NewBufferString(`{"external_id":"`+inv.InvoiceNumber+`","status":"PAID"}`))
	reqBad.Header.Set("Content-Type", "application/json")
	reqBad.Header.Set("x-callback-token", "salah")
	wBad := httptest.NewRecorder()
	e.engine.ServeHTTP(wBad, reqBad)
	if wBad.Code != http.StatusUnauthorized {
		t.Fatalf("webhook token salah harus 401, dapat %d", wBad.Code)
	}

	reqOK := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/xendit", bytes.NewBufferString(`{"external_id":"`+inv.InvoiceNumber+`","status":"PAID"}`))
	reqOK.Header.Set("Content-Type", "application/json")
	reqOK.Header.Set("x-callback-token", "xendit-secret-cb-token")
	wOK := httptest.NewRecorder()
	e.engine.ServeHTTP(wOK, reqOK)
	if wOK.Code != http.StatusOK {
		t.Fatalf("webhook valid harus 200, dapat %d (%s)", wOK.Code, wOK.Body.String())
	}

	var stillLocked int64
	db.Model(&domain.CompanyMember{}).Where("company_id = ? AND is_locked = ?", comp.ID, true).Count(&stillLocked)
	if stillLocked != 0 {
		t.Fatalf("semua keanggotaan harus otomatis terbuka setelah lunas, tersisa locked=%d", stillLocked)
	}

	// 5. Ganti paket UMKM -> StartUp dengan konfirmasi ketat PRD 3.2.
	confirmUp := handler.PlanChangeConfirmationText("StartUp", true)
	if code, out := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+"/plan", ownerTok, map[string]any{
		"planCode":     "startup",
		"confirmation": confirmUp,
	}); code != 200 {
		t.Fatalf("ganti paket valid harus 200, dapat %d (%v)", code, out)
	}

	// 6. Hapus perusahaan saat ada Corporate Invoice belum lunas -> terbit Personal Invoice & blokir buat perusahaan baru (PRD 6.6).
	cid := comp.ID
	db.Create(&domain.Invoice{
		InvoiceNumber: "INV-UNPAID-TEST",
		Type:          domain.InvoiceTypeCorporate,
		CompanyID:     &cid,
		CompanyName:   comp.Name,
		OwnerUserID:   owner.ID,
		PeriodStart:   "2026-12-01",
		PeriodEnd:     "2026-12-31",
		TotalAmount:   10000,
		Status:        domain.InvoiceStatusUnpaid,
		DueDate:       time.Now().Add(24 * time.Hour),
	})

	code, delOut := e.do(t, http.MethodDelete, "/api/v1/companies/"+itoa(comp.ID), ownerTok, map[string]any{
		"confirmation": handler.DeleteCompanyConfirmationText,
	})
	if code != 200 || delOut["data"].(map[string]any)["personalInvoice"] == nil {
		t.Fatalf("hapus perusahaan dengan tunggakan harus menerbitkan Personal Invoice, dapat %d (%v)", code, delOut)
	}

	// Akun dengan Personal Invoice belum lunas TIDAK bisa membuat perusahaan baru (403 UNPAID_PERSONAL_INVOICE).
	if code, out := e.do(t, http.MethodPost, "/api/v1/companies", ownerTok, map[string]any{
		"name": "Perusahaan Kabur", "slug": "perusahaan-kabur",
	}); code != 403 || out["code"] != "UNPAID_PERSONAL_INVOICE" {
		t.Fatalf("buat perusahaan saat ada Personal Invoice belum lunas harus 403 UNPAID_PERSONAL_INVOICE, dapat %d (%v)", code, out)
	}

	// 7. Perusahaan <= 5 karyawan mendapat invoice Rp0 yang otomatis Lunas tanpa Xendit (PRD 6.4).
	smallOwner := createTestUser(t, e, "small-owner@test.com", "pass-1234", domain.PlatformRoleNone)
	smallComp := domain.Company{Name: "Warung Kecil", Slug: "warung-kecil", PlanID: umkm.ID, OwnerID: smallOwner.ID}
	db.Create(&smallComp)
	db.Create(&domain.CompanyMember{CompanyID: smallComp.ID, UserID: smallOwner.ID, Role: domain.CompanyRoleOwner, JoinedAt: joinBase})

	zeroInv, err := billing.GenerateMonthlyInvoice(context.Background(), db, xClient, smallComp, 2026, time.November, issuedAt)
	if err != nil || zeroInv.TotalAmount != 0 || zeroInv.Status != domain.InvoiceStatusPaid || zeroInv.XenditInvoiceID != nil {
		t.Fatalf("invoice <= 5 karyawan harus Rp0, status paid, tanpa Xendit: %+v err=%v", zeroInv, err)
	}
}

type stubXenditClient struct {
	status   string
	qrStatus string
	qrPaid   bool
}

func (s *stubXenditClient) CreateQRISInvoice(ctx context.Context, externalID string, amount int64, payerEmail, description string) (string, string, error) {
	return s.CreateQRISInvoiceWithRedirect(ctx, externalID, amount, payerEmail, description, "", "")
}

func (s *stubXenditClient) CreateQRISInvoiceWithRedirect(ctx context.Context, externalID string, amount int64, payerEmail, description, successURL, failureURL string) (string, string, error) {
	id := "xnd_stub_" + externalID
	return id, "https://checkout-staging.xendit.co/v2/" + id, nil
}

func (s *stubXenditClient) GetInvoiceStatus(ctx context.Context, xenditID string) (string, string, error) {
	st := s.status
	if st == "" {
		st = "PENDING"
	}
	return st, "https://checkout-staging.xendit.co/v2/" + xenditID, nil
}

func (s *stubXenditClient) ExpireInvoice(ctx context.Context, xenditID string) error {
	return nil
}

func (s *stubXenditClient) CreateDynamicQRIS(ctx context.Context, referenceID string, amount int64, expiresAt time.Time) (billing.QRCodeResult, error) {
	return billing.QRCodeResult{
		ID:          "qr_stub_" + referenceID,
		ReferenceID: referenceID,
		QRString:    billing.BuildMockQRISString(referenceID, "SAPAKERJA", amount),
		Status:      "ACTIVE",
		ExpiresAt:   expiresAt,
	}, nil
}

func (s *stubXenditClient) GetQRCodeStatus(ctx context.Context, qrID string) (string, bool, error) {
	if s.qrPaid {
		return "COMPLETED", true, nil
	}
	st := s.qrStatus
	if st == "" {
		st = "ACTIVE"
	}
	return st, false, nil
}

func (s *stubXenditClient) SimulateQRCodePayment(ctx context.Context, qrID string, amount int64) error {
	s.qrPaid = true
	s.qrStatus = "COMPLETED"
	return nil
}

func TestBilling_CheckoutSyncStatusAndDevSimulationGuard(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cfg := testConfig(t)
	cfg.AppEnv = "development"
	cfg.XenditSecretKey = "xnd_development_testkey"
	db := openDB(t, cfg)
	stubX := &stubXenditClient{status: "PENDING"}
	e := &env{
		cfg:    cfg,
		db:     db,
		engine: router.NewWithDeps(cfg, db, storage.NewStorageService(cfg), router.Deps{Xendit: stubX}),
	}

	var umkm domain.Plan
	db.Where("code = ?", domain.PlanCodeUMKM).First(&umkm)

	owner := createTestUser(t, e, "sim-owner@test.com", "pass-1234", domain.PlatformRoleNone)
	ownerTok := e.login(t, owner.Email, "pass-1234")

	comp := domain.Company{Name: "PT Uji QRIS", Slug: "pt-uji-qris", Address: "Batam", PlanID: umkm.ID, OwnerID: owner.ID}
	db.Create(&comp)
	joinBase := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	db.Create(&domain.CompanyMember{CompanyID: comp.ID, UserID: owner.ID, Role: domain.CompanyRoleOwner, JoinedAt: joinBase})
	for i := 1; i <= 6; i++ {
		u := createTestUser(t, e, fmt.Sprintf("sim-emp-%d@test.com", i), "pass-1234", domain.PlatformRoleNone)
		db.Create(&domain.CompanyMember{CompanyID: comp.ID, UserID: u.ID, Role: domain.CompanyRoleEmployee, JoinedAt: joinBase.Add(time.Duration(i) * time.Hour)})
	}

	// 1. Terbitkan tagihan uji QRIS Rp10.000 di dev.
	code, genOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+"/billing/dev/generate", ownerTok, map[string]any{
		"mode":   "sample",
		"amount": 10000,
	})
	if code != 201 {
		t.Fatalf("dev/generate harus 201, dapat %d (%v)", code, genOut)
	}
	invData := genOut["data"].(map[string]any)["invoice"].(map[string]any)
	invID := uint(invData["id"].(float64))

	// 2. Banner menampilkan tagihan + flag devSimulationEnabled=true & xenditMode=xendit.
	code, banOut := e.do(t, http.MethodGet, "/api/v1/companies/"+itoa(comp.ID)+"/billing/banner", ownerTok, nil)
	if code != 200 {
		t.Fatalf("banner harus 200, dapat %d", code)
	}
	banData := banOut["data"].(map[string]any)
	if banData["showBanner"] != true || banData["devSimulationEnabled"] != true || banData["xenditMode"] != "xendit" || banData["xenditSandbox"] != true {
		t.Fatalf("banner dev tidak sesuai: %v", banData)
	}

	// 3. Simulasikan jatuh tempo -> 2 anggota di luar 5 pertama terkunci.
	code, ovOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+"/billing/dev/enforce-overdue", ownerTok, nil)
	if code != 200 || int(ovOut["data"].(map[string]any)["lockedCount"].(float64)) != 2 {
		t.Fatalf("enforce-overdue harus mengunci 2 anggota, dapat %d (%v)", code, ovOut)
	}

	// 4. Refresh link checkout QRIS.
	code, chkOut := e.do(t, http.MethodPost, "/api/v1/invoices/"+itoa(invID)+"/checkout", ownerTok, map[string]any{"refresh": true})
	if code != 200 || chkOut["data"].(map[string]any)["xenditCheckoutUrl"] == "" {
		t.Fatalf("checkout refresh harus 200 dengan checkout URL, dapat %d (%v)", code, chkOut)
	}

	// 5. Sync status saat Xendit sudah PAID -> lunas & otomatis membuka 2 anggota terkunci!
	stubX.status = "PAID"
	code, syncOut := e.do(t, http.MethodPost, "/api/v1/invoices/"+itoa(invID)+"/sync-status", ownerTok, nil)
	if code != 200 || syncOut["data"].(map[string]any)["synced"] != true {
		t.Fatalf("sync-status saat PAID harus 200 synced=true, dapat %d (%v)", code, syncOut)
	}
	var stillLocked int64
	db.Model(&domain.CompanyMember{}).Where("company_id = ? AND is_locked = ?", comp.ID, true).Count(&stillLocked)
	if stillLocked != 0 {
		t.Fatalf("sync-status PAID harus membuka kunci anggota, tersisa locked=%d", stillLocked)
	}

	// 6. Simulasikan generate + simulate-paid di dev.
	code, gen2 := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+"/billing/dev/generate", ownerTok, map[string]any{"mode": "sample", "amount": 15000})
	if code != 201 {
		t.Fatalf("dev/generate kedua harus 201, dapat %d", code)
	}
	inv2ID := uint(gen2["data"].(map[string]any)["invoice"].(map[string]any)["id"].(float64))
	code, simOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+"/billing/dev/simulate-paid", ownerTok, map[string]any{"invoiceId": inv2ID})
	if code != 200 {
		t.Fatalf("simulate-paid harus 200, dapat %d (%v)", code, simOut)
	}
	simData := simOut["data"].(map[string]any)
	if simData["xenditSandbox"] != true || simData["xenditSimulated"] != true {
		t.Fatalf("simulate-paid pada sandbox harus otomatis membuat QRIS & memanggil SimulateQRCodePayment: %v", simData)
	}

	// 7. Di production, seluruh endpoint /billing/dev/* WAJIB ditolak 403 dan banner devSimulationEnabled=false.
	cfgProd := *cfg
	cfgProd.AppEnv = "production"
	eProd := &env{
		cfg:    &cfgProd,
		db:     db,
		engine: router.NewWithDeps(&cfgProd, db, storage.NewStorageService(&cfgProd), router.Deps{Xendit: stubX}),
	}
	for _, ep := range []string{"/billing/dev/generate", "/billing/dev/enforce-overdue", "/billing/dev/simulate-paid"} {
		if code, _ := eProd.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+ep, ownerTok, nil); code != 403 {
			t.Fatalf("endpoint %s di production wajib 403, dapat %d", ep, code)
		}
	}
	if code, prodBan := eProd.do(t, http.MethodGet, "/api/v1/companies/"+itoa(comp.ID)+"/billing/banner", ownerTok, nil); code != 200 || prodBan["data"].(map[string]any)["devSimulationEnabled"] != false {
		t.Fatalf("banner production harus devSimulationEnabled=false, dapat %d (%v)", code, prodBan)
	}
}

func TestBilling_CustomQRISGeneratePNGPollingAndQRWebhook(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cfg := testConfig(t)
	cfg.AppEnv = "development"
	cfg.XenditSecretKey = "xnd_development_qr_test"
	cfg.XenditCallbackToken = "qr-cb-token"
	db := openDB(t, cfg)
	stubX := &stubXenditClient{qrStatus: "ACTIVE", qrPaid: false}
	e := &env{
		cfg:    cfg,
		db:     db,
		engine: router.NewWithDeps(cfg, db, storage.NewStorageService(cfg), router.Deps{Xendit: stubX}),
	}

	var umkm domain.Plan
	db.Where("code = ?", domain.PlanCodeUMKM).First(&umkm)

	owner := createTestUser(t, e, "qr-owner@test.com", "pass-1234", domain.PlatformRoleNone)
	ownerTok := e.login(t, owner.Email, "pass-1234")

	comp := domain.Company{Name: "PT QRIS Kustom", Slug: "pt-qris-kustom", Address: "Batam", PlanID: umkm.ID, OwnerID: owner.ID}
	db.Create(&comp)
	joinBase := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	db.Create(&domain.CompanyMember{CompanyID: comp.ID, UserID: owner.ID, Role: domain.CompanyRoleOwner, JoinedAt: joinBase})
	for i := 1; i <= 6; i++ {
		u := createTestUser(t, e, fmt.Sprintf("qr-emp-%d@test.com", i), "pass-1234", domain.PlatformRoleNone)
		db.Create(&domain.CompanyMember{CompanyID: comp.ID, UserID: u.ID, Role: domain.CompanyRoleEmployee, JoinedAt: joinBase.Add(time.Duration(i) * time.Hour)})
	}

	// 1. Terbitkan tagihan uji & buat QRIS dinamis kustom.
	code, genOut := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+"/billing/dev/generate", ownerTok, map[string]any{"mode": "sample", "amount": 10000})
	if code != 201 {
		t.Fatalf("dev/generate gagal: %d (%v)", code, genOut)
	}
	invID := uint(genOut["data"].(map[string]any)["invoice"].(map[string]any)["id"].(float64))

	code, qrOut := e.do(t, http.MethodPost, "/api/v1/invoices/"+itoa(invID)+"/qris", ownerTok, map[string]any{"refresh": false})
	if code != 200 {
		t.Fatalf("POST /invoices/:id/qris harus 200, dapat %d (%v)", code, qrOut)
	}
	qrData := qrOut["data"].(map[string]any)
	qrID, _ := qrData["qrId"].(string)
	qrImg, _ := qrData["qrImageDataUrl"].(string)
	if qrID == "" || !bytes.HasPrefix([]byte(qrImg), []byte("data:image/png;base64,")) {
		t.Fatalf("respons QRIS harus berisi qrId dan data URI PNG valid: %v", qrData)
	}

	// 2. Unduh gambar QRIS PNG (magic bytes PNG = 89 50 4E 47).
	reqPNG := httptest.NewRequest(http.MethodGet, "/api/v1/invoices/"+itoa(invID)+"/qris.png", nil)
	reqPNG.Header.Set("Authorization", "Bearer "+ownerTok)
	wPNG := httptest.NewRecorder()
	e.engine.ServeHTTP(wPNG, reqPNG)
	if wPNG.Code != http.StatusOK || !bytes.HasPrefix(wPNG.Body.Bytes(), []byte{0x89, 0x50, 0x4E, 0x47}) {
		t.Fatalf("GET /qris.png harus 200 dengan file PNG valid: code=%d len=%d", wPNG.Code, wPNG.Body.Len())
	}

	// 3. Kunci anggota lewat jatuh tempo lalu polling sync-status saat Xendit QR COMPLETED -> lunas & buka kunci!
	if code, _ := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+"/billing/dev/enforce-overdue", ownerTok, nil); code != 200 {
		t.Fatalf("enforce-overdue gagal: %d", code)
	}
	stubX.qrPaid = true
	code, syncOut := e.do(t, http.MethodPost, "/api/v1/invoices/"+itoa(invID)+"/sync-status", ownerTok, nil)
	if code != 200 || syncOut["data"].(map[string]any)["synced"] != true {
		t.Fatalf("sync-status QR COMPLETED harus 200 synced=true, dapat %d (%v)", code, syncOut)
	}
	var stillLocked int64
	db.Model(&domain.CompanyMember{}).Where("company_id = ? AND is_locked = ?", comp.ID, true).Count(&stillLocked)
	if stillLocked != 0 {
		t.Fatalf("sync-status QR COMPLETED harus membuka kunci anggota, tersisa=%d", stillLocked)
	}

	// 4. Uji webhook Xendit QR Codes API v2 (event: qr.payment, status: COMPLETED).
	stubX.qrPaid = false
	code, gen2 := e.do(t, http.MethodPost, "/api/v1/companies/"+itoa(comp.ID)+"/billing/dev/generate", ownerTok, map[string]any{"mode": "sample", "amount": 12000})
	if code != 201 {
		t.Fatalf("dev/generate kedua gagal: %d", code)
	}
	inv2ID := uint(gen2["data"].(map[string]any)["invoice"].(map[string]any)["id"].(float64))
	code, qr2Out := e.do(t, http.MethodPost, "/api/v1/invoices/"+itoa(inv2ID)+"/qris", ownerTok, nil)
	if code != 200 {
		t.Fatalf("qris kedua gagal: %d", code)
	}
	qr2ID := qr2Out["data"].(map[string]any)["qrId"].(string)

	whBody := fmt.Sprintf(`{"event":"qr.payment","api-version":"2022-07-31","data":{"qr_id":"%s","status":"COMPLETED"}}`, qr2ID)
	reqWH := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/xendit", bytes.NewBufferString(whBody))
	reqWH.Header.Set("Content-Type", "application/json")
	reqWH.Header.Set("x-callback-token", "qr-cb-token")
	wWH := httptest.NewRecorder()
	e.engine.ServeHTTP(wWH, reqWH)
	if wWH.Code != http.StatusOK {
		t.Fatalf("webhook qr.payment valid harus 200, dapat %d (%s)", wWH.Code, wWH.Body.String())
	}
	var inv2 domain.Invoice
	db.First(&inv2, inv2ID)
	if inv2.Status != domain.InvoiceStatusPaid {
		t.Fatalf("invoice kedua harus lunas setelah webhook qr.payment, status=%s", inv2.Status)
	}
}
