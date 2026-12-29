/** Millisecond-precision time helpers for chunk / section timestamps. */

/** Round to whole milliseconds. */
export function roundMs(n: number): number {
  return Math.round(n * 1000) / 1000
}

/** "12.345" — seconds with milliseconds. */
export function fmtMs(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0.000'
  return roundMs(n).toFixed(3)
}

/** Parse a typed seconds value; returns null when not a number. */
export function parseSec(raw: string): number | null {
  const t = raw.trim().replace(',', '.')
  if (t === '' || t === '.') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
