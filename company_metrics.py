"""
Company-level financial metrics (one row per stock_code + year).

Reads first statement block only (consolidated). A later ``项目`` header is
treated as the parent-company / extra table and ignored. Missing line items
stay NaN; they are not filled from a later block.

Statement preprocessing lives here as quality flags and valid-ratio rules:
gross margin only from 营业成本, ROE/multiplier frozen on non-positive equity,
BS articulation, inventory 0 vs missing, DSO/DIO/DPO caps, accruals.
Revenue >= 100k is sample screening (footnote IDs), not statement cleaning.
"""
from __future__ import annotations

import argparse
import glob
import os
import re

import numpy as np
import pandas as pd

from financial_analysis import MIN_REVENUE_CNY, to_numeric_safe

ROOT = os.path.dirname(os.path.abspath(__file__))
CSV_NEEQ_V4 = os.path.join(ROOT, "output", "analysis", "_csv_neeq_v4")
CSV_255 = os.path.join(ROOT, "output", "analysis", "_csv_255")
CSV_DIR_DEFAULT = (
    CSV_NEEQ_V4
    if os.path.isdir(CSV_NEEQ_V4)
    else (CSV_255 if os.path.isdir(CSV_255) else os.path.join(ROOT, "output", "csv"))
)
OUTPUT_DIR_DEFAULT = os.path.join(ROOT, "output", "analysis")

METRICS_NAME = "company_metrics.csv"
COVERAGE_NAME = "company_metrics_coverage.csv"
QUALITY_NAME = "company_metrics_quality.csv"
WINSOR_LIMITS = (0.01, 0.99)
DAYS_PER_YEAR = 365.0
DAYS_ANOMALY = 730.0
BS_REL_TOL = 0.01
CASH_HIGH = 0.20
ST_DEBT_HIGH = 0.20
OTHER_REC_HIGH = 0.10
GOODWILL_HIGH = 0.10
CORE_RATIO_LOW = 0.90
CORE_RATIO_HIGH = 1.10
CASH_CONVERSION_LOW = 0.80
INTEREST_COVER_WEAK = 2.0
SUBSIDY_SHARE_HIGH = 0.30
NEEQ_PREFIXES = ("43", "83", "87")

ID_COLS = ["stock_code", "company_name", "year"]

AMOUNT_COLS = [
    "revenue",
    "revenue_prior",
    "cogs",
    "total_operating_cost",
    "net_profit",
    "net_profit_prior",
    "total_assets",
    "total_assets_begin",
    "current_assets",
    "current_liabilities",
    "total_liabilities",
    "equity",
    "equity_begin",
    "accounts_receivable",
    "inventory",
    "accounts_payable",
    "ocf",
    "ocf_prior",
    "cash",
    "st_borrowings",
    "current_portion_ltd",
    "other_receivables",
    "prepayments",
    "goodwill",
    "contract_liabilities",
    "advances_from_customers",
    "operating_profit",
    "selling_expense",
    "admin_expense",
    "rd_expense",
    "finance_expense",
    "interest_expense",
    "other_income",
    "non_operating_income",
    "income_tax",
    "sales_cash",
    "icf",
    "fcf",
    "st_interest_bearing",
    "customer_advances",
]

RATIO_COLS = [
    "gross_margin",
    "net_margin",
    "roe",
    "asset_turnover",
    "equity_multiplier",
    "current_ratio",
    "debt_ratio",
    "ar_to_revenue",
    "inventory_to_revenue",
    "ocf_to_revenue",
    "accruals_to_revenue",
    "dso",
    "dio",
    "dpo",
    "operating_cycle",
    "ccc",
    "revenue_yoy",
    "net_profit_yoy",
    "ocf_yoy",
    "roa",
    "operating_margin",
    "core_profit_ratio",
    "sga_to_revenue",
    "rd_to_revenue",
    "finance_to_revenue",
    "cash_to_assets",
    "st_debt_to_assets",
    "cash_ratio",
    "quick_ratio",
    "other_receivables_to_assets",
    "goodwill_to_assets",
    "prepayments_to_assets",
    "customer_advances_to_revenue",
    "cash_conversion",
    "interest_coverage",
    "other_income_to_op",
    "effective_tax_rate",
]

FLAG_COLS = [
    "gm_valid",
    "equity_negative",
    "roe_valid",
    "bs_articulation_ok",
    "bs_gap",
    "bs_rel_gap",
    "np_truncated",
    "ocf_missing_kind",
    "inventory_status",
    "dso_anomalous",
    "dio_anomalous",
    "dpo_anomalous",
    "goodwill_status",
    "flag_cash_debt_high",
    "flag_other_receivables",
    "flag_goodwill",
    "flag_core_profit_off",
    "flag_subsidy_dependent",
    "flag_cash_conversion_low",
    "flag_interest_cover_weak",
    "n_red_flags",
]


def market_from_code(stock_code):
    """Classify listing venue from Chinese equity code, HKEX 5-digit code, or US ticker."""
    code = str(stock_code or "").strip().upper()
    if not code:
        return "Other"
    if code.isdigit():
        if len(code) == 5:
            return "HKEX"
        if code.startswith(NEEQ_PREFIXES):
            return "NEEQ"
        if code.startswith("92"):
            return "BSE"
        if code.startswith("30"):
            return "ChiNext"
        if code.startswith("688"):
            return "STAR"
        if code.startswith(("60",)):
            return "SSE"
        if code.startswith(("00",)):
            return "SZSE"
        return "Other"
    if re.fullmatch(r"[A-Z]{1,5}(?:[.-][A-Z])?", code):
        return "US"
    return "Other"


def _norm_en(item):
    """Normalize English GAAP/IFRS line-item text for case-insensitive matching."""
    text = str(item or "").strip().lower()
    text = re.sub(r"[^a-z0-9\s/&'-]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def detect_financial_institution(income_df):
    """Return True if an income statement looks like a bank/insurer rather than an industrial firm."""
    if income_df is None or income_df.empty:
        return False
    col = income_df.columns[0]
    items = [str(x).strip().lower() for x in income_df[col].tolist()[:40]]
    joined = " | ".join(items)
    bank_markers = (
        "利息净收入",
        "手续费及佣金净收入",
        "已赚保费",
        "net interest income",
        "net premiums earned",
        "provision for credit losses",
    )
    has_bank = any(m in joined for m in bank_markers)
    has_cogs = any(
        ("营业成本" in it and "营业总成本" not in it)
        or "cost of revenue" in it
        or "cost of goods sold" in it
        or "cost of sales" in it
        for it in items
    )
    return has_bank and not has_cogs


def parse_csv_filename(filename):
    """Parse ``{code}_{name}_{year}_合并{type}.csv``."""
    stem = os.path.basename(filename).replace(".csv", "")
    parts = stem.split("_")
    if len(parts) < 4:
        return None
    year = parts[2]
    if not (len(year) == 4 and year.isdigit()):
        return None
    return parts[0], parts[1], year


def iter_first_block(frame):
    """Yield rows of the first statement; stop at a later ``项目`` / header block."""
    if frame is None or frame.empty or len(frame.columns) < 2:
        return
    item_col = frame.columns[0]
    seen_data = False
    for _, row in frame.iterrows():
        item = str(row[item_col]).strip()
        low = item.lower()
        if item in ("项目", "nan", "") or low in ("item", "line item", "account", "metric"):
            if seen_data and item == "项目":
                return
            continue
        seen_data = True
        yield row


_TRAILING_NOTE_RE = re.compile(
    r"(?:(?:附注|注释|注)\s*)?"
    r"(?:[一二三四五六七八九十]+[、.．]?\s*[（(][一二三四五六七八九十\d]+[）)](?:[、.．]?\s*[\d一二三四五六七八九十]+)*"
    r"|[一二三四五六七八九十]+[、.．]\s*\d+(?:[、.．]\s*\d+)*"
    r"|(?:附注|注释|注)\s*\d+)$"
)


def strip_trailing_note(item):
    """Strip concatenated footnote references such as ``货币资金五（一）`` -> ``货币资金``."""
    text = str(item).strip()
    cleaned = _TRAILING_NOTE_RE.sub("", text).strip()
    return cleaned or text


def load_statement(csv_dir, statement_type):
    """Load first-block rows for 利润表 / 资产负债表 / 现金流量表."""
    pattern = os.path.join(csv_dir, f"*{statement_type}*.csv")
    records = []
    for path in glob.glob(pattern):
        parsed = parse_csv_filename(path)
        if parsed is None:
            continue
        stock_code, company_name, year = parsed
        try:
            frame = pd.read_csv(path, encoding="utf-8-sig")
        except Exception:
            continue
        if len(frame.columns) < 2:
            continue
        item_col = frame.columns[0]
        current_col = frame.columns[1]
        prior_col = frame.columns[2] if len(frame.columns) >= 3 else None
        order = 0
        for row in iter_first_block(frame):
            item = strip_trailing_note(row[item_col])
            records.append(
                {
                    "stock_code": stock_code,
                    "company_name": company_name,
                    "year": year,
                    "item": item,
                    "current": row[current_col],
                    "prior": row[prior_col] if prior_col is not None else np.nan,
                    "row_order": order,
                }
            )
            order += 1
    return pd.DataFrame(records)


def score_revenue(item):
    text = str(item).strip()
    if text.startswith("其中"):
        return 0
    if "占" in text and "营业收入" in text:
        return 0
    if "营业总收入" in text:
        return 2
    if text in ("营业收入", "一、营业收入", "一.营业收入") or text.startswith("一、营业收入"):
        return 1
    en = _norm_en(text)
    if en in ("total revenue", "total revenues", "total net sales", "revenues", "revenue", "net sales", "net revenues", "turnover"):
        return 2
    if en.startswith(("total revenue", "total net sales", "revenue from contracts", "net revenue")):
        return 1
    return 0


def score_cogs(item):
    text = str(item).strip()
    if "营业总成本" in text:
        return 0
    if text.startswith("其中：营业成本") or text.startswith("其中:营业成本"):
        return 2
    if "营业成本" in text:
        return 1
    en = _norm_en(text)
    if en in ("cost of revenue", "cost of revenues", "cost of sales", "cost of goods sold", "total cost of sales", "total cost of revenue", "cogs"):
        return 2
    if en.startswith(("cost of revenue", "cost of goods sold", "cost of sales", "cost of products and services")):
        return 1
    return 0


def score_total_operating_cost(item):
    text = str(item).strip()
    if "营业总成本" in text:
        return 1
    en = _norm_en(text)
    if en in ("total operating costs", "total costs and operating expenses", "total costs and expenses"):
        return 1
    return 0


def score_net_profit(item):
    text = str(item).strip()
    if "净利润" in text:
        if text.startswith("其中"):
            return 0
        if any(token in text for token in ("持续经营", "终止经营", "归属于", "被合并", "少数股东")):
            return 0
        if text.startswith("四") or text.startswith("五"):
            return 2
        if text == "净利润" or text.startswith("净利润"):
            return 1
        return 0
    en = _norm_en(text)
    if any(skip in en for skip in ("per share", "basic", "diluted", "comprehensive", "noncontrolling", "non-controlling", "continuing", "discontinued")):
        return 0
    if en in ("net income", "net profit", "net income loss", "profit for the year", "profit for the period", "net earnings"):
        return 2
    if en.startswith(("net income", "net profit", "profit for the year", "net earnings")):
        return 1
    return 0


def score_total_assets(item):
    if str(item).strip() == "资产总计":
        return 1
    en = _norm_en(item)
    return 1 if en in ("total assets", "assets") else 0


def score_current_assets(item):
    if str(item).strip() == "流动资产合计":
        return 1
    en = _norm_en(item)
    return 1 if en in ("total current assets", "current assets") else 0


def score_current_liabilities(item):
    if str(item).strip() == "流动负债合计":
        return 1
    en = _norm_en(item)
    return 1 if en in ("total current liabilities", "current liabilities") else 0


def score_total_liabilities(item):
    if str(item).strip() == "负债合计":
        return 1
    en = _norm_en(item)
    if "equity" in en:
        return 0
    return 1 if en in ("total liabilities", "liabilities") else 0


def score_equity(item):
    text = str(item).strip()
    if "所有者权益" in text:
        if text.endswith("：") or text.endswith(":"):
            return 0
        if "负债和" in text:
            return 0
        if "归属于" in text:
            return 1
        if "合计" in text or text.endswith("合") or "股东权益" in text:
            return 2
        return 0
    en = _norm_en(text)
    if "liabilities" in en:
        return 0
    if en in (
        "total stockholders' equity",
        "total shareholders' equity",
        "total equity",
        "stockholders' equity",
        "shareholders' equity",
        "total stockholders equity",
        "total shareholders equity",
    ):
        return 2
    if en.startswith(("total stockholders", "total shareholders", "total equity")):
        return 1
    return 0


def score_accounts_receivable(item):
    text = str(item).strip()
    if text == "应收账款":
        return 1
    en = _norm_en(text)
    if "other" in en or "non-current" in en:
        return 0
    if en in ("accounts receivable", "accounts receivable net", "trade receivables", "trade and other receivables", "accounts and notes receivable"):
        return 2
    if en.startswith(("accounts receivable", "trade receivables")):
        return 1
    return 0


def score_inventory(item):
    if str(item).strip() == "存货":
        return 1
    en = _norm_en(item)
    return 1 if en in ("inventory", "inventories", "inventories net", "merchandise inventories") else 0


def score_accounts_payable(item):
    if str(item).strip() == "应付账款":
        return 1
    en = _norm_en(item)
    if "other" in en:
        return 0
    if en in ("accounts payable", "trade payables", "trade and other payables"):
        return 2
    if en.startswith(("accounts payable", "trade payables")):
        return 1
    return 0


def statement_meta(long_df):
    """Row counts of the first block, one row per company-year."""
    empty = pd.DataFrame(columns=["stock_code", "year", "n_rows"])
    if long_df is None or long_df.empty:
        return empty
    return (
        long_df.groupby(["stock_code", "year"], as_index=False)
        .size()
        .rename(columns={"size": "n_rows"})
    )


def score_ocf(item):
    text = str(item).strip()
    if "投资" in text or "筹资" in text:
        return 0
    if text == "经营活动产生的现金流量净额":
        return 2
    if text.startswith("经营活动产生的现金流量净"):
        return 1
    en = _norm_en(text)
    if "investing" in en or "financing" in en:
        return 0
    if en in (
        "net cash provided by operating activities",
        "net cash used in operating activities",
        "net cash provided by used in operating activities",
        "cash generated by operating activities",
        "net cash from operating activities",
        "operating cash flow",
        "cash flows from operating activities",
    ):
        return 2
    if "operating activities" in en and ("net cash" in en or "cash generated" in en or "cash provided" in en or "cash flows from" in en):
        return 1
    return 0


def _exact_item(item, name):
    return 1 if str(item).strip() == name else 0


def score_cash(item):
    if _exact_item(item, "货币资金"):
        return 1
    en = _norm_en(item)
    if "restricted" in en or "beginning" in en or "ending" in en or "change" in en:
        return 0
    if en in ("cash and cash equivalents", "cash", "cash and short-term investments"):
        return 2
    if en.startswith("cash and cash equivalents"):
        return 1
    return 0


def score_st_borrowings(item):
    if _exact_item(item, "短期借款"):
        return 1
    en = _norm_en(item)
    if en in ("short-term debt", "short term debt", "short-term borrowings", "short term borrowings", "commercial paper"):
        return 1
    return 0


def score_current_portion_ltd(item):
    text = str(item).strip()
    if text.startswith("其中"):
        return 0
    if text == "一年内到期的非流动负债":
        return 1
    en = _norm_en(text)
    if en in ("current portion of long-term debt", "current portion of long term debt", "current maturities of long-term debt", "term debt current"):
        return 1
    return 0


def score_other_receivables(item):
    text = str(item).strip()
    if text.startswith("其中"):
        return 0
    if text == "其他应收款":
        return 1
    en = _norm_en(text)
    return 1 if en in ("other receivables", "other current receivables", "vendor non-trade receivables") else 0


def score_prepayments(item):
    if _exact_item(item, "预付款项"):
        return 1
    en = _norm_en(item)
    return 1 if en in ("prepaid expenses", "prepayments", "prepaid expenses and other current assets") else 0


def score_goodwill(item):
    if _exact_item(item, "商誉"):
        return 1
    return 1 if _norm_en(item) == "goodwill" else 0


def score_contract_liabilities(item):
    if _exact_item(item, "合同负债"):
        return 1
    en = _norm_en(item)
    return 1 if en in ("deferred revenue", "contract liabilities", "unearned revenue") else 0


def score_advances_from_customers(item):
    text = str(item).strip()
    if text in ("预收款项", "预收账款"):
        return 1
    en = _norm_en(text)
    return 1 if en in ("customer deposits", "advances from customers") else 0


def score_operating_profit(item):
    text = str(item).strip()
    if "营业利润" in text:
        if "营业利润率" in text or text.startswith("其中"):
            return 0
        if text.startswith("三"):
            return 2
        return 1
    en = _norm_en(text)
    if "margin" in en or "non-operating" in en or "non operating" in en:
        return 0
    if en in ("operating income", "operating profit", "income from operations", "operating income loss", "profit from operations"):
        return 2
    if en.startswith(("operating income", "operating profit", "income from operations")):
        return 1
    return 0


def score_selling_expense(item):
    text = str(item).strip()
    if text.startswith("其中"):
        return 0
    if text == "销售费用" or text.startswith("销售费用"):
        return 1
    en = _norm_en(text)
    if en in ("selling and marketing", "sales and marketing", "selling expenses", "distribution costs"):
        return 1
    return 0


def score_admin_expense(item):
    text = str(item).strip()
    if text.startswith("其中"):
        return 0
    if text == "管理费用" or text.startswith("管理费用"):
        return 1
    en = _norm_en(text)
    if en in (
        "selling general and administrative",
        "selling, general and administrative",
        "general and administrative",
        "administrative expenses",
        "sg&a",
    ):
        return 1
    return 0


def score_rd_expense(item):
    text = str(item).strip()
    if text.startswith("其中"):
        return 0
    if text == "研发费用" or text.startswith("研发费用"):
        return 1
    en = _norm_en(text)
    if en in ("research and development", "research and development expenses", "r&d", "r&d expenses"):
        return 1
    return 0


def score_finance_expense(item):
    text = str(item).strip()
    if text.startswith("其中"):
        return 0
    if text == "财务费用" or text.startswith("财务费用"):
        return 1
    en = _norm_en(text)
    if en in ("finance costs", "financial expenses", "net interest expense"):
        return 1
    return 0


def score_interest_expense(item):
    text = str(item).strip()
    if "利息收入" in text:
        return 0
    if text.startswith("其中：利息费用") or text.startswith("其中:利息费用"):
        return 2
    if text == "利息费用" or text.startswith("利息费用"):
        return 1
    en = _norm_en(text)
    if "income" in en:
        return 0
    if en in ("interest expense", "interest and debt expense", "interest paid"):
        return 1
    return 0


def score_non_operating_income(item):
    text = str(item).strip()
    if "营业外支出" in text or text.startswith("其中"):
        return 0
    if "营业外收入" in text:
        return 1
    en = _norm_en(text)
    if en in ("non-operating income", "other non-operating income"):
        return 1
    return 0


def score_other_income(item):
    text = str(item).strip()
    if text.startswith("其中") or "综合收益" in text:
        return 0
    if text in ("其他收益", "加：其他收益", "加:其他收益") or text.endswith("其他收益"):
        return 2
    if "其他收益" in text:
        return 1
    en = _norm_en(text)
    if "comprehensive" in en:
        return 0
    if en in ("other income", "government grants", "other operating income"):
        return 1
    return 0


def score_income_tax(item):
    text = str(item).strip()
    if text.startswith("其中") or "返还" in text or "支付" in text:
        return 0
    if "所得税费用" in text:
        return 1
    en = _norm_en(text)
    if "before" in en or "deferred" in en or "payable" in en or "paid" in en:
        return 0
    if en in ("provision for income taxes", "income tax expense", "income taxes", "income tax expense benefit", "taxation"):
        return 2
    if en.startswith(("provision for income tax", "income tax expense")):
        return 1
    return 0


def score_sales_cash(item):
    text = str(item).strip()
    if text.startswith("其中"):
        return 0
    if "销售商品" in text and "收到的现金" in text:
        return 1
    en = _norm_en(text)
    if en in ("cash received from customers", "receipts from customers"):
        return 1
    return 0


def score_icf(item):
    text = str(item).strip()
    if "经营" in text or "筹资" in text:
        return 0
    if text == "投资活动产生的现金流量净额":
        return 2
    if text.startswith("投资活动产生的现金流量净"):
        return 1
    en = _norm_en(text)
    if "operating" in en or "financing" in en:
        return 0
    if en in (
        "net cash used in investing activities",
        "net cash provided by investing activities",
        "net cash provided by used in investing activities",
        "net cash from investing activities",
        "investing cash flow",
        "cash flows from investing activities",
    ):
        return 2
    if "investing activities" in en and ("net cash" in en or "cash used" in en or "cash provided" in en):
        return 1
    return 0


def score_fcf(item):
    text = str(item).strip()
    if "经营" in text or "投资" in text:
        return 0
    if text == "筹资活动产生的现金流量净额":
        return 2
    if text.startswith("筹资活动产生的现金流量净"):
        return 1
    en = _norm_en(text)
    if "operating" in en or "investing" in en:
        return 0
    if en in (
        "net cash used in financing activities",
        "net cash provided by financing activities",
        "net cash provided by used in financing activities",
        "net cash from financing activities",
        "financing cash flow",
        "cash flows from financing activities",
    ):
        return 2
    if "financing activities" in en and ("net cash" in en or "cash used" in en or "cash provided" in en):
        return 1
    return 0


def sum_if_any(*columns):
    """Sum addends; NaN when every addend is missing. Missing addends count as 0 once one is present."""
    index = None
    for col in columns:
        if col is not None and hasattr(col, "index"):
            index = col.index
            break
    any_present = None
    acc = None
    for col in columns:
        values = pd.to_numeric(col, errors="coerce")
        if index is None:
            index = getattr(values, "index", None)
        present = values.notna()
        any_present = present if any_present is None else any_present | present
        filled = values.fillna(0)
        acc = filled if acc is None else acc + filled
    if acc is None:
        return pd.Series(np.nan, index=index)
    return acc.where(any_present)


def pick_amount(long_df, score_fn, value_col="current"):
    """One numeric amount per company-year; higher score, then earlier row."""
    empty = pd.DataFrame(columns=ID_COLS + ["item", "value"])
    if long_df is None or long_df.empty:
        return empty
    work = long_df.copy()
    work["score"] = work["item"].map(score_fn)
    work = work[work["score"] > 0].copy()
    if work.empty:
        return empty
    work["value"] = work[value_col].map(to_numeric_safe)
    work = work.dropna(subset=["value"])
    if work.empty:
        return empty
    work = work.sort_values(
        ["stock_code", "year", "score", "row_order"],
        ascending=[True, True, False, True],
    )
    picked = work.drop_duplicates(subset=["stock_code", "year"], keep="first")
    return picked[ID_COLS + ["item", "value"]].reset_index(drop=True)


def _merge_pick(base, picked, value_name, item_name=None):
    keys = ["stock_code", "year"]
    if picked is None or picked.empty:
        if base is None or base.empty:
            cols = ID_COLS + [value_name]
            if item_name:
                cols.append(item_name)
            return pd.DataFrame(columns=cols)
        base = base.copy()
        base[value_name] = np.nan
        if item_name:
            base[item_name] = np.nan
        return base
    keep = keys + ["company_name", "value"]
    if item_name:
        keep = keys + ["company_name", "item", "value"]
    right = picked[keep].rename(columns={"value": value_name})
    if item_name:
        right = right.rename(columns={"item": item_name})
    if base is None or base.empty:
        return right
    merged = base.merge(right.drop(columns=["company_name"]), on=keys, how="outer")
    if "company_name" not in merged.columns:
        merged = merged.merge(right[keys + ["company_name"]], on=keys, how="left")
    else:
        extra = right[keys + ["company_name"]].rename(columns={"company_name": "_name"})
        merged = merged.merge(extra, on=keys, how="left")
        merged["company_name"] = merged["company_name"].fillna(merged["_name"])
        merged = merged.drop(columns=["_name"])
    return merged


def _numeric(value, index=None):
    if value is None:
        if index is None:
            return np.nan
        return pd.Series(np.nan, index=index)
    return pd.to_numeric(value, errors="coerce")


def safe_div(numerator, denominator):
    index = getattr(numerator, "index", None)
    if index is None:
        index = getattr(denominator, "index", None)
    num = _numeric(numerator, index)
    den = _numeric(denominator, index)
    out = num / den
    out = out.mask(den == 0)
    return out


def yoy(current, prior):
    """(current - prior) / |prior|; undefined when prior is 0 or missing."""
    cur = pd.to_numeric(current, errors="coerce")
    if prior is None:
        return pd.Series(np.nan, index=getattr(cur, "index", None))
    old = pd.to_numeric(prior, errors="coerce")
    out = (cur - old) / old.abs()
    out = out.mask(old == 0)
    return out


def winsorize_series(series, limits=WINSOR_LIMITS):
    values = pd.to_numeric(series, errors="coerce")
    if values.notna().sum() < 10:
        return values
    lower = values.quantile(limits[0])
    upper = values.quantile(limits[1])
    return values.clip(lower=lower, upper=upper)


def average_level(end_col, begin_col):
    end = pd.to_numeric(end_col, errors="coerce")
    if begin_col is None:
        return end
    begin = pd.to_numeric(begin_col, errors="coerce")
    both = end.notna() & begin.notna()
    avg = (end + begin) / 2.0
    return avg.where(both, end)


def _merge_counts(wide, counts, name):
    keys = ["stock_code", "year"]
    if counts is None or counts.empty:
        wide[name] = 0
        return wide
    right = counts.rename(columns={"n_rows": name})
    merged = wide.merge(right, on=keys, how="left")
    merged[name] = merged[name].fillna(0).astype(int)
    return merged


def days_anomalous(series, cap=DAYS_ANOMALY):
    values = pd.to_numeric(series, errors="coerce")
    return values.notna() & ((values > cap) | (values < 0))


def add_ratios_and_flags(wide):
    """Ratios plus statement-quality flags. Mutates a copy."""
    frame = wide.copy()

    cost_from_cogs = frame["cogs"].notna() if "cogs" in frame.columns else pd.Series(False, index=frame.index)
    if "cogs" not in frame.columns:
        frame["cogs"] = np.nan
    frame["cost_source"] = pd.Series(pd.NA, index=frame.index, dtype="object")
    frame.loc[cost_from_cogs, "cost_source"] = "营业成本"
    total_cost = frame["total_operating_cost"] if "total_operating_cost" in frame.columns else pd.Series(np.nan, index=frame.index)
    frame.loc[~cost_from_cogs & total_cost.notna(), "cost_source"] = "营业总成本"
    frame["gm_valid"] = frame["cost_source"] == "营业成本"

    frame["equity_source"] = pd.Series(pd.NA, index=frame.index, dtype="object")
    if "equity_item" in frame.columns:
        parent_eq = frame["equity_item"].fillna("").str.contains("归属于", na=False)
        frame.loc[parent_eq, "equity_source"] = "parent"
        frame.loc[frame["equity"].notna() & ~parent_eq, "equity_source"] = "total"

    frame["avg_assets"] = average_level(frame["total_assets"], frame.get("total_assets_begin"))
    frame["avg_equity"] = average_level(frame["equity"], frame.get("equity_begin"))

    equity_end = pd.to_numeric(frame["equity"], errors="coerce")
    avg_equity = pd.to_numeric(frame["avg_equity"], errors="coerce")
    frame["equity_negative"] = (equity_end < 0) | (avg_equity <= 0)

    assets = pd.to_numeric(frame.get("total_assets"), errors="coerce")
    liabilities = pd.to_numeric(frame.get("total_liabilities"), errors="coerce")
    frame["bs_gap"] = assets - (liabilities + equity_end)
    with np.errstate(divide="ignore", invalid="ignore"):
        rel = frame["bs_gap"].abs() / assets.abs()
    rel = rel.mask(assets.fillna(0) == 0)
    frame["bs_rel_gap"] = rel
    can_check = assets.notna() & liabilities.notna() & equity_end.notna()
    frame["bs_articulation_ok"] = pd.Series(pd.NA, index=frame.index, dtype="object")
    frame.loc[can_check, "bs_articulation_ok"] = (rel.loc[can_check] <= BS_REL_TOL).to_numpy()

    inventory = pd.to_numeric(frame.get("inventory"), errors="coerce")
    status = pd.Series("missing", index=frame.index, dtype="object")
    status = status.mask(inventory == 0, "zero")
    status = status.mask(inventory.notna() & (inventory != 0), "positive")
    frame["inventory_status"] = status

    frame["np_truncated"] = frame["net_profit"].isna()
    cf_rows = pd.to_numeric(frame.get("cashflow_n_rows"), errors="coerce").fillna(0)
    frame["ocf_missing_kind"] = pd.Series(pd.NA, index=frame.index, dtype="object")
    frame.loc[frame["ocf"].notna(), "ocf_missing_kind"] = "present"
    frame.loc[frame["ocf"].isna() & (cf_rows > 0), "ocf_missing_kind"] = "truncated"
    frame.loc[frame["ocf"].isna() & (cf_rows <= 0), "ocf_missing_kind"] = "no_statement"

    frame["gross_margin"] = safe_div(frame["revenue"] - frame["cogs"], frame["revenue"])
    frame.loc[~frame["gm_valid"], "gross_margin"] = np.nan
    frame["net_margin"] = safe_div(frame["net_profit"], frame["revenue"])
    frame["roe"] = safe_div(frame["net_profit"], frame["avg_equity"])
    frame["asset_turnover"] = safe_div(frame["revenue"], frame["avg_assets"])
    frame["equity_multiplier"] = safe_div(frame["avg_assets"], frame["avg_equity"])
    frame.loc[frame["equity_negative"], ["roe", "equity_multiplier"]] = np.nan
    frame["roe_valid"] = frame["net_profit"].notna() & avg_equity.notna() & ~frame["equity_negative"]
    frame["dupont_product"] = frame["net_margin"] * frame["asset_turnover"] * frame["equity_multiplier"]
    frame["current_ratio"] = safe_div(frame.get("current_assets"), frame.get("current_liabilities"))
    frame["debt_ratio"] = safe_div(frame.get("total_liabilities"), frame.get("total_assets"))
    frame["ar_to_revenue"] = safe_div(frame.get("accounts_receivable"), frame["revenue"])
    frame["inventory_to_revenue"] = safe_div(frame.get("inventory"), frame["revenue"])
    frame["ocf_to_revenue"] = safe_div(frame.get("ocf"), frame["revenue"])
    np_amt = pd.to_numeric(frame["net_profit"], errors="coerce")
    ocf_amt = pd.to_numeric(frame["ocf"], errors="coerce")
    frame["ocf_minus_np"] = ocf_amt - np_amt
    frame["accruals_to_revenue"] = safe_div(np_amt - ocf_amt, frame["revenue"])
    frame["dso"] = safe_div(frame["accounts_receivable"], frame["revenue"]) * DAYS_PER_YEAR
    cogs = pd.to_numeric(frame["cogs"], errors="coerce")
    frame["dio"] = safe_div(inventory, cogs) * DAYS_PER_YEAR
    frame.loc[~frame["gm_valid"], "dio"] = np.nan
    payable = pd.to_numeric(frame.get("accounts_payable"), errors="coerce")
    frame["dpo"] = safe_div(payable, cogs) * DAYS_PER_YEAR
    frame.loc[~frame["gm_valid"], "dpo"] = np.nan
    frame["operating_cycle"] = pd.to_numeric(frame["dso"], errors="coerce") + pd.to_numeric(frame["dio"], errors="coerce")
    frame["ccc"] = frame["operating_cycle"] - pd.to_numeric(frame["dpo"], errors="coerce")
    frame["dso_anomalous"] = days_anomalous(frame["dso"])
    frame["dio_anomalous"] = days_anomalous(frame["dio"])
    frame["dpo_anomalous"] = days_anomalous(frame["dpo"])
    frame["revenue_yoy"] = yoy(frame["revenue"], frame.get("revenue_prior"))
    frame["net_profit_yoy"] = yoy(frame["net_profit"], frame.get("net_profit_prior"))
    frame["ocf_yoy"] = yoy(frame["ocf"], frame.get("ocf_prior"))

    avg_assets = pd.to_numeric(frame["avg_assets"], errors="coerce")
    frame["roa"] = safe_div(frame["net_profit"], frame["avg_assets"])
    frame.loc[avg_assets.isna() | (avg_assets <= 0), "roa"] = np.nan

    op = _numeric(frame.get("operating_profit"), frame.index)
    noi = _numeric(frame.get("non_operating_income"), frame.index)
    frame["operating_margin"] = safe_div(op, frame["revenue"])
    frame["core_profit_ratio"] = safe_div(op, op + noi.fillna(0))

    selling = _numeric(frame.get("selling_expense"), frame.index)
    admin = _numeric(frame.get("admin_expense"), frame.index)
    rd = _numeric(frame.get("rd_expense"), frame.index)
    finance = _numeric(frame.get("finance_expense"), frame.index)
    frame["sga_to_revenue"] = safe_div(sum_if_any(selling, admin), frame["revenue"])
    frame.loc[selling.isna() | admin.isna(), "sga_to_revenue"] = np.nan
    frame["rd_to_revenue"] = safe_div(rd, frame["revenue"])
    frame["finance_to_revenue"] = safe_div(finance, frame["revenue"])

    cash = _numeric(frame.get("cash"), frame.index)
    st_b = _numeric(frame.get("st_borrowings"), frame.index)
    cpltd = _numeric(frame.get("current_portion_ltd"), frame.index)
    frame["st_interest_bearing"] = sum_if_any(st_b, cpltd)
    contract_liab = _numeric(frame.get("contract_liabilities"), frame.index)
    advances = _numeric(frame.get("advances_from_customers"), frame.index)
    frame["customer_advances"] = sum_if_any(contract_liab, advances)

    frame["cash_to_assets"] = safe_div(cash, assets)
    frame["st_debt_to_assets"] = safe_div(frame["st_interest_bearing"], assets)
    frame["cash_ratio"] = safe_div(cash, frame.get("current_liabilities"))
    current_assets = _numeric(frame.get("current_assets"), frame.index)
    current_liab = _numeric(frame.get("current_liabilities"), frame.index)
    frame["quick_ratio"] = safe_div(current_assets - inventory, current_liab)
    frame.loc[inventory.isna(), "quick_ratio"] = np.nan

    other_rec = _numeric(frame.get("other_receivables"), frame.index)
    goodwill = _numeric(frame.get("goodwill"), frame.index)
    prepay = _numeric(frame.get("prepayments"), frame.index)
    frame["other_receivables_to_assets"] = safe_div(other_rec, assets)
    frame["goodwill_to_assets"] = safe_div(goodwill, assets)
    frame["prepayments_to_assets"] = safe_div(prepay, assets)
    frame["customer_advances_to_revenue"] = safe_div(frame["customer_advances"], frame["revenue"])
    sales_cash = _numeric(frame.get("sales_cash"), frame.index)
    frame["cash_conversion"] = safe_div(sales_cash, frame["revenue"])
    interest = _numeric(frame.get("interest_expense"), frame.index)
    frame["interest_coverage"] = safe_div(op, interest)
    frame.loc[interest.isna() | (interest <= 0), "interest_coverage"] = np.nan

    other_inc = _numeric(frame.get("other_income"), frame.index)
    frame["other_income_to_op"] = safe_div(other_inc, op)
    frame.loc[op.isna() | (op <= 0), "other_income_to_op"] = np.nan

    tax = _numeric(frame.get("income_tax"), frame.index)
    pretax = np_amt + tax
    frame["effective_tax_rate"] = safe_div(tax, pretax)
    frame.loc[pretax.isna() | (pretax <= 0), "effective_tax_rate"] = np.nan

    gw_status = pd.Series("missing", index=frame.index, dtype="object")
    gw_status = gw_status.mask(goodwill == 0, "zero")
    gw_status = gw_status.mask(goodwill.notna() & (goodwill != 0), "positive")
    frame["goodwill_status"] = gw_status

    def _flag(can, condition):
        out = pd.Series(pd.NA, index=frame.index, dtype="object")
        if can.any():
            out.loc[can] = condition.loc[can].astype(bool).to_numpy()
        return out

    cash_share = pd.to_numeric(frame["cash_to_assets"], errors="coerce")
    debt_share = pd.to_numeric(frame["st_debt_to_assets"], errors="coerce")
    frame["flag_cash_debt_high"] = _flag(
        cash_share.notna() & debt_share.notna(),
        (cash_share >= CASH_HIGH) & (debt_share >= ST_DEBT_HIGH),
    )
    oth_share = pd.to_numeric(frame["other_receivables_to_assets"], errors="coerce")
    frame["flag_other_receivables"] = _flag(oth_share.notna(), oth_share >= OTHER_REC_HIGH)
    gw_share = pd.to_numeric(frame["goodwill_to_assets"], errors="coerce")
    frame["flag_goodwill"] = _flag(gw_share.notna(), gw_share >= GOODWILL_HIGH)
    core = pd.to_numeric(frame["core_profit_ratio"], errors="coerce")
    frame["flag_core_profit_off"] = _flag(
        core.notna(), (core < CORE_RATIO_LOW) | (core > CORE_RATIO_HIGH)
    )
    sub_share = pd.to_numeric(frame["other_income_to_op"], errors="coerce")
    frame["flag_subsidy_dependent"] = _flag(
        sub_share.notna() & other_inc.notna(),
        (other_inc > 0) & (sub_share >= SUBSIDY_SHARE_HIGH),
    )
    conv = pd.to_numeric(frame["cash_conversion"], errors="coerce")
    frame["flag_cash_conversion_low"] = _flag(conv.notna(), conv < CASH_CONVERSION_LOW)
    cover = pd.to_numeric(frame["interest_coverage"], errors="coerce")
    frame["flag_interest_cover_weak"] = _flag(
        cover.notna(), (cover < INTEREST_COVER_WEAK)
    )

    flag_names = [
        "flag_cash_debt_high",
        "flag_other_receivables",
        "flag_goodwill",
        "flag_core_profit_off",
        "flag_subsidy_dependent",
        "flag_cash_conversion_low",
        "flag_interest_cover_weak",
    ]
    flag_sum = pd.Series(0, index=frame.index, dtype="int64")
    for name in flag_names:
        flag_sum = flag_sum + (frame[name] == True).astype("int64")
    frame["n_red_flags"] = flag_sum

    winsor = {}
    for col in RATIO_COLS + ["ocf_minus_np"]:
        if col in frame.columns:
            winsor[f"{col}_w"] = winsorize_series(frame[col])
    if winsor:
        frame = pd.concat([frame, pd.DataFrame(winsor, index=frame.index)], axis=1)
    return frame.copy()


def build_company_metrics(csv_dir, min_revenue=MIN_REVENUE_CNY, neeq_only=False):
    """Wide table: amounts, quality flags, valid ratios, YoY, winsorized ratios."""
    income = load_statement(csv_dir, "利润表")
    balance = load_statement(csv_dir, "资产负债表")
    cashflow = load_statement(csv_dir, "现金流量表")

    revenue = pick_amount(income, score_revenue)
    revenue_prior = pick_amount(income, score_revenue, value_col="prior")
    cogs = pick_amount(income, score_cogs)
    total_cost = pick_amount(income, score_total_operating_cost)
    net_profit = pick_amount(income, score_net_profit)
    net_profit_prior = pick_amount(income, score_net_profit, value_col="prior")

    total_assets = pick_amount(balance, score_total_assets)
    total_assets_begin = pick_amount(balance, score_total_assets, value_col="prior")
    current_assets = pick_amount(balance, score_current_assets)
    current_liabilities = pick_amount(balance, score_current_liabilities)
    total_liabilities = pick_amount(balance, score_total_liabilities)
    equity = pick_amount(balance, score_equity)
    equity_begin = pick_amount(balance, score_equity, value_col="prior")
    ar = pick_amount(balance, score_accounts_receivable)
    inventory = pick_amount(balance, score_inventory)
    payable = pick_amount(balance, score_accounts_payable)

    ocf = pick_amount(cashflow, score_ocf)
    ocf_prior = pick_amount(cashflow, score_ocf, value_col="prior")
    cash = pick_amount(balance, score_cash)
    st_borrowings = pick_amount(balance, score_st_borrowings)
    current_portion = pick_amount(balance, score_current_portion_ltd)
    other_rec = pick_amount(balance, score_other_receivables)
    prepayments = pick_amount(balance, score_prepayments)
    goodwill = pick_amount(balance, score_goodwill)
    contract_liab = pick_amount(balance, score_contract_liabilities)
    advances = pick_amount(balance, score_advances_from_customers)
    operating_profit = pick_amount(income, score_operating_profit)
    selling = pick_amount(income, score_selling_expense)
    admin = pick_amount(income, score_admin_expense)
    rd = pick_amount(income, score_rd_expense)
    finance = pick_amount(income, score_finance_expense)
    interest = pick_amount(income, score_interest_expense)
    other_inc = pick_amount(income, score_other_income)
    non_op_income = pick_amount(income, score_non_operating_income)
    income_tax = pick_amount(income, score_income_tax)
    sales_cash = pick_amount(cashflow, score_sales_cash)
    icf = pick_amount(cashflow, score_icf)
    fcf = pick_amount(cashflow, score_fcf)

    wide = revenue.rename(columns={"value": "revenue", "item": "revenue_item"})
    wide = _merge_pick(wide, revenue_prior, "revenue_prior")
    wide = _merge_pick(wide, cogs, "cogs", item_name="cogs_item")
    wide = _merge_pick(wide, total_cost, "total_operating_cost")
    wide = _merge_pick(wide, net_profit, "net_profit")
    wide = _merge_pick(wide, net_profit_prior, "net_profit_prior")
    wide = _merge_pick(wide, total_assets, "total_assets")
    wide = _merge_pick(wide, total_assets_begin, "total_assets_begin")
    wide = _merge_pick(wide, current_assets, "current_assets")
    wide = _merge_pick(wide, current_liabilities, "current_liabilities")
    wide = _merge_pick(wide, total_liabilities, "total_liabilities")
    wide = _merge_pick(wide, equity, "equity", item_name="equity_item")
    wide = _merge_pick(wide, equity_begin, "equity_begin")
    wide = _merge_pick(wide, ar, "accounts_receivable")
    wide = _merge_pick(wide, inventory, "inventory")
    wide = _merge_pick(wide, payable, "accounts_payable")
    wide = _merge_pick(wide, ocf, "ocf")
    wide = _merge_pick(wide, ocf_prior, "ocf_prior")
    wide = _merge_pick(wide, cash, "cash")
    wide = _merge_pick(wide, st_borrowings, "st_borrowings")
    wide = _merge_pick(wide, current_portion, "current_portion_ltd")
    wide = _merge_pick(wide, other_rec, "other_receivables")
    wide = _merge_pick(wide, prepayments, "prepayments")
    wide = _merge_pick(wide, goodwill, "goodwill")
    wide = _merge_pick(wide, contract_liab, "contract_liabilities")
    wide = _merge_pick(wide, advances, "advances_from_customers")
    wide = _merge_pick(wide, operating_profit, "operating_profit")
    wide = _merge_pick(wide, selling, "selling_expense")
    wide = _merge_pick(wide, admin, "admin_expense")
    wide = _merge_pick(wide, rd, "rd_expense")
    wide = _merge_pick(wide, finance, "finance_expense")
    wide = _merge_pick(wide, interest, "interest_expense")
    wide = _merge_pick(wide, other_inc, "other_income")
    wide = _merge_pick(wide, non_op_income, "non_operating_income")
    wide = _merge_pick(wide, income_tax, "income_tax")
    wide = _merge_pick(wide, sales_cash, "sales_cash")
    wide = _merge_pick(wide, icf, "icf")
    wide = _merge_pick(wide, fcf, "fcf")
    wide = _merge_counts(wide, statement_meta(income), "income_n_rows")
    wide = _merge_counts(wide, statement_meta(balance), "balance_n_rows")
    wide = _merge_counts(wide, statement_meta(cashflow), "cashflow_n_rows")

    if wide.empty:
        return wide

    wide = wide[wide["revenue"].notna() & (wide["revenue"] >= min_revenue)].copy()
    if wide.empty:
        return wide

    wide["market"] = wide["stock_code"].map(market_from_code)
    if neeq_only:
        wide = wide[wide["market"] == "NEEQ"].copy()
        if wide.empty:
            return wide

    wide = add_ratios_and_flags(wide)

    front = ID_COLS + [
        "market",
        "revenue_item",
        "cost_source",
        "equity_source",
    ]
    ordered = [col for col in front if col in wide.columns]
    ordered += [col for col in AMOUNT_COLS if col in wide.columns]
    ordered += ["avg_assets", "avg_equity"]
    ordered += FLAG_COLS
    ordered += RATIO_COLS + ["dupont_product", "ocf_minus_np"]
    ordered += [f"{col}_w" for col in RATIO_COLS + ["ocf_minus_np"]]
    rest = [
        col
        for col in wide.columns
        if col not in ordered and col not in ("cogs_item", "equity_item")
    ]
    ordered = [col for col in ordered if col in wide.columns]
    wide = wide[ordered + rest].sort_values(["stock_code", "year"]).reset_index(drop=True)
    return wide


def coverage_table(metrics):
    """Non-null counts for the amounts used by later analysis stages."""
    if metrics is None or metrics.empty:
        return pd.DataFrame(columns=["field", "n", "share"])
    n = len(metrics)
    fields = [
        "revenue",
        "cogs",
        "net_profit",
        "total_assets",
        "equity",
        "current_assets",
        "current_liabilities",
        "accounts_receivable",
        "inventory",
        "accounts_payable",
        "ocf",
        "gross_margin",
        "roe",
        "dso",
        "dio",
        "accruals_to_revenue",
        "revenue_yoy",
        "cash",
        "operating_profit",
        "sales_cash",
        "icf",
        "fcf",
        "interest_expense",
        "other_income",
        "income_tax",
        "other_receivables",
        "goodwill",
        "cash_conversion",
        "core_profit_ratio",
        "other_income_to_op",
        "cash_ratio",
        "interest_coverage",
    ]
    rows = []
    for field in fields:
        if field not in metrics.columns:
            continue
        k = int(metrics[field].notna().sum())
        rows.append({"field": field, "n": k, "share": k / n})
    return pd.DataFrame(rows)


def quality_summary(metrics):
    """Counts for statement-quality flags (preprocessing, not sample screening)."""
    if metrics is None or metrics.empty:
        return pd.DataFrame(columns=["flag", "n", "share"])
    n = len(metrics)
    rows = [{"flag": "firms", "n": n, "share": 1.0}]

    def add(name, mask):
        k = int(mask.fillna(False).sum())
        rows.append({"flag": name, "n": k, "share": k / n})

    add("gm_valid", metrics["gm_valid"] == True)
    add("gm_from_total_cost", metrics["cost_source"] == "营业总成本")
    add("equity_negative", metrics["equity_negative"] == True)
    add("roe_valid", metrics["roe_valid"] == True)
    checked = metrics["bs_articulation_ok"].notna()
    add("bs_checked", checked)
    add("bs_articulation_fail", checked & (metrics["bs_articulation_ok"] == False))
    add("np_truncated", metrics["np_truncated"] == True)
    add("ocf_truncated", metrics["ocf_missing_kind"] == "truncated")
    add("ocf_no_statement", metrics["ocf_missing_kind"] == "no_statement")
    add("inventory_zero", metrics["inventory_status"] == "zero")
    add("inventory_missing", metrics["inventory_status"] == "missing")
    add("dso_anomalous", metrics["dso_anomalous"] == True)
    add("dio_anomalous", metrics["dio_anomalous"] == True)
    for name in (
        "flag_cash_debt_high",
        "flag_other_receivables",
        "flag_goodwill",
        "flag_core_profit_off",
        "flag_subsidy_dependent",
        "flag_cash_conversion_low",
        "flag_interest_cover_weak",
    ):
        if name in metrics.columns:
            add(name, metrics[name] == True)
    return pd.DataFrame(rows)


def default_csv_dir():
    return CSV_DIR_DEFAULT


def main(csv_dir=None, output_dir=None, min_revenue=MIN_REVENUE_CNY, neeq_only=False):
    csv_dir = csv_dir or default_csv_dir()
    output_dir = output_dir or OUTPUT_DIR_DEFAULT
    os.makedirs(output_dir, exist_ok=True)

    print("=" * 60)
    print("Company metrics / 公司级指标库")
    print(f"CSV dir: {csv_dir}")
    print(f"min revenue: {min_revenue:,.0f} CNY  |  neeq_only: {neeq_only}")
    print("=" * 60)

    metrics = build_company_metrics(csv_dir, min_revenue=min_revenue, neeq_only=neeq_only)
    if metrics.empty:
        print("No rows after revenue filter.")
        return metrics

    out_path = os.path.join(output_dir, METRICS_NAME)
    if os.path.exists(out_path):
        os.remove(out_path)
    metrics.to_csv(out_path, index=False, encoding="utf-8-sig")

    coverage = coverage_table(metrics)
    cov_path = os.path.join(output_dir, COVERAGE_NAME)
    if os.path.exists(cov_path):
        os.remove(cov_path)
    coverage.to_csv(cov_path, index=False, encoding="utf-8-sig")

    quality = quality_summary(metrics)
    q_path = os.path.join(output_dir, QUALITY_NAME)
    if os.path.exists(q_path):
        os.remove(q_path)
    quality.to_csv(q_path, index=False, encoding="utf-8-sig")

    print(f"rows: {len(metrics)}  companies: {metrics['stock_code'].nunique()}")
    print("coverage:")
    for _, row in coverage.iterrows():
        print(f"  {row['field']}: {int(row['n'])} ({row['share'] * 100:.1f}%)")
    print("quality flags:")
    for _, row in quality.iterrows():
        print(f"  {row['flag']}: {int(row['n'])} ({row['share'] * 100:.1f}%)")
    gm = metrics.loc[metrics["gm_valid"] == True, "gross_margin"] if "gm_valid" in metrics.columns else metrics.get("gross_margin")
    if gm is not None and gm.notna().any():
        print(f"median gross_margin (gm_valid): {gm.median():.3f}")
    dso_ok = metrics.loc[metrics["dso_anomalous"] != True, "dso"] if "dso" in metrics.columns else None
    if dso_ok is not None and dso_ok.notna().any():
        print(f"median DSO (days, cap {DAYS_ANOMALY:.0f}): {dso_ok.median():.1f}")
    if "accruals_to_revenue" in metrics.columns:
        print(f"median accruals/revenue: {metrics['accruals_to_revenue'].median():.3f}")
    print(f"wrote {out_path}")
    print(f"wrote {cov_path}")
    print(f"wrote {q_path}")
    print("dictionary: company_metrics_dictionary.md")
    return metrics


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build company-level financial metrics")
    parser.add_argument("--csv-dir", default=None, help="CSV folder (default output/analysis/_csv_255)")
    parser.add_argument("--output-dir", default=None, help="Output folder")
    parser.add_argument(
        "--min-revenue",
        type=float,
        default=MIN_REVENUE_CNY,
        help="Drop firms below this revenue (CNY)",
    )
    parser.add_argument(
        "--neeq-only",
        action="store_true",
        help="Keep only pure NEEQ stock codes (43/83/87)",
    )
    args = parser.parse_args()
    main(
        csv_dir=args.csv_dir,
        output_dir=args.output_dir,
        min_revenue=args.min_revenue,
        neeq_only=args.neeq_only,
    )
