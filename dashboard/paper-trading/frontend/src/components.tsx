import { useMemo, useState } from 'react'

export interface Column<T> {
  key: keyof T & string
  label: string
  /** 输出文本；缺省直接 String(value) */
  format?: (row: T) => string
  /** 排序键；缺省按 format 文本 */
  sortValue?: (row: T) => number | string | null
  align?: 'left' | 'right'
  tdClass?: (row: T) => string
  thClass?: string
}

interface DataTableProps<T> {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  selectedKey?: string | null
  defaultSortKey?: keyof T & string
  defaultSortDesc?: boolean
  maxHeight?: number
  emptyText?: string
}

/** 通用可排序表格（点击表头切换升降序；点击行回调）。 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  selectedKey,
  defaultSortKey,
  defaultSortDesc = false,
  maxHeight,
  emptyText = '暂无数据',
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey ?? null)
  const [sortDesc, setSortDesc] = useState(defaultSortDesc)

  const sorted = useMemo(() => {
    if (!sortKey) return rows
    const col = columns.find((c) => c.key === sortKey)
    if (!col) return rows
    const get = col.sortValue ?? ((row: T) => {
      const v = row[col.key]
      if (v == null) return null
      if (typeof v === 'number') return v
      if (typeof v === 'boolean') return v ? 1 : 0
      const n = Number(v)
      return isNaN(n) ? String(v) : n
    })
    return [...rows].sort((a, b) => {
      const va = get(a)
      const vb = get(b)
      if (va == null && vb == null) return 0
      if (va == null) return 1
      if (vb == null) return -1
      const cmp =
        typeof va === 'string' || typeof vb === 'string'
          ? String(va).localeCompare(String(vb))
          : va - vb
      return sortDesc ? -cmp : cmp
    })
  }, [rows, columns, sortKey, sortDesc])

  const toggleSort = (key: string) => {
    if (sortKey === key) setSortDesc((d) => !d)
    else {
      setSortKey(key)
      setSortDesc(false)
    }
  }

  return (
    <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined}>
      <table className="data-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                className={`${c.align === 'right' ? 'num' : ''} ${c.thClass ?? ''} ${sortKey === c.key ? 'sorted' : ''}`}
                onClick={() => toggleSort(c.key)}
              >
                {c.label}
                {sortKey === c.key && <span className="sort-arrow">{sortDesc ? ' ▼' : ' ▲'}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const key = rowKey(row)
            return (
              <tr
                key={key}
                className={onRowClick ? 'clickable' : ''}
                data-selected={selectedKey === key || undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={`${c.align === 'right' ? 'num' : ''} ${c.tdClass?.(row) ?? ''}`}
                  >
                    {c.format ? c.format(row) : String(row[c.key] ?? '—')}
                  </td>
                ))}
              </tr>
            )
          })}
          {sorted.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="empty">
                {emptyText}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

export function MetricCard({
  label,
  value,
  sub,
  subClass,
}: {
  label: string
  value: string
  sub?: string
  subClass?: string
}) {
  return (
    <div className="metric-card">
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      {sub && <div className={`metric-sub ${subClass ?? ''}`}>{sub}</div>}
    </div>
  )
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="section-title">{children}</h3>
}

export function Loading({ text = '加载中…' }: { text?: string }) {
  return <div className="notice">{text}</div>
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  return <div className="notice error">⚠️ {error instanceof Error ? error.message : String(error)}</div>
}
