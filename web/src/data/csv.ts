// CSV (RFC 4180) for files people open in a spreadsheet.

/** A cell a spreadsheet would read as a formula starts with a quote mark instead. */
const FORMULA = /^[=+@\t\r]|^-(?!\d+(\.\d+)?$)/

export function csvCell(raw: string): string {
  const text = raw.replaceAll('\u00a0', ' ').replaceAll('\u2060', '') // what keeps a line together on the site is not for a file
  const v = FORMULA.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v
}

/** Rows as CSV text, lines ending in CRLF. */
export const csv = (rows: string[][]): string => rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'

/** Offer text as a file download (a byte-order mark lets spreadsheets read it as UTF-8). */
export function download(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
