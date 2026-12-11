import glob
import os
import unittest
from pathlib import Path
from unittest.mock import patch

import pandas as pd
from fastapi.testclient import TestClient

import api_server

ROOT = Path(__file__).resolve().parents[1]


class FastApiServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(api_server.app)

    def test_health_and_corpus_endpoints(self):
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["status"], "ok")
        self.assertGreaterEqual(body["corpusFirms"], 800)
        self.assertTrue(body["modelLoaded"])

        r_sub = self.client.get("/api/firms", params={"subsidy_only": "true", "limit": 200})
        self.assertEqual(r_sub.status_code, 200)
        self.assertEqual(r_sub.json()["total"], 131)

        r_firm = self.client.get("/api/firms/839944")
        self.assertEqual(r_firm.status_code, 200)
        self.assertEqual(r_firm.json()["firm"]["code"], "839944")

        r_404 = self.client.get("/api/firms/999999")
        self.assertEqual(r_404.status_code, 404)

    def test_benchmarks_and_score_endpoints(self):
        r = self.client.get("/api/benchmarks")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertGreater(len(data["sectors"]), 10)
        self.assertEqual(len(data["hypothesisTests"]), 14)

        r_score = self.client.post(
            "/api/score",
            json={
                "log_revenue": 8.2,
                "gross_margin": 0.28,
                "asset_turnover": 0.65,
                "current_ratio": 1.8,
                "debt_ratio": 0.45,
                "equity_multiplier": 1.82,
                "ar_to_revenue": 0.30,
                "inventory_to_revenue": 0.22,
                "revenue_yoy": 0.15,
                "industry": "制造",
            },
        )
        self.assertEqual(r_score.status_code, 200)
        pred = r_score.json()
        self.assertTrue(0.0 < pred["probability"] < 1.0)
        self.assertEqual(len(pred["contributions"]), 11)

    def test_analyze_pdf_rejects_invalid_uploads(self):
        r1 = self.client.post("/api/analyze-pdf", files={"file": ("report.txt", b"hello", "text/plain")})
        self.assertEqual(r1.status_code, 400)

        r2 = self.client.post(
            "/api/analyze-pdf",
            files={"file": ("spoofed.pdf", b"<html>Not a PDF</html>", "application/pdf")},
        )
        self.assertEqual(r2.status_code, 400)

        r3 = self.client.post("/api/analyze-pdf", files={"file": ("empty.pdf", b"", "application/pdf")})
        self.assertEqual(r3.status_code, 400)

    def test_analyze_pdf_pipeline_end_to_end_mocked(self):
        bs_df = pd.DataFrame(
            [
                ["货币资金", "30,000,000.00", "25,000,000.00"],
                ["应收账款", "24,000,000.00", "20,000,000.00"],
                ["存货", "18,000,000.00", "15,000,000.00"],
                ["流动资产合计", "90,000,000.00", "80,000,000.00"],
                ["资产总计", "160,000,000.00", "150,000,000.00"],
                ["短期借款", "10,000,000.00", "8,000,000.00"],
                ["流动负债合计", "45,000,000.00", "40,000,000.00"],
                ["负债合计", "70,000,000.00", "65,000,000.00"],
                ["归属于母公司所有者权益合计", "90,000,000.00", "85,000,000.00"],
                ["所有者权益合计", "90,000,000.00", "85,000,000.00"],
            ],
            columns=["项目", "期末余额", "期初余额"],
        )
        is_df = pd.DataFrame(
            [
                ["一、营业总收入", "100,000,000.00", "90,000,000.00"],
                ["其中：营业成本", "70,000,000.00", "65,000,000.00"],
                ["销售费用", "6,000,000.00", "5,000,000.00"],
                ["管理费用", "8,000,000.00", "7,000,000.00"],
                ["研发费用", "6,000,000.00", "5,000,000.00"],
                ["财务费用", "1,000,000.00", "900,000.00"],
                ["其中：利息费用", "1,100,000.00", "950,000.00"],
                ["加：其他收益", "4,500,000.00", "3,000,000.00"],
                ["三、营业利润", "12,000,000.00", "10,000,000.00"],
                ["减：所得税费用", "1,800,000.00", "1,500,000.00"],
                ["五、净利润", "10,200,000.00", "8,500,000.00"],
            ],
            columns=["项目", "本期金额", "上期金额"],
        )
        cf_df = pd.DataFrame(
            [
                ["销售商品、提供劳务收到的现金", "92,000,000.00", "85,000,000.00"],
                ["经营活动产生的现金流量净额", "-1,500,000.00", "6,000,000.00"],
                ["投资活动产生的现金流量净额", "-3,000,000.00", "-2,000,000.00"],
                ["筹资活动产生的现金流量净额", "4,000,000.00", "-1,000,000.00"],
            ],
            columns=["项目", "本期金额", "上期金额"],
        )

        with (
            patch.object(api_server, "extract_sector_from_pdf", return_value=("C", "01_制造业")),
            patch.object(
                api_server.PDFParser,
                "parse_pdf",
                return_value={"balance_sheet": bs_df, "income_statement": is_df, "cash_flow": cf_df},
            ),
        ):
            r = self.client.post(
                "/api/analyze-pdf",
                files={"file": ("839944_测试制造_2025年年度报告.pdf", b"%PDF-1.4\n%%EOF\n", "application/pdf")},
            )

        self.assertEqual(r.status_code, 200, r.text)
        res = r.json()
        self.assertEqual(res["meta"]["stockCode"], "839944")
        self.assertEqual(res["meta"]["csrcLetter"], "C")
        self.assertEqual(res["meta"]["industryEn"], "Manufacturing")
        self.assertAlmostEqual(res["firm"]["gm"], 0.30, places=3)
        self.assertAlmostEqual(res["firm"]["subRatio"], 4.5 / 12.0, places=3)
        self.assertTrue(res["firm"]["fSubsidy"])
        self.assertTrue(res["statements"]["balance_sheet"]["present"])
        self.assertTrue(res["statements"]["income_statement"]["present"])
        self.assertTrue(res["statements"]["cash_flow"]["present"])
        self.assertIsNotNone(res["riskPrediction"])
        self.assertTrue(0.0 < res["riskPrediction"]["probability"] < 1.0)

    def test_analyze_real_neeq_pdf_if_present_locally(self):
        matches = glob.glob(str(ROOT / "output" / "pdf" / "**" / "839944*年度报告*.pdf"), recursive=True)
        if not matches:
            self.skipTest("Local real NEEQ PDF archive not present (CI environment)")
        pdf_path = Path(matches[0])
        with open(pdf_path, "rb") as fh:
            r = self.client.post(
                "/api/analyze-pdf",
                files={"file": (pdf_path.name, fh.read(), "application/pdf")},
            )
        self.assertEqual(r.status_code, 200, r.text)
        res = r.json()
        self.assertEqual(res["meta"]["stockCode"], "839944")
        self.assertIsNotNone(res["firm"]["rev"])
        self.assertIsNotNone(res["firm"]["np"])
        self.assertIsNotNone(res["firm"]["ocf"])
        self.assertIsNotNone(res["riskPrediction"])
        self.assertGreater(res["statements"]["income_statement"]["nRows"], 15)


if __name__ == "__main__":
    unittest.main()
