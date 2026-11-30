package router

import (
	"net/http"
	"time"

	"loginrek-backend/internal/billing"
	"loginrek-backend/internal/config"
	"loginrek-backend/internal/handler"
	"loginrek-backend/internal/mailer"
	"loginrek-backend/internal/middleware"
	"loginrek-backend/internal/oauth"
	"loginrek-backend/internal/storage"
	"loginrek-backend/internal/updates"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// Foto dikirim base64 lewat JSON; batasi ukuran body agar tidak membebani memori.
const maxBodyBytes = 15 << 20

// Deps menampung dependensi opsional (mailer, OAuth verifier, holiday fetcher) agar mudah diinjeksi saat testing.
type Deps struct {
	Mailer         mailer.Sender
	OAuth          oauth.Verifier
	HolidayFetcher handler.HolidayFetcher
	Xendit         billing.XenditClient
}

// New merakit semua route beserta proteksinya dengan dependensi standar.
func New(cfg *config.Config, db *gorm.DB, store storage.StorageService) *gin.Engine {
	return NewWithDeps(cfg, db, store, Deps{})
}

// NewWithDeps merakit semua route beserta proteksinya:
//   - publik            : /health, /uploads/*key, /updates/* (OTA expo-updates), auth publik (/auth/login, register, OTP, OAuth)
//   - wajib login       : profil, presensi karyawan, akun v2 (identities, ubah email, hapus akun, context)
//   - wajib HR/admin    : manajemen karyawan dan rekap presensi (dashboard v1)
//   - multi-tenant v2   : /companies/:companyId/* (terisolasi per perusahaan)
//   - Mode Developer v2 : /dev/* (hanya Operator & Super Admin)
func NewWithDeps(cfg *config.Config, db *gorm.DB, store storage.StorageService, deps Deps) *gin.Engine {
	authHandler := handler.NewAuthHandlerWithDeps(db, cfg, store, deps.Mailer, deps.OAuth)
	employeeHandler := handler.NewEmployeeHandler(db, cfg, store)
	attendanceHandler := handler.NewAttendanceHandler(db, cfg, store)
	mediaHandler := handler.NewMediaHandler(store)
	tenantHandler := handler.NewTenantHandler(db)
	companyHandler := handler.NewCompanyHandler(db, cfg, store, deps.Mailer, deps.Xendit)
	scheduleHandler := handler.NewScheduleHandler(db, deps.HolidayFetcher)
	leaveHandler := handler.NewLeaveHandler(db, cfg, store)
	payrollHandler := handler.NewPayrollHandler(db)
	billingHandler := handler.NewBillingHandler(db, cfg, deps.Xendit)
	devHandler := handler.NewDevHandler(db)
	announcementHandler := handler.NewAnnouncementHandler(db)

	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())
	_ = r.SetTrustedProxies(nil)
	r.Use(middleware.CORSMiddleware(cfg.CORSOrigins))
	r.Use(func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBodyBytes)
		c.Next()
	})

	// --- Publik ---
	r.GET("/health", func(c *gin.Context) {
		dbStatus := "up"
		if sqlDB, err := db.DB(); err != nil || sqlDB.Ping() != nil {
			dbStatus = "down"
		}
		storageKind := "local"
		if _, ok := store.(*storage.RustFSStorage); ok {
			storageKind = "rustfs"
		}
		status, code := "ok", http.StatusOK
		if dbStatus != "up" {
			status, code = "degraded", http.StatusServiceUnavailable
		}
		c.JSON(code, gin.H{"status": status, "database": dbStatus, "storage": storageKind})
	})
	r.GET("/uploads/*key", mediaHandler.Serve)

	// Server update OTA (expo-updates): /updates/manifest dan /updates/files/*. Sengaja publik:
	// klien app memanggilnya sebelum login, dan keabsahan update dijaga tanda tangan code signing.
	updatesHandler := gin.WrapH(http.StripPrefix("/updates", updates.NewHandler(cfg.UpdatesDir)))
	r.GET("/updates/*path", updatesHandler)
	r.HEAD("/updates/*path", updatesHandler)

	api := r.Group("/api/v1")
	authPublicRate := middleware.RateLimit(30, time.Minute)
	otpRate := middleware.RateLimit(10, time.Minute)
	api.POST("/auth/login", authPublicRate, authHandler.Login)
	api.POST("/auth/register", otpRate, authHandler.Register)
	api.POST("/auth/verify-email", otpRate, authHandler.VerifyEmail)
	api.POST("/auth/oauth/google", authPublicRate, authHandler.OAuthGoogle)
	api.POST("/auth/oauth/apple", authPublicRate, authHandler.OAuthApple)
	api.POST("/auth/login-code/request", otpRate, authHandler.RequestLoginCode)
	api.POST("/auth/login-code/verify", otpRate, authHandler.VerifyLoginCode)
	api.POST("/auth/password/forgot", otpRate, authHandler.ForgotPassword)
	api.POST("/auth/password/reset", otpRate, authHandler.ResetPassword)
	api.GET("/plans", companyHandler.ListPlans)
	api.GET("/invitations/preview/:token", authPublicRate, companyHandler.PreviewInvitation)
	api.POST("/webhooks/xendit", billingHandler.XenditWebhook)

	// --- Wajib login (karyawan & HR) ---
	authed := api.Group("")
	authed.Use(middleware.RequireAuth(cfg.JWTSecret, db))
	{
		authed.GET("/auth/me", authHandler.Me)
		authed.GET("/auth/context", authHandler.Context)
		authed.POST("/auth/logout", authHandler.Logout)
		authed.PUT("/auth/profile", authHandler.UpdateProfile)
		authed.GET("/auth/identities", authHandler.ListIdentities)
		authed.POST("/auth/identities/link", authHandler.LinkIdentity)
		authed.DELETE("/auth/identities/:provider", authHandler.UnlinkIdentity)
		authed.POST("/auth/email/change-request", otpRate, authHandler.RequestEmailChange)
		authed.POST("/auth/email/change-verify", otpRate, authHandler.VerifyEmailChange)
		authed.PUT("/auth/push-token", authHandler.UpdatePushToken)
		authed.DELETE("/auth/account", authHandler.DeleteAccount)
		authed.POST("/companies", companyHandler.CreateCompany)
		authed.GET("/invitations/my", companyHandler.ListMyInvitations)
		authed.POST("/invitations/accept", companyHandler.JoinByInvitation)
		authed.POST("/invitations/join/:token", companyHandler.JoinByInvitation)
		authed.POST("/invitations/decline/:token", companyHandler.DeclineInvitation)
		authed.GET("/notifications", companyHandler.ListNotifications)
		authed.POST("/notifications/:notificationId/read", companyHandler.MarkNotificationRead)
		authed.GET("/invoices/personal", billingHandler.PersonalInvoices)
		authed.GET("/invoices/:invoiceId/pdf", billingHandler.DownloadInvoicePDF)
		authed.POST("/invoices/:invoiceId/qris", billingHandler.CreateInvoiceQRIS)
		authed.GET("/invoices/:invoiceId/qris.png", billingHandler.DownloadInvoiceQRISPNG)
		authed.POST("/invoices/:invoiceId/checkout", billingHandler.CreateInvoiceCheckout)
		authed.POST("/invoices/:invoiceId/sync-status", billingHandler.SyncInvoiceStatus)
		authed.GET("/attendances/today", attendanceHandler.Today)
		authed.GET("/attendances/my", attendanceHandler.MyHistory)
		authed.POST("/attendances/check-in", attendanceHandler.CheckIn)
	}

	// --- Hanya HR/admin v1 (dashboard v1, dipertahankan untuk kompatibilitas) ---
	admin := authed.Group("")
	admin.Use(middleware.RequireAdmin())
	{
		admin.GET("/employees", employeeHandler.Index)
		admin.POST("/employees", employeeHandler.Store)
		admin.PUT("/employees/:id", employeeHandler.Update)
		admin.DELETE("/employees/:id", employeeHandler.Destroy)
		admin.GET("/attendances", attendanceHandler.Index)
	}

	// --- Multi-tenant v2: terisolasi per perusahaan ---
	company := authed.Group("/companies/:companyId")
	company.Use(middleware.RequireCompanyMember(db))
	{
		company.GET("", companyHandler.GetCompany)
		company.GET("/billing/banner", billingHandler.BillingBanner)
		company.GET("/announcements", announcementHandler.List)
		company.GET("/schedule", scheduleHandler.MonthlyCalendar)
		company.POST("/attendances/check-in", attendanceHandler.CompanyCheckIn)
		company.POST("/attendances/check-out", attendanceHandler.CompanyCheckOut)

		companyManage := company.Group("")
		companyManage.Use(middleware.RequireCompanyRole("owner", "admin"))
		{
			companyManage.PUT("", companyHandler.UpdateCompany)
			companyManage.POST("/logo", companyHandler.UploadLogo)
			companyManage.DELETE("/logo", companyHandler.DeleteLogo)
			companyManage.GET("/members", tenantHandler.CompanyMembers)
			companyManage.DELETE("/members/:memberId", companyHandler.RemoveMember)
			companyManage.POST("/members/create-account/request-otp", otpRate, companyHandler.RequestCreateAccountOTP)
			companyManage.POST("/members/create-account", companyHandler.CreateMemberAccount)
			companyManage.POST("/members/import", announcementHandler.ImportMembers)
			companyManage.POST("/members/:memberId/reset-password", companyHandler.ResetMemberPassword)
			companyManage.POST("/announcements", announcementHandler.Create)
			companyManage.DELETE("/announcements/:announcementId", announcementHandler.Delete)
			companyManage.GET("/invitations", companyHandler.ListInvitations)
			companyManage.POST("/invitations/email", otpRate, companyHandler.InviteByEmail)
			companyManage.POST("/invitations/link", companyHandler.CreateInviteLink)
			companyManage.POST("/schedule/bulk", scheduleHandler.BulkSetSchedule)
			companyManage.PUT("/schedule/day/:date", scheduleHandler.SetDayOverride)
			companyManage.GET("/attendances", attendanceHandler.CompanyAttendances)
			companyManage.GET("/attendances/export", attendanceHandler.ExportAttendancesXLSX)
			companyManage.GET("/attendances/export/pdf", attendanceHandler.ExportAttendancesPDF)
			companyManage.GET("/invoices", billingHandler.CompanyInvoices)
			companyManage.POST("/billing/dev/generate", billingHandler.DevGenerateInvoice)
			companyManage.POST("/billing/dev/enforce-overdue", billingHandler.DevEnforceOverdue)
			companyManage.POST("/billing/dev/simulate-paid", billingHandler.DevSimulatePaid)
		}

		companyOwner := company.Group("")
		companyOwner.Use(middleware.RequireCompanyRole("owner"))
		{
			companyOwner.DELETE("", companyHandler.DeleteCompany)
			companyOwner.POST("/transfer-ownership", companyHandler.TransferOwnership)
			companyOwner.POST("/plan", billingHandler.ChangePlan)
			companyOwner.PUT("/members/:memberId/role", companyHandler.UpdateMemberRole)
		}

		// --- Modul Paket StartUp: Perizinan ---
		companyLeave := company.Group("/leaves")
		companyLeave.Use(middleware.RequireCompanyModule("leave"))
		{
			companyLeave.POST("", leaveHandler.Create)
			companyLeave.GET("/my", leaveHandler.MyHistory)
			companyLeaveManage := companyLeave.Group("")
			companyLeaveManage.Use(middleware.RequireCompanyRole("owner", "admin"))
			{
				companyLeaveManage.GET("", leaveHandler.CompanyList)
				companyLeaveManage.POST("/:leaveId/review", leaveHandler.Review)
			}
		}

		// --- Modul Paket StartUp: Penggajian ---
		companyPayroll := company.Group("")
		companyPayroll.Use(middleware.RequireCompanyModule("payroll"))
		{
			companyPayroll.GET("/payslips/my", payrollHandler.MyPayslips)
			companyPayroll.GET("/payslips/:payslipId/pdf", payrollHandler.DownloadPDF)
			companyPayrollManage := companyPayroll.Group("")
			companyPayrollManage.Use(middleware.RequireCompanyRole("owner", "admin"))
			{
				companyPayrollManage.GET("/payroll/templates", payrollHandler.ListTemplates)
				companyPayrollManage.POST("/payroll/templates", payrollHandler.CreateTemplate)
				companyPayrollManage.DELETE("/payroll/templates/:templateId", payrollHandler.DeleteTemplate)
				companyPayrollManage.POST("/payslips", payrollHandler.CreatePayslip)
				companyPayrollManage.GET("/payslips", payrollHandler.CompanyList)
			}
		}
	}

	// --- Mode Developer v2: hanya peran platform (Super Admin & Operator) ---
	dev := authed.Group("/dev")
	dev.Use(middleware.RequirePlatformRole("operator", "super_admin"))
	{
		dev.GET("/users", devHandler.ListUsers)
		dev.GET("/users/:userId", devHandler.UserDetail)
		dev.GET("/companies", devHandler.ListCompanies)
		dev.GET("/audit-logs", tenantHandler.AuditLogs)
		dev.GET("/holidays", scheduleHandler.ListHolidays)
		dev.POST("/holidays", scheduleHandler.UpsertHoliday)
		dev.DELETE("/holidays/:date", scheduleHandler.DeleteHoliday)
		dev.POST("/holidays/sync", scheduleHandler.SyncHolidays)

		devSuper := dev.Group("")
		devSuper.Use(middleware.RequirePlatformRole("super_admin"))
		{
			devSuper.GET("/operators", devHandler.ListOperators)
			devSuper.PUT("/operators/:userId/role", devHandler.UpdatePlatformRole)
		}
	}

	return r
}
