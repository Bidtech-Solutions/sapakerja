package billing

import (
	"encoding/base64"
	"fmt"
	"strings"

	qrcode "github.com/skip2/go-qrcode"
)

// EncodeQRISPNG mengubah qr_string EMVCo menjadi gambar PNG tajam beresolusi size x size.
func EncodeQRISPNG(qrString string, size int) ([]byte, error) {
	trimmed := strings.TrimSpace(qrString)
	if trimmed == "" {
		return nil, fmt.Errorf("qr_string kosong")
	}
	if size <= 0 {
		size = 512
	}
	return qrcode.Encode(trimmed, qrcode.Medium, size)
}

// EncodeQRISDataURL menghasilkan data URI base64 PNG siap dirender oleh <img src> dan RN <Image>.
func EncodeQRISDataURL(qrString string) (string, error) {
	pngBytes, err := EncodeQRISPNG(qrString, 512)
	if err != nil {
		return "", err
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngBytes), nil
}

func tlv(tag, value string) string {
	return fmt.Sprintf("%s%02d%s", tag, len(value), value)
}

func crc16CCITT(data string) string {
	var crc uint16 = 0xFFFF
	for i := 0; i < len(data); i++ {
		crc ^= uint16(data[i]) << 8
		for j := 0; j < 8; j++ {
			if (crc & 0x8000) != 0 {
				crc = (crc << 1) ^ 0x1021
			} else {
				crc <<= 1
			}
		}
	}
	return fmt.Sprintf("%04X", crc)
}

// BuildMockQRISString menyusun string berformat EMVCo QRIS simulasi untuk dev lokal (tanpa XENDIT_SECRET_KEY).
func BuildMockQRISString(referenceID, merchantName string, amount int64) string {
	name := strings.ToUpper(strings.TrimSpace(merchantName))
	if name == "" {
		name = "SAPAKERJA"
	}
	if len(name) > 25 {
		name = name[:25]
	}
	ref := strings.TrimSpace(referenceID)
	if len(ref) > 25 {
		ref = ref[:25]
	}
	mai := tlv("00", "ID.SAPAKERJA.DEV") + tlv("01", "ID1026000016439") + tlv("03", "UMI")
	addData := tlv("01", ref)

	body := tlv("00", "01") +
		tlv("01", "12") + // Dynamic QR
		tlv("26", mai) +
		tlv("52", "5734") +
		tlv("53", "360") + // IDR
		tlv("54", fmt.Sprintf("%d", amount)) +
		tlv("58", "ID") +
		tlv("59", name) +
		tlv("60", "BATAM") +
		tlv("61", "29464") +
		tlv("62", addData) +
		"6304"

	return body + crc16CCITT(body)
}
