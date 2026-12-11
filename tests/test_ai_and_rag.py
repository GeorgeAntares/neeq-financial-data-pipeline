import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

import api_server
from ai_intelligence import (
    build_peer_embeddings,
    find_similar_peers_runtime,
    fit_anomaly_detector,
    run_four_model_benchmark,
)
from rag_copilot import (
    bm25_retrieve,
    build_fact_bank,
    detect_audit_opinion,
    extract_risk_signals,
    run_grounded_copilot,
    verify_numerical_faithfulness,
)


class AppliedAiAndRagTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(api_server.app)

    def _synthetic_metrics(self, n: int = 80) -> pd.DataFrame:
        rng = np.random.default_rng(7)
        codes = [f"83{i:04d}" for i in range(n)]
        rev = 10 ** rng.uniform(7.0, 9.0, size=n)
        np_val = rev * rng.normal(0.05, 0.08, size=n)
        ocf_val = rev * rng.normal(0.04, 0.09, size=n)
        df = pd.DataFrame(
            {
                "stock_code": codes,
                "company_name": [f"样本公司{i}" for i in range(n)],
                "year": 2025,
                "revenue": rev,
                "net_profit": np_val,
                "ocf": ocf_val,
                "gross_margin": rng.uniform(0.15, 0.55, size=n),
                "net_margin": np_val / rev,
                "asset_turnover": rng.uniform(0.3, 1.4, size=n),
                "current_ratio": rng.uniform(0.8, 3.5, size=n),
                "debt_ratio": rng.uniform(0.2, 0.75, size=n),
                "equity_multiplier": rng.uniform(1.2, 4.0, size=n),
                "ar_to_revenue": rng.uniform(0.05, 0.45, size=n),
                "inventory_to_revenue": rng.uniform(0.05, 0.35, size=n),
                "accruals_to_revenue": (np_val - ocf_val) / rev,
                "ocf_to_revenue": ocf_val / rev,
                "revenue_yoy": rng.normal(0.08, 0.2, size=n),
                "roe": rng.normal(0.06, 0.09, size=n),
                "n_red_flags": rng.integers(0, 4, size=n),
            }
        )
        # Inject an extreme financial outlier at row 0
        df.loc[0, "debt_ratio"] = 0.99
        df.loc[0, "accruals_to_revenue"] = 0.85
        df.loc[0, "ar_to_revenue"] = 1.90
        df.loc[0, "n_red_flags"] = 6
        return df

    def test_isolation_forest_anomaly_and_peer_embeddings(self):
        df = self._synthetic_metrics(80)
        anom = fit_anomaly_detector(df, contamination=0.05)
        self.assertEqual(anom["summary"]["nTotal"], 80)
        self.assertEqual(anom["summary"]["nAnomalies"], 4)
        # Extreme outlier at index 0 should have very high anomaly score
        s0 = anom["byCode"]["830000"]
        self.assertGreater(s0["aiAnomalyScore"], 70.0)
        self.assertTrue(len(s0["aiDrivers"]) >= 1)

        ind_map = {c: ("制造", "Manufacturing") for c in df["stock_code"]}
        peers = build_peer_embeddings(df, ind_map, top_k=5)
        p1 = peers["830001"]
        self.assertEqual(len(p1), 5)
        self.assertNotIn("830001", [p["code"] for p in p1])
        self.assertGreaterEqual(p1[0]["sim"], p1[-1]["sim"])

    def test_four_model_benchmark_runs_cleanly(self):
        df = self._synthetic_metrics(100)
        # Ensure at least 18 cash-gap positives (net_profit > 0 and ocf < 0)
        df.loc[:19, "net_profit"] = 5_000_000.0
        df.loc[:19, "ocf"] = -2_000_000.0
        bench = run_four_model_benchmark(df, pdf_dir="nonexistent_dir")
        self.assertIsNotNone(bench)
        keys = {m["model"] for m in bench["models"]}
        self.assertEqual(keys, {"random_forest", "hist_gbdt", "logit", "mlp_nn"})
        for m in bench["models"]:
            self.assertTrue(0.0 <= m["rocAucMean"] <= 1.0)
            self.assertTrue(0.0 <= m["brierScore"] <= 1.0)
            self.assertIn(m["model"], bench["calibration"])

    def test_audit_opinion_risk_signals_and_bilingual_bm25(self):
        pages = [
            (12, "审计报告：我们认为后附财务报表公允反映了公司财务状况，出具标准无保留意见。"),
            (18, "重大风险提示：公司前五大客户集中度较高，且存在研发投入与政府补助政策变动风险。"),
            (45, "Item 1A Risk Factors: Customer concentration and litigation proceedings could affect liquidity risk."),
        ]
        op = detect_audit_opinion(pages)
        self.assertEqual(op["code"], "clean")
        self.assertTrue(op["isClean"])
        self.assertEqual(op["page"], 12)

        sigs = {s["key"]: s for s in extract_risk_signals(pages)}
        self.assertGreaterEqual(sigs["concentration"]["mentions"], 2)
        self.assertGreaterEqual(sigs["subsidy"]["mentions"], 1)
        self.assertGreaterEqual(sigs["litigation"]["mentions"], 1)

        chunks = [
            {"id": "P1", "page": 12, "sectionEn": "Audit Opinion", "sectionZh": "审计报告", "text": pages[0][1]},
            {"id": "P2", "page": 18, "sectionEn": "Risk Factors", "sectionZh": "重大风险提示", "text": pages[1][1]},
            {"id": "P3", "page": 45, "sectionEn": "Risk Factors", "sectionZh": "风险因素", "text": pages[2][1]},
        ]
        hits_zh = bm25_retrieve(chunks, "政府补助 客户集中度 风险", top_k=2)
        self.assertEqual(hits_zh[0]["page"], 18)
        hits_en = bm25_retrieve(chunks, "litigation liquidity risk", top_k=2)
        self.assertEqual(hits_en[0]["page"], 45)

    def test_numerical_faithfulness_verifier_catches_hallucinations(self):
        firm = {
            "code": "839944",
            "name": "神州精工",
            "rev": 343_500_000.0,
            "np": 239_000.0,
            "ocf": 21_500_000.0,
            "gm": 0.222,
            "nm": 0.001,
            "roe": 0.001,
            "at": 0.50,
            "em": 3.33,
            "dso": 104.2,
            "dio": 115.0,
            "ccc": 120.5,
            "dr": 0.70,
            "cr": 1.15,
            "intCov": 0.3,
            "subRatio": 1.276,
            "cashConv": 0.604,
            "nFlags": 4,
            "aiAnomalyScore": 84.5,
            "aiIsAnomaly": True,
        }
        facts = build_fact_bank(firm, currency="CNY")

        faithful_text = "Revenue is ¥343.5M [F1] with Gross Margin 22.2% [F2] and Other Income / OP of 127.6% [F5]."
        v_ok = verify_numerical_faithfulness(faithful_text, facts)
        self.assertEqual(v_ok["score"], 1.0)
        self.assertEqual(v_ok["unverified"], [])

        hallucinated_text = "Revenue reached ¥999.9M with Gross Margin 88.8% and 22.2% actual."
        v_bad = verify_numerical_faithfulness(hallucinated_text, facts)
        self.assertLess(v_bad["score"], 1.0)
        self.assertIn("¥999.9M", v_bad["unverified"])
        self.assertIn("88.8%", v_bad["unverified"])

        # Deterministic zero-key copilot reply must be 100% faithful
        cop = run_grounded_copilot(firm, "Generate audit memo", lang="en")
        self.assertEqual(cop["mode"], "deterministic")
        self.assertEqual(cop["faithfulness"]["score"], 1.0)

    def test_fastapi_copilot_and_rag_endpoints(self):
        r_rag = self.client.post("/api/ai/rag-search", json={"query": "政府补助 风险 审计", "topK": 3})
        self.assertEqual(r_rag.status_code, 200, r_rag.text)
        rag_body = r_rag.json()
        self.assertGreaterEqual(len(rag_body["hits"]), 1)

        r_cop = self.client.post(
            "/api/ai/copilot",
            json={"stockCode": "839944", "question": "Summarize red flags and subsidy risk", "lang": "en"},
        )
        self.assertEqual(r_cop.status_code, 200, r_cop.text)
        cop_body = r_cop.json()
        self.assertEqual(cop_body["mode"], "deterministic")
        self.assertEqual(cop_body["faithfulness"]["score"], 1.0)
        self.assertGreaterEqual(len(cop_body["factBank"]), 5)

        # Mocked external BYOK LLM mode verifying guardrail runs on LLM output
        with patch("rag_copilot._call_external_llm", return_value="Gross margin is 22.2% [F2], but hallucinated 77.7%."):
            r_llm = self.client.post(
                "/api/ai/copilot",
                json={
                    "stockCode": "839944",
                    "question": "Check margins",
                    "provider": "openai_compatible",
                    "apiKey": "sk-test-mock",
                },
            )
        self.assertEqual(r_llm.status_code, 200, r_llm.text)
        llm_body = r_llm.json()
        self.assertEqual(llm_body["mode"], "llm:openai_compatible")
        self.assertIn("77.7%", llm_body["faithfulness"]["unverified"])

    def test_runtime_peer_finder_for_new_firm(self):
        corpus = [
            {"code": "1", "name": "A", "indEn": "Mfg", "logRev": 8.0, "gm": 0.30, "nm": 0.05, "at": 0.7, "cr": 1.8, "dr": 0.45, "arRev": 0.2, "invRev": 0.2, "ocfRev": 0.06, "revYoy": 0.1, "nFlags": 0},
            {"code": "2", "name": "B", "indEn": "SW", "logRev": 7.0, "gm": 0.80, "nm": -0.20, "at": 0.2, "cr": 5.0, "dr": 0.10, "arRev": 0.8, "invRev": 0.0, "ocfRev": -0.2, "revYoy": -0.4, "nFlags": 2},
        ]
        target = {"code": "NEW", "logRev": 8.05, "gm": 0.31, "nm": 0.05, "at": 0.72, "cr": 1.85, "dr": 0.44, "arRev": 0.21, "invRev": 0.19, "ocfRev": 0.07, "revYoy": 0.11}
        peers = find_similar_peers_runtime(target, corpus, top_k=2)
        self.assertEqual(peers[0]["code"], "1")
        self.assertGreater(peers[0]["sim"], peers[1]["sim"])


if __name__ == "__main__":
    unittest.main()
