import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from company_metrics import (
    build_company_metrics,
    market_from_code,
    score_income_tax,
    score_other_income,
)
from pdf_parser import PDFParser
from sector_extractor import parse_csrc_from_text
from stat_tests import bootstrap_median_diff, compare_two_groups, mann_whitney_u


class PdfParserContinuationFixesTest(unittest.TestCase):
    def setUp(self):
        self.parser = PDFParser()

    def test_accepts_page2_income_table_with_net_profit_after_row_15(self):
        # 18 preamble/filler rows before 营业利润 & 净利润 appear
        table = [["", f"附注行{i}", "", "", ""] for i in range(18)]
        table.append(["", "三、营业利润（亏损以“-”号填列）", "", "1,200.00", "1,000.00"])
        table.append(["", "四、利润总额（亏损总额以“-”号填列）", "", "1,250.00", "1,010.00"])
        table.append(["", "五、净利润（净亏损以“－”号填列）", "", "1,000.00", "800.00"])
        self.assertTrue(self.parser._is_main_financial_table(table, "income_statement"))

    def test_merges_split_item_columns_without_dropping_rows(self):
        rows = [
            ["", "三、营业利润（亏损以“-”号填列）", "", "", "5,000.00", "4,000.00"],
            ["", "五、净利润（净亏损以“－”号填列）", "", "", "4,200.00", "3,300.00"],
            ["", "1.持续经营净利润（净亏损以“-”号填列", "）", "", "4,200.00", "3,300.00"],
            ["（一）基本每股收益（元/股）", "", "", "", "0.52", "0.41"],
        ]
        shaped = self.parser._normalize_table_shape(rows)
        self.assertEqual(len(shaped), 4)
        self.assertEqual(shaped[1][0], "五、净利润（净亏损以“－”号填列）")
        self.assertEqual(shaped[1][1], "4,200.00")
        self.assertEqual(shaped[2][0], "1.持续经营净利润（净亏损以“-”号填列）")
        self.assertEqual(shaped[3][0], "（一）基本每股收益（元/股）")

    def test_drops_repeated_page2_project_header_with_years(self):
        cols = ["项目", "本期金额", "上期金额"]
        self.assertTrue(self.parser._is_header_row(["项目", "2025年", "2024年"], cols))
        self.assertTrue(self.parser._is_header_row(["项 目", "", ""], cols))
        self.assertFalse(self.parser._is_header_row(["五、净利润", "1,000.00", "900.00"], cols))

    def test_detects_parent_statement_restart(self):
        existing = [["一、营业总收入", "100", "90"]] + [[f"行{i}", "1", "1"] for i in range(10)]
        parent_start = [["一、营业收入", "50", "40"], ["减：营业成本", "30", "25"]]
        cont_page = [["三、营业利润", "20", "15"], ["五、净利润", "15", "10"]]
        self.assertTrue(self.parser._is_statement_restart(parent_start, existing, "income_statement"))
        self.assertFalse(self.parser._is_statement_restart(cont_page, existing, "income_statement"))


class SectorExtractorTest(unittest.TestCase):
    def test_parses_leading_letter_and_parenthesized_formats(self):
        letter, folder = parse_csrc_from_text("行业（挂牌公司管理型行业分类） C 制造业-13 农副食品加工业")
        self.assertEqual(letter, "C")
        self.assertEqual(folder, "01_制造业")

        letter, folder = parse_csrc_from_text("行业（挂牌公司管理型行\n业分类） 租赁和商务服务业（L）-商务服务业（L72）")
        self.assertEqual(letter, "L")
        self.assertEqual(folder, "05_租赁和商务服务业")

        letter, folder = parse_csrc_from_text("行业分类） I 信息传输、软件和信息技术服务业-I65 软件开发")
        self.assertEqual(letter, "I")
        self.assertEqual(folder, "02_信息传输_软件和信息技术服务业")


class StatTestsUnitTest(unittest.TestCase):
    def test_mann_whitney_and_bootstrap_detect_clear_shift(self):
        high = np.array([150, 160, 170, 180, 190, 200, 210, 220], dtype=float)
        low = np.array([50, 60, 70, 80, 90, 100, 110, 120], dtype=float)
        u, p, r = mann_whitney_u(high, low)
        self.assertLess(p, 0.005)
        self.assertAlmostEqual(r, 1.0)
        diff, lo, hi = bootstrap_median_diff(high, low, n_boot=500, seed=0)
        self.assertAlmostEqual(diff, 100.0)
        self.assertGreater(lo, 50.0)
        self.assertLess(hi, 150.0)

    def test_identical_groups_and_ties_are_well_behaved(self):
        same = np.array([10.0, 10.0, 20.0, 20.0, 30.0, 30.0])
        res = compare_two_groups(same, same, field="dso", n_boot=300, seed=0)
        self.assertAlmostEqual(res["median_diff"], 0.0)
        self.assertAlmostEqual(res["rank_biserial"], 0.0)
        self.assertGreater(res["p_value"], 0.9)


class SubsidyAndMarketScopeTest(unittest.TestCase):
    def test_subsidy_flag_and_neeq_only_filter(self):
        self.assertEqual(market_from_code("839944"), "NEEQ")
        self.assertEqual(market_from_code("300128"), "ChiNext")
        self.assertEqual(market_from_code("920030"), "BSE")
        self.assertGreater(score_other_income("加：其他收益"), 0)
        self.assertEqual(score_other_income("六、其他综合收益的税后净额"), 0)
        self.assertGreater(score_income_tax("减：所得税费用"), 0)

        with tempfile.TemporaryDirectory() as tmp:
            # Pure NEEQ firm lifted by government subsidies (其他收益)
            pd.DataFrame(
                [
                    ["一、营业总收入", 2_000_000, 1_800_000],
                    ["其中：营业成本", 2_100_000, 1_850_000],
                    ["加：其他收益", 300_000, 250_000],
                    ["三、营业利润（亏损以“-”号填列）", 150_000, 100_000],
                    ["减：所得税费用", 30_000, 20_000],
                    ["五、净利润（净亏损以“－”号填列）", 120_000, 80_000],
                ],
                columns=["项目", "本期金额", "上期金额"],
            ).to_csv(Path(tmp) / "873893_补助样本_2025_合并利润表.csv", index=False, encoding="utf-8-sig")

            # ChiNext firm that should be excluded when neeq_only=True
            pd.DataFrame(
                [["一、营业总收入", 5_000_000, 4_000_000], ["五、净利润", 500_000, 400_000]],
                columns=["项目", "本期金额", "上期金额"],
            ).to_csv(Path(tmp) / "300128_创业板_2025_合并利润表.csv", index=False, encoding="utf-8-sig")

            all_m = build_company_metrics(tmp, neeq_only=False)
            neeq_m = build_company_metrics(tmp, neeq_only=True)
            self.assertEqual(len(all_m), 2)
            self.assertEqual(len(neeq_m), 1)
            row = neeq_m.iloc[0]
            self.assertEqual(row["market"], "NEEQ")
            self.assertEqual(row["other_income"], 300_000)
            self.assertEqual(row["income_tax"], 30_000)
            self.assertAlmostEqual(row["other_income_to_op"], 2.0)
            self.assertAlmostEqual(row["effective_tax_rate"], 30_000 / 150_000)
            self.assertTrue(bool(row["flag_subsidy_dependent"]))


if __name__ == "__main__":
    unittest.main()
