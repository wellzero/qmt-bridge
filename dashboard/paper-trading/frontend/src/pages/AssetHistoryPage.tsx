import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, loadSetting, type ServerConfig } from '../api'
import { Column, DataTable, ErrorBox, Loading, MetricCard, SectionTitle } from '../components'
import type { AssetHistoryResponse } from '../types'
import { fmtDate, fmtMoney0, fmtSigned, fmtSignedPct, shortAccountName } from '../format'
import { Plot } from '../plotly'

const METRIC_ASSET = '总资产 (元)'
const METRIC_RETURN = '累计收益率 (%)'
const PANEL_COLS = 4

const COLORS = { pos: '#2a78d6', neg: '#e34948', baseline: '#c3c2b7' }

export default function AssetHistoryPage() {
  const [data, setData] = useState<AssetHistoryResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [metric, setMetric] = useState<string>(METRIC_ASSET)
  const [updating, setUpdating] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null)

  const refresh = useCallback(() => {
    setError(null)
    api
      .assetHistory()
      .then(setData)
      .catch((e) => setError(e))
  }, [])

  useEffect(() => {
    refresh()
    const onSettings = () => refresh()
    window.addEventListener('pt-settings-changed', onSettings)
    return () => window.removeEventListener('pt-settings-changed', onSettings)
  }, [refresh])

  const doUpdateCloses = () => {
    const cfg: ServerConfig = {
      host: loadSetting('host') || 'localhost',
      port: loadSetting('port') || '8083',
      apiKey: loadSetting('apiKey'),
    }
    setUpdating(true)
    setNotice(null)
    api
      .updateCloses(cfg)
      .then((r) => {
        setNotice({
          kind: 'ok',
          text: `已更新 ${r.n_codes} 只股票的日收盘价并重估无委托日资产` +
            (r.n_missing ? `；${r.n_missing} 个代码无数据（退市/长期停牌属正常）` : ''),
        })
        refresh()
      })
      .catch((e) => setNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) }))
      .finally(() => setUpdating(false))
  }

  if (error) return <ErrorBox error={error} />
  if (!data) return <Loading />

  if (data.dates.length === 0) {
    return (
      <div>
        <h2 className="page-title">📊 Asset History</h2>
        <div className="notice">暂无任何委托记录，无法绘制资产走势。</div>
      </div>
    )
  }

  const accountIds = Object.keys(data.series)
  const finals: Record<string, number> = {}
  for (const aid of accountIds) {
    const vals = data.series[aid]
    finals[aid] = vals[vals.length - 1] ?? data.initial[aid] ?? 0
  }
  const rets: Record<string, number> = {}
  for (const aid of accountIds) {
    const init = data.initial[aid] || 0
    rets[aid] = init ? finals[aid] / init - 1 : 0
  }
  const totalFinal = Object.values(finals).reduce((s, v) => s + v, 0)
  const totalInitial = accountIds.reduce((s, aid) => s + (data.initial[aid] || 0), 0)
  const retValues = Object.values(rets)
  const best = accountIds.reduce((a, b) => (rets[a] >= rets[b] ? a : b))
  const worst = accountIds.reduce((a, b) => (rets[a] <= rets[b] ? a : b))
  const isReturn = metric === METRIC_RETURN

  const statByAccount = new Map(data.stats.map((s) => [s.account_id, s]))

  const detailRows = accountIds
    .map((aid) => {
      const init = data.initial[aid] ?? 100000
      const stat = statByAccount.get(aid)
      return {
        account_id: aid,
        n_filled: stat?.n_filled ?? 0,
        trade_range: stat?.first_date ? `${fmtDate(stat.first_date)} ~ ${fmtDate(stat.last_date)}` : '未交易',
        final_asset: finals[aid] ?? init,
        initial: init,
        ret: init ? (finals[aid] ?? init) / init - 1 : 0,
      }
    })
    .sort((a, b) => b.ret - a.ret)

  const detailColumns: Column<(typeof detailRows)[number]>[] = [
    { key: 'account_id', label: '账户 ID' },
    { key: 'n_filled', label: '成交笔数', align: 'right', sortValue: (r) => r.n_filled },
    { key: 'trade_range', label: '交易区间' },
    { key: 'final_asset', label: '期末总资产', align: 'right', sortValue: (r) => r.final_asset, format: (r) => fmtMoney0(r.final_asset) },
    { key: 'initial', label: '初始资金', align: 'right', sortValue: (r) => r.initial, format: (r) => fmtMoney0(r.initial) },
    { key: 'ret', label: '累计收益率', align: 'right', sortValue: (r) => r.ret, format: (r) => fmtSignedPct(r.ret) },
  ]

  return (
    <div>
      <h2 className="page-title">📊 Asset History</h2>
      <p className="page-caption">
        期末值口径：委托日取引擎快照（现金+市值，精确含费用），无委托日按 持仓 × 日收盘价 重估，首个交易日前为初始资金
        {data.closes_cache &&
          `（收盘价截至 ${data.closes_cache.end_time}，缓存于 ${data.closes_cache.timestamp}）`}
      </p>

      {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}
      {!data.closes_cache && (
        <div className="notice warn">
          暂无日收盘价缓存：无委托日的总资产沿用前值（持仓不重新估值）。可点击下方「更新每日收盘价」
        </div>
      )}

      <div className="toolbar">
        <button onClick={refresh}>刷新数据</button>
        <button className="primary" onClick={doUpdateCloses} disabled={updating}>
          {updating ? '正在拉取日收盘价（首次可能需几分钟）…' : '更新每日收盘价'}
        </button>
        <span className="spacer" />
        <div className="field" style={{ width: 220 }}>
          <label>走势指标</label>
          <select value={metric} onChange={(e) => setMetric(e.target.value)}>
            <option>{METRIC_ASSET}</option>
            <option>{METRIC_RETURN}</option>
          </select>
        </div>
      </div>

      <div className="cards">
        <MetricCard label="交易账户" value={String(accountIds.length)} sub={`共 ${Object.keys(data.initial).length} 个注册账户`} />
        <MetricCard label="组合期末总资产" value={fmtMoney0(totalFinal)} sub={fmtSigned(totalFinal - totalInitial, 0)} />
        <MetricCard label="平均累计收益率" value={fmtSignedPct(retValues.reduce((s, v) => s + v, 0) / (retValues.length || 1))} />
        <MetricCard label="最佳账户" value={fmtSignedPct(rets[best])} sub={shortAccountName(best)} />
        <MetricCard label="最差账户" value={fmtSignedPct(rets[worst])} sub={shortAccountName(worst)} />
      </div>

      <SectionTitle>组合合计走势</SectionTitle>
      <PortfolioPlot data={data} totalInitial={totalInitial} isReturn={isReturn} />

      <SectionTitle>各账户走势（按期末收益排序）</SectionTitle>
      <PanelsPlot data={data} rets={rets} isReturn={isReturn} />

      <SectionTitle>账户明细（按累计收益率排序）</SectionTitle>
      <DataTable columns={detailColumns} rows={detailRows} rowKey={(r) => r.account_id} />
    </div>
  )
}

function parseDate(yyyymmdd: string): Date {
  return new Date(
    Number(yyyymmdd.slice(0, 4)),
    Number(yyyymmdd.slice(4, 6)) - 1,
    Number(yyyymmdd.slice(6, 8)),
  )
}

function PortfolioPlot({
  data,
  totalInitial,
  isReturn,
}: {
  data: AssetHistoryResponse
  totalInitial: number
  isReturn: boolean
}) {
  const { plotData, layout } = useMemo(() => {
    const dates = data.dates.map(parseDate)
    const totals = data.dates.map((_, i) =>
      Object.values(data.series).reduce((s, vals) => s + (vals[i] ?? 0), 0),
    )
    const baseline = isReturn ? 0 : totalInitial
    const pad = (Math.max(...totals) - Math.min(...totals)) * 0.05 || 1

    const y = isReturn ? totals.map((v) => (totalInitial ? (v / totalInitial - 1) * 100 : 0)) : totals
    const customdata = isReturn ? totals : totals.map((v) => (totalInitial ? (v / totalInitial - 1) * 100 : 0))
    const hover = isReturn
      ? '组合收益率 %{y:.2f}%<br>总资产 ¥%{customdata:,.0f}<br>%{x|%Y-%m-%d}<extra>组合合计</extra>'
      : '组合总资产 ¥%{y:,.0f}<br>收益率 %{customdata:+.2f}%<br>%{x|%Y-%m-%d}<extra>组合合计</extra>'

    return {
      plotData: [
        {
          x: dates,
          y,
          customdata,
          type: 'scatter',
          mode: 'lines',
          line: { color: COLORS.pos, width: 2 },
          hovertemplate: hover,
        },
      ],
      layout: {
        yaxis: { title: { text: isReturn ? '累计收益率（%）' : '总资产（元）' }, range: [Math.min(...y, baseline) - pad, Math.max(...y, baseline) + pad] },
        hovermode: 'x unified',
        margin: { l: 60, r: 16, t: 16, b: 40 },
        xaxis: { tickformat: '%m-%d' },
        shapes: [
          { type: 'line', xref: 'paper', x0: 0, x1: 1, yref: 'y', y0: baseline, y1: baseline, line: { color: COLORS.baseline, width: 1 }, layer: 'below' },
        ],
      },
    }
  }, [data, totalInitial, isReturn])

  return <Plot data={plotData} layout={layout} />
}

/** 每账户一个分面面板：期末收益极性着色 + 初始资金参考线 + 名称/收益率标注。 */
function PanelsPlot({
  data,
  rets,
  isReturn,
}: {
  data: AssetHistoryResponse
  rets: Record<string, number>
  isReturn: boolean
}) {
  const { plotData, layout, height } = useMemo(() => {
    const accountIds = Object.keys(data.series).sort((a, b) => rets[b] - rets[a])
    const dates = data.dates.map(parseDate)
    const n = accountIds.length
    const rows = Math.ceil(n / PANEL_COLS)
    const hSpacing = 0.03
    // 行高固定 1/rows，行间距按行高比例取，保证面板高度恒为正。
    // 原先 vSpacing 固定 0.085：账户 ≥45（12 行）时间距超过行高，
    // 行间 domain 倒置（y0>y1），被 Plotly 重置为整幅高度，曲线全部重叠拉满
    const rowH = 1 / rows
    const vSpacing = rowH * 0.4

    // 共享纵轴（收益率口径）范围
    let sharedRange: [number, number] | null = null
    if (isReturn) {
      let lo = Infinity
      let hi = -Infinity
      for (const aid of accountIds) {
        const init = data.initial[aid] || 0
        if (!init) continue
        for (const v of data.series[aid]) {
          if (v == null) continue
          const r = (v / init - 1) * 100
          if (r < lo) lo = r
          if (r > hi) hi = r
        }
      }
      if (lo <= hi) {
        const pad = (hi - lo) * 0.06 || 1
        sharedRange = [lo - pad, hi + pad]
      }
    }

    const traces: any[] = []
    const layoutShapes: any[] = []
    const annotations: any[] = []
    const xaxis: Record<string, any> = {}
    const yaxis: Record<string, any> = {}

    for (let i = 0; i < rows * PANEL_COLS; i++) {
      const row = Math.floor(i / PANEL_COLS)
      const col = i % PANEL_COLS
      const axName = i === 0 ? 'xaxis' : `xaxis${i + 1}`
      const ayName = i === 0 ? 'yaxis' : `yaxis${i + 1}`
      const x0 = col / PANEL_COLS + (col > 0 ? hSpacing / 2 : 0.004)
      const x1 = (col + 1) / PANEL_COLS - (col < PANEL_COLS - 1 ? hSpacing / 2 : 0.004)
      // 首行上方留足标注（账户名/收益率）空间，末行贴底
      const y1 = 1 - row * rowH - (row > 0 ? vSpacing / 2 : vSpacing * 0.9)
      const y0 = 1 - (row + 1) * rowH + (row < rows - 1 ? vSpacing / 2 : 0)

      const axisCfg: Record<string, any> = { domain: [x0, x1], visible: false, tickfont: { size: 8 }, tickformat: '%m-%d' }
      const yCfg: Record<string, any> = { domain: [y0, y1], visible: false, tickfont: { size: 8 }, showgrid: false, showticklabels: false }
      if (isReturn && sharedRange) yCfg.range = sharedRange
      xaxis[axName] = axisCfg
      yaxis[ayName] = yCfg

      if (i >= n) continue
      const aid = accountIds[i]
      const init = data.initial[aid] || 0
      const vals = data.series[aid]
      const color = rets[aid] >= 0 ? COLORS.pos : COLORS.neg
      const xid = i === 0 ? 'x' : `x${i + 1}`
      const yid = i === 0 ? 'y' : `y${i + 1}`

      axisCfg.visible = true
      yCfg.visible = true

      const y = isReturn ? vals.map((v) => (v == null ? null : init ? (v / init - 1) * 100 : null)) : vals
      const customdata = isReturn
        ? vals
        : vals.map((v) => (v == null ? null : init ? (v / init - 1) * 100 : null))
      const hover = isReturn
        ? `收益率 %{y:.2f}%<br>总资产 ¥%{customdata:,.0f}<br>%{x|%Y-%m-%d}<extra>${shortAccountName(aid)}</extra>`
        : `总资产 ¥%{y:,.0f}<br>较初始 %{customdata:+.2f}%<br>%{x|%Y-%m-%d}<extra>${shortAccountName(aid)}</extra>`
      const baseline = isReturn ? 0 : init

      traces.push({
        x: dates,
        y,
        customdata,
        xaxis: xid,
        yaxis: yid,
        type: 'scatter',
        mode: 'lines',
        line: { color, width: 1.6 },
        hovertemplate: hover,
        showlegend: false,
      })
      // 末交易日端点圆点：让"最新值"在面板上一眼可见
      const lastIdx = vals.length - 1
      traces.push({
        x: [dates[lastIdx]],
        y: [y[lastIdx]],
        customdata: [customdata[lastIdx]],
        xaxis: xid,
        yaxis: yid,
        type: 'scatter',
        mode: 'markers',
        marker: { size: 4, color },
        hovertemplate: hover,
        showlegend: false,
      })
      layoutShapes.push({
        type: 'line',
        xref: `${xid} domain`,
        x0: 0,
        x1: 1,
        yref: yid,
        y0: baseline,
        y1: baseline,
        line: { color: COLORS.baseline, width: 1 },
        layer: 'below',
      })
      annotations.push({
        text: `${shortAccountName(aid)}<br>${(rets[aid] * 100 >= 0 ? '+' : '')}${(rets[aid] * 100).toFixed(2)}%`,
        xref: `${xid} domain`,
        x: 0.5,
        yref: `${yid} domain`,
        y: 1.18,
        showarrow: false,
        font: { size: 9.5 },
        xanchor: 'middle',
      })
    }

    const height = Math.max(240, rows * 130 + 40)
    return {
      plotData: traces,
      height,
      layout: {
        height,
        margin: { l: 8, r: 8, t: 8, b: 4 },
        hovermode: 'closest',
        showlegend: false,
        // 各分面坐标轴需平铺为 layout 顶层键（xaxis/xaxis2/…），
        // 嵌在单个 xaxis 对象里会被 Plotly 忽略，导致所有面板重叠
        ...xaxis,
        ...yaxis,
        shapes: layoutShapes,
        annotations,
      },
    }
  }, [data, rets, isReturn])

  // 容器高度必须与 layout.height 一致：Plot 组件 responsive+autosize 会按
  // 容器尺寸重排，height:auto 会把 N 行面板压扁成一条，看不清每账户曲线
  return <Plot data={plotData} layout={layout} style={{ height }} />
}
