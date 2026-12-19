import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { DataTable, ErrorBox, Loading, MetricCard, SectionTitle } from '../components'
import type { AccountDetail, OrderRow } from '../types'
import { fmtDate, fmtMoney, fmtPct, fmtSignedPct, pnlClass } from '../format'
import { Plot } from '../plotly'
import { Column } from '../components'

/** 账户详情（实时盈亏 + 持仓 + 资产/委托走势图 + 委托记录），Summary/Today/Status 三页共用。 */
export function AccountDetailView({ accountId }: { accountId: string }) {
  const [detail, setDetail] = useState<AccountDetail | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let cancelled = false
    setDetail(null)
    setError(null)
    api
      .accountDetail(accountId)
      .then((d) => !cancelled && setDetail(d))
      .catch((e) => !cancelled && setError(e))
    return () => {
      cancelled = true
    }
  }, [accountId])

  if (error) return <ErrorBox error={error} />
  if (!detail) return <Loading />

  const cfg = detail.config ?? {}
  const m = detail.metrics

  return (
    <div className="panel">
      <h3 style={{ marginTop: 0 }}>
        账户：{accountId}
        <span style={{ color: 'var(--text-dim)', fontSize: 12, fontWeight: 400, marginLeft: 10 }}>
          价格来源：{detail.price_source_label}
        </span>
      </h3>

      {!detail.has_orders && (
        <div className="notice">暂无委托记录，无法估算实时盈亏。</div>
      )}
      <div className="cards">
        <MetricCard label="总资产" value={fmtMoney(m.total_asset)} />
        <MetricCard label="可用资金" value={fmtMoney(m.cash)} />
        <MetricCard label="持仓市值" value={fmtMoney(m.market_value)} />
        <MetricCard
          label="总盈亏"
          value={fmtMoney(m.total_pnl)}
          sub={fmtSignedPct(m.total_return_rate)}
          subClass={pnlClass(m.total_pnl)}
        />
        <MetricCard label="已实现盈亏" value={fmtMoney(m.realized_pnl)} subClass={pnlClass(m.realized_pnl)} />
        <MetricCard label="未实现盈亏" value={fmtMoney(m.unrealized_pnl)} subClass={pnlClass(m.unrealized_pnl)} />
      </div>

      <SectionTitle>当前持仓（仅供参考，按最新价估值）</SectionTitle>
      <PositionTable positions={detail.positions} />

      <details className="settings-block" style={{ marginTop: 12 }}>
        <summary>账户配置</summary>
        <div className="config-grid" style={{ marginTop: 10 }}>
          <span><span className="k">价格源：</span>{String(cfg.price_source ?? '-')}</span>
          <span><span className="k">手续费率：</span>{Number(cfg.commission_rate ?? 0).toFixed(4)}</span>
          <span><span className="k">最低手续费：</span>{Number(cfg.min_commission ?? 0).toFixed(2)}</span>
          <span><span className="k">印花税率：</span>{Number(cfg.stamp_tax_rate ?? 0).toFixed(4)}</span>
          <span><span className="k">滑点：</span>{Number(cfg.slippage ?? 0).toFixed(4)}</span>
          <span><span className="k">初始资金：</span>{fmtMoney(Number(cfg.initial_cash ?? detail.initial_cash ?? 0))}</span>
        </div>
      </details>

      {detail.chart.points.length > 0 && (
        <>
          <SectionTitle>资产走势与委托时点（悬停查看委托详情）</SectionTitle>
          <AssetOrderChart points={detail.chart.points} />
        </>
      )}

      <SectionTitle>委托记录</SectionTitle>
      <OrdersTable orders={detail.orders} />
    </div>
  )
}

function PositionTable({ positions }: { positions: AccountDetail['positions'] }) {
  const columns: Column<AccountDetail['positions'][number]>[] = [
    { key: 'stock_code', label: '股票代码' },
    { key: 'volume', label: '持仓量', align: 'right', sortValue: (r) => r.volume },
    { key: 'avg_cost', label: '成本均价', align: 'right', sortValue: (r) => r.avg_cost, format: (r) => fmtMoney(r.avg_cost) },
    {
      key: 'current_price', label: '当前价', align: 'right',
      sortValue: (r) => r.current_price ?? r.traded_price,
      format: (r) => fmtMoney(r.current_price ?? r.traded_price),
    },
    { key: 'market_value', label: '市值', align: 'right', sortValue: (r) => r.market_value, format: (r) => fmtMoney(r.market_value) },
    {
      key: 'unrealized_pnl', label: '浮动盈亏', align: 'right', sortValue: (r) => r.unrealized_pnl,
      format: (r) => fmtMoney(r.unrealized_pnl), tdClass: (r) => pnlClass(r.unrealized_pnl),
    },
    { key: 'trade_date', label: '最后交易日期', align: 'right', format: (r) => fmtDate(r.trade_date) },
    { key: 'order_time', label: '最后交易时间', align: 'right' },
  ]
  if (!positions.length) return <div className="notice">当前无持仓。</div>
  return <DataTable columns={columns} rows={positions} rowKey={(r) => r.stock_code} />
}

/** 委托记录表（含最新价 / 估算盈亏列，仅当数据存在时显示）。 */
export function OrdersTable({ orders }: { orders: OrderRow[] }) {
  const hasPrice = orders.some((o) => o.current_price != null)
  const hasPnl = orders.some((o) => o.pnl != null)

  const columns: Column<OrderRow>[] = [
    { key: 'trade_date', label: '日期', align: 'right' },
    { key: 'order_time', label: '时间', align: 'right' },
    { key: 'order_id', label: '委托号', align: 'right' },
    { key: 'stock_code', label: '股票代码' },
    { key: 'order_type_label', label: '方向' },
    { key: 'order_volume', label: '委托量', align: 'right', sortValue: (r) => Number(r.order_volume) },
    { key: 'price', label: '委托价', align: 'right', sortValue: (r) => Number(r.price), format: (r) => fmtMoney(Number(r.price)) },
    { key: 'traded_volume', label: '成交量', align: 'right', sortValue: (r) => Number(r.traded_volume) },
    { key: 'traded_price', label: '成交价', align: 'right', sortValue: (r) => Number(r.traded_price), format: (r) => fmtMoney(Number(r.traded_price)) },
  ]
  if (hasPrice) {
    columns.push({
      key: 'current_price', label: '最新价', align: 'right',
      sortValue: (r) => Number(r.current_price),
      format: (r) => (r.current_price != null ? fmtMoney(r.current_price) : '—'),
    })
  }
  if (hasPnl) {
    columns.push({
      key: 'pnl', label: '估算盈亏', align: 'right', sortValue: (r) => Number(r.pnl),
      format: (r) => (r.pnl != null ? fmtMoney(r.pnl) : '—'), tdClass: (r) => pnlClass(Number(r.pnl)),
    })
  }
  columns.push(
    { key: 'commission', label: '手续费', align: 'right', sortValue: (r) => Number(r.commission), format: (r) => fmtMoney(Number(r.commission)) },
    { key: 'stamp_tax', label: '印花税', align: 'right', sortValue: (r) => Number(r.stamp_tax), format: (r) => fmtMoney(Number(r.stamp_tax)) },
    { key: 'status', label: '状态' },
  )

  if (!orders.length) return <div className="notice">暂无委托记录。</div>
  return (
    <DataTable
      columns={columns}
      rows={orders}
      rowKey={(r, ) => `${r.trade_date}-${r.order_time}-${r.order_id}-${r.stock_code}`}
      defaultSortKey="trade_date"
      defaultSortDesc
      maxHeight={600}
    />
  )
}

function assetHoverText(p: AccountDetail['chart']['points'][number]): string {
  const lines = [
    `时间: ${p.time.replace('T', ' ').slice(0, 19)}`,
    `股票: ${p.stock_code ?? '-'}`,
    `方向: ${p.order_type_label ?? '-'}`,
  ]
  if (p.order_volume != null) lines.push(`委托量: ${p.order_volume}`)
  if (p.traded_volume != null) lines.push(`成交量: ${p.traded_volume}`)
  if (p.traded_price != null) lines.push(`成交价: ${Number(p.traded_price).toFixed(3)}`)
  if (p.commission != null) lines.push(`手续费: ${Number(p.commission).toFixed(2)}`)
  if (p.stamp_tax != null) lines.push(`印花税: ${Number(p.stamp_tax).toFixed(2)}`)
  if (p.status) lines.push(`状态: ${p.status}`)
  if (p.asset != null) lines.push(`总资产: ${p.asset.toLocaleString('en-US', { minimumFractionDigits: 2 })}`)
  return lines.join('<br>')
}

function AssetOrderChart({ points }: { points: AccountDetail['chart']['points'] }) {
  const { data, layout } = useMemo(() => {
    const x = points.map((p) => p.time)
    const y = points.map((p) => p.asset)
    return {
      data: [
        {
          x,
          y,
          type: 'scatter',
          mode: 'lines',
          name: '总资产',
          line: { color: '#1f77b4', width: 2 },
          hovertemplate: '总资产: %{y:,.2f}<br>时间: %{x}<extra>资产</extra>',
        },
        {
          x,
          y,
          type: 'scatter',
          mode: 'markers',
          name: '委托',
          marker: { size: 10, color: '#ff7f0e', symbol: 'diamond', line: { width: 1, color: '#ffffff' } },
          text: points.map(assetHoverText),
          hovertemplate: '%{text}<extra>委托详情</extra>',
        },
      ],
      layout: {
        title: { text: '总资产与委托时点（悬停查看委托详情）', font: { size: 14 } },
        xaxis: { title: { text: '日期时间' } },
        yaxis: { title: { text: '总资产' } },
        legend: { orientation: 'h', yanchor: 'bottom', y: 1.02, xanchor: 'right', x: 1 },
        hovermode: 'x unified',
        margin: { l: 60, r: 20, t: 40, b: 40 },
      },
    }
  }, [points])

  return <Plot data={data} layout={layout} />
}
