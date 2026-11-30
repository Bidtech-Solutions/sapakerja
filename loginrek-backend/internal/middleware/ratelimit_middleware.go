package middleware

import (
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

type rateBucket struct {
	count   int
	resetAt time.Time
}

// RateLimit membatasi jumlah permintaan per IP pada jendela waktu tertentu (PRD 5.4 & 12).
func RateLimit(maxRequests int, window time.Duration) gin.HandlerFunc {
	var (
		mu      sync.Mutex
		buckets = make(map[string]*rateBucket)
	)
	return func(c *gin.Context) {
		if maxRequests <= 0 {
			c.Next()
			return
		}
		key := c.ClientIP() + ":" + c.FullPath()
		now := time.Now()

		mu.Lock()
		b, ok := buckets[key]
		if !ok || now.After(b.resetAt) {
			b = &rateBucket{count: 0, resetAt: now.Add(window)}
			buckets[key] = b
		}
		b.count++
		allowed := b.count <= maxRequests
		mu.Unlock()

		if !allowed {
			c.JSON(http.StatusTooManyRequests, gin.H{
				"message": "Terlalu banyak percobaan. Silakan coba lagi beberapa saat.",
			})
			c.Abort()
			return
		}
		c.Next()
	}
}
