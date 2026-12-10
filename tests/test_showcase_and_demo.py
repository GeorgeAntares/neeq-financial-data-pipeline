import tempfile
import unittest
from pathlib import Path

from company_metrics import build_company_metrics
from industry_groups import GROUP_MANUFACTURING, GROUP_OTHER, GROUP_SOFTWARE, assign_industries, scan_pdf_folders

ROOT = Path(__file__).resolve().parents[1]
SAMPLE_DIR = ROOT / "sample_data"
SAMPLE_CSV_DIR = SAMPLE_DIR / "csv"


class SectorMapAndDemoTest(unittest.TestCase):
    def test_scan_pdf_folders_reads_sector_map_csv(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "sector_map.csv").write_text(
                "stock_code,folder\n"
                "839944,01_制造业\n"
                "873762,02_信息传输_软件和信息技术服务业\n"
                "430249,04_科学研究和技术服务业\n",
                encoding="utf-8",
            )
            mapping = scan_pdf_folders(root)
            self.assertEqual(mapping["839944"], "01_制造业")
            self.assertEqual(mapping["873762"], "02_信息传输_软件和信息技术服务业")
            assigned = {r["stock_code"]: r["industry"] for r in assign_industries(["839944", "873762", "430249"], pdf_root=root)}
            self.assertEqual(assigned["839944"], GROUP_MANUFACTURING)
            self.assertEqual(assigned["873762"], GROUP_SOFTWARE)
            self.assertEqual(assigned["430249"], GROUP_OTHER)

    def test_bundled_sample_data_is_pure_neeq_and_parses_cleanly(self):
        self.assertTrue(SAMPLE_CSV_DIR.is_dir())
        self.assertTrue((SAMPLE_DIR / "sector_map.csv").is_file())
        metrics = build_company_metrics(str(SAMPLE_CSV_DIR))
        self.assertEqual(len(metrics), 12)
        for code in metrics["stock_code"].astype(str):
            self.assertTrue(
                code.startswith(("43", "83", "87")),
                f"Expected pure NEEQ stock code in sample_data, got {code}",
            )
        self.assertIn("839944", set(metrics["stock_code"].astype(str)))

    def test_showcase_charts_renders_all_four_english_pngs(self):
        try:
            import matplotlib  # noqa: F401
        except ImportError:
            self.skipTest("matplotlib not installed")
        from showcase_charts import main as showcase_main

        with tempfile.TemporaryDirectory() as tmp:
            metrics = build_company_metrics(str(SAMPLE_CSV_DIR))
            metrics_csv = Path(tmp) / "company_metrics.csv"
            metrics.to_csv(metrics_csv, index=False, encoding="utf-8-sig")
            assets_dir = Path(tmp) / "assets"
            paths = showcase_main(
                metrics_path=str(metrics_csv),
                pdf_dir=str(SAMPLE_DIR),
                assets_dir=str(assets_dir),
                firm_code="839944",
            )
            self.assertEqual(len(paths), 4)
            for p in paths:
                fp = Path(p)
                self.assertTrue(fp.is_file(), f"Missing chart: {p}")
                self.assertGreater(fp.stat().st_size, 5_000)

    def test_demo_and_showcase_have_main_guards(self):
        for name in ("run_demo.py", "showcase_charts.py"):
            text = (ROOT / name).read_text(encoding="utf-8")
            with self.subTest(name=name):
                self.assertIn("def main(", text)
                self.assertIn('if __name__ == "__main__":', text)


if __name__ == "__main__":
    unittest.main()
