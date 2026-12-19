"""模拟交易 Web 后端 API 测试。

用临时数据目录覆盖后端 REST 接口的读写链路；
``backend`` 与 ``paper-trading`` 目录名不可作为包导入，按 sys.path 方式加载。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

_PAPER_TRADING_DIR = Path(__file__).resolve().parents[1] / "dashboard" / "paper-trading"
for _p in (str(_PAPER_TRADING_DIR / "backend"), str(_PAPER_TRADING_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from backend.app import app  # noqa: E402


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    data_dir = tmp_path / "paper_trading"
    data_dir.mkdir()
    (data_dir / "prices").mkdir()
    with TestClient(app) as c:
        c.data_dir = data_dir  # type: ignore[attr-defined]
        yield c


def _q(client: TestClient, **params: str) -> dict[str, str]:
    return {"data_dir": str(client.data_dir), **params}


def test_health(client: TestClient) -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


def test_subpath_prefix_pass_through(client: TestClient) -> None:
    """反代原样透传 /papertrading 前缀时，中间件剥离后路由照常工作。"""
    resp = client.get("/papertrading/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


@pytest.mark.skipif(
    not (_PAPER_TRADING_DIR / "frontend" / "dist" / "index.html").exists(),
    reason="frontend/dist 未构建",
)
def test_spa_deep_link_falls_back_to_index(client: TestClient) -> None:
    """前端路由深链（如 /asset-history）回退 index.html，而不是 404。"""
    resp = client.get("/asset-history")
    assert resp.status_code == 200
    assert "text/html" in resp.headers["content-type"]
    # 反代剥离前缀后的深链同样可直达
    resp = client.get("/papertrading/asset-history")
    assert resp.status_code == 200


def test_data_dir_missing_404(client: TestClient) -> None:
    resp = client.get("/api/overview", params={"data_dir": "/nonexistent/path"})
    assert resp.status_code == 404


def test_account_lifecycle(client: TestClient) -> None:
    # 创建
    resp = client.post("/api/accounts", params=_q(client), json={
        "account_id": "webapi_test",
        "initial_cash": 200000,
    })
    assert resp.status_code == 200, resp.text
    summary = client.data_dir / "webapi_test" / "summary" / "summary.json"
    assert summary.exists()

    # 重复创建 → 400
    resp = client.post("/api/accounts", params=_q(client), json={"account_id": "webapi_test"})
    assert resp.status_code == 400

    # 非法 ID → 400
    resp = client.post("/api/accounts", params=_q(client), json={"account_id": "../evil"})
    assert resp.status_code == 400

    # 总览含新账户
    resp = client.get("/api/overview", params=_q(client))
    assert resp.status_code == 200
    payload = resp.json()
    row = next(r for r in payload["accounts"] if r["account_id"] == "webapi_test")
    assert row["initial_cash"] == 200000
    assert row["total_asset"] == 200000

    # 详情
    resp = client.get("/api/accounts/webapi_test/detail", params=_q(client))
    assert resp.status_code == 200
    detail = resp.json()
    assert detail["metrics"]["total_asset"] == 200000
    assert detail["orders"] == []

    # 删除（数据移入 .trash）
    resp = client.delete("/api/accounts/webapi_test", params=_q(client))
    assert resp.status_code == 200
    assert not (client.data_dir / "webapi_test").exists()


def test_path_traversal_rejected(client: TestClient) -> None:
    resp = client.get("/api/accounts/..%2Fetc/detail", params=_q(client))
    assert resp.status_code in (400, 404)


def test_today_and_asset_history_empty(client: TestClient) -> None:
    resp = client.get("/api/today", params=_q(client))
    assert resp.status_code == 200
    assert resp.json()["rows"] == []

    resp = client.get("/api/asset-history", params=_q(client))
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["dates"] == []
    assert payload["series"] == {}


def test_status_accounts_empty(client: TestClient) -> None:
    resp = client.get("/api/status/accounts", params=_q(client))
    assert resp.status_code == 200
    assert resp.json() == {"rows": [], "rejected": []}


def test_log_endpoints(client: TestClient, tmp_path: Path) -> None:
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    (log_dir / "demo_paper_test.log").write_text(
        "\n".join(f"2026-11-07 10:00:{i:02d} | INFO | line {i}" for i in range(250))
        + "\n2026-11-07 10:01:00 | ERROR | boom\n",
        encoding="utf-8",
    )

    resp = client.get(
        "/api/logs/demo_paper_test.log/tail",
        params={"log_dir": str(log_dir), "lines": 10},
    )
    assert resp.status_code == 200
    assert len(resp.json()["lines"]) == 10

    resp = client.get(
        "/api/logs/demo_paper_test.log/page",
        params={"log_dir": str(log_dir), "page": 1, "page_size": 100},
    )
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["total_pages"] == 3
    assert payload["page"] == 1
    # 最新一页含末尾的 ERROR 行
    assert any("ERROR" in ln for ln in payload["lines"])

    # 目录穿越 → 404
    resp = client.get(
        "/api/logs/..%2Fsecret.log/tail",
        params={"log_dir": str(log_dir)},
    )
    assert resp.status_code == 404


def test_status_logs_missing_dir(client: TestClient) -> None:
    resp = client.get(
        "/api/status/logs",
        params=_q(client) | {"log_dir": "/nonexistent/logs"},
    )
    assert resp.status_code == 200
    assert resp.json() == {"exists": False, "rows": []}


def test_controls_unavailable_or_list(client: TestClient) -> None:
    resp = client.get("/api/controls")
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["available"] in (True, False)
    if not payload["available"]:
        resp = client.post("/api/controls/x/start")
        assert resp.status_code == 400
