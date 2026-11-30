package middleware

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"time"

	"loginrek-backend/internal/domain"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"
)

type JWTClaims struct {
	UserID    uint   `json:"user_id"`
	Email     string `json:"email"`
	SessionID uint   `json:"sid,omitempty"`
	jwt.RegisteredClaims
}

// GenerateToken membuat JWT stateless (dipertahankan untuk kompatibilitas).
func GenerateToken(userID uint, email string, secret string) (string, error) {
	return generateTokenWithSession(userID, email, 0, secret)
}

func generateTokenWithSession(userID uint, email string, sessionID uint, secret string) (string, error) {
	claims := JWTClaims{
		UserID:    userID,
		Email:     email,
		SessionID: sessionID,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(30 * 24 * time.Hour)), // 30 hari
			IssuedAt:  jwt.NewNumericDate(time.Now()),
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString([]byte(secret))
}

// GenerateSessionToken mencatat sesi di tabel access_tokens dan mengembalikan JWT dengan klaim sid
// sehingga sesi dapat dicabut saat logout atau reset kata sandi (PRD 5.6).
func GenerateSessionToken(db *gorm.DB, userID uint, email, deviceName, secret string) (string, *time.Time, error) {
	if strings.TrimSpace(deviceName) == "" {
		deviceName = "mobile"
	}
	randBytes := make([]byte, 24)
	if _, err := rand.Read(randBytes); err != nil {
		return "", nil, err
	}
	expiresAt := time.Now().Add(30 * 24 * time.Hour)
	session := domain.AccessToken{
		TokenableID: userID,
		Type:        "auth_token",
		Name:        deviceName,
		TokenHash:   hex.EncodeToString(randBytes),
		ExpiresAt:   &expiresAt,
	}
	if err := db.Create(&session).Error; err != nil {
		return "", nil, err
	}
	token, err := generateTokenWithSession(userID, email, session.ID, secret)
	if err != nil {
		return "", nil, err
	}
	return token, &expiresAt, nil
}

// RevokeSession mencabut satu sesi aktif berdasarkan ID sesi.
func RevokeSession(db *gorm.DB, sessionID uint) error {
	if sessionID == 0 {
		return nil
	}
	now := time.Now()
	return db.Model(&domain.AccessToken{}).
		Where("id = ? AND revoked_at IS NULL", sessionID).
		Update("revoked_at", now).Error
}

// RevokeAllUserSessions mencabut seluruh sesi aktif milik satu user (dipakai saat reset kata sandi, PRD 5.6).
func RevokeAllUserSessions(db *gorm.DB, userID uint) error {
	now := time.Now()
	return db.Model(&domain.AccessToken{}).
		Where("tokenable_id = ? AND revoked_at IS NULL", userID).
		Update("revoked_at", now).Error
}

func RequireAuth(secret string, db *gorm.DB) gin.HandlerFunc {
	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		if authHeader == "" || !strings.HasPrefix(authHeader, "Bearer ") {
			c.JSON(http.StatusUnauthorized, gin.H{
				"errors": []gin.H{
					{"message": "Unauthorized access: Bearer token is missing"},
				},
			})
			c.Abort()
			return
		}

		tokenStr := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))

		token, err := jwt.ParseWithClaims(tokenStr, &JWTClaims{}, func(t *jwt.Token) (interface{}, error) {
			if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, errors.New("metode signing token tidak valid")
			}
			return []byte(secret), nil
		})

		if err != nil || !token.Valid {
			c.JSON(http.StatusUnauthorized, gin.H{
				"errors": []gin.H{
					{"message": "Unauthorized access: Invalid or expired token"},
				},
			})
			c.Abort()
			return
		}

		claims, ok := token.Claims.(*JWTClaims)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{
				"errors": []gin.H{
					{"message": "Unauthorized access: Invalid token claims"},
				},
			})
			c.Abort()
			return
		}

		// Bila token membawa sid, pastikan sesi belum dicabut (logout / reset password).
		if claims.SessionID > 0 {
			var session domain.AccessToken
			err := db.Where("id = ? AND tokenable_id = ? AND revoked_at IS NULL", claims.SessionID, claims.UserID).
				First(&session).Error
			if err != nil || (session.ExpiresAt != nil && session.ExpiresAt.Before(time.Now())) {
				c.JSON(http.StatusUnauthorized, gin.H{
					"errors": []gin.H{
						{"message": "Unauthorized access: Session revoked or expired"},
					},
				})
				c.Abort()
				return
			}
		}

		var user domain.User
		if err := db.First(&user, claims.UserID).Error; err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{
				"errors": []gin.H{
					{"message": "Unauthorized access: User not found"},
				},
			})
			c.Abort()
			return
		}

		c.Set("currentUser", user)
		c.Set("userId", user.ID)
		c.Set("sessionId", claims.SessionID)
		c.Next()
	}
}

// RequireAdmin hanya meloloskan akun HR/admin v1 (users.is_admin = true). Pasang SETELAH RequireAuth.
func RequireAdmin() gin.HandlerFunc {
	return func(c *gin.Context) {
		val, exists := c.Get("currentUser")
		if !exists {
			c.JSON(http.StatusUnauthorized, gin.H{"errors": []gin.H{{"message": "Unauthorized"}}})
			c.Abort()
			return
		}
		if user, ok := val.(domain.User); !ok || !user.IsAdmin {
			c.JSON(http.StatusForbidden, gin.H{"errors": []gin.H{{"message": "Akses dashboard ditolak"}}})
			c.Abort()
			return
		}
		c.Next()
	}
}
