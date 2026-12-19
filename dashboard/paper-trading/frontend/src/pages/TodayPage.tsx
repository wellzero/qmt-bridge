import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { Column, DataTable, ErrorBox, Loading, MetricCard, SectionTitle } from '../components'
import { AccountDetailView, OrdersTable } from '../components/AccountDetail'
import type { TodayResponse } from '../types'
import { fmtDate, fmtMoney, fmtPct, fmtSigned, fmtSignedPct, pnlClass } from '../format'

export default function TodayPage() {
  const [data, setData] = useState<TodayResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [selected, setSelected] = useState<string | null>(null)

  const refresh = useCallback(() => {
    setError(null)
    api
      .today()
      .then((d) => {
        setData(d)
        setSelected((cur) => (cur && d.rows.some((r) => r.account_id === cur) ? cur : null))
      })
      .catch((e) => setError(e))
  }, [])

  useEffect(() => {
    refresh()
    const onSettings = () => refresh()
    window.addEventListener('pt-settings-changed', onSettings)
    return () => window.removeEventListener('pt-settings-changed', onSettings)
  }, [refresh])

  if (error) return <ErrorBox error={error} />
  if (!data) return <Loading />

  return (
    <div>
      <h2 className="page-title">📅 Today's Trading Accounts</h2>
      <p className="page-caption">日期：{fmtDate(data.date)}</p>

      <div className="toolbar">
        <button onClick={refresh}>刷新数据</button>
      </div>

      {data.rows.length === 0 ? (
        <div className="notice">今日（{data.date}）暂无任何账户交易。</div>
      ) : (
        <>
          <SectionTitle>今日交易总览</SectionTitle>
          <div className="cards">
            <MetricCard label="交易账户数" value={String(data.rows.length)} />
            <MetricCard label="今日总委托数" value={String(data.rows.reduce((s, r) => s + r.orders_today, 0))} />
            <MetricCard label="今日买入笔数" value={String(data.rows.reduce((s, r) => s + r.buy_count, 0))} />
            <MetricCard label="今日卖出笔数" value={String(data.rows.reduce((s, r) => s + r.sell_count, 0))} />
          </div>

          <SectionTitle>今日交易账户列表（点击行查看详情）</SectionTitle>
          <TodayTable rows={data.rows} selected={selected} onSelect={setSelected} />

          {selected && (
            <>
              <SectionTitle>账户详情</SectionTitle>
              <AccountDetailView accountId={selected} />
              <TodayOrders accountId={selected} date={data.date} />
            </>
          )}
        </>
      )}
    </div>
  )
}

type TodayRow = TodayResponse['rows'][number]

function TodayTable({
  rows,
  selected,
  onSelect,
}: {
  rows: TodayRow[]
  selected: string | null
  onSelect: (id: string) => void
}) {
  const columns: Column<TodayRow>[] = [
    { key: 'account_id', label: '账户 ID' },
    { key: 'orders_today', label: '今日委托数', align: 'right', sortValue: (r) => r.orders_today },
    { key: 'buy_count', label: '买入笔数', align: 'right', sortValue: (r) => r.buy_count },
    { key: 'sell_count', label: '卖出笔数', align: 'right', sortValue: (r) => r.sell_count },
    { key: 'stocks', label: '涉及股票' },
    { key: 'total_asset', label: '总资产', align: 'right', sortValue: (r) => r.total_asset, format: (r) => fmtMoney(r.total_asset) },
    { key: 'total_pnl', label: '总盈亏', align: 'right', sortValue: (r) => r.total_pnl, format: (r) => fmtSigned(r.total_pnl), tdClass: (r) => pnlClass(r.total_pnl) },
    { key: 'total_return_rate', label: '总收益率', align: 'right', sortValue: (r) => r.total_return_rate, format: (r) => fmtSignedPct(r.total_return_rate), tdClass: (r) => pnlClass(r.total_return_rate) },
  ]
  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.account_id}
      onRowClick={(r) => onSelect(r.account_id)}
      selectedKey={selected}
    />
  )
}

/** 选中账户的今日委托明细（从详情接口的委托记录按日期过滤）。 */
function TodayOrders({ accountId, date }: { accountId: string; date: string }) {
  const [orders, setOrders] = useState<import('../types').OrderRow[] | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let cancelled = false
    api
      .accountDetail(accountId)
      .then((d) => !cancelled && setOrders(d.orders.filter((o) => o.trade_date === date)))
      .catch((e) => !cancelled && setError(e))
    return () => {
      cancelled = true
    }
  }, [accountId, date])

  if (error) return <ErrorBox error={error} />
  if (!orders) return <Loading />
  return (
    <>
      <SectionTitle>今日委托明细</SectionTitle>
      <OrdersTable orders={orders} />
    </>
  )
}
