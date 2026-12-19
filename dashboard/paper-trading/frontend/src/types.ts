/** API 响应类型（字段名与后端一致，展示层再映射中文标签）。 */

export interface OverviewTotals {
  accounts: number
  total_asset: number
  total_pnl: number
  total_trades: number
  total_return_rate?: number
}

export interface AccountRow {
  account_id: string
  initial_cash: number
  cash: number
  market_value: number
  total_asset: number
  total_pnl: number
  total_return_rate: number
  realized_pnl?: number
  unrealized_pnl?: number
  total_trades?: number
  total_commission?: number
  total_stamp_tax?: number
}

export interface OverviewResponse {
  totals: OverviewTotals
  accounts: AccountRow[]
  auto_sync: string
  price_source_label: string
}

export interface PositionRow {
  stock_code: string
  volume: number
  avg_cost: number
  cost_basis: number
  traded_price: number
  current_price?: number | null
  market_value: number
  unrealized_pnl: number
  trade_date: string
  order_time: string
}

export interface OrderRow {
  trade_date: string
  order_time: string
  order_id: string
  stock_code: string
  order_type: string
  order_type_label?: string
  order_volume: number
  price?: number
  traded_volume: number
  traded_price: number
  current_price?: number | null
  pnl?: number | null
  commission?: number
  stamp_tax?: number
  status?: string
  [key: string]: unknown
}

export interface ChartPoint {
  time: string
  asset: number | null
  order_id?: string
  stock_code?: string
  order_type?: string
  order_type_label?: string
  order_volume?: number
  traded_volume?: number
  traded_price?: number
  price?: number
  commission?: number
  stamp_tax?: number
  status?: string
}

export interface AccountDetail {
  account_id: string
  summary: Record<string, unknown>
  config: Record<string, any>
  initial_cash: number
  metrics: {
    cash: number
    market_value: number
    total_asset: number
    total_pnl: number
    total_return_rate: number
    realized_pnl: number
    unrealized_pnl: number
  }
  positions: PositionRow[]
  orders: OrderRow[]
  chart: { points: ChartPoint[] }
  price_source_label: string
  has_orders: boolean
}

export interface TodayResponse {
  date: string
  rows: Array<{
    account_id: string
    orders_today: number
    buy_count: number
    sell_count: number
    stocks: string
    total_asset: number
    total_pnl: number
    total_return_rate: number
  }>
}

export interface AssetHistoryResponse {
  dates: string[]
  series: Record<string, (number | null)[]>
  initial: Record<string, number>
  stats: Array<{
    account_id: string
    n_filled: number
    first_date: string
    last_date: string
  }>
  closes_cache: { end_time: string; timestamp: string } | null
}

export interface StatusRow {
  account_id: string
  status: string
  enabled: boolean
  orders_today: number
  filled_today: number
  rejected_today: number
  rejected_total: number
  position_count: number
  last_trade_date: string | null
  days_since_trade: number | null
  last_write: string | null
  cash: number
  market_value: number
  total_asset: number
  total_pnl: number
  total_return_rate: number
  process_status?: string
}

export interface RejectedRow {
  account_id: string
  trade_date: string
  order_time: string
  stock_code: string
  order_volume: number
  status_msg: string
}

export interface LogRow {
  log_file: string
  account_id: string | null
  process_status: string
  last_write: string
  minutes_idle: number
  last_log_time: string | null
  recent_errors: number
  last_error: string
  size_mb: number
}

export interface ControlsResponse {
  available: boolean
  orchestrator: string
  controls: Array<{ stem: string; status: string; pid: number | null }>
}

export interface LogPageResponse {
  page: number
  total_pages: number
  total_lines: number
  file_lines: number
  start_line: number
  end_line: number
  size_mb: number
  lines: string[]
}

export interface SettingsResponse {
  data_dir: string
  data_dir_exists: boolean
  price_source_label: string
  closes_cache: { end_time: string; timestamp: string; n_codes: number } | null
  default_log_dir: string
}
