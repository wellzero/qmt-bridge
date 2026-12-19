# Paper Trading Dashboard

模拟交易结果 Web 仪表盘：可视化展示 ``data/paper_trading`` 下的所有模拟交易账户。
前后端分离架构：

- **后端** ``backend/``：FastAPI，复用同目录纯逻辑模块（``data_loader`` / ``pricing`` /
  ``monitor`` / ``process_control``），REST API 前缀 ``/api``
- **前端** ``frontend/``：React + TypeScript + Vite，图表用 Plotly.js（dist 随仓库发布）

## 功能

- **Trading Summary**：总览卡片、账户列表（点击行切换）、账户详情（实时盈亏、持仓、
  资产/委托走势图、委托记录含最新价与估算盈亏）、新增 / 删除模拟账户、一键获取最新价
- **Today's Trading**：当日有委托的账户总览与明细
- **Asset History**：全部账户 × 全交易日总资产走势（组合合计曲线 + 每账户分面小图）、
  日收盘价重估无委托日、明细表
- **Account Status**：账户状态监控（今日废单 / 无近期交易 / 未交易 / 已停用）、
  策略日志进程监控（最后写入 / 错误计数）、逐策略 启动 / 停止 / 重启、
  日志分页浏览（第 1 页为最新）、自动刷新

## 运行

### 生产模式（后端托管已构建前端）

```bash
just paper-dashboard        # uvicorn :8501，前端 dist 已由仓库携带
```

或：

```bash
uvicorn backend.app:app --app-dir dashboard/paper-trading --port 8501
```

访问 http://localhost:8501

### 子路径部署（如 http://host:8080/papertrading/）

前端构建产物默认以 ``/papertrading/`` 为 base（资源与 API 请求都带该前缀）；
后端中间件对 ``/papertrading`` 前缀自动剥离，因此反代**剥离或不剥离前缀都能工作**：

```nginx
# 形态 A：剥离前缀（推荐）
location /papertrading/ { proxy_pass http://127.0.0.1:8501/; }
# 形态 B：透传前缀（后端中间件自动剥离）
location /papertrading/ { proxy_pass http://127.0.0.1:8501; }
```

部署在其他子路径时：``PAPER_WEB_BASE=/your/path/ npm run build`` 重新构建前端，
并用环境变量 ``PAPER_WEB_PREFIX=/your/path`` 启动后端；根路径部署用
``PAPER_WEB_BASE=/ npm run build`` 且 ``PAPER_WEB_PREFIX=``（空串停用剥离）。

VM / 生产环境用仓库根目录 ``stream-lit.sh``（start/stop/restart/status，端口 8501）管理。

### 开发模式（前端热更新）

```bash
uvicorn backend.app:app --app-dir dashboard/paper-trading --port 8501   # 终端 1
cd dashboard/paper-trading/frontend && npm run dev                      # 终端 2，:5173
```

Vite dev server 将 ``/api`` 代理到 :8501。

### 构建前端

```bash
just paper-web-build
# 或
cd dashboard/paper-trading/frontend && npm install && npm run build
```

> Windows + UNC 路径下 npm 需经盘符映射运行：
> ``cmd /c 'pushd "\\host\share\path" && npm install && popd'``
> （Node 子进程不支持 UNC cwd，且 npm 11 需先 ``npm install-scripts approve esbuild``）

## 配置

侧边栏设置均存于浏览器 localStorage：

- **数据目录**：默认 ``data/paper_trading``（后端按 ``PAPER_TRADING_DATA_DIR`` 环境变量解析）
- **qmt-server 主机 / 端口 / API Key**：用于「获取最新价」与「更新每日收盘价」
- **策略日志目录**：Account Status 页用，默认取后端 ``PAPER_TEST_LOG_DIR`` 环境变量

后端环境变量兜底（自动行情同步等后台任务用）：
``QMT_SERVER_HOST`` / ``QMT_SERVER_PORT`` / ``QMT_SERVER_API_KEY``

## 行情价格源

价格源优先级（与旧版一致）：当日 ``current.json`` 盘中最新价 → 当日 ``YYYYMMDD.json``
收盘价 → 账户配置 ``static_prices`` → 委托记录最近成交价兜底。

页面加载时若缓存非当日，后端自动在后台同步一轮行情（full_tick 优先，失败回退最近
交易日收盘价），前端提示后延迟自动刷新。

## 数据目录

默认读取项目根目录下的 ``data/paper_trading``。可通过以下方式修改：

- 侧边栏输入框（逐请求传 ``data_dir`` 参数）
- 环境变量 ``PAPER_TRADING_DATA_DIR``

## API 冒烟

```bash
pytest tests/test_paper_web_api.py
```

## 文件说明

- ``backend/app.py``：FastAPI 应用与全部 REST 路由（含前端静态托管）
- ``data_loader.py``：读取 ``config.json``、``summary.json`` 和 ``order/*.csv``
- ``pricing.py``：价格缓存、实时盈亏、qmt-server 行情拉取
- ``monitor.py``：账户状态判定、日志监控（纯计算，无 UI 依赖）
- ``process_control.py``：策略进程 启动 / 停止 / 重启（复用 run_all_paper_tests.py）
