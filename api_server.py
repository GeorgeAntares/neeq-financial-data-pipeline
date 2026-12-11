"""Optional FastAPI microservice for real-time NEEQ annual-report PDF analysis.

Exposes RESTful endpoints to:
- Upload any NEEQ annual-report PDF (``POST /api/analyze-pdf``), extract its
  consolidated Balance Sheet, Income Statement, and Cash Flow Statement via
  ``PDFParser``, classify its official CSRC 19-category sector via
  ``sector_extractor``, compute accounting ratios + 7 red-flag audit rules via
  ``company_metrics``, and score Cash-Gap Risk with the fitted leak-free L2
  logistic model.
- Query the bundled 865-firm pure-NEEQ corpus (``GET /api/firms``), industry &
  CSRC benchmarks (``GET /api/benchmarks``), and score arbitrary financial
  ratios (``POST /api/score``).
- Optionally serve the built React/TypeScript workbench (``web/dist/``) when
  running inside the all-in-one Docker container.
"""

from __future__ import annotations

import json
import math
import os
import re
import tempfile
import time
import uuid
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
from typing import Any

import fitz
import pandas as pd
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from ai_intelligence import find_similar_peers_runtime
from company_metrics import build_company_metrics, detect_financial_institution, market_from_code
from industry_groups import classify_folder
from pdf_parser import PDFParser
from rag_copilot import bm25_retrieve, chunk_pdf_pages, run_grounded_copilot
from sector_extractor import extract_sector_from_pdf
from statement_adapters import (
    fetch_sec_edgar_statements,
    generate_excel_template_bytes,
    parse_spreadsheet_bytes,
)
from warehouse_builder import INDUSTRY_EN_MAP, SECTOR_EN_MAP, _clean_bool, _clean_val

ROOT_DIR = Path(__file__).resolve().parent
BUNDLE_PATH = ROOT_DIR / "web" / "public" / "data" / "neeq_workbench.json"
WEB_DIST_DIR = ROOT_DIR / "web" / "dist"

API_VERSION = "0.8.0"
MAX_UPLOAD_MB = int(os.getenv("NEEQ_MAX_UPLOAD_MB", "50"))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024

# Bounded in-memory LRU cache of recently uploaded PDF RAG indexes (max 16 sessions)
_RAG_SESSIONS: OrderedDict[str, dict[str, Any]] = OrderedDict()
_MAX_RAG_SESSIONS = 16


def _store_rag_session(rag_data: dict[str, Any]) -> str:
    sid = uuid.uuid4().hex[:12]
    _RAG_SESSIONS[sid] = rag_data
    while len(_RAG_SESSIONS) > _MAX_RAG_SESSIONS:
        _RAG_SESSIONS.popitem(last=False)
    return sid

STATEMENT_FILE_LABELS = {
    "balance_sheet": "合并资产负债表",
    "income_statement": "合并利润表",
    "cash_flow": "合并现金流量表",
}

_STOCK_CODE_RE = re.compile(r"(?:证券代码|股票代码|公司代码)[：:\s]*([0-9]{6})")
_STOCK_NAME_RE = re.compile(r"(?:证券简称|股票简称|公司简称)[：:\s]*([\u4e00-\u9fffA-Za-z0-9*ST]{2,16})")
_REPORT_YEAR_RE = re.compile(r"(20[12]\d)\s*年\s*年度报告")
_FILENAME_CODE_RE = re.compile(r"(?<!\d)(\d{6})(?!\d)")
_FILENAME_YEAR_RE = re.compile(r"(?<!\d)(20[12]\d)(?!\d)")


# ---------------------------------------------------------------------------
# Pydantic schemas
# ---------------------------------------------------------------------------


class HealthResponse(BaseModel):
    status: str
    version: str
    corpusFirms: int
    modelLoaded: bool
    maxUploadMb: int
    staticUiMounted: bool
    supportedFormats: list[str] = Field(default_factory=lambda: ["pdf", "xlsx", "csv", "sec-edgar"])


class ScoreRequest(BaseModel):
    log_revenue: float | None = Field(default=None, description="log10(Revenue in CNY)")
    gross_margin: float | None = None
    asset_turnover: float | None = None
    current_ratio: float | None = None
    debt_ratio: float | None = None
    equity_multiplier: float | None = None
    ar_to_revenue: float | None = None
    inventory_to_revenue: float | None = None
    revenue_yoy: float | None = None
    industry: str = Field(default="制造", description="Industry bucket: 制造 | 软件信息 | 其他")


class FeatureContribution(BaseModel):
    feature: str
    labelEn: str
    labelZh: str
    rawVal: float
    zScore: float
    contribution: float


class RiskPrediction(BaseModel):
    probability: float
    logOdds: float
    riskTier: str
    riskTierZh: str
    intercept: float
    prevalence: float
    contributions: list[FeatureContribution]


class StatementPreview(BaseModel):
    present: bool
    nRows: int
    columns: list[str]
    rows: list[list[Any]]


class ParseMeta(BaseModel):
    filename: str
    stockCode: str
    companyName: str
    fiscalYear: int
    market: str
    pageCount: int
    parseMs: int
    csrcLetter: str | None
    sectorCode: str
    sectorZh: str
    sectorEn: str
    industryZh: str
    industryEn: str
    sourceFormat: str = "pdf"
    currency: str = "CNY"
    standard: str = "CAS"
    unitLabel: str = "元"
    unitMultiplier: float = 1.0


class AnalyzePdfResponse(BaseModel):
    meta: ParseMeta
    firm: dict[str, Any]
    statements: dict[str, StatementPreview]
    riskPrediction: RiskPrediction | None
    industryMedian: dict[str, Any] | None
    dupontPeer: dict[str, Any] | None
    similarPeers: list[dict[str, Any]] = Field(default_factory=list)
    ragSummary: dict[str, Any] | None = None
    warnings: list[str]


class CopilotRequest(BaseModel):
    stockCode: str | None = Field(default=None, description="Stock code from the 865-firm corpus")
    firm: dict[str, Any] | None = Field(default=None, description="Custom firm metrics dict (from uploaded PDF/Excel/SEC)")
    question: str = Field(default="Generate a concise financial audit and risk memo.")
    lang: str = Field(default="en", pattern="^(en|zh)$")
    currency: str = Field(default="CNY")
    ragSessionId: str | None = Field(default=None, description="Session ID from uploaded PDF RAG index")
    provider: str = Field(default="deterministic", description="deterministic | openai_compatible | gemini | ollama")
    apiKey: str = Field(default="", description="Optional BYOK API key (never logged or persisted)")
    baseUrl: str | None = Field(default=None, description="Optional OpenAI-compatible base URL")
    model: str | None = Field(default=None, description="Optional model identifier")


class RagSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=300)
    ragSessionId: str | None = None
    topK: int = Field(default=5, ge=1, le=12)


# ---------------------------------------------------------------------------
# Data & model loading helpers
# ---------------------------------------------------------------------------


@lru_cache(maxsize=1)
def load_workbench_bundle() -> dict[str, Any]:
    if not BUNDLE_PATH.is_file():
        return {"meta": {"nFirms": 0}, "firms": [], "sectors": [], "industryMedians": [], "model": None}
    return json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))


def score_cash_gap_features(inputs: dict[str, float | None], industry_zh: str = "制造") -> RiskPrediction | None:
    """Exact replica of the fitted leak-free L2 logistic regression pipeline."""
    bundle = load_workbench_bundle()
    model = bundle.get("model")
    if not model:
        return None

    feature_inputs = dict(inputs)
    feature_inputs["ind_制造"] = 1.0 if industry_zh == "制造" else 0.0
    feature_inputs["ind_软件信息"] = 1.0 if industry_zh == "软件信息" else 0.0

    z = float(model["logitIntercept"])
    contribs: list[FeatureContribution] = []
    for spec in model["features"]:
        fname = spec["feature"]
        raw = feature_inputs.get(fname)
        if raw is None or (isinstance(raw, float) and (math.isnan(raw) or math.isinf(raw))):
            v = float(spec["imputeMedian"])
        else:
            v = float(raw)
        if spec.get("winsorLow") is not None:
            v = max(v, float(spec["winsorLow"]))
        if spec.get("winsorHigh") is not None:
            v = min(v, float(spec["winsorHigh"]))
        scale = float(spec["scalerScale"])
        z_score = (v - float(spec["scalerMean"])) / scale if scale > 0 else 0.0
        contrib = z_score * float(spec["logitCoef"])
        z += contrib
        contribs.append(
            FeatureContribution(
                feature=fname,
                labelEn=spec["labelEn"],
                labelZh=spec["labelZh"],
                rawVal=round(v, 5),
                zScore=round(z_score, 4),
                contribution=round(contrib, 4),
            )
        )

    prob = 1.0 / (1.0 + math.exp(-z))
    if prob >= 0.65:
        tier_en, tier_zh = "Elevated Cash-Gap Risk", "高现金缺口风险"
    elif prob >= 0.45:
        tier_en, tier_zh = "Moderate Watch", "中等关注区间"
    else:
        tier_en, tier_zh = "Low Cash-Gap Risk", "低现金缺口风险"

    return RiskPrediction(
        probability=round(prob, 4),
        logOdds=round(z, 4),
        riskTier=tier_en,
        riskTierZh=tier_zh,
        intercept=float(model["logitIntercept"]),
        prevalence=float(model["prevalence"]),
        contributions=contribs,
    )


def infer_pdf_identity(pdf_path: Path, filename: str) -> tuple[str, str, int, int]:
    """Extract (stock_code, company_name, fiscal_year, page_count) from filename or PDF cover pages."""
    stem = Path(filename).stem
    parts = [p.strip() for p in re.split(r"[_\-\s]+", stem) if p.strip()]

    code_match = _FILENAME_CODE_RE.search(stem)
    stock_code = code_match.group(1) if code_match else ""
    year_match = _FILENAME_YEAR_RE.search(stem)
    fiscal_year = int(year_match.group(1)) if year_match else 2025

    company_name = ""
    if len(parts) >= 2 and parts[0] == stock_code and not parts[1].isdigit():
        company_name = re.sub(r"20\d{2}.*$", "", parts[1]).strip()

    page_count = 0
    front_text = ""
    try:
        doc = fitz.open(str(pdf_path))
        try:
            page_count = doc.page_count
            for pn in range(min(8, page_count)):
                front_text += "\n" + (doc[pn].get_text() or "")
        finally:
            doc.close()
    except Exception:
        pass

    if not stock_code:
        m = _STOCK_CODE_RE.search(front_text)
        stock_code = m.group(1) if m else "000000"
    if not company_name:
        m = _STOCK_NAME_RE.search(front_text)
        company_name = m.group(1).strip() if m else (parts[0][:16] if parts else "UploadedFirm")
    if not year_match:
        m = _REPORT_YEAR_RE.search(front_text)
        if m:
            fiscal_year = int(m.group(1))

    # Clean characters unsafe for filenames
    safe_name = re.sub(r'[\\/:*?"<>|_\s]+', "", company_name) or "UploadedFirm"
    return stock_code, safe_name, fiscal_year, page_count


def _preview_df(df: pd.DataFrame | None, max_rows: int = 45) -> StatementPreview:
    if df is None or df.empty:
        return StatementPreview(present=False, nRows=0, columns=[], rows=[])
    cols = [str(c) for c in df.columns]
    rows = []
    for _, r in df.head(max_rows).iterrows():
        rows.append([None if pd.isna(v) else (v.item() if hasattr(v, "item") else str(v)) for v in r.tolist()])
    return StatementPreview(present=True, nRows=int(len(df)), columns=cols, rows=rows)


def _row_to_firm_dict(
    r: pd.Series,
    stock_code: str,
    company_name: str,
    fiscal_year: int,
    ind_zh: str,
    sec_code: str,
    sec_zh: str,
) -> dict[str, Any]:
    rev = _clean_val(r.get("revenue"), 0)
    log_rev = round(math.log10(rev), 4) if rev and rev > 0 else None
    gm_ok = _clean_bool(r.get("gm_valid"))
    roe_ok = _clean_bool(r.get("roe_valid"))
    return {
        "code": stock_code,
        "name": company_name,
        "year": fiscal_year,
        "market": str(r.get("market") or market_from_code(stock_code)),
        "ind": ind_zh,
        "indEn": INDUSTRY_EN_MAP.get(ind_zh, "Other Sectors"),
        "secCode": sec_code,
        "secZh": sec_zh,
        "secEn": SECTOR_EN_MAP.get(sec_code, sec_zh),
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
        "gm": _clean_val(r.get("gross_margin"), 4) if gm_ok else None,
        "opm": _clean_val(r.get("operating_margin"), 4),
        "nm": _clean_val(r.get("net_margin"), 4),
        "roe": _clean_val(r.get("roe"), 4) if roe_ok else None,
        "at": _clean_val(r.get("asset_turnover"), 4),
        "em": _clean_val(r.get("equity_multiplier"), 4) if roe_ok else None,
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
        "gmValid": gm_ok,
        "roeValid": roe_ok,
        "bsOk": _clean_bool(r.get("bs_articulation_ok")),
        "npTrunc": _clean_bool(r.get("np_truncated")),
        "gmPct": None,
        "roePct": None,
        "dsoPct": None,
        "revQ": None,
        "nFlags": int(r.get("n_red_flags") or 0),
        "fCashDebt": _clean_bool(r.get("flag_cash_debt_high")),
        "fOthRec": _clean_bool(r.get("flag_other_receivables")),
        "fGw": _clean_bool(r.get("flag_goodwill")),
        "fCoreOff": _clean_bool(r.get("flag_core_profit_off")),
        "fSubsidy": _clean_bool(r.get("flag_subsidy_dependent")),
        "fCashConv": _clean_bool(r.get("flag_cash_conversion_low")),
        "fIntCov": _clean_bool(r.get("flag_interest_cover_weak")),
    }


def evaluate_parsed_statements(
    parsed: dict[str, pd.DataFrame | None],
    *,
    filename: str,
    stock_code: str,
    company_name: str,
    fiscal_year: int,
    page_count: int,
    t0: float,
    csrc_letter: str | None,
    sec_code: str,
    sec_zh: str,
    ind_zh: str,
    source_format: str = "pdf",
    currency: str = "CNY",
    standard: str = "CAS",
    unit_label: str = "元",
    unit_multiplier: float = 1.0,
    rag_summary: dict[str, Any] | None = None,
    warnings: list[str] | None = None,
) -> AnalyzePdfResponse:
    """Run company_metrics, financial-institution check, and risk scoring on 3 statements."""
    warnings = list(warnings or [])
    statements: dict[str, StatementPreview] = {}
    for key in ("balance_sheet", "income_statement", "cash_flow"):
        df = parsed.get(key)
        statements[key] = _preview_df(df)
        if df is None or df.empty:
            warnings.append(f"Statement '{key}' was not present in this filing.")

    if detect_financial_institution(parsed.get("income_statement")):
        warnings.append(
            "Detected bank / insurer income-statement structure (Net Interest Income / Premiums without COGS). "
            "Industrial metrics like Gross Margin, DSO, and DIO are intentionally omitted."
        )

    safe_name = re.sub(r'[\\/:*?"<>|_\s]+', "", company_name) or "UploadedFirm"
    safe_code = re.sub(r'[\\/:*?"<>|_\s]+', "", stock_code) or "000000"

    with tempfile.TemporaryDirectory() as tmp_csv_dir:
        exported_any = False
        for key, label in STATEMENT_FILE_LABELS.items():
            df = parsed.get(key)
            if df is not None and not df.empty:
                out_csv = Path(tmp_csv_dir) / f"{safe_code}_{safe_name}_{fiscal_year}_{label}.csv"
                df.to_csv(out_csv, index=False, encoding="utf-8-sig")
                exported_any = True

        if not exported_any:
            raise HTTPException(
                status_code=422,
                detail="No financial statement tables (Balance Sheet / Income Statement / Cash Flow) could be extracted.",
            )

        metrics_df = build_company_metrics(tmp_csv_dir, min_revenue=0.0, neeq_only=False)
        if metrics_df.empty:
            raise HTTPException(
                status_code=422,
                detail="Statements were extracted, but no valid revenue row could be parsed from the Income Statement.",
            )

    row = metrics_df.iloc[0]
    firm_dict = _row_to_firm_dict(row, safe_code, company_name, fiscal_year, ind_zh, sec_code, sec_zh)

    if unit_multiplier != 1.0:
        warnings.append(f"Detected reporting unit '{unit_label}'; amounts automatically scaled ×{int(unit_multiplier):,} to base {currency}.")

    if standard in ("US_GAAP", "IFRS"):
        warnings.append(
            f"Accounting standard: {standard.replace('_', ' ')} ({currency}). CAS-specific flags without direct disclosure (e.g. Sales Cash / Other Income) remain N/A."
        )
    elif firm_dict["market"] != "NEEQ":
        warnings.append(
            f"Detected venue '{firm_dict['market']}' ({safe_code}); all CAS ratios and red flags computed using the unified industrial framework."
        )

    risk = score_cash_gap_features(
        {
            "log_revenue": firm_dict["logRev"],
            "gross_margin": firm_dict["gm"],
            "asset_turnover": firm_dict["at"],
            "current_ratio": firm_dict["cr"],
            "debt_ratio": firm_dict["dr"],
            "equity_multiplier": firm_dict["em"],
            "ar_to_revenue": firm_dict["arRev"],
            "inventory_to_revenue": firm_dict["invRev"],
            "revenue_yoy": firm_dict["revYoy"],
        },
        industry_zh=ind_zh,
    )

    bundle = load_workbench_bundle()
    ind_med = next((m for m in bundle.get("industryMedians", []) if m.get("industry") == ind_zh), None)
    dup_peer = next((d for d in bundle.get("dupont", {}).get("industry", []) if d.get("industry") == ind_zh), None)
    sim_peers = find_similar_peers_runtime(firm_dict, bundle.get("firms", []), top_k=5)

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return AnalyzePdfResponse(
        meta=ParseMeta(
            filename=filename,
            stockCode=safe_code,
            companyName=company_name,
            fiscalYear=fiscal_year,
            market=firm_dict["market"],
            pageCount=page_count,
            parseMs=elapsed_ms,
            csrcLetter=csrc_letter,
            sectorCode=sec_code,
            sectorZh=sec_zh,
            sectorEn=SECTOR_EN_MAP.get(sec_code, sec_zh),
            industryZh=ind_zh,
            industryEn=INDUSTRY_EN_MAP.get(ind_zh, "Other Sectors"),
            sourceFormat=source_format,
            currency=currency,
            standard=standard,
            unitLabel=unit_label,
            unitMultiplier=float(unit_multiplier),
        ),
        firm=firm_dict,
        statements=statements,
        riskPrediction=risk,
        industryMedian=ind_med,
        dupontPeer=dup_peer,
        similarPeers=sim_peers,
        ragSummary=rag_summary,
        warnings=warnings,
    )


def analyze_pdf_sync(pdf_path: Path, filename: str) -> AnalyzePdfResponse:
    """Synchronous PDF parse (CAS / IFRS / US GAAP) -> unit scale -> metrics -> risk scoring."""
    t0 = time.perf_counter()
    warnings: list[str] = []

    stock_code, company_name, fiscal_year, page_count = infer_pdf_identity(pdf_path, filename)
    csrc_letter, csrc_folder = extract_sector_from_pdf(str(pdf_path))
    if csrc_folder:
        cls_info = classify_folder(csrc_folder)
        sec_code = cls_info["sector"]
        sec_zh = cls_info["sector_label"]
        ind_zh = cls_info["group"]
    else:
        sec_code, sec_zh, ind_zh = "unfiled", "未归档", "其他"
        warnings.append("Official CSRC sector not found on cover pages; defaulted to Other Sectors.")

    parser = PDFParser()
    parsed = parser.parse_pdf(str(pdf_path), normalize_units=True)

    rag_summary = None
    try:
        rag_idx = chunk_pdf_pages(pdf_path, max_pages=160, chunk_chars=620)
        if rag_idx["nChunks"] > 0:
            sid = _store_rag_session(rag_idx)
            rag_summary = {
                "ragSessionId": sid,
                "nPagesIndexed": rag_idx["nPagesIndexed"],
                "nChunks": rag_idx["nChunks"],
                "auditOpinion": rag_idx["auditOpinion"],
                "riskSignals": rag_idx["riskSignals"],
            }
    except Exception:
        pass

    # Pick detected unit/currency metadata from income_statement (or first extracted statement)
    ref_df = parsed.get("income_statement")
    if ref_df is None:
        ref_df = next((d for d in parsed.values() if d is not None), None)
    mult = float(ref_df.attrs.get("unit_multiplier", 1.0)) if ref_df is not None else 1.0
    u_label = str(ref_df.attrs.get("unit_label", "元")) if ref_df is not None else "元"
    curr = str(ref_df.attrs.get("currency", "CNY")) if ref_df is not None else "CNY"
    standard = "US_GAAP" if curr == "USD" else ("IFRS" if curr in ("HKD", "EUR") else "CAS")

    return evaluate_parsed_statements(
        parsed,
        filename=filename,
        stock_code=stock_code,
        company_name=company_name,
        fiscal_year=fiscal_year,
        page_count=page_count,
        t0=t0,
        csrc_letter=csrc_letter,
        sec_code=sec_code,
        sec_zh=sec_zh,
        ind_zh=ind_zh,
        source_format="pdf",
        currency=curr,
        standard=standard,
        unit_label=u_label,
        unit_multiplier=mult,
        rag_summary=rag_summary,
        warnings=warnings,
    )


def analyze_spreadsheet_sync(raw_bytes: bytes, filename: str) -> AnalyzePdfResponse:
    """Synchronous Excel (.xlsx) or CSV 3-statement parse -> metrics -> risk scoring."""
    t0 = time.perf_counter()
    try:
        res = parse_spreadsheet_bytes(raw_bytes, filename)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to parse spreadsheet: {exc}") from exc

    stem = Path(filename).stem
    code_m = _FILENAME_CODE_RE.search(stem)
    year_m = _FILENAME_YEAR_RE.search(stem)
    stock_code = code_m.group(1) if code_m else re.sub(r"[^A-Za-z0-9]+", "", stem)[:10].upper() or "UPLOAD"
    fiscal_year = int(year_m.group(1)) if year_m else 2025
    company_name = stem[:28]

    return evaluate_parsed_statements(
        res["statements"],
        filename=filename,
        stock_code=stock_code,
        company_name=company_name,
        fiscal_year=fiscal_year,
        page_count=sum(1 for df in res["statements"].values() if df is not None),
        t0=t0,
        csrc_letter=None,
        sec_code="unfiled",
        sec_zh="自定义上传",
        ind_zh="其他",
        source_format=Path(filename).suffix.lstrip(".").lower(),
        currency=res["currency"],
        standard=res["standard"],
        unit_label=res["unit_label"],
        unit_multiplier=res["unit_multiplier"],
    )


def analyze_sec_ticker_sync(ticker: str) -> AnalyzePdfResponse:
    """Fetch official SEC EDGAR 10-K XBRL facts for a US ticker and run the full analytics engine."""
    t0 = time.perf_counter()
    try:
        sec = fetch_sec_edgar_statements(ticker)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"SEC EDGAR fetch failed: {exc}") from exc

    return evaluate_parsed_statements(
        sec["statements"],
        filename=f"SEC EDGAR 10-K XBRL · CIK {sec['cik']}",
        stock_code=sec["ticker"],
        company_name=sec["entity_name"],
        fiscal_year=sec["fiscal_year"],
        page_count=3,
        t0=t0,
        csrc_letter=None,
        sec_code="unfiled",
        sec_zh="美股 SEC 10-K",
        ind_zh="其他",
        source_format="sec_edgar",
        currency="USD",
        standard="US_GAAP",
        unit_label="USD",
        unit_multiplier=1.0,
    )


# ---------------------------------------------------------------------------
# FastAPI application
# ---------------------------------------------------------------------------


app = FastAPI(
    title="NEEQ Financial Pipeline & Real-Time PDF Analyzer API",
    version=API_VERSION,
    description=(
        "Production REST microservice for parsing China NEEQ annual-report PDFs into "
        "consolidated statements, CSRC 19-category sectors, 7-rule financial audit scorecards, "
        "and leak-free Cash-Gap risk scores."
    ),
)

_default_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "https://georgeantares.github.io",
]
_extra_origins = [o.strip() for o in os.getenv("NEEQ_CORS_ORIGINS", "").split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_default_origins + _extra_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/api/health", response_model=HealthResponse, tags=["System"])
def health() -> HealthResponse:
    bundle = load_workbench_bundle()
    return HealthResponse(
        status="ok",
        version=API_VERSION,
        corpusFirms=len(bundle.get("firms", [])),
        modelLoaded=bundle.get("model") is not None,
        maxUploadMb=MAX_UPLOAD_MB,
        staticUiMounted=WEB_DIST_DIR.is_dir(),
    )


@app.get("/api/firms", tags=["Corpus"])
def list_firms(
    q: str = Query(default="", description="Search by stock code or company name"),
    industry: str | None = Query(default=None, description="制造 | 软件信息 | 其他"),
    sector: str | None = Query(default=None, description="CSRC 2-digit sector code e.g. 01, 02"),
    subsidy_only: bool = Query(default=False, description="Only firms triggering subsidy dependence (>=30%)"),
    min_flags: int = Query(default=0, ge=0, le=7),
    limit: int = Query(default=50, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    firms = load_workbench_bundle().get("firms", [])
    needle = q.strip().lower()
    out = []
    for f in firms:
        if needle and needle not in f["code"].lower() and needle not in f["name"].lower():
            continue
        if industry and f["ind"] != industry:
            continue
        if sector and f["secCode"] != sector:
            continue
        if subsidy_only and not f["fSubsidy"]:
            continue
        if f["nFlags"] < min_flags:
            continue
        out.append(f)
    return {"total": len(out), "limit": limit, "offset": offset, "items": out[offset : offset + limit]}


@app.get("/api/firms/{stock_code}", tags=["Corpus"])
def get_firm(stock_code: str) -> dict[str, Any]:
    bundle = load_workbench_bundle()
    firm = next((f for f in bundle.get("firms", []) if f["code"] == stock_code.strip()), None)
    if not firm:
        raise HTTPException(status_code=404, detail=f"Stock code '{stock_code}' not found in FY2025 pure-NEEQ corpus.")
    ind_med = next((m for m in bundle.get("industryMedians", []) if m.get("industry") == firm["ind"]), None)
    return {"firm": firm, "industryMedian": ind_med}


@app.get("/api/benchmarks", tags=["Analytics"])
def get_benchmarks() -> dict[str, Any]:
    bundle = load_workbench_bundle()
    return {
        "meta": bundle.get("meta"),
        "sectors": bundle.get("sectors", []),
        "industryMedians": bundle.get("industryMedians", []),
        "hypothesisTests": bundle.get("hypothesisTests", []),
        "dataQualityChecks": bundle.get("dataQualityChecks", []),
    }


@app.post("/api/score", response_model=RiskPrediction, tags=["Risk Model"])
def score_firm_ratios(payload: ScoreRequest) -> RiskPrediction:
    res = score_cash_gap_features(
        {
            "log_revenue": payload.log_revenue,
            "gross_margin": payload.gross_margin,
            "asset_turnover": payload.asset_turnover,
            "current_ratio": payload.current_ratio,
            "debt_ratio": payload.debt_ratio,
            "equity_multiplier": payload.equity_multiplier,
            "ar_to_revenue": payload.ar_to_revenue,
            "inventory_to_revenue": payload.inventory_to_revenue,
            "revenue_yoy": payload.revenue_yoy,
        },
        industry_zh=payload.industry,
    )
    if res is None:
        raise HTTPException(status_code=503, detail="Risk model artifact not loaded.")
    return res


@app.post("/api/analyze-pdf", response_model=AnalyzePdfResponse, tags=["Universal Analyzer"])
async def analyze_pdf(file: UploadFile = File(..., description="Any China NEEQ / A-Share / BSE or English annual-report PDF")) -> AnalyzePdfResponse:
    filename = file.filename or "uploaded_report.pdf"
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are accepted on /api/analyze-pdf. Use /api/analyze-file for Excel/CSV.")

    raw_bytes = await file.read()
    if len(raw_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"File exceeds {MAX_UPLOAD_MB} MB upload limit.")
    if not raw_bytes[:5].startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Invalid PDF file: missing %PDF- magic header.")

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_pdf = Path(tmp_dir) / "upload.pdf"
        tmp_pdf.write_bytes(raw_bytes)
        return await run_in_threadpool(analyze_pdf_sync, tmp_pdf, filename)


@app.post("/api/analyze-file", response_model=AnalyzePdfResponse, tags=["Universal Analyzer"])
async def analyze_universal_file(
    file: UploadFile = File(..., description="Upload .pdf (CAS / IFRS / US GAAP), multi-sheet .xlsx, or .csv statements"),
) -> AnalyzePdfResponse:
    filename = file.filename or "uploaded_report.xlsx"
    ext = Path(filename).suffix.lower()
    if ext not in (".pdf", ".xlsx", ".xlsm", ".csv"):
        raise HTTPException(status_code=400, detail="Unsupported format. Allowed: .pdf, .xlsx, .csv.")

    raw_bytes = await file.read()
    if len(raw_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"File exceeds {MAX_UPLOAD_MB} MB upload limit.")

    if ext == ".pdf":
        if not raw_bytes[:5].startswith(b"%PDF-"):
            raise HTTPException(status_code=400, detail="Invalid PDF file: missing %PDF- magic header.")
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_pdf = Path(tmp_dir) / "upload.pdf"
            tmp_pdf.write_bytes(raw_bytes)
            return await run_in_threadpool(analyze_pdf_sync, tmp_pdf, filename)

    return await run_in_threadpool(analyze_spreadsheet_sync, raw_bytes, filename)


@app.get("/api/sec/{ticker}", response_model=AnalyzePdfResponse, tags=["Universal Analyzer"])
async def analyze_sec_edgar(ticker: str) -> AnalyzePdfResponse:
    cleaned = ticker.strip().upper()
    if not re.fullmatch(r"[A-Z]{1,5}(?:[.-][A-Z])?", cleaned):
        raise HTTPException(status_code=400, detail="Invalid US ticker format (e.g. AAPL, MSFT, NVDA, BRK-B).")
    return await run_in_threadpool(analyze_sec_ticker_sync, cleaned)


@app.get("/api/template.xlsx", tags=["Universal Analyzer"])
def download_excel_template(lang: str = Query(default="en", pattern="^(en|zh)$")) -> Response:
    content = generate_excel_template_bytes(lang=lang)
    fname = f"financial_statements_template_{lang}.xlsx"
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.post("/api/ai/rag-search", tags=["Applied AI & RAG"])
def rag_search(payload: RagSearchRequest) -> dict[str, Any]:
    bundle = load_workbench_bundle()
    chunks = None
    source_meta = None
    if payload.ragSessionId and payload.ragSessionId in _RAG_SESSIONS:
        sess = _RAG_SESSIONS[payload.ragSessionId]
        chunks = sess["chunks"]
        source_meta = {
            "source": "uploaded_pdf",
            "nPagesIndexed": sess["nPagesIndexed"],
            "auditOpinion": sess["auditOpinion"],
            "riskSignals": sess["riskSignals"],
        }
    else:
        sample = bundle.get("ai", {}).get("sampleRag")
        if sample:
            chunks = sample.get("chunks", [])
            source_meta = {
                "source": f"sample:{sample.get('stockCode')}",
                "nPagesIndexed": sample.get("nPagesIndexed"),
                "auditOpinion": sample.get("auditOpinion"),
                "riskSignals": sample.get("riskSignals"),
            }
    if not chunks:
        raise HTTPException(status_code=404, detail="No indexed annual-report text available for RAG search.")
    hits = bm25_retrieve(chunks, payload.query, top_k=payload.topK)
    return {"query": payload.query, "source": source_meta, "hits": hits}


@app.post("/api/ai/copilot", tags=["Applied AI & RAG"])
async def ai_copilot(payload: CopilotRequest) -> dict[str, Any]:
    bundle = load_workbench_bundle()
    firm_obj = payload.firm
    if firm_obj is None and payload.stockCode:
        firm_obj = next((f for f in bundle.get("firms", []) if f["code"] == payload.stockCode.strip()), None)
    if firm_obj is None:
        raise HTTPException(status_code=404, detail="Provide a valid stockCode or firm payload.")

    rag_chunks = None
    if payload.ragSessionId and payload.ragSessionId in _RAG_SESSIONS:
        rag_chunks = _RAG_SESSIONS[payload.ragSessionId]["chunks"]
    elif firm_obj.get("code") == "839944":
        sample = bundle.get("ai", {}).get("sampleRag")
        if sample:
            rag_chunks = sample.get("chunks", [])

    return await run_in_threadpool(
        run_grounded_copilot,
        firm_obj,
        payload.question,
        lang=payload.lang,
        currency=payload.currency,
        rag_chunks=rag_chunks,
        provider=payload.provider,
        api_key=payload.apiKey,
        base_url=payload.baseUrl,
        model=payload.model,
    )


# Mount static frontend bundle last (for all-in-one Docker deployment)
if WEB_DIST_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(WEB_DIST_DIR), html=True), name="workbench-ui")
