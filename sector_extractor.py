"""Extract official CSRC industry sector directly from NEEQ annual-report PDFs.

NEEQ annual reports disclose the CSRC management-type industry classification
(挂牌公司管理型行业分类) in Section II / Company Overview (typically pages 4–12).
This module maps CSRC letter codes (A–S) and Chinese sector names to the
pipeline's canonical sector folders (`01_制造业`, `02_信息传输_软件和信息技术服务业`, etc.)
and writes a ``sector_map.csv`` compatible with ``industry_groups.scan_pdf_folders``.
"""
from __future__ import annotations

import argparse
import csv
import os
import re
from pathlib import Path

from industry_groups import folder_rank, normalize_code, scan_pdf_folders
from neeq_crawler import is_annual_report_title, is_valid_pdf

CSRC_LETTER_TO_FOLDER = {
    "A": "08_农林牧渔",
    "B": "16_采矿业",
    "C": "01_制造业",
    "D": "14_电力燃气水",
    "E": "12_建筑业",
    "F": "03_批发和零售业",
    "G": "13_交通运输_仓储和邮政业",
    "H": "11_住宿和餐饮业",
    "I": "02_信息传输_软件和信息技术服务业",
    "J": "15_金融业",
    "K": "10_房地产业",
    "L": "05_租赁和商务服务业",
    "M": "04_科学研究和技术服务业",
    "N": "06_水利_环境和公共设施管理业",
    "O": "18_居民服务_修理和其他服务业",
    "P": "07_教育",
    "Q": "17_卫生和社会工作",
    "R": "09_文化_体育和娱乐业",
    "S": "99_综合",
}

CSRC_NAME_PATTERNS = [
    ("信息传输、软件和信息技术服务业", "I"),
    ("软件和信息技术服务业", "I"),
    ("互联网和相关服务", "I"),
    ("电信、广播电视和卫星传输服务", "I"),
    ("制造业", "C"),
    ("科学研究和技术服务业", "M"),
    ("专业技术服务业", "M"),
    ("科技推广和应用服务业", "M"),
    ("租赁和商务服务业", "L"),
    ("商务服务业", "L"),
    ("水利、环境和公共设施管理业", "N"),
    ("生态保护和环境治理业", "N"),
    ("批发和零售业", "F"),
    ("交通运输、仓储和邮政业", "G"),
    ("文化、体育和娱乐业", "R"),
    ("建筑业", "E"),
    ("电力、热力、燃气及水生产和供应业", "D"),
    ("农、林、牧、渔业", "A"),
    ("农林牧渔", "A"),
    ("采矿业", "B"),
    ("住宿和餐饮业", "H"),
    ("金融业", "J"),
    ("房地产业", "K"),
    ("居民服务、修理和其他服务业", "O"),
    ("教育", "P"),
    ("卫生和社会工作", "Q"),
    ("综合", "S"),
]

_ANCHOR_RE = re.compile(
    r"(?:挂牌公司管理型行业分类|管理型行业分类|证监会行业分类|行业分类|所属行业)[）):：\s]*"
)
_LETTER_BEFORE_RE = re.compile(r"^([A-S])(?:\d{0,4})?[\s\-—–_]*[\u4e00-\u9fff]")
_LETTER_PAREN_RE = re.compile(r"[\u4e00-\u9fff、]{2,20}[（(]([A-S])(?:\d{0,4})?[）)]")


def parse_csrc_from_text(text):
    """Parse (csrc_letter, folder) from normalized annual-report overview text."""
    if not text:
        return None, None
    compact = re.sub(r"\s+", "", str(text))
    for match in _ANCHOR_RE.finditer(compact):
        snippet = compact[match.end() : match.end() + 70]
        if not snippet:
            continue
        # 1. Leading letter format: "C制造业-13..." or "I信息传输、软件和信息技术服务业"
        m1 = _LETTER_BEFORE_RE.search(snippet)
        if m1 and m1.group(1) in CSRC_LETTER_TO_FOLDER:
            letter = m1.group(1)
            return letter, CSRC_LETTER_TO_FOLDER[letter]
        # 2. Parenthesized letter format: "制造业（C）-..." or "租赁和商务服务业（L）"
        m2 = _LETTER_PAREN_RE.search(snippet[:45])
        if m2 and m2.group(1) in CSRC_LETTER_TO_FOLDER:
            letter = m2.group(1)
            return letter, CSRC_LETTER_TO_FOLDER[letter]
        # 3. Direct CSRC Chinese sector name right after anchor
        for name, letter in CSRC_NAME_PATTERNS:
            if name in snippet[:40]:
                return letter, CSRC_LETTER_TO_FOLDER[letter]
    return None, None


def extract_sector_from_pdf(pdf_path, max_pages=18):
    """Scan the first ``max_pages`` of an annual-report PDF with PyMuPDF."""
    import fitz

    try:
        doc = fitz.open(pdf_path)
    except Exception:
        return None, None

    try:
        limit = min(max_pages, doc.page_count)
        for pn in range(limit):
            text = doc[pn].get_text() or ""
            # Skip table of contents pages
            head = re.sub(r"\s+", "", text[:80])
            if head.startswith("目录"):
                continue
            letter, folder = parse_csrc_from_text(text)
            if letter:
                return letter, folder
    finally:
        doc.close()
    return None, None


def build_sector_map(pdf_root, output_csv, stock_codes=None):
    """Combine existing CSRC PDF folders with PDF-extracted CSRC sectors.

    Existing explicit CSRC folders (``01_制造业``, ``02_...``, etc.) are kept;
    unfiled or ``00_待分类`` companies are resolved from their annual-report PDFs.
    """
    root = Path(pdf_root)
    existing = scan_pdf_folders(root)

    # Index annual-report PDFs by stock_code
    code_to_pdfs = {}
    for dirpath, _, files in os.walk(root):
        for name in files:
            if not name.lower().endswith(".pdf") or not is_annual_report_title(name):
                continue
            code = normalize_code(name.split("_")[0])
            if code and any(ch.isdigit() for ch in code):
                code_to_pdfs.setdefault(code, []).append(os.path.join(dirpath, name))

    target_codes = (
        sorted({normalize_code(c) for c in stock_codes})
        if stock_codes is not None
        else sorted(set(existing.keys()) | set(code_to_pdfs.keys()))
    )

    rows = []
    n_folder = 0
    n_pdf = 0
    n_unresolved = 0

    for code in target_codes:
        cur_folder = existing.get(code, "")
        if folder_rank(cur_folder) >= 30:
            rows.append({"stock_code": code, "folder": cur_folder, "csrc_code": "", "source": "folder"})
            n_folder += 1
            continue

        resolved_letter = None
        resolved_folder = None
        for pdf_path in sorted(code_to_pdfs.get(code, [])):
            if not is_valid_pdf(pdf_path):
                continue
            letter, folder = extract_sector_from_pdf(pdf_path)
            if folder:
                resolved_letter = letter
                resolved_folder = folder
                break

        if resolved_folder:
            rows.append(
                {
                    "stock_code": code,
                    "folder": resolved_folder,
                    "csrc_code": resolved_letter or "",
                    "source": "pdf_text",
                }
            )
            n_pdf += 1
        else:
            rows.append({"stock_code": code, "folder": cur_folder, "csrc_code": "", "source": "unresolved"})
            n_unresolved += 1

    out_path = Path(output_csv)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=["stock_code", "folder", "csrc_code", "source"])
        writer.writeheader()
        writer.writerows(rows)

    print(
        f"sector_map written to {out_path}: total={len(rows)}, "
        f"from_folder={n_folder}, from_pdf_text={n_pdf}, unresolved={n_unresolved}"
    )
    return rows


def main(pdf_dir=None, output_csv=None):
    root = os.path.dirname(os.path.abspath(__file__))
    pdf_dir = pdf_dir or os.path.join(root, "output", "pdf")
    output_csv = output_csv or os.path.join(pdf_dir, "sector_map.csv")
    return build_sector_map(pdf_dir, output_csv)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Extract CSRC industry sectors from annual-report PDFs")
    parser.add_argument("--pdf-dir", default=None, help="Root PDF folder (default: output/pdf)")
    parser.add_argument("--output-csv", default=None, help="Output CSV path (default: <pdf-dir>/sector_map.csv)")
    args = parser.parse_args()
    main(pdf_dir=args.pdf_dir, output_csv=args.output_csv)
