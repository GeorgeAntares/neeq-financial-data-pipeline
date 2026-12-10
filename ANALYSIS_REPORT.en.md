# NEEQ Annual-Report Financial Analysis (FY2025 Cross-Section)

> **Chinese full write-up:** [`ANALYSIS_REPORT.md`](ANALYSIS_REPORT.md) · **Metric formulas:** [`company_metrics_dictionary.md`](company_metrics_dictionary.md) · **Roadmap:** [`ROADMAP.md`](ROADMAP.md)

This report analyzes a cross-section of **195 companies** (FY2025 annual reports, revenue ≥ ¥100,000) extracted from raw regulatory PDF filings via the current three-tier parser (`output/analysis/_csv_255`, 727 statement CSVs). Only the **first consolidated statement block** in each file is read; parent-company blocks and footnote schedules are never mixed into consolidated ratios.

To reproduce the full analytics pipeline offline without live web crawling, run the bundled 12-firm pure-NEEQ demo:

```bash
python run_demo.py
```

Or run the full pipeline on your parsed CSV directory:

```bash
python company_metrics.py --csv-dir output/analysis/_csv_255
python preprocess.py --metrics output/analysis/company_metrics.csv
python industry_portrait.py --metrics output/analysis/company_metrics.csv --pdf-dir output/pdf
python dupont_pca.py --metrics output/analysis/company_metrics.csv --pdf-dir output/pdf
python cash_gap_model.py --metrics output/analysis/company_metrics.csv --pdf-dir output/pdf
python report_card.py --metrics output/analysis/company_metrics.csv --pdf-dir output/pdf
python showcase_charts.py
```

---

## Executive Summary

1. **Accounting-First Data Quality (4-Layer Pipeline)**: Rather than dropping rows blindly or mean-imputing missing financials, preprocessing is separated into four explicit layers—**parsing**, **revenue-floor screening**, **statement-quality flags**, and **statistical robustness**. Balance sheets articulate (`|Assets − (Liabilities + Equity)| / Assets ≤ 1%`) on **157 of 158** checkable firms (99.4%).
2. **Working Capital & Outlier Sensitivity**: On the headline estimator (≤730-day economic cap), **Software & IT** exhibits much longer Days Sales Outstanding than **Manufacturing** (**179 days**, `n=24` vs. **105 days**, `n=80`). Crucially, **dropping full-sample IQR outliers flips the direction to 97 vs. 102 days**—proving the headline gap is driven by 3 extreme long-receivable software firms rather than an industry-wide 6-month collection cycle.
3. **Earnings Quality & Cash Divergence**: Median accruals-to-revenue `(Net Profit − OCF) / Revenue` is **−4.5%** (`n=109`), indicating operating cash flows generally outpace accounting profit. Cash-profit divergence is dominated by **loss-making firms with positive OCF** (`21/109`) rather than profitable firms with negative OCF (`12/109`).
4. **DuPont ROE Decomposition**: Among valid positive-equity firms (`n=99` complete four-term cases), Manufacturing median ROE (**4.4%**) outperforms Software & IT (**0.5%**) primarily via **net margin** (`3.2%` vs. `1.0%`), despite Software carrying higher leverage (`2.47x` vs. `2.05x`). The ranking holds after IQR outlier removal (`5.9%` vs. `2.6%`).
5. **Firm-Level Tearsheets & Red-Flag Screening**: Across 195 firms, the most prevalent warning signals are **weak interest coverage** (`<2x`, `54/107` evaluable firms) and **low cash conversion in Manufacturing** (`<80%`, `21/90`). High cash-and-debt, high other receivables, and high goodwill rarely trigger.
6. **Honest Predictive Baseline (Appendix)**: Predicting the rare cash-gap event (`Net Profit > 0 & OCF < 0`, `12/109 = 11.0%`) strictly from non-leaky balance-sheet and income-statement ratios—with **in-fold** quantile winsorization and median imputation—yields no meaningful signal (L2 Logistic Regression 5-fold ROC-AUC **0.49 ± 0.15**, Random Forest **0.34 ± 0.12**). Descriptive structural diagnostics are therefore the primary analytical deliverable.

---

## 1. Four-Layer Preprocessing & Statement Quality

Raw regulatory PDFs rarely produce clean tables out of the box. Treating all missing or extreme values identically distorts medians and models. This pipeline enforces four distinct layers:

| Layer | Scope | Key Rules Implemented (`company_metrics.py` & `preprocess.py`) |
|---|---|---|
| **1. Extraction** | PDF → CSV | Read only the **first consolidated block**; stop at subsequent `项目` headers (parent statements); drop footnote-ID columns (`注释31`, `五、32`). |
| **2. Sample Screen** | Row filtering | Require `revenue ≥ ¥100,000` to eliminate footnote numbers that leaked into amount columns (yields **195** FY2025 firms). |
| **3. Quality Flags** | Accounting validity | Compute gross margin from **COGS (`营业成本`) only** (`187/195`, median `26.0%`); **freeze ROE & equity multiplier to NaN** on non-positive equity (`7` firms); separate `inventory == 0` (`0` firms) from missing inventory row (`34` firms); tag balance-sheet articulation (`157/158 ≤ 1%`). |
| **4. Statistical Robustness** | Estimator checks | Keep raw valid values for single-firm inspection; apply a **730-day economic cap** as the headline working-capital estimator; report uncapped, full-sample IQR-trimmed, and 1%/99% winsorized medians side by side. |

### Missingness by Mechanism (Why We Do Not Mean-Impute)

| Metric | Missing Rate (`n=195`) | Mechanism | Treatment |
|---|---:|---|---|
| Revenue | 0.0% | Screened at ≥¥100K | Retain all 195; revenue IQR outliers (17 firms) kept as genuine firm-size variation |
| COGS / Gross Margin | 4.1% | 7 firms report only `Total Operating Cost` (`营业总成本`); 1 missing | Set `gross_margin = NaN` when `gm_valid = False` |
| Net Profit | 35.9% | **Parser truncation** before the bottom line of the first income statement (`70` firms) | **Keep NaN** — mean imputation would hallucinate average profitability for truncated filings |
| Operating Cash Flow (OCF) | 21.0% | `38` truncated cash-flow tables + `3` missing statements | **Keep NaN**; no cross-firm interpolation |
| Inventory | 17.4% | Row absent (`34` firms, including `23.1%` of Software & IT); **0 firms** report literal zero | Track `inventory_status` separately; missing row never becomes `0` days DIO |
| ROE | 44.1% | Net profit truncation + `7` non-positive equity firms frozen | Evaluate on valid-ROE complete cases (`n=109` valid ROE; `n=99` all 4 DuPont items) |

---

## 2. Industry Financial Portrait: Working Capital & Earnings Quality

Firms are grouped into **Manufacturing (`n=90`)**, **Software & IT (`n=26`)**, and **Other (`n=79`)** from local CSRC sector directories. Every cell reports complete-case medians alongside its exact `n`.

![NEEQ Industry Financial Portrait](docs/assets/industry_board_en.png)

### Working-Capital Cycle Medians (Headline ≤730-Day Cap)

| Industry | DSO (days) | DIO (days) | DPO (days) | Operating Cycle | Cash Cycle (CCC) | AR / Rev | Inv / Rev | Missing Inv. Row |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Manufacturing** | 105 (`n=80`) | 113 (`n=75`) | 95 (`n=76`) | 230 (`n=74`) | 139 (`n=70`) | 29.3% | 25.6% | 8.9% |
| **Software & IT** | **179** (`n=24`) | 100 (`n=18`) | 125 (`n=23`) | 317 (`n=18`) | **160** (`n=17`) | 49.1% | 22.3% | **23.1%** |
| **Other** | 135 (`n=64`) | 95 (`n=52`) | 111 (`n=63`) | 257 (`n=48`) | 138 (`n=47`) | 38.0% | 21.1% | 25.3% |

### Sensitivity Check: Why Outlier Auditing Matters

![Sensitivity Check: Software DSO Reversal After IQR Trim](docs/assets/industry_sensitivity_en.png)

| Metric | Headline (≤730d) | Uncapped | IQR-Trimmed | 1%/99% Winsorized |
|---|---:|---:|---:|---:|
| Manufacturing DSO | 105d (`n=80`) | 107d (`n=81`) | **102d** (`n=77`) | 105d (`n=80`) |
| Software & IT DSO | **179d** (`n=24`) | 179d (`n=24`) | **97d** (`n=21`) | 179d (`n=24`) |
| Manufacturing Accruals / Rev | −3.7% (`n=47`) | −3.7% (`n=47`) | −3.7% (`n=44`) | −3.7% (`n=47`) |
| Software & IT Accruals / Rev | −4.3% (`n=15`) | −4.3% (`n=15`) | −4.3% (`n=13`) | −4.3% (`n=15`) |

- **Right-tail reversal**: Removing 3 software firms outside the full-sample `1.5×IQR` fence drops Software DSO from **179 days to 97 days**—slightly *shorter* than Manufacturing's 102 days. Reporting only the headline table would overstate industry-wide receivable lag.
- **Stable earnings quality**: Manufacturing and Software accrual medians do not move at all under IQR trimming or winsorization (`−3.7%` and `−4.3%`). Meanwhile, `Other` compresses from `−8.6%` to `−2.6%` (`47 → 33`), confirming that the mixed bucket is pulled by extreme left-tail observations.
- **Cash divergence structure**: Across all 109 firms with both Net Profit and OCF, `Profit < 0 & OCF > 0` occurs in **21 firms** (33.3% of Software & IT), whereas `Profit > 0 & OCF < 0` occurs in **12 firms** (0% of Software & IT). Furthermore, Spearman(DSO, Accruals/Revenue) is only **0.13** (`n=92`), confirming that long collection cycles and accrual intensity capture distinct financial dynamics.

---

## 3. Industry DuPont Decomposition & Structural PCA

On the `n=99` complete four-term valid-ROE subset, the exact identity `ROE = Net Margin × Asset Turnover × Equity Multiplier` holds to machine precision (`max |gap| = 2.2 × 10⁻¹⁶`).

![Industry DuPont Decomposition](docs/assets/dupont_factors_en.png)

| Industry | `n` | Net Margin | Asset Turnover | Equity Multiplier | Median ROE | Product of Medians |
|---|---:|---:|---:|---:|---:|---:|
| **Manufacturing** | 45 | **3.2%** | **0.694x** | 2.054x | **4.4%** | 4.5% |
| **Software & IT** | 14 | 1.0% | 0.617x | **2.474x** | 0.5% | 1.6% |
| **Other** | 40 | 1.8% | 0.468x | 2.048x | 1.4% | 1.7% |

- **Profitability drives ROE dispersion**: After freezing non-positive equity, `Spearman(ROE, Net Margin) = 0.90`, while `Spearman(ROE, Inventory/Revenue) = −0.46`. Manufacturing leads Software ROE even after dropping ROE IQR outliers (`5.9%`, `n=42` vs. `2.6%`, `n=12`).
- **SVD PCA Structure (`n=108`, 8 winsorized indicators)**: NumPy SVD extracts three interpretable cross-sectional axes explaining **71.6%** of total variance—**PC1 (33.9%): Firm Scale** (`log Revenue`, `log Assets`), **PC2 (23.0%): Leverage & Liquidity** (`Current Ratio` vs. `Debt Ratio`), and **PC3 (14.7%): Cash Generation** (`OCF / Revenue`).

---

## 4. Firm-Level One-Page Tearsheets & Red-Flag Screen

To translate aggregate statistics into actionable firm diagnostics, `report_card.py` and `report_charts.py` generate a structured four-question tearsheet for every firm: **(1) Profitability bridge & DuPont**, **(2) Cash flow & earnings quality**, **(3) Solvency & accounting red flags**, and **(4) Working-capital cycle vs. peers**. Missing line items are never filled with zero.

![One-Page Firm Tearsheet: 839944 Shenzhou Jinggong](docs/assets/firm_tearsheet_en.png)

### Red-Flag Prevalence Across the 195-Firm Cross-Section

| Red Flag | Rule | Triggered / Evaluable | Sample Share | Manufacturing | Software & IT |
|---|---|---:|---:|---:|---:|
| **Weak Interest Cover** | `Op. Profit / Interest Expense < 2x` | **54 / 107** | 27.7% | 24 / 90 | 9 / 26 |
| **Low Cash Conversion** | `Sales Cash / Revenue < 80%` | **31 / 158** | 15.9% | **21 / 90** | 1 / 26 |
| **Core Profit Off** | `Op. Profit / (Op. + Non-Op. Inc.) ∉ [90%, 110%]` | 12 / 126 | 6.2% | 5 / 90 | 2 / 26 |
| **High Cash & ST Debt** | `Cash/Assets ≥ 20% & ST Debt/Assets ≥ 20%` | 7 / 151 | 3.6% | 1 / 90 | **3 / 26** |
| **High Other Receivables** | `Other Receivables / Assets ≥ 10%` | 4 / 163 | 2.1% | 1 / 90 | 0 / 26 |
| **High Goodwill** | `Goodwill / Assets ≥ 10%` | 1 / 23 | 0.5% | 0 / 90 | 0 / 26 |

> **Accounting nuance discovered during audit (`873893 Chengji Taida`)**: Under post-2017 Chinese Accounting Standards (CAS), government subsidies are recorded in **Other Income (`其他收益`)** *above* operating profit rather than non-operating income. `873893` posts a **−6.5% gross margin** and **−¥213.6M OCF**, yet **¥351.5M in Other Income** lifts operating profit to ¥133.7M—yielding a 100% `core_profit_ratio` and 0 flags under the current rule. Extracting `其他收益` into the core-profit screen is tracked as a priority enhancement.

---

## 5. Modeling Appendix: Cash-Gap Classification (Leak-Free Baseline)

We tested whether non-leaky balance-sheet and income-statement ratios (excluding all OCF components, net margin, and ROE) can predict the cash-gap event `Net Profit > 0 & OCF < 0` (`n=109`, **12 positives = 11.0%**). Both 1%/99% quantile winsorization (`QuantileWinsorizer`) and median imputation are fit **strictly inside each Stratified 5-Fold training split** to prevent distribution leakage.

| Model | 5-Fold ROC-AUC | 5-Fold PR-AUC (Baseline 0.110) | Recall (@0.5) | Verdict |
|---|---:|---:|---:|---|
| **L2 Logistic Regression** (`balanced`) | `0.492 ± 0.146` | `0.228 ± 0.194` | `0.333` | No reliable out-of-fold discrimination |
| **Random Forest** (`100 trees, depth=5, balanced`) | `0.336 ± 0.119` | `0.117 ± 0.026` | `0.000` | Underpowered small-sample noise |

**Takeaway**: Shallow cross-sectional ratios cannot separate 12 cash-gap positives reliably. Rather than over-engineering hyperparameters or introducing target leakage to inflate AUC, we demote classification to this appendix and anchor the project's analytical value on statement-quality auditing, working-capital robustness, DuPont structure, and firm-level tearsheets. Legacy scripts (`ml_financial_health.py`, `dl_financial_health.py`, `shap_analysis.py`) remain archived as earlier cash-flow control experiments (`n=542`, 5-fold ROC-AUC ≈ 0.62).

---

## 6. Known Limitations & Next Axes

- **Single-year cross-section**: YoY growth uses prior-period columns printed inside the FY2025 statements rather than a multi-year panel; DSO/DIO use ending balances over annual flows.
- **Sample composition & coverage**: The 195-firm set comes from 255 re-exported PDFs out of 1,145 local filings and includes 11 ChiNext (`300xxx`) and 3 BSE (`920xxx`) filings alongside 181 pure NEEQ (`43xxxx`/`83xxxx`/`87xxxx`) firms; 25.1% of firms reside in unclassified/unfiled PDF folders (`Other`). The bundled `sample_data/` demo uses strictly **12 pure-NEEQ** filings.
- **Parser truncation**: 70 of 195 first-block income statements truncate before the bottom-line `Net Profit` row, narrowing complete-case `n` for DuPont and accruals.
- **No external default labels**: Red flags reflect standard financial-analysis screening heuristics rather than calibrated credit-default probabilities.

See [`ROADMAP.md`](ROADMAP.md) for the three structured next-phase axes (Data Coverage, Deep-Dive Questions, and Presentation).
