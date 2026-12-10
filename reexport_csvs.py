"""
Re-export CSVs from on-disk annual-report PDFs with the current parser.

Skips 半年报 / 已取消 / 摘要 / 季报. Honors STOP.txt. Supports parallel workers,
deduplication per (stock_code, year), pure-NEEQ filtering, and custom CSV dirs.

  python reexport_csvs.py --limit 150
  python reexport_csvs.py --neeq-only --workers 6 --csv-dir output/analysis/_csv_neeq_v4
"""
from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import json
import logging
import os
import time
from datetime import datetime

import pandas as pd

from config import OUTPUT_DIR, STOP_FILE
from data_exporter import DataExporter
from industry_groups import folder_rank
from neeq_crawler import is_annual_report_title, is_valid_pdf
from pdf_parser import PDFParser

DONE_PATH = os.path.join(OUTPUT_DIR.get('log', 'output/log'), '..', 'analysis', 'reexport_done.txt')
STATUS_PATH = os.path.join('output', 'analysis', 'reexport_status.txt')
SUMMARY_PATH = os.path.join('output', 'analysis', 'reexport_summary.md')
PROGRESS_PATH = os.path.join('output', 'analysis', 'reexport_progress.jsonl')

NEEQ_PREFIXES = ('43', '83', '87')


def _analysis_paths(state_dir=None):
    base = state_dir or os.path.join('output', 'analysis')
    os.makedirs(base, exist_ok=True)
    return (
        os.path.join(base, 'reexport_done.txt'),
        os.path.join(base, 'reexport_status.txt'),
        os.path.join(base, 'reexport_summary.md'),
        os.path.join(base, 'reexport_progress.jsonl'),
    )


def write_status(text, state_dir=None):
    _, status_path, _, _ = _analysis_paths(state_dir)
    with open(status_path, 'w', encoding='utf-8') as fh:
        fh.write(text)


def is_neeq_code(code):
    return str(code or '').strip().startswith(NEEQ_PREFIXES)


def _pdf_priority(path, pdf_root):
    """Prefer explicit CSRC folder, non-correction or latest revised filing, larger size."""
    rel_dir = os.path.relpath(os.path.dirname(path), pdf_root)
    folder = '' if rel_dir == '.' else rel_dir.split(os.sep)[0]
    name = os.path.basename(path)
    is_revised = 1 if '更正后' in name or '修订' in name else 0
    try:
        size = os.path.getsize(path)
    except OSError:
        size = 0
    return (folder_rank(folder), is_revised, size)


def collect_pdfs(neeq_only=False, deduplicate=False, pdf_root=None):
    keep = []
    skip = []
    root = pdf_root or OUTPUT_DIR['pdf']
    for dirpath, _, files in os.walk(root):
        for name in files:
            if not name.lower().endswith('.pdf'):
                continue
            path = os.path.join(dirpath, name)
            if not is_annual_report_title(name):
                skip.append(path)
                continue
            if neeq_only:
                code = name.split('_')[0]
                if not is_neeq_code(code):
                    skip.append(path)
                    continue
            keep.append(path)

    if deduplicate and keep:
        best = {}
        for path in keep:
            code, _, year = pdf_meta(path)
            key = (code, year)
            cur = best.get(key)
            if cur is None or _pdf_priority(path, root) > _pdf_priority(cur, root):
                best[key] = path
        keep = list(best.values())

    return sorted(keep), sorted(skip)


def pdf_prefix(path):
    name = os.path.splitext(os.path.basename(path))[0]
    parts = name.split('_')
    if len(parts) >= 3 and parts[2].isdigit() and len(parts[2]) == 4:
        return f'{parts[0]}_{parts[1]}_{parts[2]}_'
    return None


def pdf_meta(path):
    name = os.path.splitext(os.path.basename(path))[0]
    parts = name.split('_')
    code = parts[0] if parts else ''
    cname = parts[1] if len(parts) > 1 else ''
    year = datetime.now().year
    if len(parts) >= 3 and parts[2].isdigit() and len(parts[2]) == 4:
        year = int(parts[2])
    return code, cname, year


def delete_skip_only_csvs(keep, skip, logger, csv_dir=None):
    keep_prefixes = {pdf_prefix(p) for p in keep}
    keep_prefixes.discard(None)
    skip_prefixes = {pdf_prefix(p) for p in skip}
    skip_prefixes.discard(None)
    orphan = skip_prefixes - keep_prefixes
    csv_dir = csv_dir or OUTPUT_DIR['csv']
    removed = 0
    if not os.path.isdir(csv_dir) or not orphan:
        return 0
    for name in os.listdir(csv_dir):
        if not name.endswith('.csv'):
            continue
        if any(name.startswith(prefix) for prefix in orphan):
            os.remove(os.path.join(csv_dir, name))
            removed += 1
    logger.info('deleted %s CSVs from 半年报/已取消-only prefixes', removed)
    return removed


def load_done(state_dir=None):
    done_path, _, _, _ = _analysis_paths(state_dir)
    if not os.path.exists(done_path):
        return set()
    with open(done_path, encoding='utf-8') as fh:
        return {line.strip() for line in fh if line.strip()}


def mark_done(path, state_dir=None):
    done_path, _, _, _ = _analysis_paths(state_dir)
    with open(done_path, 'a', encoding='utf-8') as fh:
        fh.write(path + '\n')


def stop_requested():
    return os.path.exists(STOP_FILE)


def statement_has_numeric(df, keywords):
    if df is None or getattr(df, 'empty', True) or df.shape[1] < 2:
        return False
    items = df.iloc[:, 0].astype(str)
    for keyword in keywords:
        hit = items.str.contains(keyword, na=False)
        if not hit.any():
            continue
        vals = pd.to_numeric(df.loc[hit].iloc[:, 1], errors='coerce')
        if vals.notna().any():
            return True
    return False


def _parse_single_pdf(task):
    """Worker entrypoint (must be top-level for Windows spawn multiprocessing)."""
    path, csv_dir = task
    name = os.path.basename(path)
    rec = {'file': name, 'path': os.path.abspath(path), 'ok_bs': False, 'ok_is': False, 'ok_np': False, 'ok_cf': False}
    if not is_valid_pdf(path):
        rec['error'] = 'invalid_pdf'
        return rec

    parser = PDFParser()
    exporter = DataExporter()
    if csv_dir:
        os.makedirs(csv_dir, exist_ok=True)
        exporter.csv_dir = csv_dir

    try:
        reports = parser.parse_pdf(path)
        code, cname, year = pdf_meta(path)
        exporter.export_all_reports(reports, code, cname, year)
        bs = statement_has_numeric(reports.get('balance_sheet'), ['货币资金', '资产总计'])
        ins = statement_has_numeric(reports.get('income_statement'), ['营业总收入', '营业收入'])
        has_np = statement_has_numeric(reports.get('income_statement'), ['净利润'])
        cf = statement_has_numeric(reports.get('cash_flow'), ['经营活动产生的现金流量净额'])
        rec.update({'ok_bs': bs, 'ok_is': ins, 'ok_np': has_np, 'ok_cf': cf})
    except Exception as exc:
        rec['error'] = f'exception: {exc}'
    return rec


def main(argv=None):
    args = argparse.ArgumentParser(description='Re-export CSVs from annual-report PDFs')
    args.add_argument('--limit', type=int, default=0, help='Max PDFs this run; 0 = all pending')
    args.add_argument('--csv-dir', default=None, help='Destination CSV folder (default: output/csv)')
    args.add_argument('--neeq-only', action='store_true', help='Keep only pure NEEQ codes (43/83/87) and deduplicate')
    args.add_argument('--workers', type=int, default=1, help='Parallel worker processes (default: 1)')
    args.add_argument('--fresh', action='store_true', help='Ignore prior reexport_done.txt and re-parse from scratch')
    opts = args.parse_args(argv)

    logging.basicConfig(
        level=logging.WARNING if opts.workers > 1 else logging.INFO,
        format='%(asctime)s %(levelname)s %(message)s',
    )
    logger = logging.getLogger('reexport')
    logger.setLevel(logging.INFO)

    csv_dir = opts.csv_dir or OUTPUT_DIR['csv']
    os.makedirs(csv_dir, exist_ok=True)
    state_dir = os.path.join(csv_dir, '_state') if opts.csv_dir else None
    done_path, _, summary_path, progress_path = _analysis_paths(state_dir)
    if opts.fresh and os.path.exists(done_path):
        os.remove(done_path)
    if opts.fresh and os.path.exists(progress_path):
        os.remove(progress_path)

    write_status('RUNNING', state_dir)
    keep, skip = collect_pdfs(neeq_only=opts.neeq_only, deduplicate=opts.neeq_only)
    logger.info('keep %s skip %s (neeq_only=%s, workers=%s, csv_dir=%s)', len(keep), len(skip), opts.neeq_only, opts.workers, csv_dir)
    if not opts.csv_dir:
        delete_skip_only_csvs(keep, skip, logger, csv_dir=csv_dir)

    done = load_done(state_dir)
    all_pending = [p for p in keep if os.path.abspath(p) not in done and p not in done]
    pending = all_pending[: opts.limit] if (opts.limit and opts.limit > 0) else all_pending
    logger.info(
        'already done %s this-run %s (limit %s)',
        len(keep) - len(all_pending),
        len(pending),
        opts.limit or 'none',
    )

    stats = {
        'keep': len(keep),
        'skip': len(skip),
        'parsed': 0,
        'ok_bs': 0,
        'ok_is': 0,
        'ok_np': 0,
        'ok_cf': 0,
        'all3': 0,
        'invalid_pdf': 0,
        'failed': 0,
        'stopped': False,
    }
    t0 = time.time()

    def _record(rec, idx, total):
        err = rec.get('error')
        if err == 'invalid_pdf':
            stats['invalid_pdf'] += 1
        elif err:
            stats['failed'] += 1
            logger.warning('[%s/%s] %s -> %s', idx, total, rec['file'], err)
        else:
            stats['parsed'] += 1
            stats['ok_bs'] += int(rec['ok_bs'])
            stats['ok_is'] += int(rec['ok_is'])
            stats['ok_np'] += int(rec['ok_np'])
            stats['ok_cf'] += int(rec['ok_cf'])
            stats['all3'] += int(rec['ok_bs'] and rec['ok_is'] and rec['ok_cf'])
        mark_done(rec['path'], state_dir)
        with open(progress_path, 'a', encoding='utf-8') as fh:
            fh.write(json.dumps(rec, ensure_ascii=False) + '\n')
        if idx % 50 == 0 or idx == total:
            elapsed = time.time() - t0
            rate = idx / max(elapsed, 0.1)
            print(
                f'[{idx}/{total}] elapsed={elapsed:.0f}s ({rate:.2f} PDF/s) '
                f'BS={stats["ok_bs"]} IS={stats["ok_is"]} NP={stats["ok_np"]} CF={stats["ok_cf"]} all3={stats["all3"]}',
                flush=True,
            )

    try:
        tasks = [(p, csv_dir) for p in pending]
        if opts.workers > 1 and len(tasks) > 1:
            done_count = 0
            with ProcessPoolExecutor(max_workers=opts.workers) as pool:
                futures = {pool.submit(_parse_single_pdf, t): t for t in tasks}
                for fut in as_completed(futures):
                    if stop_requested():
                        stats['stopped'] = True
                        logger.warning('STOP.txt seen, cancelling remaining work')
                        pool.shutdown(wait=False, cancel_futures=True)
                        break
                    done_count += 1
                    rec = fut.result()
                    _record(rec, done_count, len(tasks))
        else:
            for i, task in enumerate(tasks, 1):
                if stop_requested():
                    stats['stopped'] = True
                    logger.warning('STOP.txt seen, exiting so the run can resume')
                    break
                logger.info('[%s/%s] %s', i, len(tasks), os.path.basename(task[0]))
                rec = _parse_single_pdf(task)
                _record(rec, i, len(tasks))

        elapsed = time.time() - t0
        remaining = [p for p in keep if os.path.abspath(p) not in load_done(state_dir) and p not in load_done(state_dir)]
        lines = [
            '# CSV re-export',
            f'- keep PDFs: {stats["keep"]}',
            f'- skipped 半年报/已取消/摘要/季报/非目标板块: {stats["skip"]}',
            f'- parsed this run: {stats["parsed"]}',
            f'- invalid PDF: {stats["invalid_pdf"]}',
            f'- exceptions: {stats["failed"]}',
            f'- statements present (not None): BS {stats["ok_bs"]} IS {stats["ok_is"]} NP {stats["ok_np"]} CF {stats["ok_cf"]} all3 {stats["all3"]}',
            f'- elapsed {elapsed:.0f}s',
            f'- remaining {len(remaining)}',
            f'- stopped: {stats["stopped"]}',
        ]
        with open(summary_path, 'w', encoding='utf-8') as fh:
            fh.write('\n'.join(lines) + '\n')
        print('\n'.join(lines))
        if stats['stopped']:
            write_status('STOPPED', state_dir)
            return 2
        if remaining and not opts.limit:
            write_status('STOPPED', state_dir)
            return 2
        write_status('DONE', state_dir)
        return 0
    except Exception:
        logger.exception('reexport aborted')
        write_status('FAILED', state_dir)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
