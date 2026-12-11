"""Multi-format financial statement adapters (Excel .xlsx, CSV, SEC EDGAR XBRL).

Normalizes heterogeneous financial statement sources — Chinese CAS, IFRS, and
US GAAP — into canonical three-statement DataFrames (``balance_sheet``,
``income_statement``, ``cash_flow``) with ``[项目, 本期金额, 上期金额]`` columns
scaled to base currency units so downstream ``company_metrics.py`` ratios,
DuPont decomposition, 7-rule red flags, and Cash-Gap scoring work identically
across all markets and formats.
"""

from __future__ import annotations

import io
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
import pandas as pd
import requests

from financial_analysis import to_numeric_safe
from pdf_parser import PDFParser

import os

SEC_USER_AGENT = os.getenv(
    "SEC_USER_AGENT",
    "GeorgeAntares NEEQResearch neeq-pipeline@users.noreply.github.com",
)

# Fast built-in CIK lookup for popular US issuers (falls back to live SEC company_tickers.json)
POPULAR_US_CIKS: dict[str, str] = {
    "AAPL": "0000320193",
    "MSFT": "0000789019",
    "NVDA": "0001045810",
    "GOOGL": "0001652044",
    "GOOG": "0001652044",
    "AMZN": "0001018724",
    "META": "0001326801",
    "TSLA": "0001318605",
    "BRK-B": "0001067983",
    "BRK.B": "0001067983",
    "JPM": "0000019617",
    "V": "0001403161",
    "JNJ": "0000200406",
    "WMT": "0000104169",
    "PG": "0000080424",
    "MA": "0001141391",
    "HD": "0000354950",
    "DIS": "0001744489",
    "NFLX": "0001065280",
    "INTC": "0000050863",
    "AMD": "0000002488",
    "ORCL": "0001341439",
    "CRM": "0001108524",
    "ADBE": "0000796343",
    "CSCO": "0000858877",
    "KO": "0000021344",
    "PEP": "0000077476",
    "COST": "0000909832",
    "NKE": "0000320187",
    "SBUX": "0000829224",
    "BA": "0000012927",
    "CAT": "0000018230",
    "GE": "0000040545",
    "BABA": "0001577552",
    "PDD": "0001737806",
}

_SHEET_NAME_RULES = {
    "balance_sheet": ("资产负债", "balance", "bs", "financial position"),
    "income_statement": ("利润", "损益", "income", "operations", "p&l", "pnl", "profit", "is"),
    "cash_flow": ("现金流", "cash flow", "cashflow", "cash_flow", "cf"),
}

_CONTENT_SIGNALS = {
    "balance_sheet": (
        "货币资金", "资产总计", "流动资产合计", "负债合计", "所有者权益",
        "total assets", "current assets", "total liabilities", "stockholders' equity",
        "shareholders' equity", "cash and cash equivalents", "accounts receivable",
    ),
    "income_statement": (
        "营业总收入", "营业收入", "营业成本", "营业利润", "净利润", "所得税费用",
        "total revenue", "net sales", "cost of revenue", "cost of sales",
        "operating income", "net income", "gross profit",
    ),
    "cash_flow": (
        "经营活动产生的现金流量净额", "投资活动产生的现金流量净额", "筹资活动产生的现金流量净额",
        "销售商品、提供劳务收到的现金", "operating activities", "investing activities",
        "financing activities", "operating cash flow",
    ),
}

# Canonical US GAAP XBRL tags in priority order per line item
SEC_INCOME_TAGS: list[tuple[str, list[str]]] = [
    ("Total Revenue", [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
        "SalesRevenueGoodsNet",
    ]),
    ("Cost of Revenue", [
        "CostOfGoodsAndServicesSold",
        "CostOfRevenue",
        "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization",
        "CostOfGoodsSold",
    ]),
    ("Research and Development", [
        "ResearchAndDevelopmentExpense",
        "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost",
    ]),
    ("Selling, General and Administrative", [
        "SellingGeneralAndAdministrativeExpense",
        "GeneralAndAdministrativeExpense",
    ]),
    ("Interest Expense", [
        "InterestExpense",
        "InterestExpenseDebt",
    ]),
    ("Operating Income", [
        "OperatingIncomeLoss",
    ]),
    ("Provision for Income Taxes", [
        "IncomeTaxExpenseBenefit",
    ]),
    ("Net Income", [
        "NetIncomeLoss",
        "ProfitLoss",
    ]),
]

SEC_BALANCE_TAGS: list[tuple[str, list[str]]] = [
    ("Cash and Cash Equivalents", [
        "CashAndCashEquivalentsAtCarryingValue",
        "CashCashEquivalentsAndShortTermInvestments",
    ]),
    ("Accounts Receivable", [
        "AccountsReceivableNetCurrent",
        "ReceivablesNetCurrent",
    ]),
    ("Inventories", [
        "InventoryNet",
        "Inventories",
    ]),
    ("Prepaid Expenses", [
        "PrepaidExpenseAndOtherAssetsCurrent",
        "PrepaidExpenseCurrent",
    ]),
    ("Total Current Assets", [
        "AssetsCurrent",
    ]),
    ("Goodwill", [
        "Goodwill",
    ]),
    ("Total Assets", [
        "Assets",
    ]),
    ("Short-Term Debt", [
        "ShortTermBorrowings",
        "CommercialPaper",
        "DebtCurrent",
    ]),
    ("Current Portion of Long-Term Debt", [
        "LongTermDebtCurrent",
    ]),
    ("Accounts Payable", [
        "AccountsPayableCurrent",
    ]),
    ("Deferred Revenue", [
        "ContractWithCustomerLiabilityCurrent",
        "DeferredRevenueCurrent",
    ]),
    ("Total Current Liabilities", [
        "LiabilitiesCurrent",
    ]),
    ("Total Liabilities", [
        "Liabilities",
    ]),
    ("Total Stockholders' Equity", [
        "StockholdersEquity",
        "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    ]),
]

SEC_CASHFLOW_TAGS: list[tuple[str, list[str]]] = [
    ("Net Cash Provided by Operating Activities", [
        "NetCashProvidedByUsedInOperatingActivities",
    ]),
    ("Net Cash Used in Investing Activities", [
        "NetCashProvidedByUsedInInvestingActivities",
    ]),
    ("Net Cash Used in Financing Activities", [
        "NetCashProvidedByUsedInFinancingActivities",
    ]),
]


def _classify_sheet_name(name: str) -> str | None:
    low = name.strip().lower()
    for stmt_type, keys in _SHEET_NAME_RULES.items():
        for kw in keys:
            if kw in ("bs", "is", "cf"):
                if low == kw or re.search(rf"(?:^|[_\-\s]){kw}(?:$|[_\-\s])", low):
                    return stmt_type
            elif kw in low:
                return stmt_type
    return None


def _classify_frame_content(df: pd.DataFrame) -> str | None:
    if df is None or df.empty:
        return None
    sample_text = " ".join(
        str(v) for row in df.head(45).itertuples(index=False) for v in row if v is not None and not pd.isna(v)
    ).lower()
    scores = {
        stmt_type: sum(1 for kw in kws if kw in sample_text)
        for stmt_type, kws in _CONTENT_SIGNALS.items()
    }
    best_type, best_score = max(scores.items(), key=lambda kv: kv[1])
    return best_type if best_score >= 2 else None


def _detect_standard(text: str, currency: str) -> str:
    low = (text or "").lower()
    if any(k in low for k in ("us gaap", "u.s. gaap", "form 10-k", "stockholders' equity")) or currency == "USD":
        return "US_GAAP"
    if any(k in low for k in ("ifrs", "hkfrs", "international financial reporting")) or currency in ("HKD", "EUR"):
        return "IFRS"
    if re.search(r"[\u4e00-\u9fff]", text or ""):
        return "CAS"
    return "IFRS"


def _normalize_raw_sheet(raw_df: pd.DataFrame) -> tuple[pd.DataFrame | None, float, str, str]:
    """Locate item + 2 numeric columns in an arbitrary Excel/CSV sheet and apply unit scaling."""
    if raw_df is None or raw_df.empty:
        return None, 1.0, "元", "CNY"

    # Scan top 8 rows as text to detect reporting unit & currency
    top_text = " ".join(
        str(v)
        for row in raw_df.head(8).itertuples(index=False)
        for v in row
        if v is not None and not pd.isna(v)
    )
    top_text = " ".join(str(c) for c in raw_df.columns) + " " + top_text
    mult, unit_label, currency = PDFParser.detect_statement_unit(top_text)

    # Convert all rows into uniform string/object matrix including original column headers as row 0
    rows_matrix = [list(raw_df.columns)] + raw_df.values.tolist()

    # Drop completely empty rows and columns
    non_empty_rows = [
        r for r in rows_matrix if any(v is not None and not pd.isna(v) and str(v).strip() != "" for v in r)
    ]
    if len(non_empty_rows) < 2:
        return None, mult, unit_label, currency

    n_cols = max(len(r) for r in non_empty_rows)
    padded = [r + [None] * (n_cols - len(r)) for r in non_empty_rows]

    # Classify each column: count text vs numeric values
    num_counts = []
    txt_counts = []
    for c in range(n_cols):
        n_num = 0
        n_txt = 0
        for r in padded[1:]:
            val = r[c]
            if val is None or pd.isna(val) or str(val).strip() == "":
                continue
            parsed = to_numeric_safe(val)
            if pd.notna(parsed):
                n_num += 1
            else:
                n_txt += 1
        num_counts.append(n_num)
        txt_counts.append(n_txt)

    # Item column: first column with rich text (or column 0)
    item_col = 0
    for c in range(n_cols):
        if txt_counts[c] >= 3 and txt_counts[c] >= num_counts[c]:
            item_col = c
            break

    # Numeric columns to the right of item_col (or anywhere except item_col)
    cand_num = [c for c in range(n_cols) if c != item_col and num_counts[c] >= 2]
    if not cand_num:
        return None, mult, unit_label, currency

    # Prefer columns labeled 合并 if 4+ amount columns exist
    if len(cand_num) > 2:
        consol = []
        for c in cand_num:
            hdr = " ".join(str(padded[r][c] or "") for r in range(min(3, len(padded))))
            if "合并" in hdr and "母公司" not in hdr:
                consol.append(c)
        if len(consol) >= 2:
            amt_cols = consol[:2]
        else:
            amt_cols = cand_num[:2]
    else:
        amt_cols = cand_num[:2]

    cur_col = amt_cols[0]
    pri_col = amt_cols[1] if len(amt_cols) >= 2 else None

    out_rows = []
    for r in padded:
        item = str(r[item_col]).strip() if r[item_col] is not None and not pd.isna(r[item_col]) else ""
        if not item:
            continue
        low_item = item.lower()
        if item in ("项目", "项目名称", "科目") or low_item in ("item", "line item", "account", "metric", "unnamed: 0"):
            continue
        v_cur = to_numeric_safe(r[cur_col])
        v_pri = to_numeric_safe(r[pri_col]) if pri_col is not None else float("nan")
        if pd.isna(v_cur) and pd.isna(v_pri):
            continue
        out_rows.append(
            [
                item,
                None if pd.isna(v_cur) else float(v_cur),
                None if pd.isna(v_pri) else float(v_pri),
            ]
        )

    if not out_rows:
        return None, mult, unit_label, currency

    df = pd.DataFrame(out_rows, columns=["项目", "本期金额", "上期金额"])
    if mult != 1.0:
        df = PDFParser.scale_statement_dataframe(df, mult)
    df.attrs["unit_multiplier"] = mult
    df.attrs["unit_label"] = unit_label
    df.attrs["currency"] = currency
    return df, mult, unit_label, currency


def parse_spreadsheet_bytes(raw_bytes: bytes, filename: str) -> dict[str, Any]:
    """Parse an uploaded .xlsx workbook or .csv file into canonical 3-statement DataFrames."""
    ext = Path(filename).suffix.lower()
    sheets: list[tuple[str, pd.DataFrame]] = []

    if ext in (".xlsx", ".xlsm"):
        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True, read_only=True)
        try:
            for name in wb.sheetnames:
                ws = wb[name]
                rows = list(ws.iter_rows(values_only=True))
                if not rows:
                    continue
                sheets.append((name, pd.DataFrame(rows)))
        finally:
            wb.close()
    elif ext == ".csv":
        decoded = None
        for enc in ("utf-8-sig", "utf-8", "gb18030", "latin1"):
            try:
                decoded = raw_bytes.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if decoded is None:
            raise ValueError("Unable to decode CSV file encoding.")
        df_csv = pd.read_csv(io.StringIO(decoded), header=None)
        sheets.append((Path(filename).stem, df_csv))
    else:
        raise ValueError(f"Unsupported spreadsheet extension: {ext}")

    parsed: dict[str, pd.DataFrame | None] = {
        "balance_sheet": None,
        "income_statement": None,
        "cash_flow": None,
    }
    meta_mult = 1.0
    meta_unit = "元"
    meta_currency = "CNY"
    all_text_parts: list[str] = []

    for sheet_name, raw_df in sheets:
        stmt_type = _classify_sheet_name(sheet_name) or _classify_frame_content(raw_df)
        norm_df, mult, unit_label, currency = _normalize_raw_sheet(raw_df)
        if norm_df is None or norm_df.empty:
            continue
        all_text_parts.append(sheet_name + " " + " ".join(norm_df["项目"].astype(str).head(20).tolist()))
        if mult != 1.0 or currency != "CNY":
            meta_mult, meta_unit, meta_currency = mult, unit_label, currency
        elif meta_unit == "元":
            meta_unit = unit_label

        if stmt_type and parsed[stmt_type] is None:
            parsed[stmt_type] = norm_df
        elif stmt_type is None and len(sheets) == 1:
            # Single stacked sheet/CSV containing rows from all 3 statements:
            # provide the full sheet to all 3 statement buckets so company_metrics extracts every line.
            for k in parsed:
                parsed[k] = norm_df.copy()

    # Fallback: if a single sheet had combined statements (e.g. Revenue + Total Assets + OCF),
    # mirror into missing statement slots if their keywords appear inside that sheet.
    present_dfs = [df for df in parsed.values() if df is not None]
    if len(present_dfs) == 1:
        only_df = present_dfs[0]
        joined = " ".join(only_df["项目"].astype(str).tolist()).lower()
        for k, kws in _CONTENT_SIGNALS.items():
            min_hits = 1 if k == "cash_flow" else 2
            if parsed[k] is None and sum(1 for kw in kws if kw in joined) >= min_hits:
                parsed[k] = only_df.copy()

    standard = _detect_standard(" ".join(all_text_parts), meta_currency)
    return {
        "statements": parsed,
        "unit_multiplier": meta_mult,
        "unit_label": meta_unit,
        "currency": meta_currency,
        "standard": standard,
    }


def generate_excel_template_bytes(lang: str = "en") -> bytes:
    """Create a ready-to-fill 3-statement Excel (.xlsx) template (EN IFRS/GAAP or ZH CAS)."""
    wb = openpyxl.Workbook()
    header_fill = PatternFill(start_color="1F4E79", end_color="1F4E79", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=11)
    note_font = Font(color="555C66", italic=True, size=10)

    if lang == "zh":
        specs = [
            (
                "合并利润表",
                "单位：人民币元（若改用万元请在表头注明「单位：万元」，系统会自动换算）",
                ["项目", "本期金额", "上期金额"],
                [
                    ["一、营业总收入", 350000000, 310000000],
                    ["其中：营业成本", 245000000, 220000000],
                    ["销售费用", 22000000, 20000000],
                    ["管理费用", 26000000, 24000000],
                    ["研发费用", 18000000, 15000000],
                    ["财务费用", 4000000, 3500000],
                    ["其中：利息费用", 4500000, 4000000],
                    ["加：其他收益", 6000000, 4500000],
                    ["三、营业利润", 41000000, 32000000],
                    ["减：所得税费用", 6150000, 4800000],
                    ["五、净利润", 34850000, 27200000],
                ],
            ),
            (
                "合并资产负债表",
                "单位：人民币元",
                ["项目", "期末余额", "期初余额"],
                [
                    ["货币资金", 85000000, 72000000],
                    ["应收账款", 76000000, 68000000],
                    ["存货", 54000000, 48000000],
                    ["其他应收款", 4000000, 3500000],
                    ["流动资产合计", 230000000, 205000000],
                    ["商誉", 5000000, 5000000],
                    ["资产总计", 460000000, 420000000],
                    ["短期借款", 35000000, 30000000],
                    ["一年内到期的非流动负债", 8000000, 6000000],
                    ["应付账款", 49000000, 44000000],
                    ["合同负债", 12000000, 10000000],
                    ["流动负债合计", 125000000, 112000000],
                    ["负债合计", 190000000, 175000000],
                    ["归属于母公司所有者权益合计", 270000000, 245000000],
                ],
            ),
            (
                "合并现金流量表",
                "单位：人民币元",
                ["项目", "本期金额", "上期金额"],
                [
                    ["销售商品、提供劳务收到的现金", 362000000, 318000000],
                    ["经营活动产生的现金流量净额", 42000000, 33000000],
                    ["投资活动产生的现金流量净额", -28000000, -19000000],
                    ["筹资活动产生的现金流量净额", -4000000, 5000000],
                ],
            ),
        ]
    else:
        specs = [
            (
                "Income_Statement",
                "Currency: USD (in millions — automatically scaled ×1,000,000 on upload)",
                ["Line Item", "FY2025", "FY2024"],
                [
                    ["Total Revenue", 1250.0, 1100.0],
                    ["Cost of Revenue", 780.0, 700.0],
                    ["Research and Development", 110.0, 95.0],
                    ["Selling, General and Administrative", 145.0, 130.0],
                    ["Interest Expense", 18.0, 16.0],
                    ["Operating Income", 215.0, 175.0],
                    ["Provision for Income Taxes", 41.0, 33.0],
                    ["Net Income", 156.0, 126.0],
                ],
            ),
            (
                "Balance_Sheet",
                "Currency: USD (in millions)",
                ["Line Item", "FY2025", "FY2024"],
                [
                    ["Cash and Cash Equivalents", 320.0, 275.0],
                    ["Accounts Receivable", 210.0, 185.0],
                    ["Inventories", 140.0, 125.0],
                    ["Total Current Assets", 710.0, 620.0],
                    ["Goodwill", 65.0, 65.0],
                    ["Total Assets", 1680.0, 1520.0],
                    ["Short-Term Debt", 85.0, 70.0],
                    ["Current Portion of Long-Term Debt", 25.0, 20.0],
                    ["Accounts Payable", 130.0, 115.0],
                    ["Deferred Revenue", 48.0, 42.0],
                    ["Total Current Liabilities", 360.0, 320.0],
                    ["Total Liabilities", 740.0, 690.0],
                    ["Total Stockholders' Equity", 940.0, 830.0],
                ],
            ),
            (
                "Cash_Flow",
                "Currency: USD (in millions)",
                ["Line Item", "FY2025", "FY2024"],
                [
                    ["Net Cash Provided by Operating Activities", 205.0, 168.0],
                    ["Net Cash Used in Investing Activities", -95.0, -82.0],
                    ["Net Cash Used in Financing Activities", -65.0, -50.0],
                ],
            ),
        ]

    for idx, (sheet_name, subtitle, cols, rows) in enumerate(specs):
        ws = wb.active if idx == 0 else wb.create_sheet(title=sheet_name)
        ws.title = sheet_name
        ws.append([subtitle])
        ws["A1"].font = note_font
        ws.append(cols)
        for col_idx in range(1, len(cols) + 1):
            cell = ws.cell(row=2, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="right" if col_idx > 1 else "left")
        for r in rows:
            ws.append(r)
        ws.column_dimensions["A"].width = 42
        ws.column_dimensions["B"].width = 18
        ws.column_dimensions["C"].width = 18
        ws.freeze_panes = "A3"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# SEC EDGAR official XBRL adapter (US Equities: AAPL, MSFT, NVDA, TSLA, ...)
# ---------------------------------------------------------------------------


@lru_cache(maxsize=1)
def _load_sec_ticker_map() -> dict[str, str]:
    """Fetch official SEC ticker -> 10-digit CIK map, falling back to built-in popular tickers."""
    mapping = dict(POPULAR_US_CIKS)
    try:
        resp = requests.get(
            "https://www.sec.gov/files/company_tickers.json",
            headers={"User-Agent": SEC_USER_AGENT, "Accept": "application/json"},
            timeout=12,
        )
        if resp.status_code == 200:
            payload = resp.json()
            for entry in payload.values():
                tk = str(entry.get("ticker") or "").upper().strip()
                cik = str(entry.get("cik_str") or "").zfill(10)
                if tk and cik.isdigit():
                    mapping[tk] = cik
    except Exception:
        pass
    return mapping


def resolve_sec_cik(ticker: str) -> str:
    clean = ticker.strip().upper().replace(".", "-")
    if clean in POPULAR_US_CIKS:
        return POPULAR_US_CIKS[clean]
    if ticker.strip().upper() in POPULAR_US_CIKS:
        return POPULAR_US_CIKS[ticker.strip().upper()]
    mapping = _load_sec_ticker_map()
    if clean in mapping:
        return mapping[clean]
    alt = clean.replace("-", ".")
    if alt in mapping:
        return mapping[alt]
    raise KeyError(f"US ticker '{ticker}' not found in SEC EDGAR registry.")


def _extract_annual_pair_from_fact(units_list: list[dict[str, Any]], is_duration: bool) -> tuple[float | None, float | None, int | None]:
    """Pick latest two distinct fiscal-year 10-K observations from an XBRL USD fact series."""
    annual_by_end: dict[str, tuple[str, float, int]] = {}
    for obs in units_list:
        form = str(obs.get("form") or "").upper()
        if not form.startswith("10-K"):
            continue
        val = obs.get("val")
        end = str(obs.get("end") or "")
        filed = str(obs.get("filed") or "")
        if val is None or len(end) < 10:
            continue
        if is_duration:
            start = str(obs.get("start") or "")
            if len(start) < 10:
                continue
            try:
                days = (pd.Timestamp(end) - pd.Timestamp(start)).days
            except Exception:
                continue
            if days < 320 or days > 395:
                continue
        yr = int(end[:4])
        # Keep the most recently filed value for each fiscal period end date (captures restatements)
        prev = annual_by_end.get(end)
        if prev is None or filed >= prev[0]:
            annual_by_end[end] = (filed, float(val), yr)

    if not annual_by_end:
        return None, None, None

    # Deduplicate by fiscal year (taking latest period-end within that calendar year)
    by_year: dict[int, tuple[str, float]] = {}
    for end, (_, val, yr) in annual_by_end.items():
        if yr not in by_year or end > by_year[yr][0]:
            by_year[yr] = (end, val)

    years_desc = sorted(by_year.keys(), reverse=True)
    cur_yr = years_desc[0]
    cur_val = by_year[cur_yr][1]
    pri_val = by_year[years_desc[1]][1] if len(years_desc) >= 2 else None
    return cur_val, pri_val, cur_yr


def extract_statements_from_sec_facts(facts_json: dict[str, Any], ticker: str) -> dict[str, Any]:
    """Pure parser converting SEC EDGAR companyfacts JSON into canonical 3-statement DataFrames."""
    us_gaap = facts_json.get("facts", {}).get("us-gaap", {})
    entity_name = str(facts_json.get("entityName") or ticker.upper()).strip()
    cik = str(facts_json.get("cik") or "").zfill(10)

    def _build_table(tag_specs: list[tuple[str, list[str]]], is_duration: bool) -> tuple[pd.DataFrame, int | None]:
        rows = []
        best_year = None
        for label, tags in tag_specs:
            cur_val, pri_val, yr = None, None, None
            for tag in tags:
                node = us_gaap.get(tag)
                if not node:
                    continue
                usd_obs = node.get("units", {}).get("USD", [])
                if not usd_obs:
                    continue
                c, p, y = _extract_annual_pair_from_fact(usd_obs, is_duration=is_duration)
                if c is not None:
                    cur_val, pri_val, yr = c, p, y
                    break
            if cur_val is not None:
                rows.append([label, cur_val, pri_val])
                if yr and (best_year is None or yr > best_year):
                    best_year = yr
        df = pd.DataFrame(rows, columns=["项目", "本期金额", "上期金额"])
        df.attrs["unit_multiplier"] = 1.0
        df.attrs["unit_label"] = "USD"
        df.attrs["currency"] = "USD"
        return df, best_year

    is_df, yr_is = _build_table(SEC_INCOME_TAGS, is_duration=True)
    bs_df, yr_bs = _build_table(SEC_BALANCE_TAGS, is_duration=False)
    cf_df, yr_cf = _build_table(SEC_CASHFLOW_TAGS, is_duration=True)

    fiscal_year = max([y for y in (yr_is, yr_bs, yr_cf) if y is not None], default=2025)
    return {
        "ticker": ticker.upper(),
        "cik": cik,
        "entity_name": entity_name,
        "fiscal_year": fiscal_year,
        "currency": "USD",
        "standard": "US_GAAP",
        "unit_multiplier": 1.0,
        "unit_label": "USD",
        "statements": {
            "income_statement": is_df if not is_df.empty else None,
            "balance_sheet": bs_df if not bs_df.empty else None,
            "cash_flow": cf_df if not cf_df.empty else None,
        },
    }


def fetch_sec_edgar_statements(ticker: str, timeout: int = 15) -> dict[str, Any]:
    """Fetch official SEC EDGAR 10-K XBRL facts for any US ticker and convert to 3 statements."""
    cik = resolve_sec_cik(ticker)
    url = f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"
    resp = requests.get(
        url,
        headers={"User-Agent": SEC_USER_AGENT, "Accept": "application/json"},
        timeout=timeout,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"SEC EDGAR returned HTTP {resp.status_code} for {ticker.upper()} (CIK {cik}).")
    return extract_statements_from_sec_facts(resp.json(), ticker=ticker.upper())
