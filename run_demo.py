"""Run the end-to-end financial analytics pipeline on the bundled 12-firm NEEQ sample.

No live web crawling or PDF downloading required. Produces metrics, preprocessing
audit logs, industry portraits, DuPont decomposition, firm report cards, and
English showcase figures under ``output/demo/`` in ~10 seconds.

Usage:
    python run_demo.py
    python run_demo.py --output-dir output/my_demo
"""
from __future__ import annotations

import argparse
import os

from company_metrics import main as metrics_main
from dupont_pca import main as dupont_main
from industry_portrait import main as portrait_main
from preprocess import main as preprocess_main
from report_card import main as report_card_main
from showcase_charts import main as showcase_main

ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT_SAMPLE_DIR = os.path.join(ROOT, "sample_data")
DEFAULT_DEMO_OUT = os.path.join(ROOT, "output", "demo")


def main(sample_dir=None, output_dir=None):
    sample_dir = sample_dir or DEFAULT_SAMPLE_DIR
    output_dir = output_dir or DEFAULT_DEMO_OUT
    csv_dir = os.path.join(sample_dir, "csv")
    if not os.path.isdir(csv_dir):
        raise FileNotFoundError(f"Bundled sample CSV folder not found: {csv_dir}")

    os.makedirs(output_dir, exist_ok=True)
    metrics_csv = os.path.join(output_dir, "company_metrics.csv")

    print("=" * 64)
    print("NEEQ Financial Data Pipeline — Zero-Crawl Reproducible Demo")
    print(f"Sample CSVs : {csv_dir}")
    print(f"Output dir  : {output_dir}")
    print("=" * 64)

    metrics_main(csv_dir=csv_dir, output_dir=output_dir)
    preprocess_main(metrics_path=metrics_csv, output_dir=output_dir)
    portrait_main(metrics_path=metrics_csv, pdf_dir=sample_dir, output_dir=output_dir)
    dupont_main(metrics_path=metrics_csv, pdf_dir=sample_dir, output_dir=output_dir)
    report_card_main(
        metrics_path=metrics_csv,
        pdf_dir=sample_dir,
        output_dir=output_dir,
        write_firms=False,
        write_charts=True,
    )
    showcase_main(
        metrics_path=metrics_csv,
        pdf_dir=sample_dir,
        assets_dir=os.path.join(output_dir, "showcase_en"),
        firm_code="839944",
    )

    print("\n" + "=" * 64)
    print(f"Demo complete! Inspect tables, markdown reports, and PNGs in: {output_dir}")
    print("=" * 64)
    return output_dir


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run end-to-end NEEQ demo on bundled sample_data/")
    parser.add_argument("--sample-dir", default=None, help="Sample data root containing csv/ and sector_map.csv")
    parser.add_argument("--output-dir", default=None, help="Destination directory (default: output/demo)")
    args = parser.parse_args()
    main(sample_dir=args.sample_dir, output_dir=args.output_dir)
