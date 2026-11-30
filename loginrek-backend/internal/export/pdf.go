package export

import (
	"bytes"
	"fmt"
	"strings"
)

// PDFLine merepresentasikan satu baris teks pada dokumen PDF sederhana (A4).
type PDFLine struct {
	Text string
	Bold bool
	Size int
}

// BuildSimplePDF menghasilkan dokumen PDF 1.4 valid (ukuran A4, font Helvetica) tanpa dependensi eksternal.
// Dipakai untuk unduh Slip Gaji PDF dan Invoice/Kuitansi PDF resmi.
func BuildSimplePDF(lines []PDFLine) []byte {
	var content strings.Builder
	content.WriteString("BT\n")
	y := 790
	for _, line := range lines {
		size := line.Size
		if size <= 0 {
			size = 11
		}
		font := "/F1"
		if line.Bold {
			font = "/F2"
		}
		if y < 48 {
			break
		}
		content.WriteString(fmt.Sprintf("%s %d Tf\n", font, size))
		content.WriteString(fmt.Sprintf("1 0 0 1 48 %d Tm\n", y))
		content.WriteString(fmt.Sprintf("(%s) Tj\n", escapePDFText(line.Text)))
		y -= size + 6
	}
	content.WriteString("ET\n")
	stream := content.String()

	var buf bytes.Buffer
	buf.WriteString("%PDF-1.4\n")
	offsets := make([]int, 0, 6)

	writeObj := func(id int, body string) {
		offsets = append(offsets, buf.Len())
		buf.WriteString(fmt.Sprintf("%d 0 obj\n%s\nendobj\n", id, body))
	}

	writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>")
	writeObj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
	writeObj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>")
	writeObj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
	writeObj(5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
	writeObj(6, fmt.Sprintf("<< /Length %d >>\nstream\n%sendstream", len(stream), stream))

	xrefStart := buf.Len()
	buf.WriteString(fmt.Sprintf("xref\n0 %d\n", len(offsets)+1))
	buf.WriteString("0000000000 65535 f \n")
	for _, off := range offsets {
		buf.WriteString(fmt.Sprintf("%010d 00000 n \n", off))
	}
	buf.WriteString(fmt.Sprintf("trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(offsets)+1, xrefStart))
	return buf.Bytes()
}

func escapePDFText(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r == '\\' || r == '(' || r == ')':
			b.WriteByte('\\')
			b.WriteRune(r)
		case r >= 32 && r <= 126:
			b.WriteRune(r)
		default:
			b.WriteByte(' ')
		}
	}
	return b.String()
}
