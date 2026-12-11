"""DuckDB + Parquet analytics warehouse & interactive web workbench exporter.

Materializes the NEEQ FY2025 pure-market corpus into a columnar star schema
(`dim_company`, `fact_financials`, `fact_ratios`, `fact_red_flags`) using
ordered native SQL models under ``sql/``, verifies SQL data-quality assertions,
and exports a compact JSON + Parquet payload for the TypeScript/React live
research workbench under ``web/public/data/``.
"""

from __future__ import annotations

import argparse
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

ROOT_DIR = Path(__file__).resolve().parent
SQL_DIR_DEFAULT = ROOT_DIR / "sql"
ANALYSIS_DIR_DEFAULT = ROOT_DIR / "output" / "analysis"
WAREHOUSE_DIR_DEFAULT = ROOT_DIR / "output" / "warehouse"
WEB_DATA_DIR_DEFAULT = ROOT_DIR / "web" / "public" / "data"
PDF_DIR_DEFAULT = ROOT_DIR / "output" / "pdf"

SQL_MODEL_FILES = [
    "01_star_schema.sql",
    "02_mart_sector_benchmarks.sql",
    "03_mart_peer_percentiles.sql",
    "04_mart_red_flag_audit.sql",
    "05_audit_data_quality.sql",
]

PARQUET_EXPORTS = [
    "dim_company",
    "fact_financials",
    "fact_ratios",
    "fact_red_flags",
    "mart_sector_benchmarks",
    "mart_peer_percentiles",
    "mart_red_flag_summary",
    "mart_high_risk_watchlist",
    "mart_data_quality_checks",
]

SECTOR_EN_MAP = {
    "01": "Manufacturing",
    "02": "Software & IT Services",
    "03": "Wholesale & Retail",
    "04": "Scientific & Technical Services",
    "05": "Leasing & Business Services",
    "06": "Water & Environmental Facilities",
    "07": "Education",
    "08": "Agriculture, Forestry & Fisheries",
    "09": "Culture, Sports & Entertainment",
    "10": "Real Estate",
    "11": "Hospitality & Catering",
    "12": "Construction",
    "13": "Transportation & Logistics",
    "14": "Utilities (Power, Gas & Water)",
    "15": "Financials",
    "16": "Mining",
    "17": "Healthcare & Social Work",
    "18": "Resident & Other Services",
    "99": "Conglomerates",
    "00": "Pending Classification",
    "unfiled": "Unfiled",
}

INDUSTRY_EN_MAP = {
    "制造": "Manufacturing",
    "软件信息": "Software & IT",
    "其他": "Other Sectors",
}

FEATURE_META = {
    "log_revenue": ("Log10 Revenue", "log营收", "log10(¥)", 5.0, 10.5, 0.05),
    "gross_margin": ("Gross Margin", "毛利率", "ratio", -0.2, 0.9, 0.01),
    "asset_turnover": ("Asset Turnover", "总资产周转率", "×", 0.05, 3.0, 0.05),
    "current_ratio": ("Current Ratio", "流动比率", "×", 0.2, 10.0, 0.1),
    "debt_ratio": ("Debt Ratio", "资产负债率", "ratio", 0.02, 0.98, 0.01),
    "equity_multiplier": ("Equity Multiplier", "权益乘数", "×", 1.0, 12.0, 0.1),
    "ar_to_revenue": ("AR / Revenue", "应收/收入", "ratio", 0.0, 1.5, 0.01),
    "inventory_to_revenue": ("Inventory / Revenue", "存货/收入", "ratio", 0.0, 1.5, 0.01),
    "revenue_yoy": ("Revenue YoY", "收入同比", "ratio", -0.7, 1.5, 0.02),
    "ind_制造": ("Manufacturing", "制造业", "binary", 0, 1, 1),
    "ind_软件信息": ("Software & IT", "软件信息业", "binary", 0, 1, 1),
}


def _clean_val(val, digits: int | None = None):
    """Convert numpy/pandas scalars into strict JSON-safe Python primitives."""
    if val is None:
        return None
    if isinstance(val, (bool, np.bool_)):
        return bool(val)
    if isinstance(val, (int, np.integer)):
        return int(val)
    if isinstance(val, (float, np.floating)):
        if math.isnan(val) or math.isinf(val):
            return None
        v = float(val)
        return round(v, digits) if digits is not None else v
    if isinstance(val, str):
        return val
    if pd.isna(val):
        return None
    return val


def _clean_bool(val) -> bool:
    """Convert nullable boolean/NaN values safely without bool(nan) == True."""
    if val is None or pd.isna(val):
        return False
    if isinstance(val, str):
        return val.strip().lower() in ("true", "1", "yes")
    return bool(val)


def _df_to_records(df: pd.DataFrame, round_map: dict[str, int] | None = None, default_digits: int = 4) -> list[dict]:
    round_map = round_map or {}
    records: list[dict] = []
    for row in df.to_dict(orient="records"):
        clean = {}
        for k, v in row.items():
            d = round_map.get(k, default_digits)
            clean[k] = _clean_val(v, digits=d if isinstance(v, (float, np.floating)) else None)
        records.append(clean)
    return records


def build_warehouse(
    analysis_dir: str | Path = ANALYSIS_DIR_DEFAULT,
    warehouse_dir: str | Path = WAREHOUSE_DIR_DEFAULT,
    sql_dir: str | Path = SQL_DIR_DEFAULT,
    db_path: str | Path | None = None,
) -> dict:
    """Execute SQL models in DuckDB, export Parquet star schema, and run QA checks."""
    analysis_dir = Path(analysis_dir)
    warehouse_dir = Path(warehouse_dir)
    sql_dir = Path(sql_dir)
    warehouse_dir.mkdir(parents=True, exist_ok=True)

    metrics_csv = analysis_dir / "company_metrics.csv"
    assign_csv = analysis_dir / "industry_assignments.csv"
    if not metrics_csv.is_file():
        raise FileNotFoundError(f"Missing {metrics_csv}; run company_metrics.py first.")

    metrics_df = pd.read_csv(metrics_csv, dtype={"stock_code": str}, encoding="utf-8-sig")
    if assign_csv.is_file():
        assign_df = pd.read_csv(assign_csv, dtype={"stock_code": str}, encoding="utf-8-sig")
    else:
        assign_df = pd.DataFrame(
            {
                "stock_code": metrics_df["stock_code"].astype(str),
                "company_name": metrics_df["company_name"],
                "year": metrics_df["year"],
                "industry": "其他",
                "industry_raw": "其他",
                "sector": "99_未归档",
                "sector_label": "未归档",
            }
        )

    target_db = str(db_path) if db_path is not None else str(warehouse_dir / "neeq_analytics.duckdb")
    if target_db != ":memory:" and os.path.exists(target_db):
        os.remove(target_db)

    con = duckdb.connect(target_db)
    try:
        con.register("stg_company_metrics", metrics_df)
        con.register("stg_industry_assignments", assign_df)

        executed_sql = []
        for fname in SQL_MODEL_FILES:
            fpath = sql_dir / fname
            sql_text = fpath.read_text(encoding="utf-8")
            con.execute(sql_text)
            executed_sql.append(fname)

        parquet_paths = {}
        for rel in PARQUET_EXPORTS:
            out_pq = warehouse_dir / f"{rel}.parquet"
            # Use forward slashes for DuckDB COPY cross-platform safety
            pq_sql = str(out_pq).replace("\\", "/")
            con.execute(f"COPY (SELECT * FROM {rel}) TO '{pq_sql}' (FORMAT PARQUET, COMPRESSION ZSTD)")
            parquet_paths[rel] = str(out_pq)

        qa_df = con.execute("SELECT * FROM mart_data_quality_checks").df()
        sector_df = con.execute("SELECT * FROM mart_sector_benchmarks").df()
        percentiles_df = con.execute("SELECT * FROM mart_peer_percentiles").df()
        rf_summary_df = con.execute("SELECT * FROM mart_red_flag_summary").df()
        watchlist_df = con.execute("SELECT * FROM mart_high_risk_watchlist").df()
        dim_count = int(con.execute("SELECT COUNT(*) FROM dim_company").fetchone()[0])

        return {
            "db_path": target_db,
            "n_firms": dim_count,
            "executed_sql": executed_sql,
            "parquet_paths": parquet_paths,
            "qa_checks": qa_df,
            "sector_benchmarks": sector_df,
            "peer_percentiles": percentiles_df,
            "red_flag_summary": rf_summary_df,
            "watchlist": watchlist_df,
        }
    finally:
        con.close()


def _downsample_curve(x: np.ndarray, y: np.ndarray, max_points: int = 65) -> list[list[float]]:
    n = len(x)
    if n == 0:
        return []
    if n <= max_points:
        idx = np.arange(n)
    else:
        idx = np.unique(np.linspace(0, n - 1, max_points).round().astype(int))
    return [[round(float(x[i]), 4), round(float(y[i]), 4)] for i in idx]


def _build_cash_gap_artifact(metrics_df: pd.DataFrame, pdf_dir: str | Path) -> dict | None:
    """Reproduce exact leak-free 5-fold CV curves + full-sample Logit/SHAP artifacts."""
    try:
        from sklearn.metrics import precision_recall_curve, roc_curve
        import cash_gap_model as cgm
    except ImportError:
        return None

    labeled = cgm.make_labeled_frame(metrics_df)
    if len(labeled) < 30 or int(labeled["cash_gap"].sum()) < 5:
        return None

    labeled, dummy_cols = cgm.attach_industry_dummies(labeled, pdf_root=str(pdf_dir))
    feature_cols = cgm.model_feature_columns(dummy_cols)
    for col in cgm.FEATURE_COLS:
        if col not in labeled.columns:
            labeled[col] = np.nan

    X = labeled[feature_cols]
    y = labeled["cash_gap"].to_numpy(dtype=int)
    n_pos = int(y.sum())
    prevalence = float(y.mean())

    rf_folds, rf_oof = cgm.run_cv(X, y, cgm._rf, "random_forest")
    logit_folds, logit_oof = cgm.run_cv(X, y, cgm._logit, "logit")
    fold_df = pd.concat([rf_folds, logit_folds], ignore_index=True)
    summary = cgm.summarize_cv(fold_df)

    # Exact OOF ROC & PR curves
    curves = {}
    for name, proba in [("random_forest", rf_oof), ("logit", logit_oof)]:
        mask = np.isfinite(proba)
        fpr, tpr, _ = roc_curve(y[mask], proba[mask])
        prec, rec, _ = precision_recall_curve(y[mask], proba[mask])
        curves[name] = {
            "roc": _downsample_curve(fpr, tpr, max_points=65),
            "pr": _downsample_curve(rec[::-1], prec[::-1], max_points=65),
        }

    # Exact fitted L2 Logit pipeline for client-side What-If simulator
    logit_pipe = cgm._logit()
    logit_pipe.fit(X, y)
    win = logit_pipe.named_steps["winsor"]
    imp = logit_pipe.named_steps["impute"]
    scl = logit_pipe.named_steps["scale"]
    clf = logit_pipe.named_steps["model"]
    coef = clf.coef_.ravel()
    intercept = float(clf.intercept_[0])

    # RF importance + SHAP (if shap installed)
    rf_pipe, imp_df = cgm.fit_rf_importance(X, y, feature_cols)
    shap_map = {}
    try:
        import shap

        X_win = rf_pipe.named_steps["winsor"].transform(X)
        X_imp = rf_pipe.named_steps["impute"].transform(X_win)
        explainer = shap.TreeExplainer(rf_pipe.named_steps["model"])
        shap_pos = cgm.shap_positive_class(explainer, X_imp)
        mean_abs = np.abs(shap_pos).mean(axis=0)
        for i, fname in enumerate(feature_cols):
            corr = np.corrcoef(X_imp[:, i], shap_pos[:, i])[0, 1] if np.nanstd(X_imp[:, i]) > 0 else np.nan
            shap_map[fname] = {
                "mean_abs_shap": _clean_val(mean_abs[i], 4),
                "corr_value_shap": _clean_val(corr, 3),
            }
    except Exception:
        pass

    rf_imp_map = dict(zip(imp_df["feature"], imp_df["importance"]))

    features_spec = []
    for i, fname in enumerate(feature_cols):
        en, zh, unit, smin, smax, step = FEATURE_META.get(fname, (fname, fname, "", -1, 1, 0.1))
        lo = win.low_bounds_[i]
        hi = win.high_bounds_[i]
        features_spec.append(
            {
                "feature": fname,
                "labelEn": en,
                "labelZh": zh,
                "unit": unit,
                "sliderMin": smin,
                "sliderMax": smax,
                "sliderStep": step,
                "winsorLow": _clean_val(lo, 6) if np.isfinite(lo) else None,
                "winsorHigh": _clean_val(hi, 6) if np.isfinite(hi) else None,
                "imputeMedian": _clean_val(imp.statistics_[i], 6),
                "scalerMean": _clean_val(scl.mean_[i], 6),
                "scalerScale": _clean_val(scl.scale_[i], 6),
                "logitCoef": _clean_val(coef[i], 6),
                "rfImportance": _clean_val(rf_imp_map.get(fname), 4),
                "meanAbsShap": shap_map.get(fname, {}).get("mean_abs_shap"),
                "corrValueShap": shap_map.get(fname, {}).get("corr_value_shap"),
            }
        )

    return {
        "n": int(len(y)),
        "nPos": n_pos,
        "prevalence": round(prevalence, 4),
        "cvSummary": _df_to_records(summary, default_digits=6),
        "curves": curves,
        "logitIntercept": round(intercept, 6),
        "features": features_spec,
    }


def export_web_bundle(
    analysis_dir: str | Path = ANALYSIS_DIR_DEFAULT,
    warehouse_dir: str | Path = WAREHOUSE_DIR_DEFAULT,
    web_data_dir: str | Path = WEB_DATA_DIR_DEFAULT,
    sql_dir: str | Path = SQL_DIR_DEFAULT,
    pdf_dir: str | Path = PDF_DIR_DEFAULT,
) -> Path:
    """Build DuckDB warehouse and export compact JSON + Parquet for the web workbench."""
    analysis_dir = Path(analysis_dir)
    warehouse_dir = Path(warehouse_dir)
    web_data_dir = Path(web_data_dir)
    sql_dir = Path(sql_dir)
    web_data_dir.mkdir(parents=True, exist_ok=True)

    wh = build_warehouse(analysis_dir=analysis_dir, warehouse_dir=warehouse_dir, sql_dir=sql_dir)

    metrics_df = pd.read_csv(analysis_dir / "company_metrics.csv", dtype={"stock_code": str}, encoding="utf-8-sig")
    assign_df = pd.read_csv(analysis_dir / "industry_assignments.csv", dtype={"stock_code": str}, encoding="utf-8-sig")
    pct_df = wh["peer_percentiles"][
        ["stock_code", "gm_pct_rank", "roe_pct_rank", "dso_pct_rank", "revenue_quartile_in_industry"]
    ].copy()
    pct_df["stock_code"] = pct_df["stock_code"].astype(str)

    merged = (
        metrics_df.merge(
            assign_df[["stock_code", "industry", "sector", "sector_label"]],
            on="stock_code",
            how="left",
        ).merge(pct_df, on="stock_code", how="left")
    )
    merged["industry"] = merged["industry"].fillna("其他")
    merged["sector"] = merged["sector"].fillna("unfiled")
    merged["sector_label"] = merged["sector_label"].fillna("未归档")

    # Applied AI layers: Isolation Forest anomaly detection + cosine-similarity peer vectors + 4-model CV
    ai_anomaly = None
    peers_by_code: dict[str, list[dict]] = {}
    ai_benchmark = None
    sample_rag = None
    try:
        from ai_intelligence import build_peer_embeddings, fit_anomaly_detector, run_four_model_benchmark

        ind_map = {
            str(r["stock_code"]): (str(r["industry"]), INDUSTRY_EN_MAP.get(str(r["industry"]), "Other Sectors"))
            for _, r in merged[["stock_code", "industry"]].iterrows()
        }
        ai_anomaly = fit_anomaly_detector(merged, contamination=0.05)
        peers_by_code = build_peer_embeddings(merged, ind_map, top_k=5)
        ai_benchmark = run_four_model_benchmark(metrics_df, pdf_dir=str(pdf_dir))
    except Exception:
        pass

    # Pre-index one real 129-page annual report (839944) so static GitHub Pages users can test live RAG
    try:
        import glob as _glob
        from rag_copilot import chunk_pdf_pages

        matches = _glob.glob(str(Path(pdf_dir) / "**" / "839944*年度报告*.pdf"), recursive=True)
        if matches:
            raw_rag = chunk_pdf_pages(matches[0], max_pages=140, chunk_chars=560)
            # Keep a rich, compact 36-chunk sample spanning all key narrative sections (~24 KB)
            priority_secs = ("Audit Opinion", "Risk Factors", "MD&A", "Subsidies & Notes", "Governance")
            picked = []
            seen_ids = set()
            for sec in priority_secs:
                sec_chunks = [c for c in raw_rag["chunks"] if c["sectionEn"] == sec][:8]
                for c in sec_chunks:
                    if c["id"] not in seen_ids:
                        picked.append(c)
                        seen_ids.add(c["id"])
            for c in raw_rag["chunks"]:
                if len(picked) >= 36:
                    break
                if c["id"] not in seen_ids:
                    picked.append(c)
                    seen_ids.add(c["id"])
            sample_rag = {
                "stockCode": "839944",
                "companyName": "神州精工",
                "filename": Path(matches[0]).name,
                "nPagesIndexed": raw_rag["nPagesIndexed"],
                "auditOpinion": raw_rag["auditOpinion"],
                "riskSignals": raw_rag["riskSignals"],
                "chunks": picked,
            }
    except Exception:
        pass

    firm_records = []
    for _, r in merged.iterrows():
        rev = _clean_val(r.get("revenue"), 0)
        log_rev = round(math.log10(rev), 4) if rev and rev > 0 else None
        sec_code = str(r["sector"])
        ind_zh = str(r["industry"])
        code_str = str(r["stock_code"])
        anom_info = ai_anomaly["byCode"].get(code_str, {}) if ai_anomaly else {}
        firm_records.append(
            {
                "code": code_str,
                "name": str(r["company_name"]),
                "year": int(r["year"]),
                "market": str(r.get("market") or "NEEQ"),
                "ind": ind_zh,
                "indEn": INDUSTRY_EN_MAP.get(ind_zh, "Other Sectors"),
                "secCode": sec_code,
                "secZh": str(r["sector_label"]),
                "secEn": SECTOR_EN_MAP.get(sec_code, str(r["sector_label"])),
                # Raw financials (CNY)
                "rev": rev,
                "logRev": log_rev,
                "cogs": _clean_val(r.get("cogs"), 0),
                "sExp": _clean_val(r.get("selling_expense"), 0),
                "aExp": _clean_val(r.get("admin_expense"), 0),
                "rdExp": _clean_val(r.get("rd_expense"), 0),
                "fExp": _clean_val(r.get("finance_expense"), 0),
                "othInc": _clean_val(r.get("other_income"), 0),
                "op": _clean_val(r.get("operating_profit"), 0),
                "tax": _clean_val(r.get("income_tax"), 0),
                "np": _clean_val(r.get("net_profit"), 0),
                "ocf": _clean_val(r.get("ocf"), 0),
                "icf": _clean_val(r.get("icf"), 0),
                "fcf": _clean_val(r.get("fcf"), 0),
                "assets": _clean_val(r.get("total_assets"), 0),
                "equity": _clean_val(r.get("equity"), 0),
                "cash": _clean_val(r.get("cash"), 0),
                "stDebt": _clean_val(r.get("st_interest_bearing"), 0),
                "ar": _clean_val(r.get("accounts_receivable"), 0),
                "inv": _clean_val(r.get("inventory"), 0),
                # Ratios
                "gm": _clean_val(r.get("gross_margin"), 4) if _clean_bool(r.get("gm_valid")) else None,
                "opm": _clean_val(r.get("operating_margin"), 4),
                "nm": _clean_val(r.get("net_margin"), 4),
                "roe": _clean_val(r.get("roe"), 4) if _clean_bool(r.get("roe_valid")) else None,
                "at": _clean_val(r.get("asset_turnover"), 4),
                "em": _clean_val(r.get("equity_multiplier"), 4) if _clean_bool(r.get("roe_valid")) else None,
                "cr": _clean_val(r.get("current_ratio"), 3),
                "qr": _clean_val(r.get("quick_ratio"), 3),
                "dr": _clean_val(r.get("debt_ratio"), 4),
                "arRev": _clean_val(r.get("ar_to_revenue"), 4),
                "invRev": _clean_val(r.get("inventory_to_revenue"), 4),
                "dso": _clean_val(r.get("dso"), 1),
                "dio": _clean_val(r.get("dio"), 1),
                "dpo": _clean_val(r.get("dpo"), 1),
                "ccc": _clean_val(r.get("ccc"), 1),
                "accRev": _clean_val(r.get("accruals_to_revenue"), 4),
                "ocfRev": _clean_val(r.get("ocf_to_revenue"), 4),
                "revYoy": _clean_val(r.get("revenue_yoy"), 4),
                "cashConv": _clean_val(r.get("cash_conversion"), 4),
                "coreRatio": _clean_val(r.get("core_profit_ratio"), 4),
                "subRatio": _clean_val(r.get("other_income_to_op"), 4),
                "intCov": _clean_val(r.get("interest_coverage"), 2),
                "othRecA": _clean_val(r.get("other_receivables_to_assets"), 4),
                "gwA": _clean_val(r.get("goodwill_to_assets"), 4),
                "cashA": _clean_val(r.get("cash_to_assets"), 4),
                "stDebtA": _clean_val(r.get("st_debt_to_assets"), 4),
                # Quality & percentiles
                "gmValid": _clean_bool(r.get("gm_valid")),
                "roeValid": _clean_bool(r.get("roe_valid")),
                "bsOk": _clean_bool(r.get("bs_articulation_ok")),
                "npTrunc": _clean_bool(r.get("np_truncated")),
                "gmPct": _clean_val(r.get("gm_pct_rank"), 1),
                "roePct": _clean_val(r.get("roe_pct_rank"), 1),
                "dsoPct": _clean_val(r.get("dso_pct_rank"), 1),
                "revQ": _clean_val(r.get("revenue_quartile_in_industry")),
                # 7 Red flags
                "nFlags": int(r.get("n_red_flags") or 0),
                "fCashDebt": _clean_bool(r.get("flag_cash_debt_high")),
                "fOthRec": _clean_bool(r.get("flag_other_receivables")),
                "fGw": _clean_bool(r.get("flag_goodwill")),
                "fCoreOff": _clean_bool(r.get("flag_core_profit_off")),
                "fSubsidy": _clean_bool(r.get("flag_subsidy_dependent")),
                "fCashConv": _clean_bool(r.get("flag_cash_conversion_low")),
                "fIntCov": _clean_bool(r.get("flag_interest_cover_weak")),
                # Applied AI: Isolation Forest anomaly + Top-5 cosine comparable peers
                "aiAnomalyScore": anom_info.get("aiAnomalyScore"),
                "aiIsAnomaly": bool(anom_info.get("aiIsAnomaly", False)),
                "aiDrivers": anom_info.get("aiDrivers", []),
                "similarPeers": peers_by_code.get(code_str, []),
            }
        )

    def _read_optional(name: str) -> pd.DataFrame:
        p = analysis_dir / name
        return pd.read_csv(p, encoding="utf-8-sig") if p.is_file() else pd.DataFrame()

    sector_df = wh["sector_benchmarks"].copy()
    sector_df["sector_en"] = sector_df["csrc_sector_code"].map(lambda c: SECTOR_EN_MAP.get(str(c), str(c)))
    sector_df["industry_en"] = sector_df["industry_bucket"].map(lambda i: INDUSTRY_EN_MAP.get(str(i), str(i)))

    ind_med_df = _read_optional("industry_medians.csv")
    sens_df = _read_optional("industry_sensitivity.csv")
    hyp_df = _read_optional("industry_hypothesis_tests.csv")
    dup_ind_df = _read_optional("dupont_industry.csv")
    dup_chk_df = _read_optional("dupont_check.csv")
    pca_var_df = _read_optional("pca_variance.csv")
    pca_load_df = _read_optional("pca_loadings.csv")
    flags_df = _read_optional("company_report_card_flags.csv")

    sql_models = []
    for fname in SQL_MODEL_FILES:
        fpath = sql_dir / fname
        sql_models.append({"file": f"sql/{fname}", "sql": fpath.read_text(encoding="utf-8")})

    # Export a clean single-file Parquet dataset into web/public/data/ (flat scalar columns only)
    con = duckdb.connect(":memory:")
    try:
        flat_records = [
            {k: v for k, v in rec.items() if k not in ("aiDrivers", "similarPeers")}
            for rec in firm_records
        ]
        con.register("web_firms", pd.DataFrame(flat_records))
        pq_out = str(web_data_dir / "neeq_fy2025_865_firms.parquet").replace("\\", "/")
        con.execute(f"COPY (SELECT * FROM web_firms) TO '{pq_out}' (FORMAT PARQUET, COMPRESSION ZSTD)")
    finally:
        con.close()

    n_total = len(firm_records)
    n_np = sum(1 for f in firm_records if f["np"] is not None)
    n_ocf = sum(1 for f in firm_records if f["ocf"] is not None)
    n_classified = sum(1 for f in firm_records if f["secCode"] not in ("00", "00_待分类", "unfiled", "99_未归档"))
    n_bs_eval = int(metrics_df["bs_rel_gap"].notna().sum())
    n_bs_ok = int(metrics_df.loc[metrics_df["bs_rel_gap"].notna(), "bs_articulation_ok"].sum())

    model_artifact = _build_cash_gap_artifact(metrics_df, pdf_dir=pdf_dir)

    bundle = {
        "meta": {
            "version": "v0.8.0",
            "fiscalYear": 2025,
            "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "nFirms": n_total,
            "nMfg": sum(1 for f in firm_records if f["ind"] == "制造"),
            "nSoftware": sum(1 for f in firm_records if f["ind"] == "软件信息"),
            "nOther": sum(1 for f in firm_records if f["ind"] == "其他"),
            "npCoverage": round(n_np / n_total, 4) if n_total else 0,
            "ocfCoverage": round(n_ocf / n_total, 4) if n_total else 0,
            "csrcClassifiedShare": round(n_classified / n_total, 4) if n_total else 0,
            "bsArticulationOk": n_bs_ok,
            "bsArticulationEval": n_bs_eval,
            "dupontCompleteN": int(dup_chk_df.iloc[0]["n"]) if not dup_chk_df.empty else 0,
            "dupontMaxGap": _clean_val(dup_chk_df.iloc[0]["max_abs_gap"]) if not dup_chk_df.empty else None,
        },
        "firms": firm_records,
        "sectors": _df_to_records(sector_df, default_digits=4),
        "industryMedians": _df_to_records(ind_med_df, default_digits=4),
        "sensitivity": _df_to_records(sens_df, default_digits=4),
        "hypothesisTests": _df_to_records(hyp_df, default_digits=4),
        "dupont": {
            "industry": _df_to_records(dup_ind_df, default_digits=4),
            "check": _df_to_records(dup_chk_df)[0] if not dup_chk_df.empty else None,
            "pcaVariance": _df_to_records(pca_var_df, default_digits=4),
            "pcaLoadings": _df_to_records(pca_load_df, default_digits=4),
        },
        "redFlags": _df_to_records(flags_df, default_digits=4),
        "model": model_artifact,
        "ai": {
            "benchmark": ai_benchmark,
            "anomalySummary": ai_anomaly["summary"] if ai_anomaly else None,
            "topAnomalies": ai_anomaly["topAnomalies"] if ai_anomaly else [],
            "sampleRag": sample_rag,
        },
        "dataQualityChecks": _df_to_records(wh["qa_checks"]),
        "sqlModels": sql_models,
    }

    out_json = web_data_dir / "neeq_workbench.json"
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump(bundle, fh, ensure_ascii=False, separators=(",", ":"))

    return out_json


def main() -> None:
    parser = argparse.ArgumentParser(description="Build DuckDB + Parquet warehouse and export web workbench data")
    parser.add_argument("--analysis-dir", default=str(ANALYSIS_DIR_DEFAULT))
    parser.add_argument("--warehouse-dir", default=str(WAREHOUSE_DIR_DEFAULT))
    parser.add_argument("--web-data-dir", default=str(WEB_DATA_DIR_DEFAULT))
    parser.add_argument("--sql-dir", default=str(SQL_DIR_DEFAULT))
    parser.add_argument("--pdf-dir", default=str(PDF_DIR_DEFAULT))
    args = parser.parse_args()

    out_json = export_web_bundle(
        analysis_dir=args.analysis_dir,
        warehouse_dir=args.warehouse_dir,
        web_data_dir=args.web_data_dir,
        sql_dir=args.sql_dir,
        pdf_dir=args.pdf_dir,
    )
    size_kb = out_json.stat().st_size / 1024.0
    pq_path = Path(args.web_data_dir) / "neeq_fy2025_865_firms.parquet"
    pq_kb = pq_path.stat().st_size / 1024.0
    print(f"DuckDB + Parquet warehouse built under: {args.warehouse_dir}")
    print(f"Exported web bundle: {out_json} ({size_kb:.1f} KB)")
    print(f"Exported Parquet:    {pq_path} ({pq_kb:.1f} KB)")


if __name__ == "__main__":
    main()
