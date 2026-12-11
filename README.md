<p align="center">
  <a href="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/test.yml"><img src="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/test.yml/badge.svg" alt="tests"></a>
  <a href="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/pages.yml"><img src="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/pages.yml/badge.svg" alt="pages"></a>
  <img src="https://img.shields.io/badge/Version-0.6.0-blue?logo=git&logoColor=white" alt="Version">
  <img src="https://img.shields.io/badge/Python-3.11-blue?logo=python&logoColor=white" alt="Python">
  <img src="https://img.shields.io/badge/DuckDB-SQL%20%2B%20Parquet-FFF000?logo=duckdb&logoColor=black" alt="DuckDB">
  <img src="https://img.shields.io/badge/FastAPI-Docker-009688?logo=fastapi&logoColor=white" alt="FastAPI">
  <img src="https://img.shields.io/badge/TypeScript-React%20%2B%20WASM-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License">
</p>

<h1 align="center">NEEQ Financial Data Pipeline &amp; Research Workbench</h1>

<p align="center">
  <a href="https://georgeantares.github.io/neeq-financial-data-pipeline/"><strong>🚀 Live Interactive Workbench (865 Firms · SQL WASM)</strong></a> ·
  <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a> ·
  <a href="ANALYSIS_REPORT.en.md"><strong>English Analysis Report</strong></a> |
  <a href="ANALYSIS_REPORT.md">中文分析报告</a>
</p>

<p align="center">
  A full-stack financial data engineering, analytics warehouse, and interactive research platform for China's NEEQ (New Third Board) SMEs: crash-recoverable regulatory PDF ingestion (<strong>Python</strong>), columnar star-schema modeling &amp; automated SQL quality audits (<strong>DuckDB + Parquet</strong>), non-parametric inference &amp; leak-free ML, and a zero-backend live explorer with in-browser SQL execution (<strong>TypeScript + React + ECharts + SQLite WASM</strong>).
</p>

---

## Why This Project?

Financial statements from China's NEEQ (SME over-the-counter equity market) are published as messy, inconsistently formatted PDFs—making them a realistic testbed for both **data engineering** and **empirical financial analysis**:

- **Crash-recoverable ingestion**: Date-range API search (eliminates page-drift), SQLite WAL state machine, `%PDF-` header validation, and atomic `.part` writes.
- **High-recall three-tier statement extraction**: `PyMuPDF`-accelerated page locator + `pdfplumber` (full-table continuation matching, split-column merging, repeated-header & footnote stripping, parent-statement cutoff) + `RapidOCR` fallback — achieving **99.3% net-profit** and **98.7% OCF** coverage across **865 pure-NEEQ FY2025 filings** (0 exceptions across 927 parsed PDFs).
- **Automated CSRC sector classification**: `sector_extractor.py` parses official CSRC 19-category codes directly from annual-report overview pages (**98.4% classified**, cutting unclassified firms from 25.1% to 1.6%).
- **Accounting-first 4-layer data hygiene & statistical inference**: COGS-only gross margin (`97.6%`), non-positive equity ROE freezing, balance-sheet articulation (`644/645 = 99.8%`), CAS *Other Income* subsidy screening (`25.0%` of profitable firms), pure-NumPy **Mann-Whitney U tests + Bootstrap 95% CIs**, and leak-free in-fold CV preprocessing (`QuantileWinsorizer` + `SimpleImputer`).
- **Modern SQL Analytics Warehouse (`sql/` + `warehouse_builder.py`)**: Materializes all 865 pure-NEEQ firms into a ZSTD-compressed **DuckDB + Parquet Star Schema** (`dim_company`, `fact_financials`, `fact_ratios`, `fact_red_flags`), window-function peer percentiles (`PERCENT_RANK()`, `NTILE(4)`), and automated SQL data-quality assertions verified in CI.
- **Live Interactive Web Workbench (`web/` → GitHub Pages)**: Click [**georgeantares.github.io/neeq-financial-data-pipeline**](https://georgeantares.github.io/neeq-financial-data-pipeline/) to screen all **865 firms** with live one-page tearsheets, toggle outlier treatments in real time, stress-test the exact fitted L2 cash-gap model in a What-If simulator, download the ZSTD Parquet dataset, and execute arbitrary **SQL (CTEs & window functions)** directly in-browser via **SQLite WASM**.
- **Optional Real-Time PDF Microservice (`api_server.py` + `Dockerfile` + `docker-compose.yml`)**: Spin up `docker compose up --build` to launch an all-in-one container (`http://localhost:8000` + Swagger `/docs`) where you can drag-and-drop **any** NEEQ annual-report PDF (`POST /api/analyze-pdf`) for real-time 3-statement extraction, CSRC classification, 7-rule red-flag audit, and Cash-Gap risk scoring.

---

## End-to-End Architecture

```mermaid
flowchart LR
    A["NEEQ / CNINFO API<br/>Date-Range Search"] --> B["SQLite WAL State Machine<br/>pending → downloading → downloaded"]
    B --> C["3-Tier PDF Parser<br/>PyMuPDF → pdfplumber → RapidOCR"]
    C --> D["4-Layer Accounting Hygiene<br/>Articulation · Missingness · CSRC Sectors"]
    D --> E["DuckDB + Parquet Warehouse<br/>sql/01–05 Star Schema &amp; SQL QA"]
    D --> F["Statistical Lab &amp; Leak-Free CV<br/>Mann-Whitney U · DuPont · RF/Logit + SHAP"]
    E --> G["TypeScript / React Live Workbench<br/>865-Firm Tearsheets · Risk Simulator · WASM SQL"]
    F --> G
```

---

## Visual Highlights (FY2025 Pure-NEEQ Cross-Section, `n = 865`)

> Full methodology, hypothesis tests, tables, and caveats: [**`ANALYSIS_REPORT.en.md`**](ANALYSIS_REPORT.en.md)

| v0.4.0 Corpus Milestone | Result |
|---|---|
| **Pure-NEEQ FY2025 Sample** | **865** firms (from 927 parsed PDFs; 0 ChiNext/BSE contamination; **98.4%** official CSRC sectors) |
| **Statement Coverage** | Net Profit **99.3%** (`859/865`) · OCF **98.7%** (`854/865`) · BS Articulation **99.8%** (`644/645`) |
| **Key Hypothesis Tests** *(Software vs. Mfg)* | Gross Margin **+6.8 pp** (`p<0.001`) · Net Margin **−4.6 pp** (`p<0.001`) · ROE **−4.5 pp** (`p=0.007`) · DIO **−46d** (`p<0.001`) · DSO `+6d` (`p=0.087`, n.s.) |
| **Subsidy Screen (`其他收益`)** | **131 / 525 (25.0%)** of profitable NEEQ firms rely on *Other Income* for ≥30% of operating profit |
| **Leak-Free Cash-Gap RF** *(in-fold CV)* | 5-fold ROC-AUC **`0.638 ± 0.046`**, PR-AUC **`0.226 ± 0.026`** (+66% lift over `0.136` base rate, `n=848`) |

### 1. Industry Financial Portrait (Profitability, Earnings Quality & Working Capital)
![NEEQ Industry Financial Portrait](docs/assets/industry_board_en.png)

### 2. Robustness Audit: Software DSO Converges to Manufacturing After IQR Trim
Expanding from the small v0.3 subset (`n=24`) to **865 pure-NEEQ firms** (`Software n=117` vs. `Mfg n=429`) validated our earlier outlier warning: Software's DSO gap narrows to a non-significant `+6d` (`104d` vs. `97d`, `p=0.087`) and converges to **`95d` vs. `94d`** (`p=0.471`) after IQR trimming.

![Sensitivity Check](docs/assets/industry_sensitivity_en.png)

### 3. Industry DuPont Decomposition (`ROE = Net Margin × Asset Turnover × Leverage`)
Across **`n = 616`** complete positive-equity firms (`360` Mfg, `93` Software, `163` Other), Manufacturing's ROE lead (`5.4%` vs. `0.9%`, `p=0.007`) is driven overwhelmingly by **net margin** (`Spearman = 0.906`).

![Industry DuPont Decomposition](docs/assets/dupont_factors_en.png)

### 4. Automated One-Page Firm Tearsheet (`839944 Shenzhou Jinggong`)
Every company gets a publication-style tearsheet combining KPI cards, an income-statement waterfall bridge (with explicit **Income Tax**), three-way cash flows, DuPont & working-capital peer comparisons, and a **7-rule** red-flag screen including **Subsidy Dependent (`其他收益 / 营业利润 ≥ 30%`)**.

![Firm Tearsheet](docs/assets/firm_tearsheet_en.png)

---

## 60-Second Reproducible Demo (No Live Crawling Required)

Because full raw PDFs and bulk CSVs under `output/` are gitignored, the repository ships a lightweight **12-firm pure-NEEQ sample** under `sample_data/` (36 consolidated statement CSVs + `sector_map.csv`, ~183 KB) so you can reproduce the entire analytics and visualization pipeline offline in ~25 seconds:

```bash
git clone https://github.com/GeorgeAntares/neeq-financial-data-pipeline.git
cd neeq-financial-data-pipeline
pip install pandas matplotlib scikit-learn requests pdfplumber pymupdf

# Run metrics -> preprocessing -> industry portrait -> DuPont/PCA -> firm cards -> English charts
python run_demo.py
```

All generated CSVs, markdown audits, firm cards, and English charts are written to `output/demo/`.

---

## Full Installation & Live Crawling

- **Python 3.9+** on Windows, macOS, or Linux.
- Core dependencies: `requests`, `pdfplumber`, `pymupdf`, `pandas`, `matplotlib`, `scikit-learn`.
- Optional OCR / DL / explainability stacks in `requirements.txt`: `rapidocr_onnxruntime`, `torch`, `shap`.

```bash
pip install -r requirements.txt
```

### Live Crawl & Parse Commands

```bash
# Download 2025 NEEQ annual-report PDFs only (no CSV parse)
python main.py --start-date 2025-01-01 --end-date 2025-12-31 --skip-parse

# Search announcements into SQLite metadata only
python main.py --year 2025 --skip-download

# Download + parse into consolidated statement CSVs
python main.py --year 2025

# Re-export CSVs from on-disk annual-report PDFs (skips half-year / cancelled / summaries)
python reexport_csvs.py
```

Re-running skips PDFs already marked `downloaded` in `output/crawl_state.db`. Create an empty `STOP.txt` in the repo root to pause cleanly after the current company finishes. Pass `--source cninfo` for the CNINFO (巨潮) path, or `--resume` to import a legacy `announcements_list.csv` into SQLite.

### CLI Reference (`main.py`)

| Flag | Meaning | Default |
|---|---|---|
| `--source` | `neeq` or `cninfo` | `neeq` |
| `--year` | Announcement **publish** year (report year inferred from title) | last calendar year |
| `--start-date` / `--end-date` | Inclusive publish-date query window (`YYYY-MM-DD`) | none |
| `--max-pages` | Cap search pages (`0` = unlimited) | `0` |
| `--start-page` | Recovery offset into search results | `1` |
| `--skip-parse` | Download PDFs only | off |
| `--skip-download` | Search & persist metadata only | off |
| `--resume` | Import legacy announcement CSV into SQLite | off |

---

## Engineering & Data-Pipeline Design

### SQLite Crawl State Machine (`database.py`)
Crawl metadata lives in `output/crawl_state.db` (`WAL` mode, unique key `(source, pdf_url)`):

```
pending → downloading → downloaded
              ↓
            failed
```

Stale `downloading` rows from interrupted runs are automatically reset to `pending` on startup. Tables: **`announcements`** (metadata, `status`, `file_path`, `file_size`, `attempts`, `last_error`, `sha256`) and **`crawl_runs`** (query windows, counts, timestamps).

### Three-Tier PDF Table Parser (`pdf_parser.py`)
```
PyMuPDF fast locator → pdfplumber (full-table & split-column merger) → PyMuPDF fallback → RapidOCR
```
The locator requires `合并资产负债表` + `货币资金`, handles title-only income/cash-flow start pages, stops at the notes cover (`YYYY年度财务报表附注`) and parent-company statement restarts, strips footnote-reference columns (`注释31`, `五（一）`, `六、（3）`), merges split item-name columns, and **discards failed parses** rather than exporting corrupted rows. Across all **927 pure-NEEQ annual reports** (without OCR installed): **98.7%** extracted Income Statement & Net Profit (`915/927`), **98.7%** extracted OCF (`915/927`), **93.6%** extracted Balance Sheet (`868/927`), and **91.6%** extracted all three complete statements (`849/927`) with **0 exceptions**.

### Analytics & Modeling Pipeline

```bash
python sector_extractor.py                                                # Extract CSRC sectors from PDFs (98.4% hit rate)
python reexport_csvs.py --neeq-only --workers 6 --csv-dir output/analysis/_csv_neeq_v4
python company_metrics.py --csv-dir output/analysis/_csv_neeq_v4 --neeq-only
python preprocess.py              # Field exam, missingness mechanisms, IQR, before/after chart
python industry_portrait.py       # Working-capital & accruals portraits + Mann-Whitney U / Bootstrap CIs
python dupont_pca.py              # Industry DuPont decomposition (n=616) + NumPy SVD PCA (n=515)
python cash_gap_model.py          # Leak-free in-fold CV cash-gap classifier (n=848, RF ROC-AUC 0.638)
python report_card.py             # Four-section firm cards + 7 red-flag screen + tearsheets
python showcase_charts.py         # English publication figures under docs/assets/
python chart_catalog.py           # Organize figures by analytical question
python warehouse_builder.py       # Build DuckDB + Parquet star schema & export web/public/data/
```

### Run the Interactive Web Workbench or All-in-One Docker App Locally

```bash
# Option A: One-command Docker (serves both React Workbench + FastAPI live PDF upload API on :8000)
docker compose up --build
# Open http://localhost:8000 (UI) or http://localhost:8000/docs (OpenAPI Swagger)

# Option B: Local FastAPI backend only (connects seamlessly to live GitHub Pages or Vite dev)
pip install -r requirements-api.txt
uvicorn api_server:app --host 127.0.0.1 --port 8000

# Option C: Frontend dev server only
cd web && npm install && npm run dev
```

> **Note on Modeling Rigor**: On the expanded **848-firm** pure-NEEQ labeled set (`115` positives, `13.6%`), predicting `Net Profit > 0 & OCF < 0` from non-leaky balance-sheet and income-statement ratios with **in-fold** `QuantileWinsorizer` + `SimpleImputer` achieves **Random Forest 5-fold ROC-AUC `0.638 ± 0.046`** and **PR-AUC `0.226 ± 0.026`** (+66% lift over `0.136` baseline; L2 Logit ROC-AUC `0.592 ± 0.050`). Earlier scripts (`ml_financial_health.py`, `ml_evaluation.py`, `shap_analysis.py`, `dl_financial_health.py`) remain archived as cash-flow control experiments, not credit ratings.

---

## Testing & CI

```bash
# Python + DuckDB SQL + FastAPI unit & integration tests (118 tests)
python -m unittest discover -s tests -v

# TypeScript strict typecheck + Vite production build
cd web && npm ci && npm run build
```

The test suite covers **118 unit & integration tests** across 20 modules—including crawler normalization, SQLite WAL state recovery, PDF continuation/split-column parsing, CSRC PDF sector extraction, pure-NumPy Mann-Whitney U & Bootstrap CIs, accounting metrics & subsidy flags, **DuckDB Star-Schema SQL execution & Parquet QA assertions** (`tests/test_warehouse.py`), **FastAPI endpoints & real/mocked PDF upload validation** (`tests/test_api_server.py`), leak-free in-fold winsorization, report-card rendering, and bundled `sample_data/` end-to-end checks. GitHub Actions runs **3 CI jobs** on every PR (`unittest`, `web-build`, and a live `docker-smoke` build + `/api/health` container probe) and automatically deploys `web/dist/` to **GitHub Pages** on merges to `main`.

---

## Repository Layout

```text
neeq-financial-data-pipeline/
├── main.py                      # CLI orchestrator for NEEQ / CNINFO crawl & parse
├── neeq_crawler.py              # NEEQ JSONP search, title filter, atomic PDF download
├── cninfo_api.py                # Optional CNINFO (巨潮) API client
├── database.py                  # SQLite WAL state machine & crawl run tracking
├── pdf_parser.py                # 3-tier PDF statement locator & table extractor
├── data_exporter.py             # Statement CSV exporter
├── reexport_csvs.py             # Parallel batch re-export from on-disk annual-report PDFs
├── company_metrics.py           # First-block wide table + statement-quality & subsidy flags
├── preprocess.py                # Field audit, missingness log, IQR & scaling
├── industry_groups.py           # CSRC sector mapping (PDF folders or sector_map.csv)
├── sector_extractor.py          # Automated CSRC 19-sector extractor from annual-report PDFs
├── stat_tests.py                # Pure-NumPy Mann-Whitney U & Bootstrap 95% CI tests
├── industry_portrait.py         # Working-capital & accruals portraits + robustness + tests
├── dupont_pca.py                # Industry DuPont decomposition + NumPy SVD PCA
├── cash_gap_model.py            # Leak-free in-fold CV cash-gap baseline + SHAP
├── report_card.py               # Firm-level four-section report cards & 7 red flags
├── report_charts.py             # Tearsheet & cross-section figure renderer
├── showcase_charts.py           # English showcase figure generator (docs/assets/)
├── warehouse_builder.py         # DuckDB + Parquet Star-Schema builder & web data exporter
├── sql/                         # 5 production SQL models (Star Schema, benchmarks, window ranks, QA)
├── web/                         # TypeScript + React + Vite + ECharts + SQLite WASM live workbench
├── run_demo.py                  # Zero-crawl reproducible demo on sample_data/
├── sample_data/                 # Bundled 12-firm pure-NEEQ CSVs + sector_map.csv
├── docs/assets/                 # Committed English showcase charts
├── tests/                       # 19 unit-test modules (113 tests in GitHub Actions CI)
├── ANALYSIS_REPORT.en.md        # Full English analytical report
├── ANALYSIS_REPORT.md           # Full Chinese analytical report
├── company_metrics_dictionary.md
├── ROADMAP.md                   # Roadmap & completed milestones
└── .github/workflows/           # CI tests (Python + DuckDB + Web) & GitHub Pages deploy
```

*Legacy / utility scripts kept for reproducibility: `financial_analysis.py`, `cashflow_features.py`, `ml_financial_health.py`, `ml_evaluation.py`, `shap_analysis.py`, `dl_financial_health.py`, `csv_to_pdf.py`, `retry_backup_pdfs.py`, `smoke_test.py`.*

---

## Data Sources & Known Limitations

- **Sources**: [NEEQ Official Disclosure](https://www.neeq.com.cn/m/disclosure/announcement.html) · [CNINFO](https://www.cninfo.com.cn/)
- **Limitations**:
  - Single-year FY2025 cross-section (YoY from in-statement prior columns, not a multi-year panel); no external default labels.
  - A small share of bank/microfinance filings and scanned PDFs (`~6%` balance sheets, `~1.3%` income/cash-flow) require optional `rapidocr_onnxruntime` (~1–2 s/page) or are cleanly discarded.
  - See [`ROADMAP.md`](ROADMAP.md) for remaining axes (deep-dive questions & presentation).

## License

MIT. See [`LICENSE`](LICENSE).
