<p align="center">
  <a href="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/test.yml"><img src="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/test.yml/badge.svg" alt="tests"></a>
  <img src="https://img.shields.io/badge/Version-0.3.1-blue?logo=git&logoColor=white" alt="Version">
  <img src="https://img.shields.io/badge/Python-3.9+-blue?logo=python&logoColor=white" alt="Python">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License">
</p>

<h1 align="center">NEEQ Financial Data Pipeline</h1>

<p align="center">
  <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a> ·
  <a href="ANALYSIS_REPORT.en.md"><strong>English Analysis Report</strong></a> |
  <a href="ANALYSIS_REPORT.md">中文分析报告</a>
</p>

<p align="center">
  An end-to-end financial data engineering &amp; analytics pipeline for China's NEEQ (New Third Board) SMEs: crash-recoverable regulatory PDF ingestion, three-tier PDF/OCR table extraction, four-layer accounting-quality preprocessing, industry benchmarking, and automated one-page firm tearsheets.
</p>

---

## Why This Project?

Financial statements from China's NEEQ (SME over-the-counter equity market) are published as messy, inconsistently formatted PDFs—making them a realistic testbed for both **data engineering** and **empirical financial analysis**:

- **Crash-recoverable ingestion**: Date-range API search (eliminates page-drift), SQLite WAL state machine, `%PDF-` header validation, and atomic `.part` writes.
- **Three-tier statement extraction**: `pdfplumber` (text-layer lines) → `PyMuPDF` (fallback layout) → `RapidOCR` (scanned pages), with footnote-column stripping and cover/MD&A rejection.
- **Accounting-first 4-layer data hygiene**: Explicitly distinguishes **parser truncation**, **absent rows vs. literal zero**, **COGS-only gross margin**, **non-positive equity ROE freezing**, and **balance-sheet articulation checks** (`157/158 ≤ 1%`).
- **Statistical honesty & leakage prevention**: Complete-case reporting with exact `n`, sensitivity checks that expose outlier-driven reversals, and leak-free in-fold CV preprocessing (`QuantileWinsorizer` + `SimpleImputer` inside `Pipeline`).

---

## End-to-End Architecture

```mermaid
flowchart LR
    A["NEEQ / CNINFO API<br/>Date-Range Search"] --> B["SQLite WAL State Machine<br/>pending → downloading → downloaded"]
    B --> C["3-Tier PDF Parser<br/>pdfplumber → PyMuPDF → RapidOCR"]
    C --> D["Consolidated Statements<br/>BS · IS · CF CSVs"]
    D --> E["4-Layer Quality &amp; Preprocess<br/>Articulation · Missing Mechanism · IQR"]
    E --> F["Industry Portrait &amp; DuPont<br/>Working Capital · Accruals · SVD PCA"]
    E --> G["Firm Tearsheets &amp; Red Flags<br/>One-Page Visual Cards"]
    E --> H["Leak-Free CV Appendix<br/>In-Fold Winsorize + Logit / RF"]
```

---

## Visual Highlights (FY2025 Cross-Section, `n = 195`)

> Full methodology, tables, and caveats: [**`ANALYSIS_REPORT.en.md`**](ANALYSIS_REPORT.en.md)

### 1. Industry Financial Portrait (Profitability, Earnings Quality & Working Capital)
![NEEQ Industry Financial Portrait](docs/assets/industry_board_en.png)

### 2. Robustness Audit: Software DSO Reverses After Dropping 3 IQR Outliers
Headline Software DSO (`179d`, `n=24`) appears 2.5 months longer than Manufacturing (`105d`, `n=80`), **but dropping 3 full-sample IQR outliers flips the order to `97d` vs. `102d`**—while accrual medians stay completely invariant (`−3.7%` / `−4.3%`).

![Sensitivity Check](docs/assets/industry_sensitivity_en.png)

### 3. Industry DuPont Decomposition (`ROE = Net Margin × Asset Turnover × Leverage`)
Manufacturing's ROE advantage (`4.4%` vs. `0.5%`, `n=99` complete positive-equity cases) is driven by **net margin**, even though Software & IT operates at higher leverage (`2.47x` vs. `2.05x`).

![Industry DuPont Decomposition](docs/assets/dupont_factors_en.png)

### 4. Automated One-Page Firm Tearsheet (`839944 Shenzhou Jinggong`)
Every company gets a publication-style tearsheet combining KPI cards, an income-statement waterfall bridge, three-way cash flows, DuPont & working-capital peer comparisons, and a 6-rule red-flag screen.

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
pdfplumber (text-layer lines) → PyMuPDF (fallback text layout) → RapidOCR (page images)
```
The locator requires `合并资产负债表` + `货币资金`, handles title-only income/cash-flow start pages, stops at the notes cover (`YYYY年度财务报表附注`), strips footnote-reference columns (`注释31`, `五、32`), and **discards failed parses** rather than exporting corrupted rows. On a 36-PDF stratified validation sample after the locator fix: **100%** extracted ≥1 usable statement, **92%** extracted all three, and **97%** extracted the income statement.

### Analytics & Modeling Pipeline

```bash
python company_metrics.py --csv-dir output/analysis/_csv_255
python preprocess.py              # Field exam, missingness mechanisms, IQR, before/after chart
python industry_portrait.py       # Working-capital cycle, accruals, sensitivity checks
python dupont_pca.py              # Industry DuPont decomposition + NumPy SVD PCA
python cash_gap_model.py          # Leak-free in-fold CV appendix (profit>0 & OCF<0)
python report_card.py             # Four-section firm cards + tearsheet charts
python showcase_charts.py         # English publication figures under docs/assets/
python chart_catalog.py           # Organize figures by analytical question
```

> **Note on Modeling Rigor**: On the 109-firm labeled subset (12 positives, 11.0%), predicting `Net Profit > 0 & OCF < 0` from non-leaky balance-sheet and income-statement ratios with in-fold `QuantileWinsorizer` + `SimpleImputer` produces no reliable signal (L2 Logit 5-fold ROC-AUC `0.49 ± 0.15`, RF `0.34 ± 0.12`). Earlier scripts (`ml_financial_health.py`, `ml_evaluation.py`, `shap_analysis.py`, `dl_financial_health.py`) remain archived as cash-flow control experiments (`n=542`, 5-fold ROC-AUC ≈ `0.62`), not credit ratings.

---

## Testing & CI

```bash
python -m unittest discover -s tests -v
```

The test suite covers **100+ unit tests** across 17 modules (crawler normalization, SQLite WAL state recovery, PDF table parsing, accounting metrics & quality flags, missingness/IQR preprocessing, industry grouping, DuPont/SVD PCA, leak-free in-fold winsorization, report-card rendering, and bundled `sample_data/` end-to-end checks). GitHub Actions runs the full suite on Python 3.11 (including `matplotlib` and `scikit-learn`, excluding heavy `torch`).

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
├── reexport_csvs.py             # Batch re-export from on-disk annual-report PDFs
├── company_metrics.py           # First-block wide table + statement-quality flags
├── preprocess.py                # Field audit, missingness log, IQR & scaling
├── industry_groups.py           # CSRC sector mapping (PDF folders or sector_map.csv)
├── industry_portrait.py         # Working-capital & accruals portraits + robustness
├── dupont_pca.py                # Industry DuPont decomposition + NumPy SVD PCA
├── cash_gap_model.py            # Leak-free in-fold CV cash-gap baseline (appendix)
├── report_card.py               # Firm-level four-section report cards & red flags
├── report_charts.py             # Tearsheet & cross-section figure renderer
├── showcase_charts.py           # English showcase figure generator (docs/assets/)
├── chart_theme.py               # Print-style editorial matplotlib theme
├── chart_catalog.py             # Question-based chart organizer
├── run_demo.py                  # Zero-crawl reproducible demo on sample_data/
├── sample_data/                 # Bundled 12-firm pure-NEEQ CSVs + sector_map.csv
├── docs/assets/                 # Committed English showcase charts
├── tests/                       # 17 unit-test modules (GitHub Actions CI)
├── ANALYSIS_REPORT.en.md        # Full English analytical report
├── ANALYSIS_REPORT.md           # Full Chinese analytical report
├── company_metrics_dictionary.md
├── ROADMAP.md                   # Next-phase axes (Data / Questions / Presentation)
└── .github/workflows/test.yml
```

*Legacy / utility scripts kept for reproducibility: `financial_analysis.py`, `cashflow_features.py`, `ml_financial_health.py`, `ml_evaluation.py`, `shap_analysis.py`, `dl_financial_health.py`, `csv_to_pdf.py`, `retry_backup_pdfs.py`, `smoke_test.py`.*

---

## Data Sources & Known Limitations

- **Sources**: [NEEQ Official Disclosure](https://www.neeq.com.cn/m/disclosure/announcement.html) · [CNINFO](https://www.cninfo.com.cn/)
- **Limitations**:
  - Single-year FY2025 cross-section (YoY from in-statement prior columns, not a multi-year panel); no external default labels.
  - 70 of 195 first-block income statements truncate before bottom-line Net Profit; scanned pages require optional `rapidocr_onnxruntime` (~1–2 s/page).
  - Full local disk archive (1,145 PDFs) includes 255 re-exported sets with 11 ChiNext (`300xxx`) and 3 BSE (`920xxx`) filings mixed in; `sample_data/` is strictly pure-NEEQ (`43`/`83`/`87`).
  - See [`ROADMAP.md`](ROADMAP.md) for planned expansion axes.

## License

MIT. See [`LICENSE`](LICENSE).
