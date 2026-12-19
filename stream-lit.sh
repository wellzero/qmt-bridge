#!/usr/bin/env bash
# Launch the paper-trading dashboard (FastAPI backend serving the built
# React frontend from dashboard/paper-trading) as a detached uvicorn
# server on port 8600.
#
# Usage: ./stream-lit.sh [start|stop|restart|status]   (default: start)
set -euo pipefail

PYTHON=/opt/quantfree/bin/python3
APP_DIR=dashboard/paper-trading
# 沿用旧 Streamlit 占用的 8501，现有 Caddy/反代链路（→ :8501）无需改动
PORT=8501
LOG_DIR=logs
LOG_FILE=$LOG_DIR/trading_summary.log

# Always run from the repo root (this script's directory)
cd "$(dirname "$0")"

pid_of_app() {
    { pgrep -f "uvicorn backend.app:app" 2>/dev/null \
        || ps aux 2>/dev/null | grep "[u]vicorn backend.app:app" | awk '{print $2}'; } || true
}

# 旧版 Streamlit 仪表盘进程（trading_summary.py 已删除，但旧进程可能仍在运行）。
# 兼容相对/绝对路径启动的 cmdline，且不依赖 pgrep（个别精简系统无 procps）。
pid_of_legacy() {
    { pgrep -f "streamlit run.*paper-trading" 2>/dev/null \
        || ps aux 2>/dev/null | grep "[s]treamlit run.*paper-trading" | awk '{print $2}'; } || true
}

is_running() {
    [ -n "$(pid_of_app)" ]
}

start() {
    if is_running; then
        echo "Already running (PID $(pid_of_app | tr '\n' ' ')) on port $PORT"
        return 0
    fi
    if [ ! -d "$APP_DIR/frontend/dist" ]; then
        echo "ERROR: $APP_DIR/frontend/dist not found." >&2
        echo "Build the frontend first: cd $APP_DIR/frontend && npm install && npm run build" >&2
        exit 1
    fi
    mkdir -p "$LOG_DIR"
    setsid nohup "$PYTHON" -m uvicorn backend.app:app --app-dir "$APP_DIR" \
        --host 0.0.0.0 --port "$PORT" \
        >> "$LOG_FILE" 2>&1 &
    echo "Started (PID $!) -> http://localhost:$PORT  (log: $LOG_FILE)"
}

stop() {
    local legacy_pids
    legacy_pids=$(pid_of_legacy)
    if [ -n "$legacy_pids" ]; then
        echo "Stopping legacy streamlit PID(s) $legacy_pids ..."
        kill $legacy_pids 2>/dev/null || true
    fi
    local pids
    pids=$(pid_of_app)
    if [ -z "$pids" ]; then
        echo "Not running"
        return 0
    fi
    echo "Stopping PID(s) $pids ..."
    kill $pids 2>/dev/null || true
    for _ in $(seq 1 20); do
        is_running || { echo "Stopped"; return 0; }
        sleep 0.5
    done
    echo "Force killing..."
    kill -9 $(pid_of_app) 2>/dev/null || true
    echo "Stopped"
}

status() {
    local legacy_pids
    legacy_pids=$(pid_of_legacy)
    if [ -n "$legacy_pids" ]; then
        echo "Legacy streamlit still running (PID $(echo $legacy_pids | tr '\n' ' ')) — run '$0 stop' to kill"
    fi
    if is_running; then
        echo "Running (PID $(pid_of_app | tr '\n' ' ')) on port $PORT"
        ss -ltnp 2>/dev/null | grep ":$PORT" || true
    else
        echo "Not running"
        exit 1
    fi
}

case "${1:-start}" in
    start)   start ;;
    stop)    stop ;;
    restart) stop; start ;;
    status)  status ;;
    *) echo "Usage: $0 [start|stop|restart|status]" >&2; exit 1 ;;
esac
