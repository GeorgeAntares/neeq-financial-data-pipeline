import json
import math
import tempfile
import unittest
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

from warehouse_builder import PARQUET_EXPORTS, build_warehouse

ROOT = Path(__file__).resolve().parents[1]


def _make_sample_analysis_dir(tmp_dir: Path, include_chinext: bool = False) -> Path:
    tmp_dir.mkdir(parents=True, exist_ok=True)
    metrics = pd.DataFrame(
        [
            {
                "stock_code": "839944",
                "company_name": "神州精工",
                "year": 2025,
                "market": "NEEQ",
                "revenue_item": "营业总收入",
                "cost_source": "cogs",
                "equity_source": "parent",
                "revenue": 100_000_000.0,
                "revenue_prior": 90_000_000.0,
                "cogs": 70_000_000.0,
                "total_operating_cost": 92_000_000.0,
                "operating_profit": 10_000_000.0,
                "selling_expense": 5_000_000.0,
                "admin_expense": 8_000_000.0,
                "rd_expense": 6_000_000.0,
                "finance_expense": 1_000_000.0,
                "interest_expense": 1_200_000.0,
                "other_income": 4_000_000.0,
                "non_operating_income": 100_000.0,
                "income_tax": 1_500_000.0,
                "net_profit": 8_600_000.0,
                "net_profit_prior": 7_000_000.0,
                "total_assets": 200_000_000.0,
                "total_assets_begin": 180_000_000.0,
                "current_assets": 110_000_000.0,
                "current_liabilities": 60_000_000.0,
                "total_liabilities": 100_000_000.0,
                "equity": 100_000_000.0,
                "equity_begin": 92_000_000.0,
                "cash": 30_000_000.0,
                "accounts_receivable": 25_000_000.0,
                "inventory": 20_000_000.0,
                "accounts_payable": 15_000_000.0,
                "st_borrowings": 12_000_000.0,
                "current_portion_ltd": 2_000_000.0,
                "st_interest_bearing": 14_000_000.0,
                "other_receivables": 1_000_000.0,
                "prepayments": 2_000_000.0,
                "goodwill": np.nan,
                "contract_liabilities": 3_000_000.0,
                "customer_advances": 3_000_000.0,
                "ocf": -2_000_000.0,
                "ocf_prior": 5_000_000.0,
                "icf": -4_000_000.0,
                "fcf": 3_000_000.0,
                "sales_cash": 82_000_000.0,
                "bs_gap": 0.0,
                "bs_rel_gap": 0.0,
                "gm_valid": True,
                "roe_valid": True,
                "bs_articulation_ok": True,
                "np_truncated": False,
                "ocf_missing_kind": "present",
                "inventory_status": "positive",
                "gross_margin": 0.30,
                "operating_margin": 0.10,
                "net_margin": 0.086,
                "roe": 0.086 * 0.5 * 2.0,
                "roa": 0.043,
                "asset_turnover": 0.5,
                "equity_multiplier": 2.0,
                "dupont_product": 0.086 * 0.5 * 2.0,
                "current_ratio": 1.83,
                "quick_ratio": 1.50,
                "cash_ratio": 0.50,
                "debt_ratio": 0.50,
                "ar_to_revenue": 0.25,
                "inventory_to_revenue": 0.20,
                "ocf_to_revenue": -0.02,
                "accruals_to_revenue": 0.106,
                "cash_conversion": 0.82,
                "core_profit_ratio": 0.60,
                "other_income_to_op": 0.40,
                "effective_tax_rate": 0.15,
                "interest_coverage": 9.3,
                "sga_to_revenue": 0.13,
                "rd_to_revenue": 0.06,
                "finance_to_revenue": 0.01,
                "cash_to_assets": 0.15,
                "st_debt_to_assets": 0.07,
                "other_receivables_to_assets": 0.005,
                "goodwill_to_assets": np.nan,
                "customer_advances_to_revenue": 0.03,
                "dso": 91.2,
                "dio": 104.3,
                "dpo": 78.2,
                "operating_cycle": 195.5,
                "ccc": 117.3,
                "revenue_yoy": 0.111,
                "net_profit_yoy": 0.228,
                "ocf_yoy": -1.4,
                "n_red_flags": 3,
                "flag_cash_debt_high": False,
                "flag_other_receivables": False,
                "flag_goodwill": False,
                "flag_core_profit_off": True,
                "flag_subsidy_dependent": True,
                "flag_cash_conversion_low": True,
                "flag_interest_cover_weak": False,
            },
            {
                "stock_code": "873762",
                "company_name": "智达科技",
                "year": 2025,
                "market": "ChiNext" if include_chinext else "NEEQ",
                "revenue_item": "营业总收入",
                "cost_source": "cogs",
                "equity_source": "parent",
                "revenue": 250_000_000.0,
                "revenue_prior": 220_000_000.0,
                "cogs": 150_000_000.0,
                "total_operating_cost": 225_000_000.0,
                "operating_profit": 28_000_000.0,
                "selling_expense": 20_000_000.0,
                "admin_expense": 15_000_000.0,
                "rd_expense": 35_000_000.0,
                "finance_expense": 500_000.0,
                "interest_expense": 600_000.0,
                "other_income": 3_000_000.0,
                "non_operating_income": 200_000.0,
                "income_tax": 4_000_000.0,
                "net_profit": 24_200_000.0,
                "net_profit_prior": 20_000_000.0,
                "total_assets": 300_000_000.0,
                "total_assets_begin": 260_000_000.0,
                "current_assets": 210_000_000.0,
                "current_liabilities": 80_000_000.0,
                "total_liabilities": 100_000_000.0,
                "equity": 200_000_000.0,
                "equity_begin": 180_000_000.0,
                "cash": 90_000_000.0,
                "accounts_receivable": 60_000_000.0,
                "inventory": np.nan,
                "accounts_payable": 20_000_000.0,
                "st_borrowings": 5_000_000.0,
                "current_portion_ltd": 0.0,
                "st_interest_bearing": 5_000_000.0,
                "other_receivables": 2_000_000.0,
                "prepayments": 3_000_000.0,
                "goodwill": np.nan,
                "contract_liabilities": 15_000_000.0,
                "customer_advances": 15_000_000.0,
                "ocf": 30_000_000.0,
                "ocf_prior": 22_000_000.0,
                "icf": -10_000_000.0,
                "fcf": -5_000_000.0,
                "sales_cash": 260_000_000.0,
                "bs_gap": 0.0,
                "bs_rel_gap": 0.0,
                "gm_valid": True,
                "roe_valid": True,
                "bs_articulation_ok": True,
                "np_truncated": False,
                "ocf_missing_kind": "present",
                "inventory_status": "missing",
                "gross_margin": 0.40,
                "operating_margin": 0.112,
                "net_margin": 0.0968,
                "roe": 0.0968 * 0.8 * 1.5,
                "roa": 0.08,
                "asset_turnover": 0.8,
                "equity_multiplier": 1.5,
                "dupont_product": 0.0968 * 0.8 * 1.5,
                "current_ratio": 2.62,
                "quick_ratio": 2.62,
                "cash_ratio": 1.12,
                "debt_ratio": 0.333,
                "ar_to_revenue": 0.24,
                "inventory_to_revenue": np.nan,
                "ocf_to_revenue": 0.12,
                "accruals_to_revenue": -0.0232,
                "cash_conversion": 1.04,
                "core_profit_ratio": 0.89,
                "other_income_to_op": 0.107,
                "effective_tax_rate": 0.143,
                "interest_coverage": 47.7,
                "sga_to_revenue": 0.14,
                "rd_to_revenue": 0.14,
                "finance_to_revenue": 0.002,
                "cash_to_assets": 0.30,
                "st_debt_to_assets": 0.017,
                "other_receivables_to_assets": 0.0067,
                "goodwill_to_assets": np.nan,
                "customer_advances_to_revenue": 0.06,
                "dso": 87.6,
                "dio": np.nan,
                "dpo": 48.7,
                "operating_cycle": np.nan,
                "ccc": np.nan,
                "revenue_yoy": 0.136,
                "net_profit_yoy": 0.21,
                "ocf_yoy": 0.36,
                "n_red_flags": 0,
                "flag_cash_debt_high": False,
                "flag_other_receivables": False,
                "flag_goodwill": False,
                "flag_core_profit_off": False,
                "flag_subsidy_dependent": False,
                "flag_cash_conversion_low": False,
                "flag_interest_cover_weak": False,
            },
        ]
    )
    assign = pd.DataFrame(
        [
            {
                "stock_code": "839944",
                "company_name": "神州精工",
                "year": 2025,
                "industry": "制造",
                "industry_raw": "制造",
                "sector": "01_制造业",
                "sector_label": "制造业",
            },
            {
                "stock_code": "873762",
                "company_name": "智达科技",
                "year": 2025,
                "industry": "制造",
                "industry_raw": "制造",
                "sector": "01_制造业",
                "sector_label": "制造业",
            },
        ]
    )
    metrics.to_csv(tmp_dir / "company_metrics.csv", index=False, encoding="utf-8-sig")
    assign.to_csv(tmp_dir / "industry_assignments.csv", index=False, encoding="utf-8-sig")
    return tmp_dir


class DuckDBWarehouseTest(unittest.TestCase):
    def test_star_schema_parquet_and_sql_qa_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            a_dir = _make_sample_analysis_dir(tmp_path / "analysis")
            w_dir = tmp_path / "warehouse"
            res = build_warehouse(analysis_dir=a_dir, warehouse_dir=w_dir, db_path=":memory:")

            self.assertEqual(res["n_firms"], 2)
            self.assertEqual(len(res["executed_sql"]), 5)
            for rel in PARQUET_EXPORTS:
                pq = Path(res["parquet_paths"][rel])
                self.assertTrue(pq.is_file(), f"Missing parquet export for {rel}")

            qa = res["qa_checks"].set_index("check_name")
            self.assertEqual(qa.loc["unique_primary_key", "status"], "PASS")
            self.assertEqual(qa.loc["pure_neeq_market_scope", "status"], "PASS")
            self.assertEqual(qa.loc["dupont_exact_identity_1e9", "status"], "PASS")
            self.assertEqual(qa.loc["balance_sheet_articulation_gt99pct", "status"], "PASS")

            # Window-function peer percentiles: higher GM firm gets 100.0, lower gets 0.0
            pct = res["peer_percentiles"].set_index("stock_code")
            self.assertAlmostEqual(float(pct.loc["873762", "gm_pct_rank"]), 100.0)
            self.assertAlmostEqual(float(pct.loc["839944", "gm_pct_rank"]), 0.0)
            self.assertEqual(int(pct.loc["873762", "revenue_rank_in_industry"]), 1)

            # High-risk watchlist catches 3-flag subsidy-dependent firm
            wl = res["watchlist"]
            self.assertEqual(list(wl["stock_code"]), ["839944"])

            # Parquet readability check (DuckDB 1.x & 2.x compatible)
            pq_path = str(w_dir / "dim_company.parquet").replace("\\", "/")
            cnt = duckdb.sql(f"SELECT COUNT(*) FROM '{pq_path}'").fetchall()[0][0]
            self.assertEqual(cnt, 2)

    def test_sql_qa_catches_non_neeq_leakage(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            a_dir = _make_sample_analysis_dir(tmp_path / "analysis", include_chinext=True)
            w_dir = tmp_path / "warehouse"
            res = build_warehouse(analysis_dir=a_dir, warehouse_dir=w_dir, db_path=":memory:")
            qa = res["qa_checks"].set_index("check_name")
            self.assertEqual(qa.loc["pure_neeq_market_scope", "status"], "FAIL")
            self.assertEqual(int(qa.loc["pure_neeq_market_scope", "failed_rows"]), 1)

    def test_committed_web_bundle_integrity(self):
        bundle_path = ROOT / "web" / "public" / "data" / "neeq_workbench.json"
        if not bundle_path.is_file():
            self.skipTest("web workbench bundle not yet generated")
        data = json.loads(bundle_path.read_text(encoding="utf-8"))
        self.assertEqual(data["meta"]["nFirms"], len(data["firms"]))
        self.assertGreaterEqual(data["meta"]["nFirms"], 800)
        self.assertTrue(all(f["market"] == "NEEQ" for f in data["firms"]))
        # Guard against Python bool(np.nan) == True inflating nullable flags
        n_subsidy = sum(1 for f in data["firms"] if f["fSubsidy"])
        n_goodwill = sum(1 for f in data["firms"] if f["fGw"])
        self.assertLess(n_subsidy, 200, f"Unexpected inflated subsidy count: {n_subsidy}")
        self.assertLess(n_goodwill, 30, f"Unexpected inflated goodwill count: {n_goodwill}")
        for chk in data["dataQualityChecks"]:
            self.assertEqual(chk["status"], "PASS", f"QA check failed: {chk}")

        # Verify client-side Logit simulator formula produces finite probability in (0, 1)
        model = data["model"]
        self.assertIsNotNone(model)
        z = float(model["logitIntercept"])
        for feat in model["features"]:
            val = feat["imputeMedian"]
            if feat["winsorLow"] is not None:
                val = max(val, feat["winsorLow"])
            if feat["winsorHigh"] is not None:
                val = min(val, feat["winsorHigh"])
            std = (val - feat["scalerMean"]) / feat["scalerScale"]
            z += std * feat["logitCoef"]
        prob = 1.0 / (1.0 + math.exp(-z))
        self.assertTrue(0.0 < prob < 1.0)


if __name__ == "__main__":
    unittest.main()
