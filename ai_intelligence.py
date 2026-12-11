"""Applied AI / ML intelligence for NEEQ financial analytics.

Provides three leak-free, fully verifiable tabular AI modules:
1. Unsupervised Financial Anomaly Detection (Isolation Forest) with per-firm
   z-score attribution drivers and cross-audit against rule-based red flags.
2. Financial-DNA Vector Peer Retrieval (L2-normalized standardized ratio
   embeddings + exact Cosine Similarity Top-K comparable peers).
3. Four-Model Zero-Leakage Tabular Benchmark (L2 Logit, Random Forest,
   HistGradientBoosting, MLP Neural Net) under identical 5-fold Stratified CV
   with in-fold QuantileWinsorizer, Brier score, and 5-bin calibration curves.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from cash_gap_model import (
    N_SPLITS,
    RANDOM_STATE,
    QuantileWinsorizer,
    _logit,
    _rf,
    attach_industry_dummies,
    make_labeled_frame,
    model_feature_columns,
    run_cv,
    summarize_cv,
)
from stat_tests import mann_whitney_u

ANOMALY_FEATURES: list[tuple[str, str, str]] = [
    ("gross_margin", "Gross Margin", "毛利率"),
    ("net_margin", "Net Margin", "净利率"),
    ("asset_turnover", "Asset Turnover", "总资产周转率"),
    ("current_ratio", "Current Ratio", "流动比率"),
    ("debt_ratio", "Debt Ratio", "资产负债率"),
    ("ar_to_revenue", "AR / Revenue", "应收/收入"),
    ("inventory_to_revenue", "Inventory / Revenue", "存货/收入"),
    ("accruals_to_revenue", "Accruals / Revenue", "应计/收入"),
    ("ocf_to_revenue", "OCF / Revenue", "OCF/收入"),
    ("revenue_yoy", "Revenue YoY", "营收同比"),
]

EMBED_FEATURES: list[str] = [
    "log_revenue",
    "gross_margin",
    "net_margin",
    "asset_turnover",
    "current_ratio",
    "debt_ratio",
    "ar_to_revenue",
    "inventory_to_revenue",
    "ocf_to_revenue",
    "revenue_yoy",
]


def _gbdt():
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.pipeline import Pipeline

    return Pipeline(
        [
            ("winsor", QuantileWinsorizer(lower=0.01, upper=0.99)),
            (
                "model",
                HistGradientBoostingClassifier(
                    max_depth=4,
                    max_iter=120,
                    learning_rate=0.05,
                    min_samples_leaf=20,
                    class_weight="balanced",
                    random_state=RANDOM_STATE,
                ),
            ),
        ]
    )


def _mlp():
    from sklearn.impute import SimpleImputer
    from sklearn.neural_network import MLPClassifier
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import StandardScaler

    return Pipeline(
        [
            ("winsor", QuantileWinsorizer(lower=0.01, upper=0.99)),
            ("impute", SimpleImputer(strategy="median")),
            ("scale", StandardScaler()),
            (
                "model",
                MLPClassifier(
                    hidden_layer_sizes=(32, 16),
                    activation="relu",
                    alpha=0.5,
                    max_iter=250,
                    early_stopping=False,
                    random_state=RANDOM_STATE,
                ),
            ),
        ]
    )


def _downsample_xy(x: np.ndarray, y: np.ndarray, max_points: int = 60) -> list[list[float]]:
    n = len(x)
    if n == 0:
        return []
    idx = np.arange(n) if n <= max_points else np.unique(np.linspace(0, n - 1, max_points).round().astype(int))
    return [[round(float(x[i]), 4), round(float(y[i]), 4)] for i in idx]


def _calibration_bins(y_true: np.ndarray, proba: np.ndarray, n_bins: int = 5) -> list[dict[str, float | int]]:
    """Compute quantile-binned reliability curve points (predicted vs observed rate)."""
    mask = np.isfinite(proba)
    y = y_true[mask]
    p = proba[mask]
    if len(y) < n_bins:
        return []
    edges = np.quantile(p, np.linspace(0.0, 1.0, n_bins + 1))
    edges[0] -= 1e-9
    edges[-1] += 1e-9
    bins = []
    for i in range(n_bins):
        sel = (p > edges[i]) & (p <= edges[i + 1])
        if not sel.any():
            continue
        bins.append(
            {
                "bin": i + 1,
                "n": int(sel.sum()),
                "meanPred": round(float(p[sel].mean()), 4),
                "obsRate": round(float(y[sel].mean()), 4),
            }
        )
    return bins


def run_four_model_benchmark(metrics_df: pd.DataFrame, pdf_dir: str) -> dict[str, Any] | None:
    """Compare L2 Logit, Random Forest, HistGradientBoosting, and MLP on exact 5-fold CV."""
    try:
        from sklearn.metrics import brier_score_loss, precision_recall_curve, roc_curve
    except ImportError:
        return None

    labeled = make_labeled_frame(metrics_df)
    if len(labeled) < 40 or int(labeled["cash_gap"].sum()) < 5:
        return None

    labeled, dummy_cols = attach_industry_dummies(labeled, pdf_root=pdf_dir)
    feature_cols = model_feature_columns(dummy_cols)
    for col in feature_cols:
        if col not in labeled.columns:
            labeled[col] = np.nan

    X = labeled[feature_cols]
    y = labeled["cash_gap"].to_numpy(dtype=int)
    prevalence = float(y.mean())

    model_specs = [
        ("random_forest", "Random Forest", "随机森林", _rf),
        ("hist_gbdt", "HistGradientBoosting", "梯度提升树 (GBDT)", _gbdt),
        ("logit", "L2 Logistic Regression", "L2 逻辑回归", _logit),
        ("mlp_nn", "MLP Neural Network", "多层感知机 (MLP)", _mlp),
    ]

    summary_rows = []
    curves = {}
    calibration = {}

    for key, label_en, label_zh, factory in model_specs:
        folds_df, oof = run_cv(X, y, factory, key)
        summ = summarize_cv(folds_df).iloc[0]
        mask = np.isfinite(oof)
        brier = float(brier_score_loss(y[mask], oof[mask])) if mask.any() else float("nan")
        fpr, tpr, _ = roc_curve(y[mask], oof[mask])
        prec, rec, _ = precision_recall_curve(y[mask], oof[mask])

        curves[key] = {
            "roc": _downsample_xy(fpr, tpr),
            "pr": _downsample_xy(rec[::-1], prec[::-1]),
        }
        calibration[key] = _calibration_bins(y, oof, n_bins=5)
        summary_rows.append(
            {
                "model": key,
                "labelEn": label_en,
                "labelZh": label_zh,
                "nFolds": int(N_SPLITS),
                "rocAucMean": round(float(summ["roc_auc_mean"]), 4),
                "rocAucStd": round(float(summ["roc_auc_std"]), 4),
                "prAucMean": round(float(summ["pr_auc_mean"]), 4),
                "prAucStd": round(float(summ["pr_auc_std"]), 4),
                "f1Mean": round(float(summ["f1_mean"]), 4),
                "recallMean": round(float(summ["recall_mean"]), 4),
                "precisionMean": round(float(summ["precision_mean"]), 4),
                "brierScore": round(brier, 4) if math.isfinite(brier) else None,
            }
        )

    summary_rows.sort(key=lambda r: r["rocAucMean"], reverse=True)
    return {
        "n": int(len(y)),
        "nPos": int(y.sum()),
        "prevalence": round(prevalence, 4),
        "models": summary_rows,
        "curves": curves,
        "calibration": calibration,
    }


def fit_anomaly_detector(metrics_df: pd.DataFrame, contamination: float = 0.05) -> dict[str, Any]:
    """Fit Isolation Forest over standardized financial ratios with per-firm z-score drivers."""
    from sklearn.ensemble import IsolationForest
    from sklearn.impute import SimpleImputer
    from sklearn.preprocessing import StandardScaler

    feat_cols = [c for c, _, _ in ANOMALY_FEATURES]
    work = metrics_df.copy()
    for c in feat_cols:
        if c not in work.columns:
            work[c] = np.nan

    X_raw = work[feat_cols].apply(pd.to_numeric, errors="coerce").to_numpy(dtype=float)
    win = QuantileWinsorizer(lower=0.01, upper=0.99).fit(X_raw)
    X_win = win.transform(X_raw)
    imp = SimpleImputer(strategy="median").fit(X_win)
    X_imp = imp.transform(X_win)
    scl = StandardScaler().fit(X_imp)
    X_std = scl.transform(X_imp)

    iso = IsolationForest(
        n_estimators=200,
        contamination=contamination,
        random_state=RANDOM_STATE,
    )
    preds = iso.fit_predict(X_std)
    # decision_function: higher = more normal; invert & min-max map to 0..100 anomaly score
    raw_anom = -iso.decision_function(X_std)
    lo, hi = float(np.percentile(raw_anom, 1)), float(np.percentile(raw_anom, 99))
    span = max(hi - lo, 1e-9)
    scores_100 = np.clip((raw_anom - lo) / span * 100.0, 0.0, 100.0)

    by_code: dict[str, dict[str, Any]] = {}
    codes = work["stock_code"].astype(str).tolist()
    flags_col = work["n_red_flags"].fillna(0).to_numpy(dtype=float) if "n_red_flags" in work.columns else np.zeros(len(work))

    for i, code in enumerate(codes):
        z_row = X_std[i]
        # Only attribute drivers from features actually observed (not imputed from missing)
        obs_mask = np.isfinite(X_raw[i])
        driver_idx = [j for j in np.argsort(-np.abs(z_row)) if obs_mask[j]][:3]
        drivers = [
            {
                "feature": ANOMALY_FEATURES[j][0],
                "labelEn": ANOMALY_FEATURES[j][1],
                "labelZh": ANOMALY_FEATURES[j][2],
                "zScore": round(float(z_row[j]), 2),
            }
            for j in driver_idx
        ]
        by_code[code] = {
            "aiAnomalyScore": round(float(scores_100[i]), 1),
            "aiIsAnomaly": bool(preds[i] == -1),
            "aiDrivers": drivers,
        }

    anom_mask = preds == -1
    anom_flags = flags_col[anom_mask]
    norm_flags = flags_col[~anom_mask]
    _, p_val, r_eff = mann_whitney_u(anom_flags, norm_flags) if anom_mask.any() and (~anom_mask).any() else (np.nan, np.nan, np.nan)

    return {
        "byCode": by_code,
        "summary": {
            "nTotal": int(len(work)),
            "nAnomalies": int(anom_mask.sum()),
            "contamination": contamination,
            "meanFlagsAnomaly": round(float(anom_flags.mean()), 2) if len(anom_flags) else 0.0,
            "meanFlagsNormal": round(float(norm_flags.mean()), 2) if len(norm_flags) else 0.0,
            "pctAnomaliesWithRedFlag": round(float((anom_flags >= 1).mean() * 100.0), 1) if len(anom_flags) else 0.0,
            "mannWhitneyP": round(float(p_val), 5) if math.isfinite(p_val) else None,
            "rankBiserial": round(float(r_eff), 3) if math.isfinite(r_eff) else None,
        },
        "topAnomalies": [
            {
                "code": codes[i],
                "name": str(work.iloc[i]["company_name"]),
                "score": round(float(scores_100[i]), 1),
                "nFlags": int(flags_col[i]),
                "drivers": by_code[codes[i]]["aiDrivers"],
            }
            for i in np.argsort(-scores_100)[:15]
        ],
    }


def build_peer_embeddings(
    metrics_df: pd.DataFrame,
    industry_map: dict[str, tuple[str, str]],
    top_k: int = 5,
) -> dict[str, list[dict[str, Any]]]:
    """Compute standardized L2-normalized financial vectors and exact Cosine Similarity Top-K peers."""
    from sklearn.impute import SimpleImputer
    from sklearn.preprocessing import StandardScaler

    work = metrics_df.copy()
    rev = pd.to_numeric(work.get("revenue"), errors="coerce")
    work["log_revenue"] = np.where(rev > 0, np.log10(rev), np.nan)
    for col in EMBED_FEATURES:
        if col not in work.columns:
            work[col] = np.nan

    X_raw = work[EMBED_FEATURES].apply(pd.to_numeric, errors="coerce").to_numpy(dtype=float)
    win = QuantileWinsorizer(lower=0.01, upper=0.99).fit(X_raw)
    X_imp = SimpleImputer(strategy="median").fit_transform(win.transform(X_raw))
    X_std = StandardScaler().fit_transform(X_imp)

    # Mild industry affinity bonus (+0.35 dim) so peers favor structurally comparable sectors
    codes = work["stock_code"].astype(str).tolist()
    inds = [industry_map.get(c, ("其他", "Other Sectors"))[0] for c in codes]
    ind_ohe = np.column_stack(
        [
            [0.6 if g == "制造" else 0.0 for g in inds],
            [0.6 if g == "软件信息" else 0.0 for g in inds],
        ]
    )
    V = np.hstack([X_std, ind_ohe])
    norms = np.linalg.norm(V, axis=1, keepdims=True)
    V_norm = V / np.maximum(norms, 1e-9)

    sim_matrix = V_norm @ V_norm.T
    np.fill_diagonal(sim_matrix, -2.0)

    names = work["company_name"].astype(str).tolist()
    gm_arr = pd.to_numeric(work.get("gross_margin"), errors="coerce").to_numpy(dtype=float)
    roe_arr = pd.to_numeric(work.get("roe"), errors="coerce").to_numpy(dtype=float)
    flags_arr = work["n_red_flags"].fillna(0).to_numpy(dtype=int) if "n_red_flags" in work.columns else np.zeros(len(work), dtype=int)

    peers_by_code: dict[str, list[dict[str, Any]]] = {}
    for i, code in enumerate(codes):
        idxs = np.argsort(-sim_matrix[i])[:top_k]
        peers_by_code[code] = [
            {
                "code": codes[j],
                "name": names[j],
                "indEn": industry_map.get(codes[j], ("其他", "Other Sectors"))[1],
                "sim": round(float(max(0.0, sim_matrix[i, j]) * 100.0), 1),
                "gm": round(float(gm_arr[j]), 4) if math.isfinite(gm_arr[j]) else None,
                "roe": round(float(roe_arr[j]), 4) if math.isfinite(roe_arr[j]) else None,
                "nFlags": int(flags_arr[j]),
            }
            for j in idxs
        ]
    return peers_by_code


def find_similar_peers_runtime(target_firm: dict[str, Any], corpus_firms: list[dict[str, Any]], top_k: int = 5) -> list[dict[str, Any]]:
    """Find Top-K cosine-similar NEEQ peers for any newly uploaded PDF / Excel / SEC firm."""
    if not corpus_firms:
        return []
    keys = ["logRev", "gm", "nm", "at", "cr", "dr", "arRev", "invRev", "ocfRev", "revYoy"]
    mat = np.array([[f.get(k) if f.get(k) is not None else np.nan for k in keys] for f in corpus_firms], dtype=float)
    med = np.nanmedian(mat, axis=0)
    med = np.where(np.isfinite(med), med, 0.0)
    std = np.nanstd(mat, axis=0)
    std = np.where((std > 1e-9) & np.isfinite(std), std, 1.0)

    M = np.where(np.isfinite(mat), mat, med)
    M = np.clip((M - med) / std, -3.5, 3.5)
    t = np.array([target_firm.get(k) if target_firm.get(k) is not None else med[idx] for idx, k in enumerate(keys)], dtype=float)
    t = np.clip((t - med) / std, -3.5, 3.5)

    m_norm = M / np.maximum(np.linalg.norm(M, axis=1, keepdims=True), 1e-9)
    t_norm = t / max(float(np.linalg.norm(t)), 1e-9)
    sims = m_norm @ t_norm

    target_code = str(target_firm.get("code") or "")
    order = np.argsort(-sims)
    out = []
    for j in order:
        f = corpus_firms[int(j)]
        if f["code"] == target_code:
            continue
        out.append(
            {
                "code": f["code"],
                "name": f["name"],
                "indEn": f.get("indEn", "Other Sectors"),
                "sim": round(float(max(0.0, sims[int(j)]) * 100.0), 1),
                "gm": f.get("gm"),
                "roe": f.get("roe"),
                "nFlags": int(f.get("nFlags") or 0),
            }
        )
        if len(out) >= top_k:
            break
    return out
