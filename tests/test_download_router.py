"""下载路由与落点探测超时测试。

背景（2026-12-18）：bigqmt 命名管道 RPC 超时后，
``POST /api/download/history_data2`` 仍返回 HTTP 200 + ``status="ok"``，
失败仅埋在 ``result[code]="error: named pipe rpc timeout"`` 中，
调用方只看 HTTP 状态码会误判为下载成功。
"""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from qmt_bridge.server import downloader
from qmt_bridge.server.models import BatchDownloadRequest
from qmt_bridge.server.routers import download as download_router


def _request(stocks: list[str]) -> BatchDownloadRequest:
    return BatchDownloadRequest(stock_list=stocks, period="1d")


def test_history_data2_all_ok(monkeypatch):
    monkeypatch.setattr(
        download_router,
        "download_history_data2_safe",
        lambda stocks, **kw: {code: "ok" for code in stocks},
    )
    resp = download_router.download_history_data2(_request(["600519.SH"]))
    assert resp["status"] == "ok"
    assert resp["result"] == {"600519.SH": "ok"}


def test_history_data2_all_error_raises_502(monkeypatch):
    monkeypatch.setattr(
        download_router,
        "download_history_data2_safe",
        lambda stocks, **kw: {code: "error: named pipe rpc timeout" for code in stocks},
    )
    with pytest.raises(HTTPException) as exc_info:
        download_router.download_history_data2(_request(["600519.SH", "000858.SZ"]))
    assert exc_info.value.status_code == 502
    assert "named pipe rpc timeout" in exc_info.value.detail


def test_history_data2_partial_error_returns_partial(monkeypatch):
    monkeypatch.setattr(
        download_router,
        "download_history_data2_safe",
        lambda stocks, **kw: {
            "600519.SH": "ok",
            "000858.SZ": "error: named pipe rpc timeout",
        },
    )
    resp = download_router.download_history_data2(_request(["600519.SH", "000858.SZ"]))
    assert resp["status"] == "partial"
    assert resp["result"]["000858.SZ"].startswith("error:")


def test_bigqmt_probe_passes_short_timeout_when_supported(monkeypatch):
    captured: list[dict] = []

    class _CompatXtdata:
        def download_history_data2(self, stock_list, period, **kw):
            return {"finished": len(stock_list), "total": len(stock_list)}

        def get_market_data_ex(
            self, field_list=None, stock_list=None, period=None, count=None, timeout_seconds=None
        ):
            captured.append({"stock_list": stock_list, "timeout_seconds": timeout_seconds})
            import pandas as pd

            return {code: pd.DataFrame({"close": [1.0]}) for code in stock_list}

    monkeypatch.setattr(downloader, "xtdata", _CompatXtdata())
    results = downloader._download_history_data2_bigqmt(["600519.SH"], "1d")
    assert results == {"600519.SH": "ok"}
    assert captured == [{"stock_list": ["600519.SH"], "timeout_seconds": 15.0}]


def test_bigqmt_probe_filters_timeout_for_mini_signature(monkeypatch):
    class _MiniXtdata:
        def download_history_data2(self, stock_list, period, **kw):
            return {"finished": len(stock_list), "total": len(stock_list)}

        def get_market_data_ex(self, field_list=None, stock_list=None, period=None, count=None):
            import pandas as pd

            return {code: pd.DataFrame({"close": [1.0]}) for code in stock_list}

    monkeypatch.setattr(downloader, "xtdata", _MiniXtdata())
    assert downloader._download_history_data2_bigqmt(["600519.SH"], "1d") == {"600519.SH": "ok"}
