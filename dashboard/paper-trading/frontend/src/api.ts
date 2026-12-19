/** REST API 客户端。 */

// 与 vite base 一致（默认 /papertrading/），保证子路径部署下 API 请求命中同前缀
const BASE = import.meta.env.BASE_URL

export interface ServerConfig {
  host: string
  port: string
  apiKey: string
}

const LS = {
  dataDir: 'pt.data_dir',
  host: 'pt.server_host',
  port: 'pt.server_port',
  apiKey: 'pt.server_api_key',
  logDir: 'pt.log_dir',
}

export function loadSetting(key: keyof typeof LS): string {
  return localStorage.getItem(LS[key]) ?? ''
}

export function saveSetting(key: keyof typeof LS, value: string): void {
  if (value) localStorage.setItem(LS[key], value)
  else localStorage.removeItem(LS[key])
}

function dataDirParam(): string {
  const d = loadSetting('dataDir')
  return d ? `?data_dir=${encodeURIComponent(d)}` : ''
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(path, init)
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`
    try {
      const body = await resp.json()
      if (body?.detail) detail = String(body.detail)
    } catch {
      /* ignore */
    }
    throw new Error(detail)
  }
  return (await resp.json()) as T
}

export const api = {
  overview: () => request<import('./types').OverviewResponse>(`${BASE}api/overview${dataDirParam()}`),

  accounts: () => request<import('./types').AccountRow[]>(`${BASE}api/accounts${dataDirParam()}`),

  createAccount: (accountId: string, initialCash: number) =>
    request<{ ok: boolean; account_id: string }>(`${BASE}api/accounts${dataDirParam()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: accountId, initial_cash: initialCash }),
    }),

  removeAccount: (accountId: string) =>
    request<{ ok: boolean; trashed: string | null }>(
      `${BASE}api/accounts/${encodeURIComponent(accountId)}${dataDirParam()}`,
      { method: 'DELETE' },
    ),

  accountDetail: (accountId: string) =>
    request<import('./types').AccountDetail>(
      `${BASE}api/accounts/${encodeURIComponent(accountId)}/detail${dataDirParam()}`,
    ),

  today: () => request<import('./types').TodayResponse>(`${BASE}api/today${dataDirParam()}`),

  assetHistory: () =>
    request<import('./types').AssetHistoryResponse>(`${BASE}api/asset-history${dataDirParam()}`),

  fetchPrices: (cfg: ServerConfig) =>
    request<{ updated: number; source: string; accounts: number }>(
      `${BASE}api/prices/fetch${dataDirParam()}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: cfg.host, port: Number(cfg.port) || 8083, api_key: cfg.apiKey }),
      },
    ),

  updateCloses: (cfg: ServerConfig) =>
    request<{ n_codes: number; n_missing: number }>(
      `${BASE}api/prices/closes${dataDirParam()}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: cfg.host, port: Number(cfg.port) || 8083, api_key: cfg.apiKey }),
      },
    ),

  statusAccounts: (activeDays: number) => {
    const q = new URLSearchParams()
    const d = loadSetting('dataDir')
    if (d) q.set('data_dir', d)
    q.set('active_days', String(activeDays))
    return request<{ rows: import('./types').StatusRow[]; rejected: import('./types').RejectedRow[] }>(
      `${BASE}api/status/accounts?${q.toString()}`,
    )
  },

  statusLogs: (logDir: string, aliveMinutes: number) => {
    const q = new URLSearchParams()
    const d = loadSetting('dataDir')
    if (d) q.set('data_dir', d)
    q.set('log_dir', logDir)
    q.set('alive_minutes', String(aliveMinutes))
    return request<{ exists: boolean; rows: import('./types').LogRow[] }>(
      `${BASE}api/status/logs?${q.toString()}`,
    )
  },

  logTail: (logDir: string, name: string, lines: number, errorsOnly: boolean) => {
    const q = new URLSearchParams({ log_dir: logDir, lines: String(lines), errors_only: String(errorsOnly) })
    return request<{ lines: string[] }>(
      `${BASE}api/logs/${encodeURIComponent(name)}/tail?${q.toString()}`,
    )
  },

  logPage: (logDir: string, name: string, page: number, pageSize: number, errorsOnly: boolean) => {
    const q = new URLSearchParams({
      log_dir: logDir,
      page: String(page),
      page_size: String(pageSize),
      errors_only: String(errorsOnly),
    })
    return request<import('./types').LogPageResponse>(
      `${BASE}api/logs/${encodeURIComponent(name)}/page?${q.toString()}`,
    )
  },

  controls: () => request<import('./types').ControlsResponse>(`${BASE}api/controls`),

  controlAction: (stem: string, action: string) =>
    request<Record<string, unknown>>(
      `${BASE}api/controls/${encodeURIComponent(stem)}/${encodeURIComponent(action)}`,
      { method: 'POST' },
    ),
}
