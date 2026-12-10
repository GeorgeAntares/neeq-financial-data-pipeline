"""Generate English publication-style showcase figures under docs/assets/.

All numbers are computed directly from the pipeline outputs (never hardcoded)
using the same editorial theme (`chart_theme.py`) as the core analysis scripts.
"""
from __future__ import annotations

import argparse
import os

import numpy as np
import pandas as pd

from chart_theme import (
    BG,
    DOWN,
    FIRM,
    FLAG,
    INK,
    MUTED,
    NA,
    PEER,
    RULE,
    SURFACE,
    UP,
    hide_axes,
    restyle,
    save_fig,
    set_panel,
    use_mpl,
)
from company_metrics import OUTPUT_DIR_DEFAULT
from dupont_pca import factor_bar_frame, industry_dupont_table
from industry_groups import GROUP_MANUFACTURING, GROUP_ORDER, GROUP_OTHER, GROUP_SOFTWARE, PDF_DIR_DEFAULT
from industry_portrait import (
    TREATMENTS,
    _boxplot_series,
    _sens_cell,
    attach_industry,
    cash_sign_frame,
    industry_margin_frame,
    industry_tables,
    sensitivity_bar_values,
    sensitivity_table,
    wc_bar_frame,
)
from report_card import FLAG_LABELS, industry_medians
from report_charts import (
    STATE_NA,
    STATE_OFF,
    STATE_ON,
    cash_flow_items,
    dupont_compare,
    flag_table_rows,
    kpi_items,
    waterfall_steps,
    wc_compare_items,
)

ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ASSETS_DIR = os.path.join(ROOT, "docs", "assets")

GROUP_EN = {
    GROUP_MANUFACTURING: "Manufacturing",
    GROUP_SOFTWARE: "Software & IT",
    GROUP_OTHER: "Other",
}

TREAT_EN = {
    "quality": "Headline (≤730d cap)",
    "all": "Uncapped (all finite)",
    "iqr": "IQR-trimmed",
    "winsor": "1%/99% Winsorized",
}

FIRM_NAME_EN = {
    "839944": "Shenzhou Jinggong",
    "873567": "Mingyuan Creative",
    "873762": "Zhida Technology",
    "873893": "Chengji Taida",
}

WATERFALL_LABEL_EN = {
    "营业收入": "Revenue",
    "营业成本": "COGS",
    "毛利": "Gross\nProfit",
    "销售费用": "Selling",
    "管理费用": "Admin",
    "研发费用": "R&D",
    "财务费用": "Finance",
    "其他至营业利润": "Other\nOp.",
    "营业利润": "Op.\nProfit",
    "所得税费用": "Income\nTax",
    "税及其他": "Other\nNon-Op",
    "净利润": "Net\nProfit",
}

CASH_LABEL_EN = {
    "ocf": "Operating",
    "icf": "Investing",
    "fcf": "Financing",
}

DUPONT_LABEL_EN = {
    "net_margin": "Net Margin",
    "asset_turnover": "Asset Turnover",
    "equity_multiplier": "Equity Mult.",
}

WC_LABEL_EN = {
    "dso": "DSO",
    "dio": "DIO",
    "ccc": "Cash Cycle (CCC)",
}

KPI_LABEL_EN = {
    "revenue": "Revenue",
    "net_profit": "Net Profit",
    "ocf": "Operating CF",
    "gross_margin": "Gross Margin",
    "roe": "ROE",
    "cash_conversion": "Cash Conv.",
}

FLAG_LABEL_EN = {
    "flag_cash_debt_high": ("High Cash & Debt", "Cash/Assets ≥20% & ST Debt/Assets ≥20%"),
    "flag_other_receivables": ("High Other Rec.", "Other Receivables / Assets ≥10%"),
    "flag_goodwill": ("High Goodwill", "Goodwill / Assets ≥10%"),
    "flag_core_profit_off": ("Core Profit Off", "Op. Profit / (Op. + Non-Op.) outside 90–110%"),
    "flag_subsidy_dependent": ("Subsidy Dependent", "Other Income / Operating Profit ≥30%"),
    "flag_cash_conversion_low": ("Low Cash Conv.", "Sales Cash / Revenue <80%"),
    "flag_interest_cover_weak": ("Weak Int. Cover", "Operating Profit / Interest Expense <2x"),
}


def _fmt_cny_m(value):
    if value is None or pd.isna(value):
        return "N/A"
    v = float(value)
    if abs(v) >= 1e9:
        return f"¥{v / 1e9:.2f}B"
    if abs(v) >= 1e6:
        return f"¥{v / 1e6:.1f}M"
    if abs(v) >= 1e3:
        return f"¥{v / 1e3:.0f}K"
    return f"¥{v:.0f}"


def _fmt_pct(value):
    if value is None or pd.isna(value):
        return "N/A"
    return f"{float(value) * 100:.1f}%"


def _fmt_yoy(value):
    if value is None or pd.isna(value):
        return ""
    return f"{float(value) * 100:+.1f}% YoY"


def _en_mpl():
    mpl, plt = use_mpl()
    mpl.rcParams["font.sans-serif"] = ["Segoe UI", "DejaVu Sans", "Arial", "Microsoft YaHei"]
    return mpl, plt


def _group_en_labels(groups):
    return [GROUP_EN.get(g, str(g)) for g in groups]


def _style_en_boxplot(ax, data, ylabel, as_pct=False):
    if as_pct:
        data = [np.asarray(s, dtype=float) * 100 for s in data]
    bp = ax.boxplot(
        data,
        tick_labels=_group_en_labels(GROUP_ORDER),
        showfliers=False,
        patch_artist=True,
        widths=0.52,
        medianprops={"color": INK, "linewidth": 1.5},
        whiskerprops={"color": MUTED, "linewidth": 0.9},
        capprops={"color": MUTED, "linewidth": 0.9},
        boxprops={"linewidth": 0},
    )
    palette = [FIRM, UP, PEER]
    for patch, color in zip(bp["boxes"], palette):
        patch.set_facecolor(color)
        patch.set_alpha(0.86)
    ax.axhline(0, color=RULE, linewidth=0.8)
    restyle(ax)
    ax.set_ylabel(ylabel, fontsize=8.5)


def plot_industry_board_en(labeled, summary, path):
    """6-panel English industry portrait board."""
    _, plt = _en_mpl()
    from matplotlib.gridspec import GridSpec
    from matplotlib.lines import Line2D

    n = len(labeled)
    counts = labeled["industry"].value_counts()
    count_bits = [f"{GROUP_EN[g]}: {int(counts.get(g, 0))}" for g in GROUP_ORDER]

    fig = plt.figure(figsize=(15.6, 10.6))
    gs = GridSpec(2, 3, figure=fig, hspace=0.52, wspace=0.30, left=0.055, right=0.975, top=0.835, bottom=0.065)

    fig.text(0.055, 0.945, "NEEQ Industry Financial Portrait", fontsize=18, color=INK, fontweight="bold")
    fig.text(
        0.055,
        0.910,
        f"FY2025 cross-section (n = {n}, revenue ≥ ¥100K)  |  " + "  |  ".join(count_bits),
        fontsize=10,
        color=MUTED,
    )
    fig.add_artist(Line2D([0.055, 0.975], [0.893, 0.893], transform=fig.transFigure, color=RULE, lw=0.8))

    # Panel 1: Margins
    ax = fig.add_subplot(gs[0, 0])
    mf = industry_margin_frame(labeled)
    x = np.arange(len(GROUP_ORDER))
    w = 0.24
    for col, label, color, shift in [
        ("gross_margin", "Gross Margin", FIRM, -1),
        ("net_margin", "Net Margin", FLAG, 0),
        ("operating_margin", "Operating Margin", UP, 1),
    ]:
        vals = pd.to_numeric(mf[col], errors="coerce") * 100
        ax.bar(x + shift * w, vals.to_numpy(dtype=float), w, label=label, color=color, linewidth=0)
    ax.set_xticks(x, _group_en_labels(mf["industry"]))
    ax.axhline(0, color=RULE, linewidth=0.8)
    restyle(ax)
    ymin, ymax = ax.get_ylim()
    ax.set_ylim(ymin, ymax * 1.20)
    ax.legend(loc="upper left", ncol=3, fontsize=7.5, columnspacing=0.9, handletextpad=0.35)
    set_panel(ax, title="Software earns higher gross margin, lower net margin", kicker="1  PROFITABILITY", ylabel="%", title_size=9.5)

    # Panel 2: Gross margin boxplot
    ax = fig.add_subplot(gs[0, 1])
    gm_data = [_boxplot_series(labeled, g, "gross_margin") for g in GROUP_ORDER]
    _style_en_boxplot(ax, gm_data, "%", as_pct=True)
    sw_gm = float(np.median(gm_data[1])) * 100 if len(gm_data[1]) else np.nan
    mfg_gm = float(np.median(gm_data[0])) * 100 if len(gm_data[0]) else np.nan
    set_panel(
        ax,
        title=f"Gross margin median: Software {sw_gm:.1f}% vs Mfg {mfg_gm:.1f}%",
        kicker="1  PROFITABILITY  (COGS-ONLY)",
        ylabel="%",
        title_size=9.5,
    )

    # Panel 3: Accruals boxplot
    ax = fig.add_subplot(gs[0, 2])
    acc_data = [_boxplot_series(labeled, g, "accruals_to_revenue") for g in GROUP_ORDER]
    _style_en_boxplot(ax, acc_data, "%", as_pct=True)
    set_panel(
        ax,
        title="Median accruals/revenue is negative across all groups",
        kicker="2  EARNINGS QUALITY",
        ylabel="%",
        title_size=9.5,
    )

    # Panel 4: Profit vs OCF sign divergence
    ax = fig.add_subplot(gs[1, 0])
    cs = cash_sign_frame(summary)
    w2 = 0.34
    gap = cs["share_profit_pos_ocf_neg"] * 100
    rev = cs["share_profit_neg_ocf_pos"] * 100
    ax.bar(x - w2 / 2, gap.to_numpy(dtype=float), w2, label="Profit > 0 & OCF < 0", color=FLAG, linewidth=0)
    ax.bar(x + w2 / 2, rev.to_numpy(dtype=float), w2, label="Profit < 0 & OCF > 0", color=FIRM, linewidth=0)
    ax.set_xticks(x, _group_en_labels(cs["industry"]))
    restyle(ax)
    ymin, ymax = ax.get_ylim()
    ax.set_ylim(ymin, ymax * 1.20)
    ax.legend(loc="upper left", ncol=2, fontsize=7.5, columnspacing=0.9, handletextpad=0.35)
    set_panel(
        ax,
        title="Divergence is mostly Loss + OCF > 0, not cashless profit",
        kicker="2  EARNINGS QUALITY",
        ylabel="Share (%)",
        title_size=9.5,
    )

    # Panel 5: Working capital cycle medians
    ax = fig.add_subplot(gs[1, 1])
    wf = wc_bar_frame(summary)
    w4 = 0.18
    for col, label, color, shift in [
        ("median_dso", "DSO", FIRM, -1.5),
        ("median_dio", "DIO", UP, -0.5),
        ("median_dpo", "DPO", PEER, 0.5),
        ("median_ccc", "CCC", FLAG, 1.5),
    ]:
        ax.bar(x + shift * w4, wf[col].to_numpy(dtype=float), w4, label=label, color=color, linewidth=0)
    ax.set_xticks(x, _group_en_labels(wf["industry"]))
    ax.axhline(0, color=RULE, linewidth=0.8)
    restyle(ax)
    ymin, ymax = ax.get_ylim()
    ax.set_ylim(ymin, ymax * 1.20)
    ax.legend(loc="upper left", ncol=4, fontsize=7.5, columnspacing=0.8, handletextpad=0.35)
    mfg_dso = float(wf.loc[wf["industry"] == GROUP_MANUFACTURING, "median_dso"].iloc[0])
    sw_dso = float(wf.loc[wf["industry"] == GROUP_SOFTWARE, "median_dso"].iloc[0])
    set_panel(
        ax,
        title=f"Software cash cycle is longer (DSO {sw_dso:.0f}d vs {mfg_dso:.0f}d)",
        kicker="4  WORKING CAPITAL",
        ylabel="Days",
        title_size=9.5,
    )

    # Panel 6: DSO boxplot
    ax = fig.add_subplot(gs[1, 2])
    dso_data = [_boxplot_series(labeled, g, "dso") for g in GROUP_ORDER]
    _style_en_boxplot(ax, dso_data, "Days")
    set_panel(
        ax,
        title=f"DSO dispersion: Software {sw_dso:.0f}d (n={len(dso_data[1])}) vs Mfg {mfg_dso:.0f}d (n={len(dso_data[0])})",
        kicker="4  WORKING CAPITAL  (≤730D CAP)",
        ylabel="Days",
        title_size=9.2,
    )

    return save_fig(fig, path, dpi=170)


def plot_sensitivity_en(sensitivity, path):
    """2-panel English robustness chart highlighting the Software DSO IQR flip."""
    _, plt = _en_mpl()
    industries = [g for g in GROUP_ORDER if g in set(sensitivity["industry"])]
    treatments = list(TREATMENTS)
    colors = [FIRM, PEER, UP, FLAG]

    fig, axes = plt.subplots(1, 2, figsize=(12.6, 5.7))
    fig.subplots_adjust(top=0.72, bottom=0.11, left=0.07, right=0.97, wspace=0.25)

    sw_q, _ = _sens_cell(sensitivity, GROUP_SOFTWARE, "dso", "quality")
    mfg_q, _ = _sens_cell(sensitivity, GROUP_MANUFACTURING, "dso", "quality")
    sw_iqr, _ = _sens_cell(sensitivity, GROUP_SOFTWARE, "dso", "iqr")
    mfg_iqr, _ = _sens_cell(sensitivity, GROUP_MANUFACTURING, "dso", "iqr")
    if np.isfinite(sw_q) and np.isfinite(mfg_q) and np.isfinite(sw_iqr) and np.isfinite(mfg_iqr):
        if sw_q > mfg_q and sw_iqr < mfg_iqr:
            headline_sens = "Sensitivity Check: Software DSO Reverses After Dropping IQR Outliers"
            dso_sub = f"DSO: Software flips from {sw_q:.0f}d → {sw_iqr:.0f}d after IQR trim"
        elif sw_q > mfg_q and abs(sw_iqr - mfg_iqr) <= 5:
            headline_sens = f"Sensitivity Check: Software DSO Converges to Mfg After IQR Trim ({sw_iqr:.0f}d vs {mfg_iqr:.0f}d)"
            dso_sub = f"DSO: Software {sw_q:.0f}d → {sw_iqr:.0f}d vs Mfg {mfg_q:.0f}d → {mfg_iqr:.0f}d (n.s.)"
        elif sw_q > mfg_q and sw_iqr > mfg_iqr:
            headline_sens = f"Sensitivity Check: Software DSO Lead Persists After IQR Trim ({sw_iqr:.0f}d vs {mfg_iqr:.0f}d)"
            dso_sub = f"DSO: Software {sw_q:.0f}d → {sw_iqr:.0f}d vs Mfg {mfg_q:.0f}d → {mfg_iqr:.0f}d"
        else:
            headline_sens = "Sensitivity Check: Working Capital & Accruals Across Estimators"
            dso_sub = f"DSO: Software {sw_q:.0f}d (IQR {sw_iqr:.0f}d) vs Mfg {mfg_q:.0f}d (IQR {mfg_iqr:.0f}d)"
    else:
        headline_sens = "Sensitivity Check: Working Capital & Accruals Across Estimators"
        dso_sub = "DSO across four outlier treatments"

    specs = [
        ("dso", "Days Sales Outstanding (DSO, days)", dso_sub, False),
        ("accruals_to_revenue", "Accruals / Revenue (%)", "Accruals: Manufacturing & Software medians across estimators", True),
    ]
    x = np.arange(len(industries))
    width = 0.18
    handles, labels = None, None

    for ax, (field, ylabel, subtitle, as_pct) in zip(axes, specs):
        matrix = sensitivity_bar_values(sensitivity, industries, field, treatments, as_pct=as_pct)
        for i, treatment in enumerate(treatments):
            bars = ax.bar(
                x + (i - 1.5) * width,
                matrix[i],
                width,
                label=TREAT_EN[treatment],
                color=colors[i],
                linewidth=0,
            )
            # Direct numeric labels on headline & IQR bars for clarity
            if treatment in ("quality", "iqr"):
                for bar, val in zip(bars, matrix[i]):
                    if np.isfinite(val):
                        if as_pct:
                            txt = f"{val:.1f}%"
                            y_pos = val - 0.35 if val < 0 else val + 0.25
                            va = "top" if val < 0 else "bottom"
                        else:
                            txt = f"{val:.0f}"
                            y_pos = val + 3.5
                            va = "bottom"
                        ax.text(
                            bar.get_x() + bar.get_width() / 2,
                            y_pos,
                            txt,
                            ha="center",
                            va=va,
                            fontsize=7.5,
                            color=INK if treatment == "iqr" else MUTED,
                            fontweight="bold" if treatment == "iqr" else "regular",
                        )
        ax.set_xticks(x, _group_en_labels(industries))
        ax.axhline(0, color=RULE, linewidth=0.8)
        restyle(ax)
        ymin, ymax = ax.get_ylim()
        if as_pct:
            ax.set_ylim(ymin * 1.14, max(ymax, 0.5))
        else:
            ax.set_ylim(ymin, ymax * 1.12)
        ax.set_title(subtitle, loc="left", fontsize=9.8, color=INK, pad=10)
        ax.set_ylabel(ylabel, fontsize=8.5)
        if handles is None:
            handles, labels = ax.get_legend_handles_labels()

    fig.text(
        0.07,
        0.935,
        headline_sens,
        fontsize=13.5,
        color=INK,
        fontweight="bold",
        ha="left",
    )
    fig.text(
        0.07,
        0.885,
        "Full-sample IQR fences (1.5×IQR) vs. 730-day economic cap and 1%/99% winsorization",
        fontsize=9,
        color=MUTED,
        ha="left",
    )
    if handles:
        fig.legend(handles, labels, loc="upper left", bbox_to_anchor=(0.065, 0.855), ncol=4, fontsize=8.5, frameon=False)
    return save_fig(fig, path, dpi=170)


def plot_dupont_factors_en(labeled, path):
    """3-panel English DuPont decomposition chart."""
    _, plt = _en_mpl()
    ind_df = industry_dupont_table(labeled)
    frame = factor_bar_frame(ind_df)
    industries = frame["industry"].tolist()
    ns = [int(v) for v in frame["n"].tolist()]
    roes = [float(v) * 100 if pd.notna(v) else np.nan for v in frame["median_roe"].tolist()]
    xlabels = [
        f"{GROUP_EN.get(g, g)}\n(n={n}, ROE {r:.1f}%)" if np.isfinite(r) else f"{GROUP_EN.get(g, g)}\n(n={n})"
        for g, n, r in zip(industries, ns, roes)
    ]

    specs = [
        ("median_net_margin", "Net Margin (%)", True, "{:.1f}%"),
        ("median_asset_turnover", "Asset Turnover (x)", False, "{:.2f}x"),
        ("median_equity_multiplier", "Equity Multiplier (x)", False, "{:.2f}x"),
    ]
    fig, axes = plt.subplots(1, 3, figsize=(12.2, 4.9))
    fig.subplots_adjust(top=0.77, bottom=0.14, left=0.06, right=0.97, wspace=0.26)
    x = np.arange(len(industries))
    colors = [FIRM if g == GROUP_MANUFACTURING else (UP if g == GROUP_SOFTWARE else PEER) for g in industries]

    for ax, (col, label, as_pct, fmt) in zip(axes, specs):
        vals = pd.to_numeric(frame[col], errors="coerce")
        if as_pct:
            vals = vals * 100
        bars = ax.bar(x, vals.to_numpy(dtype=float), color=colors, width=0.56, linewidth=0)
        for bar, v in zip(bars, vals):
            if np.isfinite(v):
                ax.text(
                    bar.get_x() + bar.get_width() / 2,
                    v + (ax.get_ylim()[1] * 0.03),
                    fmt.format(v),
                    ha="center",
                    va="bottom",
                    fontsize=8.5,
                    color=INK,
                    fontweight="bold",
                )
        ax.set_xticks(x, xlabels, fontsize=8)
        ax.axhline(0, color=RULE, linewidth=0.8)
        restyle(ax)
        ymin, ymax = ax.get_ylim()
        ax.set_ylim(ymin, ymax * 1.15)
        ax.set_title(label, loc="left", fontsize=9.8, color=MUTED, pad=8)

    n_total = sum(ns)
    fig.text(
        0.06,
        0.925,
        "DuPont ROE Decomposition: Manufacturing Leads Software via Net Margin, Not Leverage",
        fontsize=13,
        color=INK,
        fontweight="bold",
        ha="left",
    )
    fig.text(
        0.06,
        0.870,
        f"ROE = Net Margin × Asset Turnover × Equity Multiplier  |  Complete cases with valid positive equity (n = {n_total})",
        fontsize=8.8,
        color=MUTED,
        ha="left",
    )
    return save_fig(fig, path, dpi=170)


def _draw_waterfall_en(ax, steps):
    labels = [WATERFALL_LABEL_EN.get(s["label"], s["label"]) for s in steps]
    scale = 1e6  # CNY millions
    running = 0.0
    connectors = []
    tops = []
    bots = []
    for i, step in enumerate(steps):
        val = float(step["value"]) / scale
        if step["kind"] == "total":
            bottom = 0.0 if val >= 0 else val
            height = abs(val)
            color = FIRM
            end = val
            running = val
            txt = f"{val:.1f}"
        else:
            if val >= 0:
                bottom = running
                height = val
                color = UP
            else:
                bottom = running + val
                height = -val
                color = DOWN
            end = running + val
            running = end
            txt = f"{val:+.1f}"
        ax.bar(i, height, bottom=bottom, color=color, width=0.62, linewidth=0)
        top_y = bottom + height
        tops.append(top_y)
        bots.append(bottom)
        connectors.append(end)
        ax.text(
            i,
            top_y + 4.5,
            txt,
            ha="center",
            va="bottom",
            fontsize=7.3,
            color=INK if step["kind"] == "total" else MUTED,
            fontweight="bold" if step["kind"] == "total" else "regular",
        )
    for i in range(len(connectors) - 1):
        ax.plot([i + 0.31, i + 0.69], [connectors[i], connectors[i]], color=RULE, linewidth=0.8, linestyle="--", zorder=0)
    span = max(max(tops) - min(bots), 1.0)
    ax.axhline(0, color=RULE, linewidth=0.8)
    ax.set_xticks(range(len(steps)), labels, fontsize=7.5)
    ax.set_ylim(min(bots) - span * 0.04, max(tops) + span * 0.14)
    restyle(ax)
    ax.set_ylabel("CNY Millions", fontsize=8)


def _draw_cash_en(ax, items):
    labels = [CASH_LABEL_EN.get(it.get("key", it.get("field")), it["label"]) for it in items]
    vals = [float(it["value"]) / 1e6 for it in items]
    colors = [FIRM if v >= 0 else DOWN for v in vals]
    x = np.arange(len(items))
    bars = ax.bar(x, vals, color=colors, width=0.52, linewidth=0)
    span = max(max(vals) - min(vals), 1.0)
    for bar, v in zip(bars, vals):
        va = "bottom" if v >= 0 else "top"
        offset = span * 0.03 if v >= 0 else -span * 0.03
        ax.text(
            bar.get_x() + bar.get_width() / 2,
            v + offset,
            f"{v:+.1f}M",
            ha="center",
            va=va,
            fontsize=8,
            color=INK,
            fontweight="bold",
        )
    ax.axhline(0, color=RULE, linewidth=0.8)
    ax.set_xticks(x, labels, fontsize=8.5)
    ax.set_ylim(min(min(vals), 0) - span * 0.16, max(max(vals), 0) + span * 0.16)
    restyle(ax)
    ax.set_ylabel("CNY Millions", fontsize=8)


def _draw_peer_compare_en(ax, items, label_map, unit_override=None):
    hide_axes(ax)
    n = len(items)
    gap = 0.06
    width = (1.0 - gap * (n - 1)) / n
    for i, item in enumerate(items):
        left = i * (width + gap)
        sub = ax.inset_axes([left, 0.0, width, 0.72])
        unit = unit_override or ("%" if item.get("as_pct") else item.get("unit", "x"))
        scale = 100.0 if item["as_pct"] else 1.0
        fv = float(item["firm"]) * scale if pd.notna(item["firm"]) else np.nan
        iv = float(item["industry"]) * scale if pd.notna(item["industry"]) else np.nan
        sub.bar([0, 1], [fv, iv], color=[FIRM, PEER], width=0.58, linewidth=0)
        sub.set_xticks([0, 1], ["Firm", "Industry"], fontsize=7.5)
        sub.axhline(0, color=RULE, linewidth=0.8)
        restyle(sub)
        shown = fv if np.isfinite(fv) else iv
        if np.isfinite(shown):
            if unit == "%":
                txt = f"{shown:.1f}%"
            elif unit == "days":
                txt = f"{shown:.0f}d"
            else:
                txt = f"{shown:.2f}x"
        else:
            txt = "N/A"
        ax.text(left, 0.91, txt, transform=ax.transAxes, fontsize=11.5, color=INK, fontweight="bold")
        en_label = label_map.get(item["field"], item["label"])
        ax.text(left, 0.80, en_label, transform=ax.transAxes, fontsize=8, color=MUTED)


def plot_firm_tearsheet_en(row, medians, path):
    """One-page English firm tearsheet for portfolio showcase."""
    _, plt = _en_mpl()
    from matplotlib.gridspec import GridSpec
    from matplotlib.lines import Line2D
    from matplotlib.patches import FancyBboxPatch

    code = str(row["stock_code"])
    name_en = FIRM_NAME_EN.get(code, f"Firm {code}")
    ind_en = GROUP_EN.get(str(row.get("industry", "")), "Other")
    year = str(row.get("year", "2025"))

    kpis = kpi_items(row)
    steps = waterfall_steps(row)
    cash = cash_flow_items(row)
    factors = dupont_compare(row, medians)
    wc_items = wc_compare_items(row, medians)
    flags = flag_table_rows(row, FLAG_LABELS)
    triggered_en = [FLAG_LABEL_EN[f["field"]][0] for f in flags if f["state"] == STATE_ON]

    fig = plt.figure(figsize=(15.4, 10.8))
    fig.patch.set_facecolor(BG)
    gs = GridSpec(
        4,
        12,
        figure=fig,
        height_ratios=[1.0, 2.55, 2.15, 1.25],
        hspace=0.66,
        wspace=0.55,
        left=0.055,
        right=0.97,
        top=0.885,
        bottom=0.045,
    )

    fig.text(0.055, 0.955, f"{code}  {name_en}", fontsize=18, color=INK, fontweight="bold", ha="left")
    fig.text(
        0.055,
        0.924,
        f"FY{year}  |  {ind_en}  |  {len(triggered_en)} Red Flags Triggered",
        fontsize=10,
        color=MUTED,
        ha="left",
    )
    if triggered_en:
        fig.text(0.97, 0.955, "Flags: " + " · ".join(triggered_en), fontsize=9.2, color=FLAG, fontweight="bold", ha="right")
    fig.add_artist(Line2D([0.055, 0.97], [0.910, 0.910], transform=fig.transFigure, color=RULE, lw=0.8))

    # Row 0: KPI strip
    ax_kpi = fig.add_subplot(gs[0, :])
    hide_axes(ax_kpi)
    n_k = len(kpis)
    for i, item in enumerate(kpis):
        x0 = i / n_k + 0.006
        w = 1 / n_k - 0.012
        ax_kpi.add_patch(
            FancyBboxPatch(
                (x0, 0.05),
                w,
                0.90,
                boxstyle="round,pad=0.01,rounding_size=0.03",
                facecolor=SURFACE,
                edgecolor="none",
                transform=ax_kpi.transAxes,
                clip_on=False,
            )
        )
        field = item["field"]
        val = row.get(field)
        disp = _fmt_cny_m(val) if field in ("revenue", "net_profit", "ocf") else _fmt_pct(val)
        ax_kpi.text(x0 + w / 2, 0.78, KPI_LABEL_EN.get(field, field), ha="center", va="center", fontsize=8.2, color=MUTED, transform=ax_kpi.transAxes)
        ax_kpi.text(x0 + w / 2, 0.46, disp, ha="center", va="center", fontsize=13, color=INK, fontweight="bold", transform=ax_kpi.transAxes)
        yoy_txt = _fmt_yoy(item.get("yoy")) if item.get("yoy") is not None and pd.notna(item.get("yoy")) else ""
        if yoy_txt:
            yoy_c = DOWN if float(item["yoy"]) < 0 else UP
            ax_kpi.text(x0 + w / 2, 0.19, yoy_txt, ha="center", va="center", fontsize=8, color=yoy_c, transform=ax_kpi.transAxes)

    # Row 1: Waterfall + 3-way Cash Flow
    ax_wf = fig.add_subplot(gs[1, 0:8])
    _draw_waterfall_en(ax_wf, steps)
    gp = float(row["revenue"]) - float(row["cogs"])
    set_panel(
        ax_wf,
        title=f"Gross profit {_fmt_cny_m(gp)} compresses to {_fmt_cny_m(row['operating_profit'])} op. profit and {_fmt_cny_m(row['net_profit'])} net profit",
        kicker="1  PROFITABILITY  (INCOME STATEMENT BRIDGE)",
        ylabel="CNY Millions",
        title_size=9.5,
    )

    ax_cf = fig.add_subplot(gs[1, 8:12])
    _draw_cash_en(ax_cf, cash)
    set_panel(
        ax_cf,
        title="OCF (+), Investing (-), Financing (+)",
        kicker="2  EARNINGS QUALITY  (CASH FLOWS)",
        ylabel="CNY Millions",
        title_size=9.5,
    )

    # Row 2: DuPont + Working Capital vs Industry
    ax_dp = fig.add_subplot(gs[2, 0:6])
    _draw_peer_compare_en(ax_dp, factors, DUPONT_LABEL_EN)
    ax_dp.set_title(
        f"ROE {row['roe']*100:.1f}% = Margin {row['net_margin']*100:.1f}% × Turnover {row['asset_turnover']:.2f}x × Leverage {row['equity_multiplier']:.2f}x",
        loc="left",
        fontsize=9.5,
        color=INK,
        pad=9,
    )
    ax_dp.annotate(
        "1  PROFITABILITY  (DUPONT VS. INDUSTRY MEDIAN)",
        xy=(0.0, 1.0),
        xycoords="axes fraction",
        xytext=(0, 26),
        textcoords="offset points",
        fontsize=7.5,
        color=MUTED,
        ha="left",
        va="bottom",
        annotation_clip=False,
    )

    ax_wc = fig.add_subplot(gs[2, 6:12])
    _draw_peer_compare_en(ax_wc, wc_items, WC_LABEL_EN, unit_override="days")
    ind_dso = next((x["industry"] for x in wc_items if x["field"] == "dso"), np.nan)
    ax_wc.set_title(
        f"DSO slower than peers ({row['dso']:.0f}d vs {ind_dso:.0f}d), but faster inventory ({row['dio']:.0f}d)",
        loc="left",
        fontsize=9.5,
        color=INK,
        pad=9,
    )
    ax_wc.annotate(
        "4  WORKING CAPITAL  (DAYS VS. INDUSTRY MEDIAN)",
        xy=(0.0, 1.0),
        xycoords="axes fraction",
        xytext=(0, 26),
        textcoords="offset points",
        fontsize=7.5,
        color=MUTED,
        ha="left",
        va="bottom",
        annotation_clip=False,
    )

    # Row 3: Red Flag Chips
    ax_fl = fig.add_subplot(gs[3, :])
    hide_axes(ax_fl)
    state_en = {STATE_ON: "TRIGGERED", STATE_OFF: "Clear", STATE_NA: "Missing line item"}
    n_fl = len(flags)
    cols = 4 if n_fl > 6 else 3
    rows_n = int(np.ceil(n_fl / cols))
    for i, item in enumerate(flags):
        r, c = divmod(i, cols)
        row_items = min(cols, n_fl - r * cols)
        x_offset = (cols - row_items) / (2.0 * cols)
        x = x_offset + c / cols + 0.007
        y = 1 - (r + 1) / rows_n + 0.07 / rows_n
        w = 1 / cols - 0.018
        h = 1 / rows_n - 0.14 / rows_n
        if item["state"] == STATE_ON:
            face, tc = FLAG, "#FFFFFF"
        elif item["state"] == STATE_OFF:
            face, tc = SURFACE, INK
        else:
            face, tc = NA, MUTED
        ax_fl.add_patch(
            FancyBboxPatch(
                (x, y),
                w,
                h,
                boxstyle="round,pad=0.008,rounding_size=0.02",
                facecolor=face,
                edgecolor="none",
                transform=ax_fl.transAxes,
                clip_on=False,
            )
        )
        title_en, rule_en = FLAG_LABEL_EN[item["field"]]
        ax_fl.text(x + 0.010, y + h * 0.64, f"{title_en} · {state_en[item['state']]}", transform=ax_fl.transAxes, fontsize=8.0 if cols == 4 else 8.8, color=tc, fontweight="bold" if item["state"] == STATE_ON else "regular", ha="left", va="center")
        ax_fl.text(x + 0.010, y + h * 0.26, rule_en, transform=ax_fl.transAxes, fontsize=6.6 if cols == 4 else 7.2, color=tc, ha="left", va="center", alpha=0.88)

    ax_fl.set_title(
        "Red-flag screen: " + (", ".join(triggered_en) if triggered_en else "None triggered"),
        loc="left",
        fontsize=9.5,
        color=INK,
        pad=9,
    )
    ax_fl.annotate(
        "3  SOLVENCY & ACCOUNTING RISK SCREEN",
        xy=(0.0, 1.0),
        xycoords="axes fraction",
        xytext=(0, 26),
        textcoords="offset points",
        fontsize=7.5,
        color=MUTED,
        ha="left",
        va="bottom",
        annotation_clip=False,
    )

    return save_fig(fig, path, dpi=170)


def main(metrics_path=None, pdf_dir=None, assets_dir=None, firm_code="839944"):
    assets_dir = assets_dir or DEFAULT_ASSETS_DIR
    os.makedirs(assets_dir, exist_ok=True)
    m_path = metrics_path or os.path.join(OUTPUT_DIR_DEFAULT, "company_metrics.csv")
    metrics = pd.read_csv(m_path, encoding="utf-8-sig")
    labeled = attach_industry(metrics, pdf_root=pdf_dir or PDF_DIR_DEFAULT)
    labeled, summary = industry_tables(labeled)
    sensitivity = sensitivity_table(labeled)
    medians = industry_medians(labeled)

    p1 = plot_industry_board_en(labeled, summary, os.path.join(assets_dir, "industry_board_en.png"))
    p2 = plot_sensitivity_en(sensitivity, os.path.join(assets_dir, "industry_sensitivity_en.png"))
    p3 = plot_dupont_factors_en(labeled, os.path.join(assets_dir, "dupont_factors_en.png"))

    hit = labeled[labeled["stock_code"].astype(str) == str(firm_code)]
    p4 = None
    if not hit.empty:
        p4 = plot_firm_tearsheet_en(hit.iloc[0], medians, os.path.join(assets_dir, "firm_tearsheet_en.png"))

    for p in (p1, p2, p3, p4):
        if p:
            print(f"wrote {p}")
    return [p for p in (p1, p2, p3, p4) if p]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate English showcase charts under docs/assets/")
    parser.add_argument("--metrics", default=None)
    parser.add_argument("--pdf-dir", default=None)
    parser.add_argument("--assets-dir", default=None)
    parser.add_argument("--firm-code", default="839944")
    args = parser.parse_args()
    main(
        metrics_path=args.metrics,
        pdf_dir=args.pdf_dir,
        assets_dir=args.assets_dir,
        firm_code=args.firm_code,
    )
