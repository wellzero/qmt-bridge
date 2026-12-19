import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, loadSetting } from '../api'
import { Column, DataTable, ErrorBox, Loading, MetricCard, SectionTitle } from '../components'
import { AccountDetailView } from '../components/AccountDetail'
import type { ControlsResponse, LogPageResponse, LogRow, RejectedRow, StatusRow } from '../types'
import { fmtDate, fmtDateTime, fmtMoney, fmtPct, fmtSigned, fmtTimeShort, pnlClass, shortAccountName } from '../format'

const REFRESH_OPTIONS: Record<string, number> = { '30 秒': 30, '1 分钟': 60, '5 分钟': 300 }

const PROCESS_DEAD = '🔴 疑似停跑'

// 控制面板排序：运行中优先，其次 PID 异常，最后已停止
const CTRL_ORDER: Record<string, number> = { RUNNING: 0, DEAD_PID_FILE: 1, BAD_PID_FILE: 2, STOPPED: 3 }

interface Alert {
  level: 'error' | 'warning' | 'info'
  title: string
  kind: 'rejected' | 'stale' | 'log_tail' | 'log_errors' | 'plain'
  account_id?: string
  log_file?: string
}

export default function StatusPage() {
  const logDir = () => loadSetting('logDir')

  const [activeDays, setActiveDays] = useState(7)
  const [staleDays, setStaleDays] = useState(14)
  const [aliveMinutes, setAliveMinutes] = useState(10)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [refreshLabel, setRefreshLabel] = useState('1 分钟')

  const [statusRows, setStatusRows] = useState<StatusRow[] | null>(null)
  const [rejected, setRejected] = useState<RejectedRow[]>([])
  const [logRows, setLogRows] = useState<LogRow[]>([])
  const [logsExist, setLogsExist] = useState(true)
  const [controls, setControls] = useState<ControlsResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)

  const [selectedAccount, setSelectedAccount] = useState<string | null>(null)
  // null 表示未动过筛选（显示全部）；空数组表示用户主动取消全部
  const [statusFilter, setStatusFilter] = useState<string[] | null>(null)
  const [logSearch, setLogSearch] = useState('')
  const [selectedLog, setSelectedLog] = useState<string | null>(null)
  const [openAlerts, setOpenAlerts] = useState<Set<number>>(new Set())

  const load = useCallback(() => {
    setError(null)
    Promise.all([
      api.statusAccounts(activeDays),
      logDir() ? api.statusLogs(logDir(), aliveMinutes) : Promise.resolve({ exists: false, rows: [] }),
      api.controls(),
    ])
      .then(([st, lg, ctrl]) => {
        setStatusRows(st.rows)
        setRejected(st.rejected)
        setLogRows(lg.rows)
        setLogsExist(lg.exists)
        setControls(ctrl)
        setUpdatedAt(new Date())
      })
      .catch((e) => setError(e))
  }, [activeDays, aliveMinutes])

  useEffect(() => {
    load()
    window.addEventListener('pt-settings-changed', load)
    return () => window.removeEventListener('pt-settings-changed', load)
  }, [load])

  useEffect(() => {
    if (!autoRefresh) return
    const secs = REFRESH_OPTIONS[refreshLabel] ?? 60
    const timer = setInterval(load, secs * 1000)
    return () => clearInterval(timer)
  }, [autoRefresh, refreshLabel, load])

  const alerts = useMemo(() => computeAlerts(statusRows, logRows, staleDays), [statusRows, logRows, staleDays])

  if (error && statusRows === null) return <ErrorBox error={error} />
  if (statusRows === null) return <Loading />

  // 日志 ↔ 账户关联
  const logByAccount = new Map<string, LogRow>()
  const stemByAccount = new Map<string, string>()
  for (const row of logRows) {
    if (row.account_id) {
      logByAccount.set(row.account_id, row)
      stemByAccount.set(row.account_id, row.log_file.replace(/\.log$/, ''))
    }
  }

  const accountToStem = stemByAccount
  const controlsByStem = new Map((controls?.controls ?? []).map((c) => [c.stem, c]))
  const stemToAccount = new Map<string, string>()
  for (const [aid, stem] of stemByAccount) stemToAccount.set(stem, aid)

  const todayTraded = statusRows.filter((r) => r.orders_today > 0).length
  const todayRejected = statusRows.filter((r) => r.rejected_today > 0).length
  const neverTraded = statusRows.filter((r) => r.status === '⚪ 未交易').length
  const disabled = statusRows.filter((r) => r.status === '🚫 已停用').length
  const runningLogs = logRows.filter((r) => r.process_status !== PROCESS_DEAD).length

  const allStatuses = [...new Set(statusRows.map((r) => r.status))]
  const effectiveFilter = statusFilter ?? allStatuses
  const filteredRows = statusRows.filter((r) => effectiveFilter.includes(r.status))

  const toggleAlert = (i: number) =>
    setOpenAlerts((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })

  const keyword = logSearch.trim().toLowerCase()
  const filteredLogs = keyword
    ? logRows.filter(
        (r) =>
          r.log_file.toLowerCase().includes(keyword) ||
          (r.account_id ?? '').toLowerCase().includes(keyword),
      )
    : logRows

  return (
    <div>
      <h2 className="page-title">🩺 Account Status</h2>
      <p className="page-caption">
        监控模拟交易账户与策略进程的运行状态；{updatedAt ? `数据更新于 ${fmtDateTime(updatedAt.toISOString())}` : ''}
      </p>

      {error ? <ErrorBox error={error} /> : null}

      <div className="toolbar">
        <div className="field" style={{ width: 120 }}>
          <label>近期活跃天数</label>
          <input type="number" min={1} max={365} value={activeDays} onChange={(e) => setActiveDays(Number(e.target.value) || 7)} />
        </div>
        <div className="field" style={{ width: 120 }}>
          <label>无交易提醒天数</label>
          <input type="number" min={1} max={365} value={staleDays} onChange={(e) => setStaleDays(Number(e.target.value) || 14)} />
        </div>
        <div className="field" style={{ width: 130 }}>
          <label>进程存活阈值（分钟）</label>
          <input type="number" min={1} max={1440} value={aliveMinutes} onChange={(e) => setAliveMinutes(Number(e.target.value) || 10)} />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 16 }}>
          <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
          自动刷新
        </label>
        <div className="field" style={{ width: 110 }}>
          <label>刷新间隔</label>
          <select value={refreshLabel} onChange={(e) => setRefreshLabel(e.target.value)} disabled={!autoRefresh}>
            {Object.keys(REFRESH_OPTIONS).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </div>
        <button onClick={load} style={{ marginTop: 16 }}>刷新数据</button>
      </div>

      <SectionTitle>总览</SectionTitle>
      <div className="cards">
        <MetricCard label="账户总数" value={String(statusRows.length)} />
        <MetricCard label="今日交易" value={String(todayTraded)} />
        <MetricCard label="今日废单" value={String(todayRejected)} />
        <MetricCard label="未交易" value={String(neverTraded)} />
        <MetricCard label="已停用" value={String(disabled)} />
        <MetricCard label="运行中进程" value={logRows.length ? `${runningLogs}/${logRows.length}` : '—'} />
      </div>

      <SectionTitle>告警（点击条目展开详情，区域可滚动浏览全部）</SectionTitle>
      {alerts.length === 0 ? (
        <div className="notice ok">全部账户与策略进程运行正常 ✅</div>
      ) : (
        <div className="alerts-scroll">
          {alerts.map((alert, i) => (
            <div className="alert-item" key={i} data-level={alert.level}>
              <div className="alert-head" onClick={() => toggleAlert(i)}>
                <span>
                  {{ error: '🔴', warning: '🟡', info: '🔵' }[alert.level]} {alert.title}
                </span>
                <span>{openAlerts.has(i) ? '▲' : '▼'}</span>
              </div>
              {openAlerts.has(i) && (
                <div className="alert-body">
                  <AlertDetail alert={alert} rejected={rejected} statusRows={statusRows} logByAccount={logByAccount} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <SectionTitle>
        账户状态（显示 {filteredRows.length}/{statusRows.length} 个账户，点击行查看账户详情）
      </SectionTitle>
      <div className="toolbar">
        {allStatuses.map((s) => (
          <label key={s} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={effectiveFilter.includes(s)}
              onChange={(e) =>
                setStatusFilter(
                  e.target.checked
                    ? [...new Set([...effectiveFilter, s])]
                    : effectiveFilter.filter((x) => x !== s),
                )
              }
            />
            {s}
          </label>
        ))}
        <button onClick={() => setStatusFilter([])}>重置筛选</button>
      </div>
      <StatusTable
        rows={filteredRows}
        logByAccount={logByAccount}
        selected={selectedAccount}
        onSelect={setSelectedAccount}
      />

      {selectedAccount && (
        <>
          <SectionTitle>账户详情</SectionTitle>
          <AccountDetailView accountId={selectedAccount} />
          {(() => {
            const stem = accountToStem.get(selectedAccount)
            if (!stem) {
              return controls && !controls.available ? null : (
                <div className="notice">该账户未关联策略日志，无法定位对应策略进程</div>
              )
            }
            return (
              <div className="panel">
                <h4 style={{ marginTop: 0 }}>⚙️ 策略进程控制：{stem}</h4>
                <ControlButtons stem={stem} control={controlsByStem.get(stem)} onDone={load} />
                {controls && !controlsByStem.has(stem) && (
                  <p className="page-caption">该策略不在编排脚本管理列表内，无法通过按钮控制</p>
                )}
              </div>
            )
          })()}
        </>
      )}

      <SectionTitle>⚙️ 进程控制（逐个策略 启动 / 停止 / 重启）</SectionTitle>
      {controls && !controls.available ? (
        <div className="notice warn">未找到编排脚本 {controls.orchestrator}，进程控制不可用</div>
      ) : controls ? (
        <>
          <p className="page-caption">
            共 {controls.controls.length} 个策略，运行中 {controls.controls.filter((c) => c.status === 'RUNNING').length} 个；按 PID
            文件操作，与 run_all_paper_tests.py 命令行行为一致
          </p>
          <div className="ctrl-grid">
            <div className="ctrl-row header">
              <span>策略（关联账户）</span>
              <span>进程状态</span>
              <span />
              <span />
              <span />
            </div>
            {[...controls.controls]
              .sort((a, b) => (CTRL_ORDER[a.status] ?? 4) - (CTRL_ORDER[b.status] ?? 4) || a.stem.localeCompare(b.stem))
              .map((c) => (
                <div className="ctrl-row" key={c.stem}>
                  <span className="stem" title={c.stem}>
                    {c.stem}
                    {stemToAccount.get(c.stem) ? ` ｜ ${stemToAccount.get(c.stem)}` : ''}
                  </span>
                  <span>{controlStatusLabel(c.status, c.pid)}</span>
                  <ControlButtons stem={c.stem} control={c} onDone={load} compact />
                </div>
              ))}
          </div>
        </>
      ) : (
        <Loading />
      )}

      <SectionTitle>策略进程（按日志判定）</SectionTitle>
      {!logsExist ? (
        <div className="notice warn">日志目录不存在：{logDir() || '（未配置）'}，可在左侧边栏配置</div>
      ) : logRows.length === 0 ? (
        <div className="notice">目录 {logDir()} 下没有 *.log 文件</div>
      ) : (
        <>
          <div className="toolbar">
            <div className="field" style={{ minWidth: 260 }}>
              <label>搜索日志文件 / 关联账户（留空显示全部）</label>
              <input type="text" value={logSearch} placeholder="如 alpha191、factor、etf" onChange={(e) => setLogSearch(e.target.value)} />
            </div>
            <span className="page-caption" style={{ marginTop: 16 }}>
              显示 {filteredLogs.length}/{logRows.length} 个日志，点击行翻页浏览完整日志
            </span>
          </div>
          <LogTable rows={filteredLogs} selected={selectedLog} onSelect={setSelectedLog} />
        </>
      )}

      {selectedLog && <LogViewer logFile={selectedLog} />}
    </div>
  )
}

// ── 告警计算（与 dashboard 旧版 account_status.py 口径一致）────────────────

function computeAlerts(rows: StatusRow[] | null, logRows: LogRow[], staleDays: number): Alert[] {
  if (!rows) return []
  const alerts: Alert[] = []
  for (const r of rows) {
    if (r.rejected_today > 0) {
      alerts.push({
        level: 'error',
        title: `${r.account_id} 今日 ${r.rejected_today} 笔废单（累计 ${r.rejected_total} 笔），策略可能想买但资金不足`,
        kind: 'rejected',
        account_id: r.account_id,
      })
    }
  }
  for (const r of rows) {
    if (r.days_since_trade != null && r.days_since_trade > staleDays && r.position_count > 0) {
      alerts.push({
        level: 'warning',
        title: `${r.account_id} 已 ${r.days_since_trade} 天无交易，仍有 ${r.position_count} 只持仓（低频策略属正常，也可能是引擎停跑）`,
        kind: 'stale',
        account_id: r.account_id,
      })
    }
  }
  for (const r of logRows) {
    if (r.process_status === PROCESS_DEAD) {
      alerts.push({
        level: 'error',
        title: `策略进程疑似停跑：${r.log_file}（最后写入 ${Math.floor(r.minutes_idle)} 分钟前）`,
        kind: 'log_tail',
        log_file: r.log_file,
      })
    }
  }
  for (const r of logRows) {
    if (r.recent_errors > 0) {
      alerts.push({
        level: 'warning',
        title: `${r.log_file}${r.account_id ? `（${r.account_id}）` : ''} 日志近期有 ${r.recent_errors} 条错误`,
        kind: 'log_errors',
        log_file: r.log_file,
      })
    }
  }
  for (const r of logRows) {
    if (r.process_status !== PROCESS_DEAD && !r.account_id) {
      alerts.push({
        level: 'info',
        title: `${r.log_file} 在运行但未关联任何模拟账户（尚未注册或未交易）`,
        kind: 'plain',
      })
    }
  }
  return alerts
}

// ── 告警详情 ────────────────────────────────────────────────────────────────

function AlertDetail({
  alert,
  rejected,
  statusRows,
  logByAccount,
}: {
  alert: Alert
  rejected: RejectedRow[]
  statusRows: StatusRow[]
  logByAccount: Map<string, LogRow>
}) {
  if (alert.kind === 'rejected' && alert.account_id) {
    const rows = rejected.filter((r) => r.account_id === alert.account_id)
    const columns: Column<RejectedRow>[] = [
      { key: 'account_id', label: '账户 ID' },
      { key: 'trade_date', label: '日期', align: 'right', format: (r) => fmtDate(r.trade_date) },
      { key: 'order_time', label: '时间', align: 'right' },
      { key: 'stock_code', label: '股票代码' },
      { key: 'order_volume', label: '委托量', align: 'right' },
      { key: 'status_msg', label: '原因' },
    ]
    return <DataTable columns={columns} rows={rows} rowKey={(r) => `${r.trade_date}-${r.order_time}-${r.stock_code}`} />
  }
  if (alert.kind === 'stale' && alert.account_id) {
    const row = statusRows.find((r) => r.account_id === alert.account_id)
    if (!row) return null
    const log = logByAccount.get(alert.account_id)
    return (
      <div>
        <p>
          最后交易：<b>{row.last_trade_date}</b>（{row.days_since_trade} 天前）
          <br />
          持仓 <b>{row.position_count}</b> 只，市值 {fmtMoney(row.market_value)}
          <br />
          总资产 {fmtMoney(row.total_asset)}，总盈亏 {fmtSigned(row.total_pnl)}
        </p>
        {log ? (
          <>
            <p>
              策略进程：<b>{log.process_status}</b>（日志 {log.log_file} 最后写入 {Math.floor(log.minutes_idle)} 分钟前）
            </p>
            <LogTailView logFile={log.log_file} lines={30} />
          </>
        ) : (
          <p>未找到该账户对应的策略日志，无法判定进程是否存活</p>
        )}
        <p className="page-caption">完整持仓与委托明细：在下方「账户状态」表点击该账户行查看</p>
      </div>
    )
  }
  if (alert.kind === 'log_tail' && alert.log_file) {
    return <LogTailView logFile={alert.log_file} lines={30} />
  }
  if (alert.kind === 'log_errors' && alert.log_file) {
    return <LogTailView logFile={alert.log_file} lines={10} errorsOnly />
  }
  return null
}

function LogTailView({ logFile, lines, errorsOnly = false }: { logFile: string; lines: number; errorsOnly?: boolean }) {
  const [content, setContent] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let cancelled = false
    api
      .logTail(loadSetting('logDir'), logFile, lines, errorsOnly)
      .then((r) => !cancelled && setContent(r.lines.join('\n')))
      .catch((e) => !cancelled && setError(e))
    return () => {
      cancelled = true
    }
  }, [logFile, lines, errorsOnly])

  if (error) return <ErrorBox error={error} />
  if (content === null) return <Loading />
  if (!content) return <div className="notice">没有匹配的日志行</div>
  return (
    <>
      <p className="page-caption">{logFile} 末尾日志</p>
      <pre className="log-view">{content}</pre>
    </>
  )
}

// ── 账户状态表 ──────────────────────────────────────────────────────────────

function StatusTable({
  rows,
  logByAccount,
  selected,
  onSelect,
}: {
  rows: StatusRow[]
  logByAccount: Map<string, LogRow>
  selected: string | null
  onSelect: (id: string) => void
}) {
  const withProc = rows.map((r) => ({
    ...r,
    process: logByAccount.get(r.account_id)?.process_status ?? '— 无日志',
  }))

  const columns: Column<(typeof withProc)[number]>[] = [
    { key: 'status', label: '状态' },
    { key: 'account_id', label: '账户 ID' },
    { key: 'process', label: '进程' },
    { key: 'orders_today', label: '今日委托', align: 'right', sortValue: (r) => r.orders_today },
    { key: 'filled_today', label: '今日成交', align: 'right', sortValue: (r) => r.filled_today },
    { key: 'rejected_today', label: '今日废单', align: 'right', sortValue: (r) => r.rejected_today },
    { key: 'rejected_total', label: '累计废单', align: 'right', sortValue: (r) => r.rejected_total },
    { key: 'position_count', label: '持仓数', align: 'right', sortValue: (r) => r.position_count },
    { key: 'last_trade_date', label: '最后交易', align: 'right', format: (r) => fmtDate(r.last_trade_date ?? '') },
    { key: 'days_since_trade', label: '无交易天数', align: 'right', sortValue: (r) => r.days_since_trade ?? -1 },
    { key: 'last_write', label: '数据更新', align: 'right', sortValue: (r) => (r.last_write ? Date.parse(r.last_write as string) : 0), format: (r) => fmtTimeShort(r.last_write as string) },
    { key: 'cash', label: '可用资金', align: 'right', sortValue: (r) => r.cash, format: (r) => fmtMoney(r.cash) },
    { key: 'market_value', label: '持仓市值', align: 'right', sortValue: (r) => r.market_value, format: (r) => fmtMoney(r.market_value) },
    { key: 'total_asset', label: '总资产', align: 'right', sortValue: (r) => r.total_asset, format: (r) => fmtMoney(r.total_asset) },
    { key: 'total_pnl', label: '总盈亏', align: 'right', sortValue: (r) => r.total_pnl, format: (r) => fmtSigned(r.total_pnl), tdClass: (r) => pnlClass(r.total_pnl) },
    { key: 'total_return_rate', label: '收益率', align: 'right', sortValue: (r) => r.total_return_rate, format: (r) => fmtPct(r.total_return_rate), tdClass: (r) => pnlClass(r.total_return_rate) },
  ]

  return (
    <DataTable
      columns={columns}
      rows={withProc}
      rowKey={(r) => r.account_id}
      onRowClick={(r) => onSelect(r.account_id)}
      selectedKey={selected}
      maxHeight={900}
    />
  )
}

// ── 进程控制按钮 ────────────────────────────────────────────────────────────

function controlStatusLabel(status: string, pid: number | null): string {
  if (status === 'RUNNING') return `🟢 运行中 (pid ${pid})`
  if (status === 'DEAD_PID_FILE') return '🟠 进程已退出（PID 残留）'
  if (status === 'BAD_PID_FILE') return '🟠 PID 文件损坏'
  if (status === 'STOPPED') return '⚪ 已停止'
  return status
}

function ControlButtons({
  stem,
  control,
  onDone,
  compact = false,
}: {
  stem: string
  control?: { status: string; pid: number | null }
  onDone: () => void
  compact?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const status = control?.status ?? 'NOT_MANAGED'
  const isRunning = status === 'RUNNING'
  const hasPidFile = ['RUNNING', 'DEAD_PID_FILE', 'BAD_PID_FILE'].includes(status)

  const act = (action: string) => {
    setBusy(true)
    api
      .controlAction(stem, action)
      .then(() => onDone())
      .catch(() => onDone())
      .finally(() => setBusy(false))
  }

  const btnStyle = compact ? { padding: '4px 8px', fontSize: 12 } : undefined
  return (
    <span style={{ display: 'flex', gap: 6 }}>
      <button style={btnStyle} disabled={busy || isRunning || !control} onClick={() => act('start')} title="启动">
        ▶ 启动
      </button>
      <button style={btnStyle} disabled={busy || !hasPidFile || !control} onClick={() => act('stop')} title="停止">
        ⏹ 停止
      </button>
      <button style={btnStyle} disabled={busy || !hasPidFile || !control} onClick={() => act('restart')} title="重启">
        🔄 重启
      </button>
    </span>
  )
}

// ── 策略进程表与日志浏览 ────────────────────────────────────────────────────

function LogTable({
  rows,
  selected,
  onSelect,
}: {
  rows: LogRow[]
  selected: string | null
  onSelect: (name: string) => void
}) {
  const columns: Column<LogRow>[] = [
    { key: 'process_status', label: '进程状态' },
    { key: 'log_file', label: '日志文件' },
    { key: 'account_id', label: '关联账户', format: (r) => r.account_id ?? '—' },
    { key: 'minutes_idle', label: '闲置分钟', align: 'right', sortValue: (r) => r.minutes_idle, format: (r) => r.minutes_idle.toFixed(1) },
    { key: 'last_write', label: '最后写入', align: 'right', sortValue: (r) => Date.parse(r.last_write as string), format: (r) => fmtTimeShort(r.last_write as string) },
    { key: 'last_log_time', label: '最后日志时间', align: 'right', sortValue: (r) => (r.last_log_time ? Date.parse(r.last_log_time as string) : 0), format: (r) => fmtTimeShort(r.last_log_time as string) },
    { key: 'recent_errors', label: '近期错误数', align: 'right', sortValue: (r) => r.recent_errors },
    { key: 'size_mb', label: '大小 (MB)', align: 'right', sortValue: (r) => r.size_mb, format: (r) => r.size_mb.toFixed(1) },
    { key: 'last_error', label: '最近错误', format: (r) => (r.last_error ? r.last_error.slice(0, 120) : '—') },
  ]
  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.log_file}
      onRowClick={(r) => onSelect(r.log_file)}
      selectedKey={selected}
      maxHeight={1100}
    />
  )
}

/** 日志分页浏览：第 1 页为最新一页。 */
function LogViewer({ logFile }: { logFile: string }) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(500)
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [data, setData] = useState<LogPageResponse | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    setPage(1)
  }, [logFile, pageSize, errorsOnly])

  useEffect(() => {
    let cancelled = false
    setError(null)
    api
      .logPage(loadSetting('logDir'), logFile, page, pageSize, errorsOnly)
      .then((r) => !cancelled && setData(r))
      .catch((e) => !cancelled && setError(e))
    return () => {
      cancelled = true
    }
  }, [logFile, page, pageSize, errorsOnly])

  return (
    <div className="panel" style={{ marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>📄 日志详情：{logFile}</h3>
      {error ? <ErrorBox error={error} /> : null}
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="toolbar">
            <div className="field" style={{ width: 140 }}>
              <label>每页行数</label>
              <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
                {[100, 500, 2000].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 16 }}>
              <input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />
              仅显示错误行
            </label>
            <button onClick={() => setPage((p) => Math.min(p + 1, data.total_pages))} disabled={page >= data.total_pages}>
              ⬅ 更早
            </button>
            <button onClick={() => setPage((p) => Math.max(p - 1, 1))} disabled={page <= 1}>
              更新 ➡
            </button>
            <div className="field" style={{ width: 200 }}>
              <label>
                页码（1 = 最新一页，共 {data.total_pages} 页）
              </label>
              <input
                type="number"
                min={1}
                max={data.total_pages}
                value={page}
                onChange={(e) => setPage(Math.max(1, Math.min(Number(e.target.value) || 1, data.total_pages)))}
              />
            </div>
          </div>
          <p className="page-caption">
            文件 {data.size_mb.toFixed(1)} MB / 共 {data.file_lines.toLocaleString()} 行
            {errorsOnly && data.total_lines !== data.file_lines ? `，其中错误行 ${data.total_lines.toLocaleString()} 行` : ''}
            ；第 {data.page}/{data.total_pages} 页，显示第 {data.start_line.toLocaleString()}–{data.end_line.toLocaleString()} 行
          </p>
          {data.lines.length ? (
            <pre className="log-view">{data.lines.join('\n')}</pre>
          ) : (
            <div className="notice">没有匹配的日志行</div>
          )}
        </>
      )}
    </div>
  )
}
