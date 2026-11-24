/** Keep untrusted text literal when the export is opened in a spreadsheet. */
export function csvCell(value: string | number): string {
  if (typeof value === 'number') return String(value)
  const formulaLike = /^[\s\u0000-\u001f\u007f-\u009f]*[=+@＝＋－＠-]/u.test(value)
  const text = formulaLike ? "'" + value : value
  return /[",\r\n]/u.test(text) ? '"' + text.replace(/"/gu, '""') + '"' : text
}
