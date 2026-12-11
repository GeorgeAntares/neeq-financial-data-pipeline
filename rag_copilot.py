"""Annual-Report Section-Aware RAG, Audit-Opinion Miner & Grounded AI Copilot.

Combines three verifiable Applied AI capabilities:
1. Section-aware PDF text chunking + bilingual (Chinese bigram + English word)
   BM25 retrieval with exact page citations ``[p.XX · Section]``.
2. Audit-opinion classification & 5-category textual risk-signal density
   extraction from unstructured annual-report narrative pages.
3. Grounded Financial Audit Copilot supporting both:
   - Zero-key deterministic grounded memo & Q&A engine (runs anywhere, CI-safe)
   - Optional BYOK live LLM backends (OpenAI-compatible / DeepSeek / Qwen /
     Google Gemini / local Ollama) with strict citation prompts
   paired with a deterministic **Numerical Faithfulness Verifier** that checks
   every figure cited in the AI output against the audited structured fact bank.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from pathlib import Path
from typing import Any

import fitz
import requests

SECTION_PATTERNS: list[tuple[str, str, tuple[str, ...]]] = [
    ("Audit Opinion", "审计报告", ("审计报告", "审计意见", "independent auditor", "report of independent registered")),
    ("Risk Factors", "重大风险提示", ("重大风险提示", "风险因素", "risk factors", "item 1a")),
    ("MD&A", "管理层讨论与分析", ("管理层讨论与分析", "经营情况回顾", "业务概要", "management's discussion", "item 7")),
    ("Subsidies & Notes", "补助与附注", ("政府补助", "其他收益", "关联交易", "未决诉讼", "对外担保", "government grants", "contingencies")),
    ("Governance", "公司治理与股东", ("控股股东", "实际控制人", "董事、监事", "前五名客户", "corporate governance")),
]

RISK_SIGNAL_LEXICON: list[tuple[str, str, str, tuple[str, ...]]] = [
    ("litigation", "Litigation & Guarantees", "诉讼与担保", ("诉讼", "仲裁", "对外担保", "违规担保", "冻结", "litigation", "lawsuit", "legal proceedings")),
    ("concentration", "Customer/Supplier Concentration", "客户/供应商集中", ("前五大客户", "前五名客户", "客户集中", "单一客户", "重大依赖", "customer concentration", "major customer")),
    ("liquidity", "Liquidity & Going Concern", "流动性与持续经营", ("持续经营", "流动性风险", "偿债压力", "逾期", "资金紧张", "going concern", "liquidity risk", "default")),
    ("subsidy", "Subsidies & Tax Policy", "政府补助与税收优惠", ("政府补助", "税收优惠", "高新技术企业", "增值税即征即退", "government grant", "tax incentive")),
    ("rd_tech", "R&D & Tech Iteration", "研发与技术迭代", ("核心技术", "研发投入", "专利", "技术迭代", "核心技术人员", "research and development", "intellectual property")),
]

_STOP_EN = {"the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has", "not", "but", "into", "their", "our", "its", "of", "to", "in", "on", "at", "by", "as", "an", "be", "or"}


def tokenize_bilingual(text: str) -> list[str]:
    """Tokenize mixed Chinese (overlapping bigrams + key unigrams) and English words."""
    if not text:
        return []
    tokens: list[str] = []
    # English words & numeric tokens
    for tok in re.findall(r"[a-zA-Z][a-zA-Z0-9_-]{1,24}|\d{4,6}", text.lower()):
        if tok not in _STOP_EN:
            tokens.append(tok)
    # Chinese character bigrams (high-precision BM25 without external jieba dependency)
    for run in re.findall(r"[\u4e00-\u9fff]{2,}", text):
        if len(run) == 2:
            tokens.append(run)
        else:
            for i in range(len(run) - 1):
                tokens.append(run[i : i + 2])
    return tokens


def classify_section(page_text: str) -> tuple[str, str]:
    head = (page_text or "")[:1200].lower()
    for sec_en, sec_zh, markers in SECTION_PATTERNS:
        if any(m in head for m in markers):
            return sec_en, sec_zh
    return "Annual Report Body", "年报正文"


def detect_audit_opinion(pages_text: list[tuple[int, str]]) -> dict[str, Any]:
    """Classify statutory audit opinion type from annual-report text pages."""
    for pn, text in pages_text:
        compact = re.sub(r"\s+", "", text or "")
        low = (text or "").lower()
        if "审计意见" in compact or "审计报告" in compact[:300] or "independent auditor" in low:
            if "无法表示意见" in compact or "disclaimer of opinion" in low:
                return {"code": "disclaimer", "labelEn": "Disclaimer of Opinion", "labelZh": "无法表示意见", "page": pn, "isClean": False}
            if "否定意见" in compact or "adverse opinion" in low:
                return {"code": "adverse", "labelEn": "Adverse Opinion", "labelZh": "否定意见", "page": pn, "isClean": False}
            if "保留意见" in compact and "无保留意见" not in compact:
                return {"code": "qualified", "labelEn": "Qualified Opinion", "labelZh": "保留意见", "page": pn, "isClean": False}
            if ("带强调事项段" in compact or "持续经营重大不确定性" in compact) and "无保留意见" in compact:
                return {"code": "emphasis", "labelEn": "Unqualified w/ Emphasis Paragraph", "labelZh": "带强调事项段无保留意见", "page": pn, "isClean": False}
            if "标准无保留意见" in compact or "无保留意见" in compact or "unqualified opinion" in low or "present fairly" in low:
                return {"code": "clean", "labelEn": "Standard Unqualified Opinion", "labelZh": "标准无保留意见", "page": pn, "isClean": True}
    return {"code": "unknown", "labelEn": "Not Detected", "labelZh": "未检出审计意见", "page": None, "isClean": None}


def extract_risk_signals(pages_text: list[tuple[int, str]]) -> list[dict[str, Any]]:
    """Count narrative risk-signal mentions across 5 financial governance dimensions."""
    results = []
    for key, label_en, label_zh, kws in RISK_SIGNAL_LEXICON:
        hits = 0
        sample_page = None
        sample_quote = ""
        for pn, text in pages_text:
            low = (text or "").lower()
            for kw in kws:
                c = low.count(kw.lower())
                if c > 0:
                    hits += c
                    if sample_page is None:
                        sample_page = pn
                        pos = low.find(kw.lower())
                        lo = max(0, pos - 40)
                        hi = min(len(text), pos + 140)
                        sample_quote = re.sub(r"\s+", " ", text[lo:hi]).strip()
        results.append(
            {
                "key": key,
                "labelEn": label_en,
                "labelZh": label_zh,
                "mentions": hits,
                "samplePage": sample_page,
                "sampleQuote": sample_quote,
            }
        )
    return results


def chunk_pdf_pages(pdf_path: str | Path, max_pages: int = 160, chunk_chars: int = 650) -> dict[str, Any]:
    """Extract section-tagged narrative chunks, audit opinion, and risk signals from a PDF."""
    pages_text: list[tuple[int, str]] = []
    doc = fitz.open(str(pdf_path))
    try:
        total_pages = doc.page_count
        limit = min(total_pages, max_pages)
        for idx in range(limit):
            txt = doc[idx].get_text() or ""
            cleaned = re.sub(r"[ \t]+", " ", txt).strip()
            if len(cleaned) < 60:
                continue
            # Skip table of contents pages (including leading page number e.g. "3 目录")
            compact_head = re.sub(r"\s+", "", cleaned[:40])
            if re.match(r"^\d{0,3}目录", compact_head) or cleaned.count("......") >= 3:
                continue
            pages_text.append((idx + 1, cleaned))
    finally:
        doc.close()

    audit_opinion = detect_audit_opinion(pages_text)
    risk_signals = extract_risk_signals(pages_text)

    chunks: list[dict[str, Any]] = []
    for pn, txt in pages_text:
        sec_en, sec_zh = classify_section(txt)
        # Skip dense numeric table pages when building narrative RAG chunks
        digits = sum(ch.isdigit() for ch in txt)
        if len(txt) > 0 and digits / len(txt) > 0.45:
            continue
        compact = re.sub(r"\s+", " ", txt)
        start = 0
        while start < len(compact):
            piece = compact[start : start + chunk_chars].strip()
            if len(piece) >= 80:
                chunks.append(
                    {
                        "id": f"P{len(chunks) + 1}",
                        "page": pn,
                        "sectionEn": sec_en,
                        "sectionZh": sec_zh,
                        "text": piece,
                    }
                )
            start += chunk_chars - 80
            if len(chunks) >= 280:
                break
        if len(chunks) >= 280:
            break

    return {
        "nPagesIndexed": len(pages_text),
        "nChunks": len(chunks),
        "auditOpinion": audit_opinion,
        "riskSignals": risk_signals,
        "chunks": chunks,
    }


_BILINGUAL_QUERY_EXPANSIONS: tuple[tuple[str, str], ...] = (
    ("subsidy", "政府补助 其他收益 补贴 补助"),
    ("red flag", "重大风险 风险提示 政府补助 应收账款 利息"),
    ("audit", "审计意见 审计报告 无保留意见 会计师"),
    ("opinion", "审计意见 标准无保留意见 审计报告"),
    ("risk", "重大风险 风险提示 风险因素 诉讼 担保"),
    ("working capital", "应收账款 存货 现金流量 营运资金 周转"),
    ("dso", "应收账款 坏账准备 信用减值"),
    ("dio", "存货 跌价准备 周转"),
    ("cash", "经营活动 现金流量 货币资金 流动性"),
    ("customer", "主要客户 前五名客户 客户集中"),
    ("supplier", "供应商 采购"),
    ("r&d", "研发费用 研发投入 专利 技术"),
    ("litigation", "诉讼 仲裁 担保 涉诉"),
    ("memo", "主营业务 经营情况 政府补助 重大风险 审计意见"),
    ("executive", "主营业务 经营情况 政府补助 重大风险 审计意见"),
)


def _expand_bilingual_tokens(query: str) -> list[tuple[str, float]]:
    """Return weighted query tokens: exact tokens = 1.0, cross-lingual synonyms = 0.35."""
    base = tokenize_bilingual(query)
    weighted: dict[str, float] = {t: 1.0 for t in base}
    low = (query or "").lower()
    for en_kw, zh in _BILINGUAL_QUERY_EXPANSIONS:
        if en_kw in low:
            for zt in tokenize_bilingual(zh):
                if zt not in weighted:
                    weighted[zt] = 0.35
    return list(weighted.items())


def bm25_retrieve(chunks: list[dict[str, Any]], query: str, top_k: int = 5) -> list[dict[str, Any]]:
    """Pure-Python Okapi BM25 retriever over bilingual PDF narrative chunks."""
    if not chunks or not query or not query.strip():
        return []
    q_weighted = _expand_bilingual_tokens(query)
    if not q_weighted:
        return []

    doc_tokens = [tokenize_bilingual(c["text"] + " " + c.get("sectionEn", "") + " " + c.get("sectionZh", "")) for c in chunks]
    n_docs = len(doc_tokens)
    avgdl = sum(len(d) for d in doc_tokens) / max(n_docs, 1)

    df: Counter[str] = Counter()
    for d in doc_tokens:
        for tok in set(d):
            df[tok] += 1

    k1 = 1.5
    b = 0.75
    scored: list[tuple[float, int]] = []
    for idx, d in enumerate(doc_tokens):
        if not d:
            continue
        tf = Counter(d)
        dl = len(d)
        score = 0.0
        for qt, w in q_weighted:
            f = tf.get(qt, 0)
            if f == 0:
                continue
            idf = math.log(1.0 + (n_docs - df[qt] + 0.5) / (df[qt] + 0.5))
            score += w * idf * (f * (k1 + 1.0)) / (f + k1 * (1.0 - b + b * dl / max(avgdl, 1.0)))
        if score > 0:
            if chunks[idx].get("text", "").count("......") >= 2:
                score *= 0.15
            scored.append((score, idx))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    out = []
    for rank, (sc, idx) in enumerate(scored[:top_k], 1):
        c = chunks[idx]
        out.append(
            {
                "citeId": f"P{rank}",
                "page": c["page"],
                "sectionEn": c["sectionEn"],
                "sectionZh": c["sectionZh"],
                "score": round(float(sc), 3),
                "text": c["text"],
            }
        )
    return out


# ---------------------------------------------------------------------------
# Structured Citation Fact Bank + Numerical Faithfulness Verifier
# ---------------------------------------------------------------------------


def _fmt_money_pair(val: float | None, currency: str = "CNY") -> str:
    if val is None or not math.isfinite(val):
        return "N/A"
    sym = "$" if currency == "USD" else ("HK$" if currency == "HKD" else "¥")
    a = abs(val)
    sign = "-" if val < 0 else ""
    if a >= 1e9:
        return f"{sign}{sym}{a / 1e9:.2f}B"
    if a >= 1e6:
        return f"{sign}{sym}{a / 1e6:.1f}M"
    if a >= 1e3:
        return f"{sign}{sym}{a / 1e3:.0f}K"
    return f"{sign}{sym}{a:.0f}"


def build_fact_bank(firm: dict[str, Any], currency: str = "CNY") -> list[dict[str, Any]]:
    """Build explicit citation-indexed financial facts [F1]..[F10] for grounded AI generation."""
    facts: list[dict[str, Any]] = []

    def add(fid: str, label_en: str, label_zh: str, text_en: str, text_zh: str, raw_nums: list[float | None]):
        nums = [float(x) for x in raw_nums if x is not None and math.isfinite(x)]
        facts.append(
            {
                "id": fid,
                "labelEn": label_en,
                "labelZh": label_zh,
                "textEn": text_en,
                "textZh": text_zh,
                "numbers": nums,
            }
        )

    rev = firm.get("rev")
    np_v = firm.get("np")
    ocf = firm.get("ocf")
    gm = firm.get("gm")
    nm = firm.get("nm")
    roe = firm.get("roe")
    at = firm.get("at")
    em = firm.get("em")
    dso = firm.get("dso")
    dio = firm.get("dio")
    ccc = firm.get("ccc")
    sub_r = firm.get("subRatio")
    int_c = firm.get("intCov")
    cc = firm.get("cashConv")
    dr = firm.get("dr")
    cr = firm.get("cr")
    anom = firm.get("aiAnomalyScore")

    add(
        "F1",
        "Scale & Headline P&L",
        "规模与利润表",
        f"Revenue {_fmt_money_pair(rev, currency)}, Net Profit {_fmt_money_pair(np_v, currency)}, OCF {_fmt_money_pair(ocf, currency)}.",
        f"营业收入 {_fmt_money_pair(rev, currency)}，净利润 {_fmt_money_pair(np_v, currency)}，经营现金流 {_fmt_money_pair(ocf, currency)}。",
        [rev, np_v, ocf],
    )
    add(
        "F2",
        "Margins & DuPont ROE",
        "盈利能力与杜邦分解",
        f"Gross Margin {gm * 100:.1f}% | Net Margin {nm * 100:.1f}% | ROE {roe * 100:.1f}% (Asset Turnover {at:.2f}x, Equity Multiplier {em:.2f}x)."
        if all(x is not None for x in (gm, nm, roe, at, em))
        else f"Gross Margin {f'{gm * 100:.1f}%' if gm is not None else 'N/A'} | Net Margin {f'{nm * 100:.1f}%' if nm is not None else 'N/A'} | ROE {f'{roe * 100:.1f}%' if roe is not None else 'N/A'}.",
        f"毛利率 {f'{gm * 100:.1f}%' if gm is not None else '缺'}，净利率 {f'{nm * 100:.1f}%' if nm is not None else '缺'}，ROE {f'{roe * 100:.1f}%' if roe is not None else '缺'}（周转 {f'{at:.2f}×' if at is not None else '缺'}，乘数 {f'{em:.2f}×' if em is not None else '缺'}）。",
        [gm, nm, roe, at, em],
    )
    add(
        "F3",
        "Working Capital Cycle",
        "营运资金周期",
        f"DSO {f'{dso:.1f}d' if dso is not None else 'N/A'}, DIO {f'{dio:.1f}d' if dio is not None else 'N/A'}, CCC {f'{ccc:.1f}d' if ccc is not None else 'N/A'}.",
        f"应收周转 DSO {f'{dso:.1f}天' if dso is not None else '缺'}，存货周转 DIO {f'{dio:.1f}天' if dio is not None else '缺'}，现金周期 CCC {f'{ccc:.1f}天' if ccc is not None else '缺'}。",
        [dso, dio, ccc],
    )
    add(
        "F4",
        "Solvency & Interest Coverage",
        "偿债结构与利息保障",
        f"Debt Ratio {f'{dr * 100:.1f}%' if dr is not None else 'N/A'}, Current Ratio {f'{cr:.2f}x' if cr is not None else 'N/A'}, Interest Coverage {f'{int_c:.1f}x' if int_c is not None else 'N/A'}.",
        f"资产负债率 {f'{dr * 100:.1f}%' if dr is not None else '缺'}，流动比率 {f'{cr:.2f}×' if cr is not None else '缺'}，利息保障倍数 {f'{int_c:.1f}×' if int_c is not None else '缺'}。",
        [dr, cr, int_c],
    )
    add(
        "F5",
        "Earnings & Subsidy Quality",
        "盈余质量与政府补助依赖",
        f"Other Income / Operating Profit {f'{sub_r * 100:.1f}%' if sub_r is not None else 'N/A'}, Sales Cash / Revenue {f'{cc * 100:.1f}%' if cc is not None else 'N/A'}, Triggered Red Flags: {int(firm.get('nFlags') or 0)} / 7.",
        f"其他收益/营业利润 {f'{sub_r * 100:.1f}%' if sub_r is not None else '缺'}，销售收现率 {f'{cc * 100:.1f}%' if cc is not None else '缺'}，触发审计红旗 {int(firm.get('nFlags') or 0)} / 7 项。",
        [sub_r, cc, float(firm.get("nFlags") or 0), 7.0],
    )
    if anom is not None:
        add(
            "F6",
            "Unsupervised AI Anomaly Score",
            "无监督 AI 异常评分",
            f"Isolation Forest Anomaly Score: {anom:.1f} / 100 ({'Flagged Top-5% Anomaly' if firm.get('aiIsAnomaly') else 'Within Normal Range'}).",
            f"Isolation Forest 异常评分：{anom:.1f} / 100（{'触发 Top-5% 异常预警' if firm.get('aiIsAnomaly') else '处于正常分布区间'}）。",
            [anom, 100.0, 5.0],
        )
    return facts


_NUM_CLAIM_RE = re.compile(
    r"(?P<sign>-?)(?P<curr>¥|\$|HK\$|€)?(?P<num>\d+(?:,\d{3})*(?:\.\d+)?)(?P<unit>%|pp|B|M|K|亿|万|×|x|d|天)?"
)


def verify_numerical_faithfulness(reply_text: str, fact_bank: list[dict[str, Any]], rag_passages: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Cross-check every numerical claim in AI output against the audited fact bank + RAG passages.

    Returns faithfulness score (0.0–1.0), verified/total counts, and unverified claim diagnostics.
    """
    # Strip citation tags like [F1], [P2 · p.12 · Section], page refs, technical alphanumeric IDs (BM25/FY2025/L2), years & stock codes
    cleaned = re.sub(r"\[(?:F\d+|P\d+|p\.\d+)[^\]]*\]", " ", reply_text or "")
    cleaned = re.sub(r"(?:\bp\.\d+|第\s*\d+\s*页)", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\b[A-Za-z]{1,6}\d{1,4}\b", " ", cleaned)
    cleaned = re.sub(r"(?<!\d)20[12]\d(?!\d)", " ", cleaned)
    cleaned = re.sub(r"\b\d{6}\b", " ", cleaned)

    # Collect reference numeric values (in raw units AND percent-scaled units)
    ref_vals: list[float] = []
    for f in fact_bank:
        for v in f.get("numbers", []):
            ref_vals.append(abs(float(v)))
            ref_vals.append(abs(float(v)) * 100.0)
    # Also include any numbers present verbatim in cited RAG passages
    for p in rag_passages or []:
        for m in _NUM_CLAIM_RE.finditer(p.get("text", "")):
            try:
                ref_vals.append(abs(float(m.group("num").replace(",", ""))))
            except ValueError:
                pass

    unit_multipliers = {
        "B": 1e9,
        "M": 1e6,
        "K": 1e3,
        "亿": 1e8,
        "万": 1e4,
    }

    claims: list[dict[str, Any]] = []
    verified_count = 0

    for m in _NUM_CLAIM_RE.finditer(cleaned):
        raw_token = m.group(0)
        unit = m.group("unit") or ""
        curr = m.group("curr") or ""
        # Skip bare single-digit section numbers like "1." or "2)" unless accompanied by unit/currency
        if not unit and not curr and len(m.group("num")) == 1:
            continue
        try:
            base = abs(float(m.group("num").replace(",", "")))
        except ValueError:
            continue

        scaled = base * unit_multipliers.get(unit, 1.0)
        matched = False
        for rv in ref_vals:
            if rv == 0 and scaled == 0:
                matched = True
                break
            tol = max(0.15, rv * 0.02) if unit in ("%", "pp", "d", "天", "×", "x") else max(0.05, rv * 0.02)
            if abs(scaled - rv) <= tol or abs(base - rv) <= tol:
                matched = True
                break

        if matched:
            verified_count += 1
        claims.append({"token": raw_token, "verified": matched})

    total = len(claims)
    score = round(verified_count / total, 4) if total > 0 else 1.0
    return {
        "score": score,
        "verifiedCount": verified_count,
        "totalClaims": total,
        "unverified": [c["token"] for c in claims if not c["verified"]],
        "claims": claims[:30],
    }


def _deterministic_grounded_reply(
    firm: dict[str, Any],
    question: str,
    fact_bank: list[dict[str, Any]],
    rag_passages: list[dict[str, Any]],
    currency: str,
    lang: str,
) -> str:
    """Zero-key deterministic grounded research memo & Q&A engine with strict [F#]/[P#] citations."""
    en = lang == "en"
    f_map = {f["id"]: f for f in fact_bank}
    name = firm.get("name", firm.get("code", "Firm"))
    code = firm.get("code", "")
    n_flags = int(firm.get("nFlags") or 0)
    q_low = (question or "").lower()

    lines: list[str] = []
    if en:
        lines.append(f"### Grounded Financial & Audit Brief — {code} {name}")
        lines.append("")
        lines.append(f"- **Scale & Cash Generation [F1]**: {f_map['F1']['textEn']}")
        lines.append(f"- **Profitability & DuPont [F2]**: {f_map['F2']['textEn']}")
        if any(k in q_low for k in ("working", "dso", "dio", "cycle", "memo", "brief", "overall", "risk", "cash")):
            lines.append(f"- **Working Capital Cycle [F3]**: {f_map['F3']['textEn']}")
        lines.append(f"- **Solvency & Coverage [F4]**: {f_map['F4']['textEn']}")
        lines.append(f"- **Red-Flag & Subsidy Screen [F5]**: {f_map['F5']['textEn']}")
        if "F6" in f_map:
            lines.append(f"- **Unsupervised AI Audit [F6]**: {f_map['F6']['textEn']}")

        if n_flags >= 3:
            verdict = f"High-priority review warranted ({n_flags} of 7 accounting red flags triggered [F5])."
        elif n_flags >= 1:
            verdict = f"Selective watch recommended ({n_flags} of 7 accounting red flags triggered [F5])."
        else:
            verdict = "Clean baseline screen (0 of 7 accounting red flags triggered [F5])."
        lines.append("")
        lines.append(f"**Analyst Verdict**: {verdict}")

        if rag_passages:
            lines.append("")
            lines.append("**Annual-Report Narrative Evidence (BM25 RAG)**:")
            for p in rag_passages[:3]:
                snippet = re.sub(r"[\d,.-]+$", "", p["text"][:210]).rstrip()
                lines.append(f"- **[{p['citeId']} · p.{p['page']} · {p['sectionEn']}]**: \"{snippet}...\"")
    else:
        lines.append(f"### 财报审计与投研摘要 — {code} {name}")
        lines.append("")
        lines.append(f"- **规模与现金流 [F1]**：{f_map['F1']['textZh']}")
        lines.append(f"- **盈利与杜邦拆解 [F2]**：{f_map['F2']['textZh']}")
        lines.append(f"- **营运资金周期 [F3]**：{f_map['F3']['textZh']}")
        lines.append(f"- **偿债与利息保障 [F4]**：{f_map['F4']['textZh']}")
        lines.append(f"- **红旗与政府补助审计 [F5]**：{f_map['F5']['textZh']}")
        if "F6" in f_map:
            lines.append(f"- **无监督 AI 异常检测 [F6]**：{f_map['F6']['textZh']}")

        if n_flags >= 3:
            verdict = f"建议重点核查（触发 {n_flags}/7 项会计红旗 [F5]）。"
        elif n_flags >= 1:
            verdict = f"建议结合细分科目跟踪关注（触发 {n_flags}/7 项会计红旗 [F5]）。"
        else:
            verdict = "基础体检健康（触发 0/7 项会计红旗 [F5]）。"
        lines.append("")
        lines.append(f"**综合审计结论**：{verdict}")

        if rag_passages:
            lines.append("")
            lines.append("**年报原文检索证据（BM25 页码溯源）**：")
            for p in rag_passages[:3]:
                snippet = re.sub(r"[\d,.-]+$", "", p["text"][:180]).rstrip()
                lines.append(f"- **[{p['citeId']} · 第 {p['page']} 页 · {p['sectionZh']}]**：\"{snippet}...\"")

    return "\n".join(lines)


def _call_external_llm(
    prompt_system: str,
    prompt_user: str,
    provider: str,
    api_key: str,
    base_url: str | None,
    model: str | None,
    timeout: int = 35,
) -> str:
    """Invoke OpenAI-compatible (OpenAI/DeepSeek/Qwen/Ollama) or Gemini REST API cleanly."""
    prov = (provider or "openai_compatible").lower().strip()
    if prov == "gemini":
        mdl = model or "gemini-2.0-flash"
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{mdl}:generateContent?key={api_key}"
        payload = {
            "systemInstruction": {"parts": [{"text": prompt_system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt_user}]}],
            "generationConfig": {"temperature": 0.2, "maxOutputTokens": 900},
        }
        resp = requests.post(url, json=payload, timeout=timeout)
        if resp.status_code != 200:
            raise RuntimeError(f"Gemini API HTTP {resp.status_code}: {resp.text[:240]}")
        data = resp.json()
        return data["candidates"][0]["content"]["parts"][0]["text"]

    # OpenAI-compatible endpoint (OpenAI, DeepSeek, Qwen, Moonshot, Groq, Ollama)
    endpoint = (base_url or "https://api.openai.com/v1").rstrip("/")
    if not endpoint.endswith("/chat/completions"):
        endpoint = f"{endpoint}/chat/completions"
    mdl = model or ("llama3.1" if prov == "ollama" else "gpt-4o-mini")
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    payload = {
        "model": mdl,
        "temperature": 0.2,
        "max_tokens": 900,
        "messages": [
            {"role": "system", "content": prompt_system},
            {"role": "user", "content": prompt_user},
        ],
    }
    resp = requests.post(endpoint, headers=headers, json=payload, timeout=timeout)
    if resp.status_code != 200:
        raise RuntimeError(f"LLM API HTTP {resp.status_code}: {resp.text[:240]}")
    return resp.json()["choices"][0]["message"]["content"]


def run_grounded_copilot(
    firm: dict[str, Any],
    question: str,
    *,
    lang: str = "en",
    currency: str = "CNY",
    rag_chunks: list[dict[str, Any]] | None = None,
    provider: str = "deterministic",
    api_key: str = "",
    base_url: str | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    """Run grounded financial Q&A / memo generation + automatic numerical faithfulness verification."""
    fact_bank = build_fact_bank(firm, currency=currency)
    passages = bm25_retrieve(rag_chunks or [], question or "risk subsidy revenue cash flow", top_k=4)

    mode_used = "deterministic"
    llm_error = None
    reply_text = ""

    if provider != "deterministic" and (api_key or provider == "ollama"):
        facts_str = "\n".join(f"[{f['id']}] {f['textEn'] if lang == 'en' else f['textZh']}" for f in fact_bank)
        rag_str = "\n".join(
            f"[{p['citeId']} p.{p['page']} {p['sectionEn']}] {p['text'][:420]}" for p in passages
        ) or "(No narrative PDF chunks loaded)"
        sys_prompt = (
            "You are a rigorous CFA-grade Financial Audit Copilot. "
            "Answer strictly using the numbered facts [F1]..[F6] and annual-report passages [P1]..[P4] provided below. "
            "Cite [F#] or [P#] inline next to every number. NEVER invent or estimate figures not present in the context. "
            f"Respond concisely in {'English' if lang == 'en' else 'Chinese (简体中文)'} using clean Markdown."
        )
        user_prompt = (
            f"Company: {firm.get('code')} {firm.get('name')} (FY{firm.get('year', 2025)})\n\n"
            f"AUDITED STRUCTURED FACTS:\n{facts_str}\n\n"
            f"ANNUAL-REPORT RAG EXCERPTS:\n{rag_str}\n\n"
            f"ANALYST QUESTION:\n{question}"
        )
        try:
            reply_text = _call_external_llm(sys_prompt, user_prompt, provider, api_key, base_url, model)
            mode_used = f"llm:{provider}"
        except Exception as exc:
            llm_error = str(exc)

    if not reply_text:
        reply_text = _deterministic_grounded_reply(firm, question, fact_bank, passages, currency, lang)

    verification = verify_numerical_faithfulness(reply_text, fact_bank, passages)
    return {
        "mode": mode_used,
        "llmFallbackReason": llm_error,
        "reply": reply_text,
        "factBank": fact_bank,
        "ragPassages": passages,
        "faithfulness": verification,
    }
