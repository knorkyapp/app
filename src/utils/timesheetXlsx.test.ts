// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { crc32, zipStored } from './zip'
import { timesheetSheetXml, timesheetXlsx, type TimesheetLabels } from './timesheetXlsx'
import type { SheetRow } from './timesheet'

const labels: TimesheetLabels = {
  title: 'Stundenzettel März 2027',
  sheetName: 'März 2027',
  name: 'Name:',
  client: 'Kunde:',
  clientName: 'Acme & Co <GmbH>',
  day: 'Tag',
  start: 'Beginn',
  end: 'Ende',
  breakMinutes: 'Pause (Min.)',
  hours: 'Stunden',
  tasks: 'Tätigkeiten',
  total: 'Summe',
  signature: 'Datum, Unterschrift',
  signatureClient: 'Datum, Unterschrift Kunde',
  dayLabel: (row) => row.date,
}

const empty = (date: string, weekend = false): SheetRow => ({
  date,
  weekday: 1,
  weekend,
  startMin: null,
  endMin: null,
  breakMin: 0,
  workedMin: 0,
  tasks: [],
})
const worked: SheetRow = {
  date: '2027-03-01',
  weekday: 1,
  weekend: false,
  startMin: 8 * 60,
  endMin: 16 * 60 + 30,
  breakMin: 30,
  workedMin: 480,
  tasks: ['Build', 'Design'],
}

describe('zip', () => {
  it('crc32 matches the known value', () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686)
  })

  it('has a local header per file and an end record that counts them', () => {
    const zip = zipStored([
      { name: 'a.txt', data: 'eins' },
      { name: 'b.txt', data: 'zwei' },
    ])
    const view = new DataView(zip.buffer)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    const end = zip.length - 22
    expect(view.getUint32(end, true)).toBe(0x06054b50)
    expect(view.getUint16(end + 10, true)).toBe(2)
    expect(view.getUint32(view.getUint32(end + 16, true), true)).toBe(0x02014b50)
  })
})

describe('timesheet spreadsheet', () => {
  it('fills a worked day with times as fractions of a day, the break in minutes and the tasks', () => {
    const sheet = timesheetSheetXml([worked, empty('2027-03-02')], labels)
    expect(sheet).toContain('<c r="B6" s="3"><v>0.3333333333333333</v></c>')
    expect(sheet).toContain('<c r="C6" s="3"><v>0.6875</v></c>')
    expect(sheet).toContain('<c r="D6" s="9"><v>30</v></c>')
    expect(sheet).toContain('Build, Design')
    // an empty day has empty cells, and still the formula
    expect(sheet).toContain('<c r="B7" s="3"/>')
    expect(sheet).toMatch(
      /<c r="E7" s="4"><f>IF\(AND\(B7&lt;&gt;&quot;&quot;,C7&lt;&gt;&quot;&quot;\)/,
    )
    expect(sheet).toContain('<f>SUM(E6:E7)</f>')
  })

  it('escapes the client name', () => {
    expect(timesheetSheetXml([], labels)).toContain('Acme &amp; Co &lt;GmbH&gt;')
  })

  it('greys weekends', () => {
    expect(timesheetSheetXml([empty('2027-03-06', true)], labels)).toContain('<c r="B6" s="6"/>')
  })

  it('makes a zip with the workbook parts and a sheet name Excel accepts', () => {
    const file = timesheetXlsx([worked], {
      ...labels,
      sheetName: 'A/B: a very long client name that goes on',
    })
    const text = new TextDecoder().decode(file)
    for (const part of [
      '[Content_Types].xml',
      'xl/workbook.xml',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ])
      expect(text).toContain(part)
    expect(text).toContain('<sheet name="A B  a very long client name th"')
  })
})

describe('timesheet spreadsheet breaks', () => {
  it('leaves the break empty on a day without one', () => {
    const sheet = timesheetSheetXml([{ ...worked, breakMin: 0 }], labels)
    expect(sheet).toContain('<c r="D6" s="9"/>')
  })
})
