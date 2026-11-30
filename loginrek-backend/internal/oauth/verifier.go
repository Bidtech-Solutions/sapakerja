package oauth

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/url"
	"strings"
	"time"

	"loginrek-backend/internal/config"

	"github.com/golang-jwt/jwt/v5"
)

// Profile adalah identitas terverifikasi dari penyedia OAuth (Google / Apple).
type Profile struct {
	Provider  string
	Sub       string
	Email     string
	FullName  string
	AvatarURL string
}

// Verifier memverifikasi ID token OAuth dan mengembalikan identitas berdasarkan sub penyedia.
type Verifier interface {
	VerifyGoogle(ctx context.Context, idToken string) (*Profile, error)
	VerifyApple(ctx context.Context, idToken string) (*Profile, error)
}

type DefaultVerifier struct {
	client          *http.Client
	googleClientIDs map[string]struct{}
	appleClientIDs  map[string]struct{}
}

func NewVerifier(cfg *config.Config) Verifier {
	gSet := make(map[string]struct{})
	for _, id := range cfg.GoogleClientIDs {
		if s := strings.TrimSpace(id); s != "" {
			gSet[s] = struct{}{}
		}
	}
	aSet := make(map[string]struct{})
	for _, id := range cfg.AppleClientIDs {
		if s := strings.TrimSpace(id); s != "" {
			aSet[s] = struct{}{}
		}
	}
	return &DefaultVerifier{
		client:          &http.Client{Timeout: 8 * time.Second},
		googleClientIDs: gSet,
		appleClientIDs:  aSet,
	}
}

func (v *DefaultVerifier) VerifyGoogle(ctx context.Context, idToken string) (*Profile, error) {
	idToken = strings.TrimSpace(idToken)
	if idToken == "" {
		return nil, errors.New("token Google kosong")
	}
	endpoint := "https://oauth2.googleapis.com/tokeninfo?id_token=" + url.QueryEscape(idToken)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("gagal memverifikasi token Google: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("token Google tidak valid atau kedaluwarsa")
	}

	var payload struct {
		Sub     string `json:"sub"`
		Email   string `json:"email"`
		Name    string `json:"name"`
		Picture string `json:"picture"`
		Aud     string `json:"aud"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, errors.New("respons token Google tidak valid")
	}
	if payload.Sub == "" {
		return nil, errors.New("sub Google tidak ditemukan")
	}
	if len(v.googleClientIDs) > 0 {
		if _, ok := v.googleClientIDs[payload.Aud]; !ok {
			return nil, errors.New("audience token Google tidak sesuai")
		}
	}
	return &Profile{
		Provider:  "google",
		Sub:       payload.Sub,
		Email:     strings.ToLower(strings.TrimSpace(payload.Email)),
		FullName:  strings.TrimSpace(payload.Name),
		AvatarURL: strings.TrimSpace(payload.Picture),
	}, nil
}

func (v *DefaultVerifier) VerifyApple(ctx context.Context, idToken string) (*Profile, error) {
	idToken = strings.TrimSpace(idToken)
	if idToken == "" {
		return nil, errors.New("token Apple kosong")
	}

	keys, err := v.fetchAppleJWKS(ctx)
	if err != nil {
		return nil, err
	}

	type appleClaims struct {
		Email string `json:"email"`
		jwt.RegisteredClaims
	}
	token, err := jwt.ParseWithClaims(idToken, &appleClaims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodRSA); !ok {
			return nil, errors.New("algoritma token Apple tidak valid")
		}
		kid, _ := t.Header["kid"].(string)
		pub, ok := keys[kid]
		if !ok {
			return nil, errors.New("kunci publik Apple tidak ditemukan")
		}
		return pub, nil
	}, jwt.WithIssuer("https://appleid.apple.com"))
	if err != nil || !token.Valid {
		return nil, errors.New("token Apple tidak valid atau kedaluwarsa")
	}

	claims, ok := token.Claims.(*appleClaims)
	if !ok || claims.Subject == "" {
		return nil, errors.New("klaim token Apple tidak valid")
	}
	if len(v.appleClientIDs) > 0 {
		matched := false
		for _, aud := range claims.Audience {
			if _, ok := v.appleClientIDs[aud]; ok {
				matched = true
				break
			}
		}
		if !matched {
			return nil, errors.New("audience token Apple tidak sesuai")
		}
	}
	return &Profile{
		Provider: "apple",
		Sub:      claims.Subject,
		Email:    strings.ToLower(strings.TrimSpace(claims.Email)),
	}, nil
}

func (v *DefaultVerifier) fetchAppleJWKS(ctx context.Context) (map[string]*rsa.PublicKey, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://appleid.apple.com/auth/keys", nil)
	if err != nil {
		return nil, err
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("gagal mengambil kunci publik Apple: %w", err)
	}
	defer resp.Body.Close()

	var jwks struct {
		Keys []struct {
			Kid string `json:"kid"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&jwks); err != nil {
		return nil, err
	}
	out := make(map[string]*rsa.PublicKey, len(jwks.Keys))
	for _, k := range jwks.Keys {
		nb, errN := base64.RawURLEncoding.DecodeString(k.N)
		eb, errE := base64.RawURLEncoding.DecodeString(k.E)
		if errN != nil || errE != nil {
			continue
		}
		eInt := 0
		for _, b := range eb {
			eInt = eInt<<8 | int(b)
		}
		out[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(nb), E: eInt}
	}
	return out, nil
}
