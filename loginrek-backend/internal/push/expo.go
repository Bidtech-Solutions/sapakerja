package push

import (
	"bytes"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"time"
)

const (
	expoPushEndpoint = "https://exp.host/--/api/v2/push/send"

	// Channel Android & berkas suara yang terdaftar di loginrek-mobile/app.json & _layout.tsx.
	ChannelAlarm = "alarm"
	ChannelInfo  = "info"
	SoundAlarm   = "sapakerja_notification.wav"
	SoundInfo    = "sapakerja_notification_2.wav"
)

type message struct {
	To        string         `json:"to"`
	Title     string         `json:"title"`
	Body      string         `json:"body"`
	Sound     string         `json:"sound,omitempty"`
	ChannelID string         `json:"channelId,omitempty"`
	Priority  string         `json:"priority,omitempty"`
	Data      map[string]any `json:"data,omitempty"`
}

// IsValidExpoToken memeriksa apakah token berformat Expo Push Token.
func IsValidExpoToken(token string) bool {
	t := strings.TrimSpace(token)
	return strings.HasPrefix(t, "ExponentPushToken[") || strings.HasPrefix(t, "ExpoPushToken[")
}

// SendAsync mengirim push notification penting (channel alarm + suara sapakerja_notification.wav)
// secara non-blocking. Bila token kosong/tidak valid, tidak melakukan request jaringan.
func SendAsync(token *string, title, body string, data map[string]any) {
	SendAsyncWithChannel(token, ChannelAlarm, SoundAlarm, title, body, data)
}

// SendAsyncWithChannel mengirim push notification dengan channel Android & berkas suara iOS/Android spesifik.
func SendAsyncWithChannel(token *string, channelID, sound, title, body string, data map[string]any) {
	if token == nil || !IsValidExpoToken(*token) {
		return
	}
	if strings.TrimSpace(channelID) == "" {
		channelID = ChannelAlarm
	}
	if strings.TrimSpace(sound) == "" {
		sound = "default"
	}
	priority := "high"
	if channelID == ChannelInfo {
		priority = "default"
	}
	payload := message{
		To:        strings.TrimSpace(*token),
		Title:     title,
		Body:      body,
		Sound:     sound,
		ChannelID: channelID,
		Priority:  priority,
		Data:      data,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}

	go func() {
		client := &http.Client{Timeout: 6 * time.Second}
		req, err := http.NewRequest(http.MethodPost, expoPushEndpoint, bytes.NewReader(raw))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			log.Printf("[Push] gagal kirim Expo Push: %v", err)
			return
		}
		_ = resp.Body.Close()
	}()
}
