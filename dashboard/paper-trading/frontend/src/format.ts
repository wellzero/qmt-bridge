/** 展示格式化工具。 */

export function fmtMoney(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return '—'
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function fmtMoney0(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return '—'
  return Math.round(v).toLocaleString('en-US')
}

export function fmtSigned(v: number | null | undefined, digits = 2): string {
  if (v == null || !isFinite(v)) return '—'
  return (v >= 0 ? '+' : '') + v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function fmtPct(rate: number | null | undefined, digits = 2): string {
  if (rate == null || !isFinite(rate)) return '—'
  return `${(rate * 100).toFixed(digits)}%`
}

export function fmtSignedPct(rate: number | null | undefined, digits = 2): string {
  if (rate == null || !isFinite(rate)) return '—'
  const pct = rate * 100
  return (pct >= 0 ? '+' : '') + pct.toFixed(digits) + '%'
}

/** 盈亏着色 CSS 类。 */
export function pnlClass(v: number | null | undefined): string {
  if (v == null || !isFinite(v) || v === 0) return ''
  return v > 0 ? 'pos' : 'neg'
}

export function fmtDate(yyyymmdd: string | null | undefined): string {
  if (!yyyymmdd || yyyymmdd.length !== 8) return yyyymmdd ? String(yyyymmdd) : '—'
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return String(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function fmtTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return String(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 去掉 _paper 后缀的短账户名。 */
export function shortAccountName(accountId: string): string {
  return accountId.endsWith('_paper') ? accountId.slice(0, -'_paper'.length) : accountId
}
