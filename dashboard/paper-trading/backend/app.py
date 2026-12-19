"""模拟交易 Web 后端（FastAPI）。

为 ``dashboard/paper-trading/frontend`` 提供 REST API，复用同目录下的
纯逻辑模块（``data_loader`` / ``pricing`` / ``monitor`` / ``process_control``），
不依赖 Streamlit。

运行::

    uvicorn backend.app:app --port 8600

若 ``frontend/dist`` 存在则同时托管前端静态资源（生产模式）；
开发模式前端走 Vite dev server，``/api`` 由 vite proxy 转发到本服务。
"""

from __future__ import annotations

import json
import logging
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

# dashboard/paper-trading/backend/app.py -> dashboard/paper-trading
_BACKEND_DIR = Path(__file__).resolve().parent
_PAPER_TRADING_DIR = _BACKEND_DIR.parent
if str(_PAPER_TRADING_DIR) not in sys.path:
    sys.path.insert(0, str(_PAPER_TRADING_DIR))

import data_loader  # noqa: E402
import monitor  # noqa: E402
import pricing  # noqa: E402
import process_control  # noqa: E402

logger = logging.getLogger("paper_trading_web")


class _PrefixStripMiddleware:
    """子路径反代兼容：请求以部署前缀（默认 ``/papertrading``）开头时剥掉前缀再路由。

    两种反代形态都能工作：

    - 反代剥离前缀（``proxy_pass ...:8600/`` 带尾斜线）→ 前缀不出现，原样放行；
    - 反代原样透传（``proxy_pass ...:8600``）→ 剥掉前缀，
      使 ``/papertrading/api/x`` 命中 ``/api/x`` 路由。
    前缀可用环境变量 ``PAPER_WEB_PREFIX`` 覆盖，置空字符串即停用。
    """

    def __init__(self, app: Any, prefix: str = "/papertrading") -> None:
        self.app = app
        self.prefix = prefix.rstrip("/")

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if self.prefix and scope["type"] in ("http", "websocket"):
            path = scope.get("path", "")
            if path == self.prefix:
                scope["path"] = "/"
                scope["raw_path"] = b"/"
            elif path.startswith(self.prefix + "/"):
                scope["path"] = path[len(self.prefix):]
                raw = scope.get("raw_path")
                if raw:
                    scope["raw_path"] = raw[len(self.prefix.encode()):]
        await self.app(scope, receive, send)


app = FastAPI(title="Paper Trading Dashboard API", version="1.0.0")
app.add_middleware(
    _PrefixStripMiddleware, prefix=os.getenv("PAPER_WEB_PREFIX", "/papertrading")
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── 序列化工具 ──────────────────────────────────────────────────────


def _json_safe(value: Any) -> Any:
    """递归把 DataFrame 单元值转成 JSON 安全类型。"""
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if np.isfinite(value) else None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        f = float(value)
        return f if np.isfinite(f) else None
    if isinstance(value, (datetime, pd.Timestamp)):
        return value.isoformat()
    if pd.isna(value):
        return None
    return str(value)


def df_records(df: pd.DataFrame) -> list[dict[str, Any]]:
    """DataFrame → JSON 安全 records（列名保持英文，由前端映射展示名）。"""
    if df is None or df.empty:
        return []
    df = df.replace([np.inf, -np.inf], np.nan)
    return [
        {col: _json_safe(row[col]) for col in df.columns}
        for row in df.to_dict(orient="records")
    ]


def _data_dir(override: str | None) -> Path:
    return data_loader.resolve_data_dir(override)


def _require_data_dir(data_dir: Path) -> None:
    if not data_dir.exists():
        raise HTTPException(status_code=404, detail=f"数据目录不存在：{data_dir}")


# 行情自动同步（价格缓存非当日时后台补一轮，与 Streamlit 版行为一致）──
# full_tick 拥塞时同步可能耗时数十秒，为避免阻塞页面请求，放在守护线程里执行；
# 接口立即返回 "pending"，前端提示后延迟自动刷新。

_AUTO_SYNC_ATTEMPTS: dict[str, float] = {}
_AUTO_SYNC_RUNNING: set[str] = set()
_AUTO_SYNC_TTL_SECS = 600.0


def _run_auto_sync(data_dir: Path, key: str) -> None:
    """线程体：拉取并落盘行情，任何失败都静默（沿用缓存价格）。"""
    try:
        host = _env("QMT_SERVER_HOST", "localhost")
        port = int(_env("QMT_SERVER_PORT", "8083"))
        api_key = _env("QMT_SERVER_API_KEY", "")
        prices, source = _fetch_latest_prices_core(data_dir, host, port, api_key)
        if prices:
            pricing.save_price_cache(data_dir, prices, close=source == "close")
            logger.info("行情已自动同步（%s），共 %d 只", source, len(prices))
    except Exception:
        logger.exception("自动同步行情失败，沿用缓存价格")
    finally:
        _AUTO_SYNC_RUNNING.discard(key)


def _auto_sync_prices_if_stale(data_dir: Path) -> str:
    """缓存非当日时启动后台同步线程。

    Returns:
        ``"pending"``（本次已触发后台同步）、``""``（缓存新鲜 / 正在同步 / 冷却中）。
    """
    key = str(data_dir)
    now = datetime.now().timestamp()
    if key in _AUTO_SYNC_RUNNING:
        return ""
    if now - _AUTO_SYNC_ATTEMPTS.get(key, 0.0) < _AUTO_SYNC_TTL_SECS:
        return ""
    current_raw = pricing.load_price_cache_raw(data_dir, None)
    if current_raw and pricing._is_current_cache_fresh(current_raw):
        return ""

    _AUTO_SYNC_ATTEMPTS[key] = now
    _AUTO_SYNC_RUNNING.add(key)
    import threading

    threading.Thread(target=_run_auto_sync, args=(data_dir, key), daemon=True).start()
    return "pending"


def _env(name: str, default: str) -> str:
    import os

    return os.getenv(name, default)


def _fetch_latest_prices_core(
    data_dir: Path, host: str, port: int, api_key: str
) -> tuple[dict[str, float], str]:
    """汇总全部持仓代码并从 qmt-server 拉最新价（失败回退收盘价）。"""
    codes: set[str] = set()
    for aid in data_loader.list_account_ids(data_dir):
        orders = data_loader.load_all_orders(data_dir, aid)
        if not orders.empty and "stock_code" in orders.columns:
            codes.update(str(c) for c in orders["stock_code"].dropna().unique())
    if not codes:
        return {}, "tick"
    return pricing.fetch_latest_prices(host, int(port), api_key, sorted(codes))


# ── 请求模型 ────────────────────────────────────────────────────────


class ServerConfig(BaseModel):
    """qmt-server 连接配置（前端逐请求传入，服务端可用同名环境变量兜底）。"""

    host: str = "localhost"
    port: int = 8083
    api_key: str = ""


class CreateAccountRequest(BaseModel):
    account_id: str
    initial_cash: float = 100_000.0


class FetchPricesRequest(ServerConfig):
    pass


class UpdateClosesRequest(ServerConfig):
    pass


# ── 基础 ────────────────────────────────────────────────────────────


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/settings")
def get_settings(data_dir: str | None = None) -> dict[str, Any]:
    """全局设置：数据目录、价格源标签、收盘价缓存信息、默认日志目录。"""
    d = _data_dir(data_dir)
    close_cache = pricing.load_daily_close_cache(d)
    has_closes = bool(close_cache.get("closes"))
    return {
        "data_dir": str(d),
        "data_dir_exists": d.exists(),
        "price_source_label": pricing.get_price_source_label(d),
        "closes_cache": (
            {
                "end_time": close_cache.get("end_time", ""),
                "timestamp": str(close_cache.get("timestamp", ""))[:16],
                "n_codes": len(close_cache.get("closes") or {}),
            }
            if has_closes
            else None
        ),
        "default_log_dir": _env(
            "PAPER_TEST_LOG_DIR", "/home/claude/quant_free_strategies/paper_test_logs"
        ),
    }


# ── 总览 / 账户 ─────────────────────────────────────────────────────


def _live_overview(data_dir: Path) -> dict[str, Any]:
    """总览卡片数据 + 账户实时摘要行。"""
    config = data_loader.load_config(data_dir)
    summaries = data_loader.load_all_summaries(data_dir)
    live_df = pricing.build_live_summaries_df(data_dir, config, summaries)
    totals = {"accounts": 0, "total_asset": 0.0, "total_pnl": 0.0, "total_trades": 0}
    if not live_df.empty:
        total_pnl = float(live_df["total_pnl"].sum())
        total_initial = float(live_df["initial_cash"].sum())
        totals = {
            "accounts": int(len(live_df)),
            "total_asset": float(live_df["total_asset"].sum()),
            "total_pnl": total_pnl,
            "total_trades": int(live_df["total_trades"].sum()),
            "total_return_rate": (total_pnl / total_initial) if total_initial else 0.0,
        }
    return {"totals": totals, "accounts": df_records(live_df)}


@app.get("/api/overview")
def overview(data_dir: str | None = None) -> dict[str, Any]:
    d = _data_dir(data_dir)
    _require_data_dir(d)
    sync_source = _auto_sync_prices_if_stale(d)
    payload = _live_overview(d)
    payload["auto_sync"] = sync_source
    payload["price_source_label"] = pricing.get_price_source_label(d)
    return payload


@app.get("/api/accounts")
def accounts(data_dir: str | None = None) -> list[dict[str, Any]]:
    d = _data_dir(data_dir)
    _require_data_dir(d)
    return _live_overview(d)["accounts"]


@app.post("/api/accounts")
def create_account(
    req: CreateAccountRequest, data_dir: str | None = None
) -> dict[str, Any]:
    d = _data_dir(data_dir)
    _require_data_dir(d)
    try:
        data_loader.create_account(d, req.account_id, req.initial_cash)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "account_id": req.account_id.strip()}


@app.delete("/api/accounts/{account_id}")
def remove_account(account_id: str, data_dir: str | None = None) -> dict[str, Any]:
    d = _data_dir(data_dir)
    _require_data_dir(d)
    try:
        trashed = data_loader.remove_account(d, account_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "trashed": str(trashed) if trashed else None}


# ── 单个账户详情 ────────────────────────────────────────────────────

_ORDER_CHART_FIELDS = [
    "trade_date",
    "order_time",
    "order_id",
    "stock_code",
    "order_type",
    "order_type_label",
    "order_volume",
    "traded_volume",
    "traded_price",
    "price",
    "commission",
    "stamp_tax",
    "status",
]


@app.get("/api/accounts/{account_id}/detail")
def account_detail(account_id: str, data_dir: str | None = None) -> dict[str, Any]:
    """账户详情一次拉齐：实时盈亏、持仓、委托（含最新价/估算盈亏）、走势图数据。"""
    d = _data_dir(data_dir)
    _require_data_dir(d)
    # 与 create_account 同级的 ID 校验，避免路径穿越
    try:
        data_loader._validate_account_id(account_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    config = data_loader.load_config(d)
    account_config = config.get(account_id, {})
    summary = data_loader.load_summary(d, account_id)
    orders_df = data_loader.load_all_orders(d, account_id)

    initial_cash = float(
        account_config.get("initial_cash", summary.get("initial_cash", 100_000))
    )

    live: dict[str, Any] = {}
    positions: list[dict[str, Any]] = []
    prices: dict[str, float] = {}
    if not orders_df.empty:
        stock_codes = [str(c) for c in orders_df["stock_code"].dropna().unique()]
        prices = pricing.resolve_prices(d, stock_codes, account_config)
        live = pricing.calculate_live_pnl(orders_df, prices, initial_cash)
        pos_df = live.get("positions", pd.DataFrame())
        if not pos_df.empty:
            positions = df_records(pos_df)

    # 走势图数据：datetime + 总资产 + 委托点
    chart: dict[str, Any] = {"points": []}
    required = {"trade_date", "order_time", "account_cash", "account_market_value"}
    if not orders_df.empty and required.issubset(set(orders_df.columns)):
        df = orders_df.copy()
        df["datetime"] = pd.to_datetime(
            df["trade_date"] + " " + df["order_time"], errors="coerce"
        )
        df = df.dropna(subset=["datetime"]).sort_values("datetime")
        df["total_asset"] = df["account_cash"] + df["account_market_value"]
        for row in df.to_dict(orient="records"):
            point = {
                "time": row["datetime"].isoformat(),
                "asset": _json_safe(row["total_asset"]),
            }
            for field in _ORDER_CHART_FIELDS:
                if field in row:
                    point[field] = _json_safe(row[field])
            chart["points"].append(point)

    # 委托记录（含最新价与估算盈亏，与账户详情表格同口径）
    orders = df_records(orders_df)
    if orders:
        price_by_code = prices
        for rec in orders:
            code = rec.get("stock_code")
            current = price_by_code.get(code)
            traded_price = rec.get("traded_price")
            volume = rec.get("traded_volume")
            rec["current_price"] = current if current is not None else traded_price
            if current is None or traded_price in (None, 0) or volume is None:
                rec["pnl"] = None
            else:
                direction = 1.0 if str(rec.get("order_type", "")) == "23" else -1.0
                rec["pnl"] = float((current - traded_price) * volume * direction)

    metrics = (
        {key: _json_safe(live[key]) for key in (
            "cash",
            "market_value",
            "total_asset",
            "total_pnl",
            "total_return_rate",
            "realized_pnl",
            "unrealized_pnl",
        )}
        if live
        else {
            # 无委托记录：回退 summary.json（仅有 config 注册的账户用初始资金兜底），
            # 与旧 Streamlit 版「暂无委托记录」分支口径一致
            "cash": float(summary.get("cash", initial_cash)),
            "market_value": float(summary.get("market_value", 0.0)),
            "total_asset": float(summary.get("total_asset", initial_cash)),
            "total_pnl": float(summary.get("total_pnl", 0.0)),
            "total_return_rate": float(summary.get("total_return_rate", 0.0)),
            "realized_pnl": float(summary.get("realized_pnl", 0.0)),
            "unrealized_pnl": float(summary.get("unrealized_pnl", 0.0)),
        }
    )

    return {
        "account_id": account_id,
        "summary": summary,
        "config": account_config,
        "initial_cash": initial_cash,
        "metrics": metrics,
        "positions": positions,
        "orders": orders,
        "chart": chart,
        "price_source_label": pricing.get_price_source_label(d),
        "has_orders": not orders_df.empty,
    }


# ── 今日交易 ────────────────────────────────────────────────────────


@app.get("/api/today")
def today(data_dir: str | None = None) -> dict[str, Any]:
    d = _data_dir(data_dir)
    _require_data_dir(d)
    _auto_sync_prices_if_stale(d)

    today_str = datetime.now().strftime("%Y%m%d")
    config = data_loader.load_config(d)
    live_df = pricing.build_live_summaries_df(d, config)
    live_index = (
        live_df.set_index("account_id") if not live_df.empty else pd.DataFrame()
    )

    rows: list[dict[str, Any]] = []
    for account_id in data_loader.list_account_ids(d):
        orders = data_loader.load_all_orders(d, account_id)
        if orders.empty or "trade_date" not in orders.columns:
            continue
        today_orders = orders[orders["trade_date"] == today_str]
        if today_orders.empty:
            continue

        buy_count = int((today_orders["order_type"].astype(str) == "23").sum())
        sell_count = int((today_orders["order_type"].astype(str) == "24").sum())
        stock_codes = sorted(str(c) for c in today_orders["stock_code"].dropna().unique())

        if not live_index.empty and account_id in live_index.index:
            live_row = live_index.loc[account_id]
            total_asset = float(live_row["total_asset"])
            total_pnl = float(live_row["total_pnl"])
            total_return_rate = float(live_row["total_return_rate"])
        else:
            total_asset = total_pnl = total_return_rate = 0.0

        rows.append(
            {
                "account_id": account_id,
                "orders_today": int(len(today_orders)),
                "buy_count": buy_count,
                "sell_count": sell_count,
                "stocks": ", ".join(stock_codes),
                "total_asset": total_asset,
                "total_pnl": total_pnl,
                "total_return_rate": total_return_rate,
            }
        )

    return {"date": today_str, "rows": rows}


# ── 资产走势 ────────────────────────────────────────────────────────


@app.get("/api/asset-history")
def asset_history(data_dir: str | None = None) -> dict[str, Any]:
    d = _data_dir(data_dir)
    _require_data_dir(d)

    wide_df, initial_map, stats_df, holdings = data_loader.load_asset_history(d)
    close_cache = pricing.load_daily_close_cache(d)
    closes = close_cache.get("closes") or {}
    if closes and not wide_df.empty:
        wide_df = pricing.revalue_asset_history_tail(wide_df, holdings, closes)

    series: dict[str, list[Any]] = {}
    if not wide_df.empty:
        for aid in wide_df.columns:
            series[aid] = [_json_safe(v) for v in wide_df[aid].tolist()]

    return {
        "dates": list(wide_df.index) if not wide_df.empty else [],
        "series": series,
        "initial": {k: float(v) for k, v in initial_map.items()},
        "stats": df_records(stats_df.reset_index() if not stats_df.empty else stats_df),
        "closes_cache": (
            {
                "end_time": close_cache.get("end_time", ""),
                "timestamp": str(close_cache.get("timestamp", ""))[:16],
            }
            if closes
            else None
        ),
    }


# ── 行情操作 ────────────────────────────────────────────────────────


@app.post("/api/prices/fetch")
def fetch_prices(req: FetchPricesRequest, data_dir: str | None = None) -> dict[str, Any]:
    """从 qmt-server 拉最新价（失败回退收盘价）并保存缓存。"""
    d = _data_dir(data_dir)
    _require_data_dir(d)
    try:
        prices, source = _fetch_latest_prices_core(
            d, req.host, int(req.port), req.api_key
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    if not prices:
        raise HTTPException(status_code=502, detail="未能获取到任何有效价格")

    pricing.save_price_cache(d, prices, close=source == "close")
    config = data_loader.load_config(d)
    n_accounts = len(data_loader.list_account_ids(d))
    return {"updated": len(prices), "source": source, "accounts": n_accounts}


@app.post("/api/prices/closes")
def update_closes(
    req: UpdateClosesRequest, data_dir: str | None = None
) -> dict[str, Any]:
    """拉取全部持仓的日收盘价（含历史补下载，可能耗时数分钟）。"""
    d = _data_dir(data_dir)
    _require_data_dir(d)

    wide_df, _, _, holdings = data_loader.load_asset_history(d)
    codes = sorted({c for h in holdings.values() for c in (h.get("volumes") or {})})
    if not codes:
        raise HTTPException(status_code=400, detail="当前没有任何账户持仓")
    if wide_df.empty:
        raise HTTPException(status_code=400, detail="暂无任何委托记录")

    start = str(wide_df.index[0])
    end = datetime.now().strftime("%Y%m%d")
    try:
        closes, missing = pricing.ensure_daily_closes(
            req.host, int(req.port), req.api_key, codes, start, end
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"拉取日收盘价失败：{exc}") from exc
    if not closes:
        raise HTTPException(status_code=502, detail="未能获取到任何日收盘价")

    pricing.save_daily_close_cache(d, closes, start, end)
    return {"n_codes": len(closes), "n_missing": len(missing)}


# ── 账户状态监控 ────────────────────────────────────────────────────


@app.get("/api/status/accounts")
def status_accounts(
    data_dir: str | None = None, active_days: int = Query(7, ge=1, le=365)
) -> dict[str, Any]:
    d = _data_dir(data_dir)
    _require_data_dir(d)
    config = data_loader.load_config(d)
    status_df, rejected_df = monitor.build_account_status_df(
        d, config, active_days=active_days
    )
    return {"rows": df_records(status_df), "rejected": df_records(rejected_df)}


@app.get("/api/status/logs")
def status_logs(
    log_dir: str,
    data_dir: str | None = None,
    alive_minutes: float = Query(10.0, ge=0.5),
) -> dict[str, Any]:
    d = _data_dir(data_dir)
    _require_data_dir(d)
    account_ids = data_loader.list_account_ids(d)
    log_path = Path(log_dir.strip()).expanduser()
    if not log_path.exists():
        return {"exists": False, "rows": []}
    df = monitor.build_log_status_df(log_path, account_ids, alive_minutes=alive_minutes)
    return {"exists": True, "rows": df_records(df)}


# ── 日志浏览 ────────────────────────────────────────────────────────

# 完整日志行缓存：{path+mtime: lines}，与 Streamlit 版一致限制条数防内存膨胀
_LOG_LINES_CACHE: dict[str, tuple[float, list[str]]] = {}
_LOG_LINES_CACHE_MAX = 3


def _resolve_log(log_dir: str, name: str) -> Path:
    """解析并校验日志文件路径（只允许 log_dir 下的 .log 文件，防目录穿越）。"""
    base = Path(log_dir.strip()).expanduser().resolve()
    path = (base / name).resolve()
    if path.parent != base or path.suffix != ".log" or not path.is_file():
        raise HTTPException(status_code=404, detail=f"日志文件不存在：{name}")
    return path


@app.get("/api/logs/{name}/tail")
def log_tail(
    name: str,
    log_dir: str,
    lines: int = Query(200, ge=1, le=5000),
    errors_only: bool = False,
) -> dict[str, Any]:
    path = _resolve_log(log_dir, name)
    tail_lines = monitor.tail_log_lines(path, max_lines=max(500, lines))
    if errors_only:
        tail_lines = [ln for ln in tail_lines if monitor.is_error_line(ln)]
    return {"lines": tail_lines[-lines:]}


@app.get("/api/logs/{name}/page")
def log_page(
    name: str,
    log_dir: str,
    page: int = Query(1, ge=1),
    page_size: int = Query(500, ge=10, le=5000),
    errors_only: bool = False,
) -> dict[str, Any]:
    """分页浏览完整日志：第 1 页为最新一页，页码越大越早。"""
    path = _resolve_log(log_dir, name)

    cache_key = str(path)
    mtime = path.stat().st_mtime
    cached = _LOG_LINES_CACHE.get(cache_key)
    if cached and cached[0] == mtime:
        all_lines = cached[1]
    else:
        all_lines = monitor.read_all_log_lines(path)
        if len(_LOG_LINES_CACHE) >= _LOG_LINES_CACHE_MAX:
            _LOG_LINES_CACHE.pop(next(iter(_LOG_LINES_CACHE)))
        _LOG_LINES_CACHE[cache_key] = (mtime, all_lines)

    shown = [ln for ln in all_lines if monitor.is_error_line(ln)] if errors_only else all_lines
    total_lines = len(shown)
    total_pages = max(1, -(-total_lines // page_size))
    page = max(1, min(page, total_pages))

    end = total_lines - (page - 1) * page_size
    start = max(0, end - page_size)
    return {
        "page": page,
        "total_pages": total_pages,
        "total_lines": total_lines,
        "file_lines": len(all_lines),
        "start_line": start + 1 if total_lines else 0,
        "end_line": end,
        "size_mb": round(path.stat().st_size / 1024 / 1024, 2),
        "lines": shown[start:end],
    }


# ── 策略进程控制 ────────────────────────────────────────────────────


@app.get("/api/controls")
def strategy_controls() -> dict[str, Any]:
    controls = process_control.list_strategy_controls()
    return {
        "available": controls is not None,
        "orchestrator": str(process_control.ORCHESTRATOR_FILE),
        "controls": controls or [],
    }


@app.post("/api/controls/{stem}/{action}")
def strategy_action(stem: str, action: str) -> dict[str, Any]:
    result = process_control.perform_action(stem, action)
    status = str(result.get("status", ""))
    if status.startswith(("BAD_ACTION", "ORCHESTRATOR", "NOT_FOUND")):
        raise HTTPException(status_code=400, detail=status)
    return result


# ── 前端静态资源（生产模式）─────────────────────────────────────────


class _SPAStaticFiles(StaticFiles):
    """SPA 静态托管：路径不存在时回退 ``index.html``。

    前端是 React 单页应用（客户端路由），深链或刷新 ``/asset-history``
    这类路由时静态文件找不到，必须回退到 ``index.html`` 交给前端路由处理。
    """

    async def get_response(self, path: str, scope: dict) -> Any:
        from starlette.exceptions import HTTPException as StarletteHTTPException

        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            # 未匹配路由的 /api/* 请求也会落到本 mount，必须保持 404 语义
            # （路径含编码斜杠等畸形请求不能回退成 200 的 index.html）
            if exc.status_code != 404 or path.split("/", 1)[0] == "api":
                raise
            return await super().get_response("index.html", scope)


_DIST_DIR = _BACKEND_DIR.parent / "frontend" / "dist"
if _DIST_DIR.is_dir():
    app.mount("/", _SPAStaticFiles(directory=_DIST_DIR, html=True), name="frontend")


@app.exception_handler(HTTPException)
async def http_exception_handler(_, exc: HTTPException) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
