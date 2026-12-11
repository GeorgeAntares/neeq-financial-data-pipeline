#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
PY_CMD="${PYTHON:-python3}"
command -v "$PY_CMD" >/dev/null 2>&1 || PY_CMD="python"

echo "========================================================================"
echo "  NEEQ Financial Research Workbench - Local FastAPI + AI Engine Launcher"
echo "========================================================================"
echo "  Working directory: $(pwd)"

if ! "$PY_CMD" -c "import fastapi, uvicorn, openpyxl, pdfplumber, fitz, duckdb, sklearn" >/dev/null 2>&1; then
  echo "[1/2] Installing API dependencies from requirements-api.txt..."
  "$PY_CMD" -m pip install -r requirements-api.txt
fi

echo "[2/2] Starting server on http://127.0.0.1:8000 (Ctrl+C to stop)..."
(
  for _ in $(seq 1 40); do
    sleep 0.5
    if curl -fsS http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
      if command -v open >/dev/null 2>&1; then
        open "http://127.0.0.1:8000/"
      elif command -v xdg-open >/dev/null 2>&1; then
        xdg-open "http://127.0.0.1:8000/"
      fi
      break
    fi
  done
) &

exec "$PY_CMD" -m uvicorn api_server:app --host 127.0.0.1 --port 8000
