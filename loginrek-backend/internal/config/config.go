package config

import (
	"log"
	"os"
	"strconv"
	"strings"

	"github.com/joho/godotenv"
)

type Config struct {
	Port        string
	AppEnv      string
	DBDriver    string
	DBHost      string
	DBPort      string
	DBUser      string
	DBPassword  string
	DBName      string
	DBSSLMode   string
	SQLitePath  string
	JWTSecret   string
	CORSOrigins []string
	AppWebURL   string

	// Seeder awal (hanya dipakai saat tabel users masih kosong)
	SeedAdminEmail       string
	SeedAdminPassword    string
	SeedEmployeeEmail    string
	SeedEmployeePassword string

	RustFSEndpoint  string
	RustFSAccessKey string
	RustFSSecretKey string
	RustFSBucket    string
	RustFSUseSSL    bool
	RustFSPublicURL string
	ImageMaxWidth   int
	ImageMaxHeight  int
	ImageQuality    float32

	// UpdatesDir: folder berkas update OTA (expo-updates) yang disajikan di /updates/*.
	UpdatesDir string

	// Mailer (SMTP opsional; mendukung prefix SMTP_* maupun MAIL_* gaya Laravel; kosong = LogMailer)
	SMTPHost     string
	SMTPPort     string
	SMTPUser     string
	SMTPPassword string
	SMTPFrom     string
	SMTPFromName string

	// OAuth (Google & Apple Client IDs untuk verifikasi audience ID token)
	GoogleClientIDs []string
	AppleClientIDs  []string

	// Xendit payment gateway (QRIS hosted checkout + webhook callback verification)
	XenditSecretKey     string
	XenditCallbackToken string
}

func LoadConfig() *Config {
	// .env tunggal di root repo; .env lokal di folder ini (jika ada) diutamakan.
	_ = godotenv.Load()
	_ = godotenv.Load("../.env")

	port := getEnv("PORT", "3333")
	appEnv := getEnv("APP_ENV", "development")
	dbDriver := getEnv("DB_DRIVER", "postgres")
	dbHost := getEnv("DB_HOST", "127.0.0.1")
	dbPort := getEnv("DB_PORT", "5432")
	dbUser := getEnv("DB_USER", "postgres")
	dbPass := getEnv("DB_PASSWORD", "postgres")
	dbName := getEnv("DB_NAME", "loginrek_db")
	dbSSL := getEnv("DB_SSLMODE", "disable")
	sqlitePath := getEnv("SQLITE_PATH", "tmp/db.sqlite3")

	jwtSecret := strings.TrimSpace(os.Getenv("JWT_SECRET"))
	if len(jwtSecret) < 32 || strings.EqualFold(jwtSecret, "CHANGE_ME") {
		log.Fatal("[Config] JWT_SECRET wajib diisi (minimal 32 karakter), mis. `openssl rand -hex 32`. Lihat .env.example")
	}

	rustfsEndpoint := getEnv("RUSTFS_ENDPOINT", "")
	rustfsAccessKey := getEnv("RUSTFS_ACCESS_KEY", "")
	rustfsSecretKey := getEnv("RUSTFS_SECRET_KEY", "")
	rustfsBucket := getEnv("RUSTFS_BUCKET", "loginrek-media")
	rustfsUseSSL := getEnvAsBool("RUSTFS_USE_SSL", false)
	rustfsPublicURL := getEnv("RUSTFS_PUBLIC_URL", "")

	maxWidth := getEnvAsInt("IMAGE_MAX_WIDTH", 1280)
	maxHeight := getEnvAsInt("IMAGE_MAX_HEIGHT", 720)
	quality := float32(getEnvAsInt("IMAGE_WEBP_QUALITY", 80))

	googleIDs := splitCSV(getEnv("GOOGLE_CLIENT_IDS", ""))
	if len(googleIDs) == 0 {
		for _, k := range []string{"EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID", "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID"} {
			if v := strings.TrimSpace(os.Getenv(k)); v != "" {
				googleIDs = append(googleIDs, v)
			}
		}
	}
	appleIDs := splitCSV(getEnv("APPLE_CLIENT_IDS", "id.co.bidtech.loginrek"))

	corsOrigins := splitCSV(getEnv("CORS_ORIGINS", "http://localhost:5173"))
	appWebURL := strings.TrimRight(strings.TrimSpace(getFirstEnv("APP_WEB_URL", "NEXT_PUBLIC_SITE_URL", "")), "/")
	if appWebURL == "" {
		if len(corsOrigins) > 0 {
			appWebURL = strings.TrimRight(corsOrigins[0], "/")
		} else {
			appWebURL = "http://localhost:5173"
		}
	}

	return &Config{
		Port:        port,
		AppEnv:      appEnv,
		DBDriver:    dbDriver,
		DBHost:      dbHost,
		DBPort:      dbPort,
		DBUser:      dbUser,
		DBPassword:  dbPass,
		DBName:      dbName,
		DBSSLMode:   dbSSL,
		SQLitePath:  sqlitePath,
		JWTSecret:   jwtSecret,
		CORSOrigins: corsOrigins,
		AppWebURL:   appWebURL,

		SeedAdminEmail:       strings.ToLower(strings.TrimSpace(os.Getenv("SEED_ADMIN_EMAIL"))),
		SeedAdminPassword:    os.Getenv("SEED_ADMIN_PASSWORD"),
		SeedEmployeeEmail:    strings.ToLower(strings.TrimSpace(os.Getenv("SEED_EMPLOYEE_EMAIL"))),
		SeedEmployeePassword: os.Getenv("SEED_EMPLOYEE_PASSWORD"),
		RustFSEndpoint:       rustfsEndpoint,
		RustFSAccessKey:      rustfsAccessKey,
		RustFSSecretKey:      rustfsSecretKey,
		RustFSBucket:         rustfsBucket,
		RustFSUseSSL:         rustfsUseSSL,
		RustFSPublicURL:      rustfsPublicURL,
		ImageMaxWidth:        maxWidth,
		ImageMaxHeight:       maxHeight,
		ImageQuality:         quality,
		UpdatesDir:           getEnv("UPDATES_DIR", "/data/updates"),
		SMTPHost:             getFirstEnv("SMTP_HOST", "MAIL_HOST", ""),
		SMTPPort:             getFirstEnv("SMTP_PORT", "MAIL_PORT", "587"),
		SMTPUser:             getFirstEnv("SMTP_USER", "MAIL_USERNAME", ""),
		SMTPPassword:         getFirstEnv("SMTP_PASSWORD", "MAIL_PASSWORD", ""),
		SMTPFrom:             getFirstEnv("SMTP_FROM", "MAIL_FROM_ADDRESS", "no-reply@sapakerja.com"),
		SMTPFromName:         getFirstEnv("SMTP_FROM_NAME", "MAIL_FROM_NAME", "SapaKerja"),
		GoogleClientIDs:      googleIDs,
		AppleClientIDs:       appleIDs,
		XenditSecretKey:      getEnv("XENDIT_SECRET_KEY", ""),
		XenditCallbackToken:  getEnv("XENDIT_CALLBACK_TOKEN", ""),
	}
}

func splitCSV(v string) []string {
	var out []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func getEnv(key, defaultVal string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return defaultVal
}

func getFirstEnv(primary, fallback, defaultVal string) string {
	if val := strings.TrimSpace(os.Getenv(primary)); val != "" {
		return val
	}
	if val := strings.TrimSpace(os.Getenv(fallback)); val != "" {
		return val
	}
	return defaultVal
}

func getEnvAsBool(key string, defaultVal bool) bool {
	valStr := os.Getenv(key)
	if val, err := strconv.ParseBool(valStr); err == nil {
		return val
	}
	return defaultVal
}

func getEnvAsInt(key string, defaultVal int) int {
	valStr := os.Getenv(key)
	if val, err := strconv.Atoi(valStr); err == nil {
		return val
	}
	return defaultVal
}
