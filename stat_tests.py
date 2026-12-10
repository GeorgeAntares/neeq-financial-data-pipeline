"""Non-parametric two-sample hypothesis tests in pure NumPy (no SciPy required).

Provides tie-corrected Mann-Whitney U test (two-sided p-value + rank-biserial
effect size) and seeded percentile Bootstrap 95% confidence intervals for the
difference in medians.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd


def _clean_1d(values):
    arr = pd.to_numeric(pd.Series(values), errors="coerce").to_numpy(dtype=float)
    return arr[np.isfinite(arr)]


def mann_whitney_u(x, y):
    """Two-sided tie-corrected Mann-Whitney U test with rank-biserial effect size.

    Returns ``(u_x, p_value, rank_biserial)``. Positive ``rank_biserial`` means
    group ``x`` tends to have larger values than group ``y``.
    """
    a = _clean_1d(x)
    b = _clean_1d(y)
    n1, n2 = len(a), len(b)
    if n1 < 2 or n2 < 2:
        return np.nan, np.nan, np.nan

    combined = np.concatenate([a, b])
    n = n1 + n2
    # Average ranks for ties via pandas (1-based)
    ranks = pd.Series(combined).rank(method="average").to_numpy(dtype=float)
    r1 = float(ranks[:n1].sum())
    u1 = r1 - n1 * (n1 + 1) / 2.0
    mu = n1 * n2 / 2.0

    # Tie correction term
    _, counts = np.unique(combined, return_counts=True)
    tie_term = float(np.sum(counts**3 - counts))
    denom = n * (n - 1)
    var = (n1 * n2 / 12.0) * ((n + 1.0) - (tie_term / denom if denom else 0.0))
    if var <= 0:
        return u1, 1.0, 0.0

    diff = abs(u1 - mu)
    z = max(diff - 0.5, 0.0) / math.sqrt(var)
    p_value = math.erfc(z / math.sqrt(2.0))
    rank_biserial = (2.0 * u1) / (n1 * n2) - 1.0
    return float(u1), float(min(max(p_value, 0.0), 1.0)), float(rank_biserial)


def bootstrap_median_diff(x, y, n_boot=2000, alpha=0.05, seed=42):
    """Percentile bootstrap CI for ``median(x) - median(y)``."""
    a = _clean_1d(x)
    b = _clean_1d(y)
    if len(a) < 2 or len(b) < 2:
        return np.nan, np.nan, np.nan

    obs = float(np.median(a) - np.median(b))
    rng = np.random.default_rng(seed)
    idx_a = rng.integers(0, len(a), size=(n_boot, len(a)))
    idx_b = rng.integers(0, len(b), size=(n_boot, len(b)))
    med_a = np.median(a[idx_a], axis=1)
    med_b = np.median(b[idx_b], axis=1)
    diffs = med_a - med_b
    lo = float(np.quantile(diffs, alpha / 2.0))
    hi = float(np.quantile(diffs, 1.0 - alpha / 2.0))
    return obs, lo, hi


def compare_two_groups(x, y, field="", treatment="quality", n_boot=2000, seed=42):
    """Summary dict for comparing ``x`` vs. ``y`` (e.g., Software & IT vs. Manufacturing)."""
    a = _clean_1d(x)
    b = _clean_1d(y)
    u_stat, p_val, r_rb = mann_whitney_u(a, b)
    diff, ci_lo, ci_hi = bootstrap_median_diff(a, b, n_boot=n_boot, seed=seed)
    return {
        "field": field,
        "treatment": treatment,
        "n_x": int(len(a)),
        "n_y": int(len(b)),
        "median_x": float(np.median(a)) if len(a) else np.nan,
        "median_y": float(np.median(b)) if len(b) else np.nan,
        "median_diff": diff,
        "ci_low": ci_lo,
        "ci_high": ci_hi,
        "u_stat": u_stat,
        "p_value": p_val,
        "rank_biserial": r_rb,
    }
