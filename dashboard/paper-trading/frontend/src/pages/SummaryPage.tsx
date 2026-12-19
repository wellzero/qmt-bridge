import { useCallback, useEffect, useRef, useState } from 'react'
import { api, loadSetting, type ServerConfig } from '../api'
import { Column, DataTable, ErrorBox, Loading, MetricCard, SectionTitle } from '../components'
import { AccountDetailView } from '../components/AccountDetail'
import type { AccountRow, OverviewResponse } from '../types'
import { fmtMoney, fmtPct, fmtSigned, pnlClass } from '../format'

export default function SummaryPage() {
  const [overview, setOverview] = useState<OverviewResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null)
  const [fetching, setFetching] = useState(false)
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = useCallback(() => {
    setError(null)
    api
      .overview()
      .then((ov) => {
        setOverview(ov)
        setSelected((cur) =>
          cur && ov.accounts.some((a) => a.account_id === cur) ? cur : (ov.accounts[0]?.account_id ?? null),
        )
        if (ov.auto_sync === 'pending') {
          setNotice({ kind: 'ok', text: '行情缓存非当日，正在后台同步，约 20 秒后自动刷新…' })
          if (syncTimer.current) clearTimeout(syncTimer.current)
          syncTimer.current = setTimeout(refresh, 20000)
        }
      })
      .catch((e) => setError(e))
  }, [])

  useEffect(() => {
    refresh()
    const onSettings = () => refresh()
    window.addEventListener('pt-settings-changed', onSettings)
    return () => {
      window.removeEventListener('pt-settings-changed', onSettings)
      if (syncTimer.current) clearTimeout(syncTimer.current)
    }
  }, [refresh])

  const doFetchPrices = () => {
    const cfg: ServerConfig = {
      host: loadSetting('host') || 'localhost',
      port: loadSetting('port') || '8083',
      apiKey: loadSetting('apiKey'),
    }
    setFetching(true)
    setNotice(null)
    api
      .fetchPrices(cfg)
      .then((r) => {
        setNotice({
          kind: 'ok',
          text: `已更新 ${r.updated} 只股票${r.source === 'close' ? '收盘价（full_tick 失败已回退）' : '最新价'}，${r.accounts} 个账户统计已重新计算`,
        })
        refresh()
      })
      .catch((e) => setNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) }))
      .finally(() => setFetching(false))
  }

  if (error) return <ErrorBox error={error} />
  if (!overview) return <Loading />

  const t = overview.totals

  const accountColumns: Column<AccountRow>[] = [
    { key: 'account_id', label: '账户 ID' },
    { key: 'initial_cash', label: '初始资金', align: 'right', sortValue: (r) => r.initial_cash, format: (r) => fmtMoney(r.initial_cash) },
    { key: 'cash', label: '可用资金', align: 'right', sortValue: (r) => r.cash, format: (r) => fmtMoney(r.cash) },
    { key: 'market_value', label: '持仓市值', align: 'right', sortValue: (r) => r.market_value, format: (r) => fmtMoney(r.market_value) },
    { key: 'total_asset', label: '总资产', align: 'right', sortValue: (r) => r.total_asset, format: (r) => fmtMoney(r.total_asset) },
    { key: 'total_pnl', label: '总盈亏', align: 'right', sortValue: (r) => r.total_pnl, format: (r) => fmtSigned(r.total_pnl), tdClass: (r) => pnlClass(r.total_pnl) },
    { key: 'total_return_rate', label: '总收益率', align: 'right', sortValue: (r) => r.total_return_rate, format: (r) => fmtPct(r.total_return_rate), tdClass: (r) => pnlClass(r.total_return_rate) },
    { key: 'realized_pnl', label: '已实现盈亏', align: 'right', sortValue: (r) => r.realized_pnl ?? 0, format: (r) => fmtSigned(r.realized_pnl) },
    { key: 'unrealized_pnl', label: '未实现盈亏', align: 'right', sortValue: (r) => r.unrealized_pnl ?? 0, format: (r) => fmtSigned(r.unrealized_pnl) },
    { key: 'total_trades', label: '成交笔数', align: 'right', sortValue: (r) => r.total_trades ?? 0 },
  ]

  return (
    <div>
      <h2 className="page-title">📈 Trading Summary</h2>
      <p className="page-caption">直接读取本地 data/paper_trading 目录，无需连接 qmt-server；当前价格源：{overview.price_source_label}</p>

      {notice && <div className={`notice ${notice.kind === 'ok' ? 'ok' : notice.kind}`}>{notice.text}</div>}

      <div className="toolbar">
        <button onClick={refresh}>刷新数据</button>
        <button className="primary" onClick={doFetchPrices} disabled={fetching}>
          {fetching ? '正在拉取行情…' : '获取最新价'}
        </button>
      </div>

      <SectionTitle>总览</SectionTitle>
      <div className="cards">
        <MetricCard label="账户数量" value={String(t.accounts)} />
        <MetricCard label="总资产" value={fmtMoney(t.total_asset)} />
        <MetricCard label="总盈亏" value={fmtSigned(t.total_pnl)} subClass={pnlClass(t.total_pnl)} />
        <MetricCard label="总收益率" value={fmtPct(t.total_return_rate)} subClass={pnlClass(t.total_return_rate)} />
        <MetricCard label="总成交笔数" value={String(t.total_trades)} />
      </div>

      <SectionTitle>账户列表（点击行切换下方账户详情）</SectionTitle>
      <DataTable
        columns={accountColumns}
        rows={overview.accounts}
        rowKey={(r) => r.account_id}
        onRowClick={(r) => setSelected(r.account_id)}
        selectedKey={selected}
        maxHeight={560}
      />

      <SectionTitle>账户详情</SectionTitle>
      {selected ? (
        <AccountDetailView accountId={selected} />
      ) : (
        <div className="notice">未找到任何模拟交易账户。</div>
      )}

      <AccountManager onChanged={refresh} existing={overview.accounts.map((a) => a.account_id)} />
    </div>
  )
}

/** 新增 / 删除模拟账户。 */
function AccountManager({ onChanged, existing }: { onChanged: () => void; existing: string[] }) {
  const [newId, setNewId] = useState('')
  const [newCash, setNewCash] = useState('100000')
  const [removeId, setRemoveId] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const doCreate = () => {
    setMsg(null)
    api
      .createAccount(newId.trim(), Number(newCash) || 100000)
      .then((r) => {
        setMsg({ kind: 'ok', text: `已创建账户：${r.account_id}` })
        setNewId('')
        onChanged()
      })
      .catch((e) => setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }))
  }

  const doRemove = () => {
    if (!removeId) return
    setMsg(null)
    api
      .removeAccount(removeId)
      .then((r) => {
        setMsg({
          kind: 'ok',
          text: `已删除账户：${removeId}${r.trashed ? `，数据已移入 ${r.trashed}` : ''}`,
        })
        setRemoveId('')
        setConfirmRemove(false)
        onChanged()
      })
      .catch((e) => setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }))
  }

  return (
    <div style={{ marginTop: 20, maxWidth: 720 }}>
      {msg && <div className={`notice ${msg.kind === 'ok' ? 'ok' : 'error'}`}>{msg.text}</div>}
      <div className="row-flex">
        <details className="settings-block grow">
          <summary>➕ 新增模拟账户</summary>
          <div className="toolbar" style={{ marginTop: 10 }}>
            <div className="field" style={{ minWidth: 180 }}>
              <label>账户 ID（字母/数字/_/-）</label>
              <input type="text" value={newId} onChange={(e) => setNewId(e.target.value)} />
            </div>
            <div className="field" style={{ minWidth: 140 }}>
              <label>初始资金</label>
              <input type="number" min={1000} step={10000} value={newCash} onChange={(e) => setNewCash(e.target.value)} />
            </div>
            <button className="primary" onClick={doCreate} disabled={!newId.trim()}>
              创建账户
            </button>
          </div>
        </details>

        <details className="settings-block grow">
          <summary>🗑️ 删除模拟账户</summary>
          <div className="toolbar" style={{ marginTop: 10 }}>
            <div className="field" style={{ minWidth: 200 }}>
              <label>选择账户</label>
              <select value={removeId} onChange={(e) => setRemoveId(e.target.value)}>
                <option value="">—</option>
                {existing.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={confirmRemove} onChange={(e) => setConfirmRemove(e.target.checked)} />
              确认删除（数据移入 .trash/）
            </label>
            <button className="danger" onClick={doRemove} disabled={!removeId || !confirmRemove}>
              删除账户
            </button>
          </div>
        </details>
      </div>
    </div>
  )
}
