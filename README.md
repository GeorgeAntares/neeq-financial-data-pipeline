<p align="center">
  <a href="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/test.yml"><img src="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/test.yml/badge.svg" alt="tests"></a>
  <a href="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/pages.yml"><img src="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/pages.yml/badge.svg" alt="pages"></a>
  <img src="https://img.shields.io/badge/Version-0.8.1-blue?logo=git&logoColor=white" alt="Version">
  <img src="https://img.shields.io/badge/Python-3.11-blue?logo=python&logoColor=white" alt="Python">
  <img src="https://img.shields.io/badge/Applied%20AI-MLP%20%2B%20RAG%20%2B%20IsolationForest-7C3AED" alt="Applied AI">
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
- **Applied AI & Agentic Financial Intelligence (`ai_intelligence.py` + `rag_copilot.py` + Tab 7 `AI Copilot & RAG`)**:
  - **Unsupervised Anomaly Detection (`Isolation Forest`)** across all 865 firms with per-firm z-score drivers; **86.4%** of top-5% AI anomalies (`44/865`) corroborate rule-based accounting red flags (Mann-Whitney U `p = 0.025`).
  - **Financial-DNA Cosine Peer Retrieval**: L2-normalized ratio embeddings surfacing Top-5 comparable peers per company and live peer matching for newly uploaded PDFs/Excel/SEC filings.
  - **4-Model Zero-Leakage Tabular AI Benchmark** (5-fold in-fold CV with ROC, PR & 5-bin Calibration curves): regularized **MLP Neural Net `(32,16)`** leads at **ROC-AUC `0.671` / PR-AUC `0.274` (+101% lift) / Brier `0.117`**, followed by Random Forest (`0.638`), HistGBDT (`0.633`), and L2 Logit (`0.593`).
  - **Section-Aware Annual-Report PDF RAG + Numerical Hallucination Guardrail**: Bilingual Okapi BM25 retriever with exact page citations `[P1 · p.XX]`, statutory audit-opinion detection, 5-category narrative risk-signal density, zero-key grounded memo synthesis (works offline on GitHub Pages) + optional BYOK LLMs (OpenAI-compatible/DeepSeek/Qwen, Gemini, local Ollama), audited by a deterministic **Numerical Faithfulness Verifier** checking every number against the fact bank `[F1]`–`[F6]`.
- **Zero-Backend In-Browser Universal Analyzer + Optional FastAPI/Docker (`clientParser.ts` + `api_server.py` + `statement_adapters.py`)**: Drag & drop **China A-Share / BSE / NEEQ / English PDFs** (auto unit scaling for 元 / 千元 / 万元 / `$M` + 4-column consolidated detection), **multi-sheet Excel `.xlsx` / `.csv`** files, and download bilingual `.xlsx` templates **directly inside GitHub Pages via `PDF.js` + `SheetJS`** (files never leave your browser!). For live **US SEC EDGAR 10-K XBRL** lookup (`AAPL`, `MSFT`, `NVDA`) or scanned OCR, double-click **`start_workbench.bat`** (Windows) / `./start_workbench.sh` (macOS/Linux) or run `docker compose up --build`.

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
| **4-Model Tabular AI Benchmark** *(in-fold CV)* | **MLP `(32,16)`** ROC-AUC **`0.671`** / PR-AUC **`0.274`** (+101% lift) / Brier **`0.117`** · RF `0.638` · HistGBDT `0.633` · L2 Logit `0.593` (`n=848`) |
| **Unsupervised AI Cross-Audit** *(Isolation Forest)* | **44 / 865** Top-5% AI anomalies; **86.4%** trigger ≥1 accounting red flag (`1.09` vs `0.88` flags, Mann-Whitney `p = 0.025`) |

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
# Option A: Windows 1-click launcher (auto-checks deps, starts FastAPI + UI, opens browser)
start_workbench.bat      # macOS / Linux: ./start_workbench.sh

# Option B: One-command Docker (serves both React Workbench + FastAPI live PDF upload API on :8000)
docker compose up --build
# Open http://localhost:8000 (UI) or http://localhost:8000/docs (OpenAPI Swagger)

# Option C: Local FastAPI backend manually
pip install -r requirements-api.txt
uvicorn api_server:app --host 127.0.0.1 --port 8000

# Option D: Frontend dev server only
cd web && npm install && npm run dev
```

> **Note on Modeling Rigor**: On the expanded **848-firm** pure-NEEQ labeled set (`115` positives, `13.6%`), predicting `Net Profit > 0 & OCF < 0` from non-leaky balance-sheet and income-statement ratios with **in-fold** `QuantileWinsorizer` + `SimpleImputer` achieves **Random Forest 5-fold ROC-AUC `0.638 ± 0.046`** and **PR-AUC `0.226 ± 0.026`** (+66% lift over `0.136` baseline; L2 Logit ROC-AUC `0.592 ± 0.050`). Earlier scripts (`ml_financial_health.py`, `ml_evaluation.py`, `shap_analysis.py`, `dl_financial_health.py`) remain archived as cash-flow control experiments, not credit ratings.

---

## Testing & CI

```bash
# Python + DuckDB SQL + FastAPI + Cross-Standard + AI/RAG tests (131 tests)
python -m unittest discover -s tests -v

# TypeScript strict typecheck + Vite production build
cd web && npm ci && npm run build
```

The test suite covers **131 unit & integration tests** across 22 modules—including crawler normalization, SQLite WAL state recovery, PDF continuation/split-column parsing, **unit/currency scaling & 4-column A-share selection**, **bilingual CAS/IFRS/US GAAP Excel/CSV & SEC EDGAR XBRL adapters** (`tests/test_universal_adapters.py`), **Isolation Forest anomaly detection, Cosine peer embeddings, 4-model AI benchmark, bilingual BM25 PDF RAG & numerical hallucination guardrail** (`tests/test_ai_and_rag.py`), CSRC PDF sector extraction, pure-NumPy Mann-Whitney U & Bootstrap CIs, **DuckDB Star-Schema SQL execution & Parquet QA assertions** (`tests/test_warehouse.py`), **FastAPI endpoints & real/mocked PDF upload validation** (`tests/test_api_server.py`), leak-free in-fold winsorization, report-card rendering, and bundled `sample_data/` end-to-end checks. GitHub Actions runs **3 CI jobs** on every PR (`unittest`, `web-build`, and a live `docker-smoke` build + `/api/health` container probe) and automatically deploys `web/dist/` to **GitHub Pages** on merges to `main`.

---

## Repository Layout

```text
neeq-financial-data-pipeline/
├── api_server.py                # FastAPI universal analyzer (PDF / Excel / CSV / SEC / AI Copilot & RAG)
├── ai_intelligence.py           # Isolation Forest anomalies, Cosine peer embeddings & 4-model CV benchmark
├── rag_copilot.py               # Section-aware PDF BM25 RAG, audit/risk mining & numerical faithfulness verifier
├── statement_adapters.py        # Multi-format adapters: Excel (.xlsx), CSV, SEC EDGAR XBRL & templates
├── main.py                      # CLI orchestrator for NEEQ / CNINFO crawl & parse
├── run_demo.py                  # Zero-crawl reproducible 25s demo on sample_data/
├── warehouse_builder.py         # DuckDB + Parquet Star-Schema builder & web data exporter
├── start_workbench.bat / .sh    # 1-click local FastAPI + Workbench launcher (Win / macOS / Linux)
├── Dockerfile                   # Multi-stage build (Node 22 UI + lean Python 3.11 FastAPI)
├── docker-compose.yml           # One-command containerized workbench + live PDF upload API
├── sql/                         # 5 production DuckDB SQL models (Star Schema, benchmarks, QA)
├── web/                         # TypeScript + React + Vite + ECharts + SQLite WASM live workbench
├── docs/                        # English showcase charts (assets/), data dictionary & sub-reports
│   ├── assets/                  # 4 committed English publication PNGs
│   ├── reports/                 # Per-stage markdown audit logs (preprocess, industry, DuPont, model, cards)
│   └── company_metrics_dictionary.md
├── experiments/                 # Archived early cash-flow ML/DL control experiments (RF, MLP, SHAP)
├── scripts/                     # One-off ops utilities (smoke_test, retry_backup_pdfs, csv_to_pdf)
├── sample_data/                 # Bundled 12-firm pure-NEEQ CSVs + sector_map.csv
├── tests/                       # 22 unit & integration test modules (131 tests in CI)
├── .github/workflows/           # 3-job CI (unittest + web-build + docker-smoke) & Pages deploy
├── ANALYSIS_REPORT.en.md        # Full English analytical report
├── ANALYSIS_REPORT.md           # Full Chinese analytical report
├── CHANGELOG.md / ROADMAP.md
└── [Core pipeline modules]      # neeq_crawler.py, cninfo_api.py, database.py, pdf_parser.py,
                                 # sector_extractor.py, reexport_csvs.py, company_metrics.py,
                                 # preprocess.py, stat_tests.py, industry_portrait.py, dupont_pca.py,
                                 # cash_gap_model.py, report_card.py, report_charts.py, showcase_charts.py
```

---

## Data Sources & Known Limitations

- **Sources**: [NEEQ Official Disclosure](https://www.neeq.com.cn/m/disclosure/announcement.html) · [CNINFO](https://www.cninfo.com.cn/)
- **Limitations**:
  - Single-year FY2025 cross-section (YoY from in-statement prior columns, not a multi-year panel); no external default labels.
  - A small share of bank/microfinance filings and scanned PDFs (`~6%` balance sheets, `~1.3%` income/cash-flow) require optional `rapidocr_onnxruntime` (~1–2 s/page) or are cleanly discarded.
  - See [`ROADMAP.md`](ROADMAP.md) for remaining axes (deep-dive questions & presentation).

## License

MIT. See [`LICENSE`](LICENSE).
