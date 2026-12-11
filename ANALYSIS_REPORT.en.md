# NEEQ Annual-Report Financial Analysis (FY2025 Full Pure-NEEQ Cross-Section)

> **Chinese full write-up:** [`ANALYSIS_REPORT.md`](ANALYSIS_REPORT.md) · **Metric formulas:** [`docs/company_metrics_dictionary.md`](docs/company_metrics_dictionary.md) · **Roadmap:** [`ROADMAP.md`](ROADMAP.md)

This report analyzes **865 pure-NEEQ companies** (FY2025 annual reports, stock codes `43xxxx`/`83xxxx`/`87xxxx`, revenue ≥ ¥100,000) extracted from the complete 927-filing local pure-NEEQ archive (`output/analysis/_csv_neeq_v4`). Following the **v0.4.0 Axis 1 parser & coverage upgrade**, net-profit coverage rose from **64.1% → 99.3%** (`859/865`), operating cash flow coverage rose from **79.0% → 98.7%** (`854/865`), and official CSRC industry classification rose from **74.9% → 98.4%** (`851/865` resolved directly from annual-report PDFs).

To reproduce the entire analytics and chart pipeline offline without live web crawling, run the bundled 12-firm pure-NEEQ demo:

```bash
python run_demo.py
```

Or reproduce the full 865-firm pipeline from parsed CSVs:

```bash
python sector_extractor.py
python reexport_csvs.py --neeq-only --workers 6 --csv-dir output/analysis/_csv_neeq_v4
python company_metrics.py --csv-dir output/analysis/_csv_neeq_v4 --neeq-only
python preprocess.py --metrics output/analysis/company_metrics.csv
python industry_portrait.py --metrics output/analysis/company_metrics.csv --pdf-dir output/pdf
python dupont_pca.py --metrics output/analysis/company_metrics.csv --pdf-dir output/pdf
python cash_gap_model.py --metrics output/analysis/company_metrics.csv --pdf-dir output/pdf
python report_card.py --metrics output/analysis/company_metrics.csv --pdf-dir output/pdf
python showcase_charts.py
```

---

## Executive Summary & v0.3 → v0.4 Upgrade Impact

| Pipeline Metric | v0.3.x Baseline (`_csv_255`) | **v0.4.0 Pure-NEEQ (`_csv_neeq_v4`)** | Improvement |
|---|---:|---:|---|
| Effective Sample (`rev ≥ ¥100K`) | 195 *(mixed w/ 11 ChiNext, 3 BSE)* | **865** *(100% pure NEEQ)* | **4.4×**, clean scope |
| Net Profit Coverage | 64.1% (`70` truncated) | **99.3%** (`859/865`, only `6` truncated) | **+35.2 pp** |
| Operating Cash Flow Coverage | 79.0% (`41` missing) | **98.7%** (`854/865`) | **+19.7 pp** |
| Official CSRC Sector Coverage | 74.9% (`49` unclassified) | **98.4%** (`851/865`, `14` unfiled) | **+23.5 pp** |
| Balance-Sheet Articulation (`≤1%`) | 157 / 158 (99.4%) | **644 / 645 (99.8%)** | **4.1×** checkable firms |
| Valid-ROE DuPont Complete Cases | 99 (`14` Software) | **616** (`360` Mfg, `93` Software, `163` Other) | **6.2×** statistical power |
| Leak-Free Cash-Gap RF 5-Fold ROC-AUC | `0.336 ± 0.119` (`n=109, 12 pos`) | **`0.638 ± 0.046`** (`n=848, 115 pos`) | **+0.302 AUC**, 2.6× tighter std |

### Key Empirical Findings (`n = 865` Pure NEEQ)

1. **Outlier Warning Validated by 4.4× Scale-Up (Working Capital)**: In the small v0.3 sample (`n=24`), Software DSO looked artificially long (`179d` vs. `105d`) due to 3 extreme outliers. At full scale (`Software n=117` vs. `Mfg n=429`), the DSO gap collapses to a **statistically non-significant +6 days** (`104d` vs. `97d`, 95% CI `[−15, +66]`, Mann-Whitney `p = 0.087`; IQR-trimmed `95d` vs. `94d`, `p = 0.471`). By contrast, **Inventory Days (DIO)** are significantly shorter in Software (`71d` vs. `117d`, `−46d`, 95% CI `[−64, −14]`, `p < 0.001`).
2. **Margin Inversion Confirmed with High Statistical Significance**: Software & IT earns significantly higher **gross margins** (`31.8%` vs. `25.0%`, `+6.8 pp`, 95% CI `[+3.4, +11.6]`, `p < 0.001`), yet significantly *lower* **net margins** (`−0.4%` vs. `+4.2%`, `−4.6 pp`, 95% CI `[−7.1, −2.2]`, `p < 0.001`) and **ROE** (`0.9%` vs. `5.4%`, `−4.5 pp`, 95% CI `[−8.2, −0.6]`, `p = 0.007`).
3. **Earnings Quality**: Median accruals-to-revenue `(Net Profit − OCF) / Revenue` is negative across every group (**−5.2%** overall, `n=848`; Manufacturing `−4.2%`, Software `−6.1%`, `p = 0.189`), and cash-profit divergence remains dominated by **loss-making firms with positive OCF** (`20.5%` overall; `26.4%` in Software) over profitable firms with negative OCF (`13.6%`).
4. **Government Subsidy Dependence (`其他收益`) Uncovered**: Adding `other_income` (`95.7%` coverage) and `income_tax` (`91.6%` coverage) reveals that **131 of 525 profitable NEEQ firms (25.0%)** rely on CAS post-2017 *Other Income* (government subsidies / VAT rebates recorded above operating profit) for **≥30% of operating profit**.
5. **Data Engineering Unlocks Leak-Free Predictive Signal**: On the expanded `n = 848` (`115` positives, `13.6%`) sample with strict **in-fold** `QuantileWinsorizer` + `SimpleImputer` (excluding all OCF and net-profit features), **Random Forest achieves 5-fold ROC-AUC `0.638 ± 0.046` and PR-AUC `0.226 ± 0.026` (+66% lift over 0.136 baseline)**—confirming that fast revenue growth (`+0.69` SHAP corr) paired with swelling receivables (`+0.39`) and working-capital buildup drives cashless profitability.

---

## 1. Four-Layer Preprocessing & Statement Quality (`n = 865`)

| Layer | Scope | Key Rules & v0.4.0 Outcomes (`company_metrics.py`, `preprocess.py`) |
|---|---|---|
| **1. Extraction** | PDF → CSV | Full-table continuation matching (fixing page-2 truncation), split-column text merging, repeated-header removal, parent-statement cutoff, trailing footnote stripping (`五（一）`, `六、（3）`). **927 pure-NEEQ PDFs → 0 exceptions, 849 all-3-statement complete (91.6%).** |
| **2. Sample Screen** | Venue & Floor | Strictly pure-NEEQ (`43`/`83`/`87`) + `revenue ≥ ¥100,000` → **865** FY2025 firms. |
| **3. Quality Flags** | Accounting Rules | COGS-only gross margin (`844/865 = 97.6%`, median `25.9%`); non-positive equity freezes ROE (`27` firms); balance-sheet articulation passes on **644 / 645 (99.8%)**; missing inventory row (`175` firms) separated from literal zero (`2` firms). |
| **4. Robustness** | Estimators | Headline working-capital cap at 730 days; side-by-side comparison with uncapped, full-sample IQR-trimmed, and 1%/99% winsorized medians + Mann-Whitney U tests & Bootstrap 95% CIs. |

### Statement & Line-Item Coverage (`n = 865` Pure NEEQ)

| Line Item / Ratio | Coverage (`n / 865`) | Rate | Median | Missingness / Quality Mechanism |
|---|---:|---:|---:|---|
| Revenue | 865 / 865 | 100.0% | ¥143.7M | Screened at ≥¥100K; large firms kept as genuine scale |
| Operating Profit | 864 / 865 | 99.9% | — | Operating margin median `2.4%` |
| Net Profit | 859 / 865 | **99.3%** | ¥2.55M | Only `6` truncated (`0.7%`, down from `35.9%` in v0.3) |
| Operating Cash Flow (OCF) | 854 / 865 | **98.7%** | ¥6.84M | `4` truncated, `7` missing statement |
| Sales Cash / Cash Conversion | 854 / 865 | **98.7%** | 102.3% | Cash receipts from sales / revenue |
| Gross Margin (COGS-only) | 844 / 865 | **97.6%** | 25.9% | `21` firms report only `营业总成本` → marked `NaN` |
| Other Income (`其他收益`) | 828 / 865 | **95.7%** | — | Used for `flag_subsidy_dependent` (`≥30%` of op. profit) |
| Income Tax (`所得税费用`) | 792 / 865 | **91.6%** | — | Explicitly separated in firm P&L waterfall bridges |
| Interest Coverage | 781 / 865 | **90.3%** | 2.61x | `367 / 781 (47.0%)` fall below `2x` |
| Cash / Accounts Receivable | 748 / 740 | 86.5% / 85.5% | DSO 97.7d | Trailing footnote codes cleanly stripped |
| Valid Positive-Equity ROE | 659 / 865 | 76.2% | 3.5% | `27` negative-equity firms frozen; `616` have all 4 DuPont items |

---

## 2. Industry Portrait & Non-Parametric Hypothesis Tests

Official CSRC industry classifications extracted via `sector_extractor.py` resolve **98.4%** (`851/865`) of firms across **Manufacturing (`n=494`, 57.1%)**, **Software & IT (`n=145`, 16.8%)**, and **Other (`n=226`, 26.1%, comprising 15 explicit CSRC sectors + only `14` unfiled = 1.6%)**.

![NEEQ Industry Financial Portrait](docs/assets/industry_board_en.png)

### Non-Parametric Comparison: Software & IT vs. Manufacturing

Two-sided tie-corrected **Mann-Whitney U tests** (`rank-biserial r`) and **2,000-resample percentile Bootstrap 95% CIs** for `Median(Software) − Median(Manufacturing)` (`stat_tests.py`):

| Metric | Caliber | Software & IT (`n`) | Manufacturing (`n`) | Median Diff (95% CI) | Mann-Whitney `p` | Effect `r` |
|---|---|---:|---:|---:|---:|---:|
| **Gross Margin** | Headline | **31.8%** (`140`) | 25.0% (`484`) | **+6.8 pp** `[+3.4, +11.6]` | **`<0.001`** | `+0.20` |
| **Net Margin** | Headline | **−0.4%** (`145`) | +4.2% (`489`) | **−4.6 pp** `[−7.1, −2.2]` | **`<0.001`** | `−0.25` |
| **Net Margin** | IQR-trimmed | +1.6% (`122`) | +4.7% (`445`) | **−3.2 pp** `[−5.1, −1.2]` | **`<0.001`** | `−0.21` |
| **ROE (valid)** | Headline | **0.9%** (`99`) | 5.4% (`381`) | **−4.5 pp** `[−8.2, −0.6]` | **`0.007`** | `−0.18` |
| **DIO (days)** | Headline | **71d** (`101`) | 117d (`409`) | **−46d** `[−64, −14]` | **`<0.001`** | `−0.24` |
| **DIO (days)** | IQR-trimmed | **71d** (`99`) | 112d (`391`) | **−42d** `[−63, −16]` | **`<0.001`** | `−0.23` |
| **DSO (days)** | Headline | 104d (`117`) | 97d (`429`) | +6d `[−15, +66]` | `0.087` (n.s.) | `+0.10` |
| **DSO (days)** | IQR-trimmed | 95d (`105`) | 94d (`412`) | +1d `[−21, +24]` | `0.471` (n.s.) | `+0.05` |
| **Cash Cycle (CCC)** | Headline | 146d (`85`) | 139d (`364`) | +7d `[−29, +67]` | `0.913` (n.s.) | `+0.01` |
| **Accruals / Rev** | Headline | −6.1% (`144`) | −4.2% (`479`) | −1.9 pp `[−5.7, +1.1]` | `0.189` (n.s.) | `−0.07` |

![Sensitivity Check: Working Capital and Accruals](docs/assets/industry_sensitivity_en.png)

---

## 3. Industry DuPont Decomposition & Structural PCA

On **`n = 616`** complete valid-ROE firms, the DuPont identity `ROE = Net Margin × Asset Turnover × Equity Multiplier` verifies to floating-point precision (`max |gap| = 2.22 × 10⁻¹⁶`, `616/616` match).

![Industry DuPont Decomposition](docs/assets/dupont_factors_en.png)

| Industry | `n` | Net Margin | Asset Turnover | Equity Multiplier | Median ROE | IQR-Trimmed ROE |
|---|---:|---:|---:|---:|---:|---:|
| **Manufacturing** | 360 | **4.1%** | **0.654x** | 1.976x | **5.4%** | **6.4%** (`n=337`) |
| **Software & IT** | 93 | 0.6% | 0.639x | 2.077x | 0.9% | 2.4% (`n=72`) |
| **Other** | 163 | 1.6% | 0.552x | **2.100x** | 2.1% | 3.5% (`n=145`) |

- **Profitability dominates cross-sectional ROE**: `Spearman(ROE, Net Margin) = 0.906` vs. `Asset Turnover (0.376)` and `Equity Multiplier (−0.211)`. Log-variance decomposition across positive-profit firms (`n=399`) confirms `Var(log Net Margin) / Var(log ROE) = 101.9%` vs. `23.1%` for turnover and `15.7%` for leverage.
- **SVD PCA Structure (`n = 515`, 8 winsorized indicators)**: The first three principal components capture **67.4%** of cross-sectional variance—**PC1 (30.6%): Leverage** (`Debt Ratio`, `Equity Multiplier`), **PC2 (23.3%): Firm Scale** (`log Revenue`, `Current Ratio`), and **PC3 (13.6%): Working-Capital Intensity** (`Inventory/Revenue`, `AR/Revenue`).

---

## 4. Firm-Level One-Page Tearsheets & 7-Rule Red-Flag Screen

Each company receives a four-question visual tearsheet (`report_card.py` + `report_charts.py`) now incorporating explicit **Income Tax** waterfall steps and the **Subsidy Dependent (`其他收益 / 营业利润 ≥ 30%`)** accounting screen.

![One-Page Firm Tearsheet: 839944 Shenzhou Jinggong](docs/assets/firm_tearsheet_en.png)

### Red-Flag Prevalence Across the 865 Pure-NEEQ Firms

| Red Flag | Rule | Triggered / Evaluable | Evaluable Trigger Rate |
|---|---|---:|---:|
| **Weak Interest Cover** | `Op. Profit / Interest Expense < 2x` | **367 / 781** | **47.0%** |
| **Subsidy Dependent** *(new)* | `Op. Profit > 0 & Other Income / Op. Profit ≥ 30%` | **131 / 525** | **25.0%** |
| **Low Cash Conversion** | `Sales Cash / Revenue < 80%` | **148 / 854** | **17.3%** |
| **Core Profit Off** | `Op. Profit / (Op. + Non-Op. Inc.) ∉ [90%, 110%]` | 75 / 864 | 8.7% |
| **High Goodwill** | `Goodwill / Assets ≥ 10%` | 6 / 69 | 8.7% |
| **High Other Receivables** | `Other Receivables / Assets ≥ 10%` | 23 / 654 | 3.5% |
| **High Cash & ST Debt** | `Cash/Assets ≥ 20% & ST Debt/Assets ≥ 20%` | 18 / 598 | 3.0% |

---

## 5. Leak-Free Predictive Modeling: Cash-Gap Classifier (`n = 848`)

Target: **`Net Profit > 0 & OCF < 0`** (`115 / 848 = 13.6%` positive rate). Features strictly exclude all cash-flow items, net margin, and ROE. Both 1%/99% `QuantileWinsorizer` and `SimpleImputer(strategy="median")` are fit **strictly inside each Stratified 5-Fold training split**.

| Model | 5-Fold ROC-AUC | 5-Fold PR-AUC (Baseline 0.136) | Recall (@0.5) | F1 |
|---|---:|---:|---:|---:|
| **Random Forest** (`100 trees, depth=5, balanced`) | **`0.638 ± 0.046`** | **`0.226 ± 0.026`** *(+66% lift)* | `0.487 ± 0.104` | `0.288` |
| **L2 Logistic Regression** (`balanced`) | `0.592 ± 0.050` | `0.222 ± 0.056` *(+63% lift)* | `0.487 ± 0.036` | `0.242` |

- **Top SHAP Drivers (Random Forest, positive class)**: **Current Ratio** (`mean |SHAP| = 0.043`, corr `+0.40`), **AR / Revenue** (`0.037`, corr `+0.39`), **Asset Turnover** (`0.033`, corr `+0.61`), and **Revenue YoY Growth** (`0.032`, corr `+0.69`). Economically, fast-growing firms expanding receivables and working capital are most prone to booking positive accounting profits while consuming operating cash.
- **Data-Engineering Takeaway**: On the exact same leak-free pipeline, fixing parser truncation and expanding from `n=109` (`12` positives) to `n=848` (`115` positives) moved out-of-fold RF ROC-AUC from **`0.336 ± 0.119`** (uninformative noise) to **`0.638 ± 0.046`** (consistent moderate signal with 2.6× lower fold variance).

---

## 6. Known Limitations

- **Single-year cross-section**: YoY growth comes from prior-year columns inside FY2025 filings rather than a multi-year panel; DSO/DIO divide ending balances by annual flows.
- **Remaining parser misses**: A small share of financial-institution filings (e.g., rural banks/microfinance using bank-format statements) and image-only scanned PDFs (`~6%` of balance sheets, `~1.3%` of income/cash-flow statements) are discarded cleanly when RapidOCR is not installed.
- **No external default/ST outcome labels**: Red flags and the cash-gap model measure operational liquidity stress and earnings quality rather than credit default probabilities.
