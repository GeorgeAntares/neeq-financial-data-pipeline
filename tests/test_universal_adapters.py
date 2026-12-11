import unittest
from unittest.mock import patch

import pandas as pd
from fastapi.testclient import TestClient

import api_server
from company_metrics import detect_financial_institution, market_from_code
from financial_analysis import to_numeric_safe
from pdf_parser import PDFParser
from statement_adapters import (
    extract_statements_from_sec_facts,
    generate_excel_template_bytes,
    parse_spreadsheet_bytes,
)


class UniversalAdaptersTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(api_server.app)

    def test_unit_and_currency_detection_and_scaling(self):
        self.assertEqual(PDFParser.detect_statement_unit("合并利润表\n单位：万元 币种：人民币"), (1e4, "万元", "CNY"))
        self.assertEqual(PDFParser.detect_statement_unit("单位：千元"), (1e3, "千元", "CNY"))
        self.assertEqual(
            PDFParser.detect_statement_unit("Consolidated Statements of Operations (in millions, except per share data) US$"),
            (1e6, "millions", "USD"),
        )
        self.assertEqual(PDFParser.detect_statement_unit("HK$'000"), (1e3, "thousands", "HKD"))

        df = pd.DataFrame(
            [["一、营业总收入", 100.0, 80.0], ["（一）基本每股收益（元/股）", 0.55, 0.42]],
            columns=["项目", "本期金额", "上期金额"],
        )
        scaled = PDFParser.scale_statement_dataframe(df, 1e4)
        self.assertAlmostEqual(scaled.iloc[0, 1], 1_000_000.0)
        # EPS row must NOT be multiplied by unit scale
        self.assertAlmostEqual(scaled.iloc[1, 1], 0.55)

    def test_four_column_ashare_consolidated_selection(self):
        parser = PDFParser()
        rows = [
            ["项目", "合并期末余额", "母公司期末余额", "合并期初余额", "母公司期初余额"],
            ["货币资金", "500,000.00", "120,000.00", "400,000.00", "90,000.00"],
            ["应收账款", "300,000.00", "50,000.00", "250,000.00", "40,000.00"],
            ["资产总计", "2,000,000.00", "800,000.00", "1,800,000.00", "700,000.00"],
        ]
        shaped = parser._normalize_table_shape(rows)
        # Must pick consolidated current & consolidated prior, NOT parent company!
        self.assertEqual(shaped[1][1], "500,000.00")
        self.assertEqual(shaped[1][2], "400,000.00")

    def test_parenthesized_negatives_and_market_venues(self):
        self.assertAlmostEqual(to_numeric_safe("(1,234.50)"), -1234.5)
        self.assertAlmostEqual(to_numeric_safe("$2,500"), 2500.0)
        self.assertAlmostEqual(to_numeric_safe("($89.5)"), -89.5)
        self.assertEqual(market_from_code("600519"), "SSE")
        self.assertEqual(market_from_code("688981"), "STAR")
        self.assertEqual(market_from_code("000001"), "SZSE")
        self.assertEqual(market_from_code("300750"), "ChiNext")
        self.assertEqual(market_from_code("920001"), "BSE")
        self.assertEqual(market_from_code("839944"), "NEEQ")
        self.assertEqual(market_from_code("00700"), "HKEX")
        self.assertEqual(market_from_code("AAPL"), "US")

    def test_financial_institution_detection(self):
        bank_df = pd.DataFrame([["利息净收入", 50000], ["手续费及佣金净收入", 12000], ["净利润", 20000]], columns=["项目", "本期"])
        mfg_df = pd.DataFrame([["营业收入", 50000], ["营业成本", 30000], ["净利润", 5000]], columns=["项目", "本期"])
        self.assertTrue(detect_financial_institution(bank_df))
        self.assertFalse(detect_financial_institution(mfg_df))

    def test_excel_template_roundtrip_en_and_zh_via_api(self):
        # English USD (in millions) template round-trip
        r_tpl = self.client.get("/api/template.xlsx", params={"lang": "en"})
        self.assertEqual(r_tpl.status_code, 200)
        self.assertGreater(len(r_tpl.content), 2000)

        r_up = self.client.post(
            "/api/analyze-file",
            files={
                "file": (
                    "ACME_FY2025.xlsx",
                    r_tpl.content,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        self.assertEqual(r_up.status_code, 200, r_up.text)
        data = r_up.json()
        self.assertEqual(data["meta"]["currency"], "USD")
        self.assertEqual(data["meta"]["standard"], "US_GAAP")
        self.assertEqual(data["meta"]["unitMultiplier"], 1e6)
        # 1250.0 million -> 1,250,000,000 USD
        self.assertAlmostEqual(data["firm"]["rev"], 1_250_000_000.0)
        self.assertAlmostEqual(data["firm"]["gm"], (1250.0 - 780.0) / 1250.0, places=3)
        self.assertIsNotNone(data["firm"]["roe"])
        self.assertIsNotNone(data["riskPrediction"])

        # Chinese CAS template round-trip
        zh_bytes = generate_excel_template_bytes("zh")
        r_zh = self.client.post(
            "/api/analyze-file",
            files={
                "file": (
                    "600519_测试主板_2025.xlsx",
                    zh_bytes,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        self.assertEqual(r_zh.status_code, 200, r_zh.text)
        zh_data = r_zh.json()
        self.assertEqual(zh_data["meta"]["market"], "SSE")
        self.assertEqual(zh_data["meta"]["currency"], "CNY")
        self.assertEqual(zh_data["meta"]["standard"], "CAS")
        self.assertAlmostEqual(zh_data["firm"]["rev"], 350_000_000.0)
        self.assertAlmostEqual(zh_data["firm"]["gm"], 0.30, places=3)

    def test_single_csv_upload_via_api(self):
        csv_text = (
            "Line Item,FY2025 (USD),FY2024 (USD)\n"
            "Total Revenue,500000000,450000000\n"
            "Cost of Revenue,300000000,280000000\n"
            "Operating Income,90000000,75000000\n"
            "Provision for Income Taxes,18000000,15000000\n"
            "Net Income,72000000,60000000\n"
            "Cash and Cash Equivalents,120000000,100000000\n"
            "Accounts Receivable,60000000,55000000\n"
            "Total Current Assets,220000000,190000000\n"
            "Total Assets,600000000,550000000\n"
            "Total Current Liabilities,110000000,100000000\n"
            "Total Liabilities,250000000,230000000\n"
            "Total Stockholders' Equity,350000000,320000000\n"
            "Net Cash Provided by Operating Activities,85000000,70000000\n"
        )
        r = self.client.post(
            "/api/analyze-file",
            files={"file": ("DEMO_2025.csv", csv_text.encode("utf-8"), "text/csv")},
        )
        self.assertEqual(r.status_code, 200, r.text)
        res = r.json()
        self.assertEqual(res["meta"]["sourceFormat"], "csv")
        self.assertAlmostEqual(res["firm"]["gm"], 0.40, places=3)
        self.assertAlmostEqual(res["firm"]["ocf"], 85_000_000.0)

    def test_sec_edgar_xbrl_parser_and_endpoint(self):
        sample_facts = {
            "cik": 320193,
            "entityName": "Apple Inc.",
            "facts": {
                "us-gaap": {
                    "RevenueFromContractWithCustomerExcludingAssessedTax": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "start": "2023-10-01", "end": "2024-09-28", "filed": "2024-11-01", "val": 391035000000},
                                {"form": "10-K", "start": "2022-09-25", "end": "2023-09-30", "filed": "2023-11-03", "val": 383285000000},
                            ]
                        }
                    },
                    "CostOfGoodsAndServicesSold": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "start": "2023-10-01", "end": "2024-09-28", "filed": "2024-11-01", "val": 210352000000},
                                {"form": "10-K", "start": "2022-09-25", "end": "2023-09-30", "filed": "2023-11-03", "val": 214137000000},
                            ]
                        }
                    },
                    "OperatingIncomeLoss": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "start": "2023-10-01", "end": "2024-09-28", "filed": "2024-11-01", "val": 123216000000},
                            ]
                        }
                    },
                    "IncomeTaxExpenseBenefit": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "start": "2023-10-01", "end": "2024-09-28", "filed": "2024-11-01", "val": 29749000000},
                            ]
                        }
                    },
                    "NetIncomeLoss": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "start": "2023-10-01", "end": "2024-09-28", "filed": "2024-11-01", "val": 93736000000},
                            ]
                        }
                    },
                    "Assets": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "end": "2024-09-28", "filed": "2024-11-01", "val": 364980000000},
                                {"form": "10-K", "end": "2023-09-30", "filed": "2023-11-03", "val": 352583000000},
                            ]
                        }
                    },
                    "Liabilities": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "end": "2024-09-28", "filed": "2024-11-01", "val": 308030000000},
                            ]
                        }
                    },
                    "StockholdersEquity": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "end": "2024-09-28", "filed": "2024-11-01", "val": 56950000000},
                                {"form": "10-K", "end": "2023-09-30", "filed": "2023-11-03", "val": 62146000000},
                            ]
                        }
                    },
                    "NetCashProvidedByUsedInOperatingActivities": {
                        "units": {
                            "USD": [
                                {"form": "10-K", "start": "2023-10-01", "end": "2024-09-28", "filed": "2024-11-01", "val": 118254000000},
                            ]
                        }
                    },
                }
            },
        }
        parsed = extract_statements_from_sec_facts(sample_facts, "AAPL")
        self.assertEqual(parsed["entity_name"], "Apple Inc.")
        self.assertEqual(parsed["fiscal_year"], 2024)

        with patch.object(api_server, "fetch_sec_edgar_statements", return_value=parsed):
            r = self.client.get("/api/sec/AAPL")
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual(body["meta"]["stockCode"], "AAPL")
        self.assertEqual(body["meta"]["market"], "US")
        self.assertEqual(body["meta"]["currency"], "USD")
        self.assertEqual(body["meta"]["standard"], "US_GAAP")
        self.assertAlmostEqual(body["firm"]["gm"], (391035 - 210352) / 391035, places=3)
        self.assertTrue(body["firm"]["bsOk"])
        # US GAAP has no CAS Other Income -> subsidy flag must stay False (never false positive)
        self.assertFalse(body["firm"]["fSubsidy"])


if __name__ == "__main__":
    unittest.main()
