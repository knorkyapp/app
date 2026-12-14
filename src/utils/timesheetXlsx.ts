import type { SheetRow } from '@/utils/timesheet'
import { zipStored } from '@/utils/zip'

/** Every word the spreadsheet shows, translated by the screen that makes it. */
export interface TimesheetLabels {
  title: string
  sheetName: string
  name: string
  client: string
  clientName: string
  day: string
  start: string
  end: string
  breakMinutes: string
  hours: string
  tasks: string
  total: string
  signature: string
  signatureClient: string
  /** "Mo 01.03." for each row */
  dayLabel: (row: SheetRow) => string
}

function xml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// Styles, by their index in cellXfs below.
const S = {
  text: 0,
  title: 1,
  head: 2,
  time: 3,
  hours: 4,
  weekend: 5,
  weekendTime: 6,
  weekendHours: 7,
  total: 8,
  cell: 9,
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="hh:mm"/><numFmt numFmtId="165" formatCode="0.00"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3ECF7"/></patternFill></fill></fills>
<borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="10">
<xf/>
<xf fontId="1" applyFont="1"/>
<xf fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" borderId="1" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="165" borderId="1" applyNumberFormat="1" applyBorder="1"/>
<xf fillId="2" borderId="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fillId="2" borderId="1" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fillId="2" borderId="1" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fontId="2" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf borderId="1" applyBorder="1"/>
</cellXfs>
</styleSheet>`

function text(ref: string, value: string, style: number = S.text): string {
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(value)}</t></is></c>`
}
function num(ref: string, value: number | null, style: number): string {
  return value === null
    ? `<c r="${ref}" s="${style}"/>`
    : `<c r="${ref}" s="${style}"><v>${value}</v></c>`
}
function formula(ref: string, f: string, style: number): string {
  return `<c r="${ref}" s="${style}"><f>${xml(f)}</f></c>`
}

function dayRow(r: number, row: SheetRow, labels: TimesheetLabels): string {
  const w = row.weekend
  const worked = row.startMin !== null
  // times are fractions of a day; an end past midnight is over 1 and shows the clock time
  return (
    `<row r="${r}">` +
    text(`A${r}`, labels.dayLabel(row), w ? S.weekend : S.cell) +
    num(`B${r}`, worked ? row.startMin! / 1440 : null, w ? S.weekendTime : S.time) +
    num(`C${r}`, worked ? row.endMin! / 1440 : null, w ? S.weekendTime : S.time) +
    num(`D${r}`, worked && row.breakMin > 0 ? row.breakMin : null, w ? S.weekend : S.cell) +
    formula(
      `E${r}`,
      `IF(AND(B${r}<>"",C${r}<>""),MOD(C${r}-B${r},1)*24-N(D${r})/60,"")`,
      w ? S.weekendHours : S.hours,
    ) +
    text(`F${r}`, row.tasks.join(', '), w ? S.weekend : S.cell) +
    '</row>'
  )
}

/** The worksheet: one row per day; column E works out each day's hours, the last row the month's. */
export function timesheetSheetXml(rows: SheetRow[], labels: TimesheetLabels): string {
  const heads = [
    labels.day,
    labels.start,
    labels.end,
    labels.breakMinutes,
    labels.hours,
    labels.tasks,
  ]
  const out: string[] = [
    `<row r="1">${text('A1', labels.title, S.title)}</row>`,
    `<row r="2">${text('A2', labels.name)}</row>`,
    `<row r="3">${text('A3', labels.client)}${text('B3', labels.clientName)}</row>`,
    `<row r="5">${heads.map((h, i) => text(`${'ABCDEF'[i]}5`, h, S.head)).join('')}</row>`,
  ]
  rows.forEach((row, i) => out.push(dayRow(6 + i, row, labels)))
  const last = 5 + rows.length
  const totalRow = last + 1
  out.push(
    `<row r="${totalRow}">${text(`D${totalRow}`, labels.total, S.head)}${formula(`E${totalRow}`, `SUM(E6:E${last})`, S.total)}</row>`,
    `<row r="${totalRow + 3}">${text(`A${totalRow + 3}`, labels.signature)}${text(`D${totalRow + 3}`, labels.signatureClient)}</row>`,
  )
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<cols><col min="1" max="1" width="14" customWidth="1"/><col min="2" max="3" width="10" customWidth="1"/><col min="4" max="4" width="13" customWidth="1"/><col min="5" max="5" width="10" customWidth="1"/><col min="6" max="6" width="50" customWidth="1"/></cols>
<sheetData>${out.join('')}</sheetData>
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"/>
</worksheet>`
}

/** The whole .xlsx file. */
export function timesheetXlsx(rows: SheetRow[], labels: TimesheetLabels): Uint8Array {
  // Excel refuses sheet names over 31 characters or with []:*?/\
  const sheetName = labels.sheetName.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31)
  return zipStored([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheetName)}" sheetId="1" r:id="rId1"/></sheets><calcPr fullCalcOnLoad="1"/></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', data: STYLES },
    { name: 'xl/worksheets/sheet1.xml', data: timesheetSheetXml(rows, labels) },
  ])
}
