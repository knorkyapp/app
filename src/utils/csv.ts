/** Quote a single CSV field per RFC 4180 (only when it contains "," '"' or newlines). */
function field(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Serialize a grid of string cells to CSV text (CRLF line endings, RFC 4180 quoting). */
export function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map(field).join(',')).join('\r\n')
}
