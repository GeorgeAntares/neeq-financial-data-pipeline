# ---------------------------------------------------------------------------
# Multi-stage Dockerfile: builds React/TypeScript/WASM UI + FastAPI PDF API
# Usage: docker compose up --build  ->  http://localhost:8000 (UI + /docs)
# ---------------------------------------------------------------------------

# Stage 1: Build TypeScript + React + ECharts + SQLite WASM static frontend
FROM node:22-slim AS web-builder
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Stage 2: Lean Python 3.11 FastAPI + DuckDB + PDFParser runtime
FROM python:3.11-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    NEEQ_MAX_UPLOAD_MB=50

WORKDIR /app

# Minimal OS libs required by pdfplumber/PyMuPDF & healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
      curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-api.txt ./
RUN pip install --upgrade pip && pip install -r requirements-api.txt

# Copy backend pipeline, SQL models, and data bundle
COPY *.py ./
COPY sql/ ./sql/
COPY sample_data/ ./sample_data/
COPY web/public/data/ ./web/public/data/
COPY --from=web-builder /app/web/dist ./web/dist

# Drop root privileges
RUN useradd --create-home --shell /bin/bash appuser \
    && chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/api/health || exit 1

CMD ["uvicorn", "api_server:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
