import { useEffect, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import { loadSetting, saveSetting } from './api'
import { useTheme } from './theme'
import SummaryPage from './pages/SummaryPage'
import TodayPage from './pages/TodayPage'
import AssetHistoryPage from './pages/AssetHistoryPage'
import StatusPage from './pages/StatusPage'

// 与 vite base 一致（默认 /papertrading/），保证子路径部署下 API 请求命中同前缀
const BASE = import.meta.env.BASE_URL

/** localStorage 持久化的设置项；变更时通过自定义事件通知各页面刷新。 */
function useSetting(key: 'dataDir' | 'host' | 'port' | 'apiKey' | 'logDir', initial: string) {
  const [value, setValue] = useState(() => loadSetting(key) || initial)
  const set = (v: string) => {
    saveSetting(key, v)
    setValue(v)
    window.dispatchEvent(new Event('pt-settings-changed'))
  }
  return [value, set] as const
}

export default function App() {
  const [dataDir, setDataDir] = useSetting('dataDir', '')
  const [host, setHost] = useSetting('host', 'localhost')
  const [port, setPort] = useSetting('port', '8083')
  const [apiKey, setApiKey] = useSetting('apiKey', '')
  const [logDir, setLogDir] = useSetting('logDir', '')
  const [theme, toggleTheme] = useTheme()

  // 未持久化过日志目录时从后端取默认值
  useEffect(() => {
    if (loadSetting('logDir')) return
    fetch(`${BASE}api/settings`)
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        if (s?.default_log_dir) saveSetting('logDir', s.default_log_dir)
      })
      .catch(() => undefined)
  }, [])

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">📈 Paper Trading</div>
        <nav>
          <NavLink to="/" end>
            Trading Summary
          </NavLink>
          <NavLink to="/today">Today's Trading</NavLink>
          <NavLink to="/asset-history">Asset History</NavLink>
          <NavLink to="/status">Account Status</NavLink>
        </nav>

        <div className="side-section">
          <h4>数据目录</h4>
          <div className="field">
            <label>模拟交易数据目录（留空用默认）</label>
            <input
              type="text"
              value={dataDir}
              placeholder="data/paper_trading"
              onChange={(e) => setDataDir(e.target.value)}
            />
          </div>
        </div>

        <div className="side-section">
          <h4>qmt-server 行情</h4>
          <div className="field">
            <label>主机</label>
            <input type="text" value={host} onChange={(e) => setHost(e.target.value)} />
          </div>
          <div className="field">
            <label>端口</label>
            <input type="text" value={port} onChange={(e) => setPort(e.target.value)} />
          </div>
          <div className="field">
            <label>API Key</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
        </div>

        <div className="side-section">
          <h4>策略日志目录</h4>
          <div className="field">
            <label>用于 Account Status 页</label>
            <input
              type="text"
              value={logDir}
              placeholder="paper_test_logs"
              onChange={(e) => setLogDir(e.target.value)}
            />
          </div>
        </div>

        <div className="theme-toggle">
          <button onClick={toggleTheme} title="切换浅色/深色主题">
            {theme === 'dark' ? '☀️ 浅色模式' : '🌙 深色模式'}
          </button>
        </div>
      </aside>

      <main className="main">
        <Routes>
          <Route path="/" element={<SummaryPage />} />
          <Route path="/today" element={<TodayPage />} />
          <Route path="/asset-history" element={<AssetHistoryPage />} />
          <Route path="/status" element={<StatusPage />} />
        </Routes>
      </main>
    </div>
  )
}
