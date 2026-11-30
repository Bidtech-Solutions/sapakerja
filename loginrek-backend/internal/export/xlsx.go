package export

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"strings"
)

// Cell merepresentasikan satu sel di sheet Excel beserta indeks gayanya.
// Style: 0=default, 1=judul kop tebal, 2=header tabel teal, 3=status merah (Terlambat), 4=angka/center.
type Cell struct {
	Value string
	Style int
}

// Sheet merepresentasikan satu lembar kerja Excel.
type Sheet struct {
	Name      string
	FreezeRow int
	ColWidths []float64
	Rows      [][]Cell
}

// BuildXLSX menghasilkan file .xlsx standar OpenXML (tanpa dependensi eksternal)
// lengkap dengan styling header, warna status, freeze pane, dan lebar kolom.
func BuildXLSX(sheets []Sheet) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	addFile := func(name, content string) error {
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		_, err = w.Write([]byte(content))
		return err
	}

	// [Content_Types].xml
	var ctOverrides strings.Builder
	for i := range sheets {
		ctOverrides.WriteString(fmt.Sprintf(`<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`, i+1))
	}
	contentTypes := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ` + ctOverrides.String() + `
</Types>`
	if err := addFile("[Content_Types].xml", contentTypes); err != nil {
		return nil, err
	}

	// _rels/.rels
	rootRels := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
	if err := addFile("_rels/.rels", rootRels); err != nil {
		return nil, err
	}

	// xl/workbook.xml & xl/_rels/workbook.xml.rels
	var wbSheets, wbRels strings.Builder
	for i, s := range sheets {
		wbSheets.WriteString(fmt.Sprintf(`<sheet name="%s" sheetId="%d" r:id="rId%d"/>`, escapeXML(s.Name), i+1, i+1))
		wbRels.WriteString(fmt.Sprintf(`<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/>`, i+1, i+1))
	}
	wbRels.WriteString(fmt.Sprintf(`<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`, len(sheets)+1))

	workbookXML := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>` + wbSheets.String() + `</sheets>
</workbook>`
	if err := addFile("xl/workbook.xml", workbookXML); err != nil {
		return nil, err
	}

	workbookRels := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ` + wbRels.String() + `
</Relationships>`
	if err := addFile("xl/_rels/workbook.xml.rels", workbookRels); err != nil {
		return nil, err
	}

	// xl/styles.xml (0=normal, 1=kop tebal, 2=header teal putih tebal, 3=merah terlambat, 4=center)
	stylesXML := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="4">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FF0A5E66"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0E7C86"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD9E3E5"/></left>
      <right style="thin"><color rgb="FFD9E3E5"/></right>
      <top style="thin"><color rgb="FFD9E3E5"/></top>
      <bottom style="thin"><color rgb="FFD9E3E5"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyAlignment="1"><alignment horizontal="center"/></xf>
  </cellXfs>
</styleSheet>`
	if err := addFile("xl/styles.xml", stylesXML); err != nil {
		return nil, err
	}

	// Worksheets
	for i, s := range sheets {
		if err := addFile(fmt.Sprintf("xl/worksheets/sheet%d.xml", i+1), buildSheetXML(s)); err != nil {
			return nil, err
		}
	}

	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func buildSheetXML(s Sheet) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`)
	b.WriteString(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`)

	if s.FreezeRow > 0 {
		b.WriteString(fmt.Sprintf(`<sheetViews><sheetView workbookViewId="0"><pane ySplit="%d" topLeftCell="A%d" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`, s.FreezeRow, s.FreezeRow+1))
	}

	if len(s.ColWidths) > 0 {
		b.WriteString(`<cols>`)
		for idx, w := range s.ColWidths {
			b.WriteString(fmt.Sprintf(`<col min="%d" max="%d" width="%.1f" customWidth="1"/>`, idx+1, idx+1, w))
		}
		b.WriteString(`</cols>`)
	}

	b.WriteString(`<sheetData>`)
	for rIdx, row := range s.Rows {
		rNum := rIdx + 1
		b.WriteString(fmt.Sprintf(`<row r="%d">`, rNum))
		for cIdx, cell := range row {
			ref := colName(cIdx) + fmt.Sprintf("%d", rNum)
			b.WriteString(fmt.Sprintf(`<c r="%s" t="inlineStr" s="%d"><is><t>%s</t></is></c>`, ref, cell.Style, escapeXML(cell.Value)))
		}
		b.WriteString(`</row>`)
	}
	b.WriteString(`</sheetData></worksheet>`)
	return b.String()
}

func colName(idx int) string {
	name := ""
	for idx >= 0 {
		name = string(rune('A'+(idx%26))) + name
		idx = idx/26 - 1
	}
	return name
}

func escapeXML(s string) string {
	var buf bytes.Buffer
	_ = xml.EscapeText(&buf, []byte(s))
	return buf.String()
}
