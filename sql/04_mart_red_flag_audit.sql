-- ============================================================================
-- 04_mart_red_flag_audit.sql
-- Audit scorecard aggregating the 7 financial red-flag rules by industry
-- plus a prioritized high-risk watchlist for analyst triage.
-- ============================================================================

CREATE OR REPLACE TABLE mart_red_flag_summary AS
SELECT
    c.industry_bucket,
    COUNT(*)                                                                AS n_firms,
    SUM(CASE WHEN rf.n_red_flags = 0 THEN 1 ELSE 0 END)                     AS n_clean_firms,
    SUM(CASE WHEN rf.n_red_flags >= 2 THEN 1 ELSE 0 END)                    AS n_multi_flag_firms,
    SUM(CASE WHEN rf.n_red_flags >= 3 THEN 1 ELSE 0 END)                    AS n_high_risk_firms,
    SUM(CASE WHEN rf.flag_interest_cover_weak THEN 1 ELSE 0 END)            AS n_interest_cover_weak,
    SUM(CASE WHEN rf.flag_subsidy_dependent THEN 1 ELSE 0 END)              AS n_subsidy_dependent,
    SUM(CASE WHEN rf.flag_cash_conversion_low THEN 1 ELSE 0 END)            AS n_cash_conversion_low,
    SUM(CASE WHEN rf.flag_core_profit_off THEN 1 ELSE 0 END)                AS n_core_profit_off,
    SUM(CASE WHEN rf.flag_goodwill THEN 1 ELSE 0 END)                       AS n_goodwill_high,
    SUM(CASE WHEN rf.flag_other_receivables THEN 1 ELSE 0 END)              AS n_other_rec_high,
    SUM(CASE WHEN rf.flag_cash_debt_high THEN 1 ELSE 0 END)                 AS n_cash_debt_high,
    ROUND(AVG(CAST(rf.n_red_flags AS DOUBLE)), 3)                           AS mean_red_flags
FROM dim_company AS c
JOIN fact_red_flags AS rf USING (stock_code, fiscal_year)
GROUP BY c.industry_bucket
ORDER BY n_firms DESC;


CREATE OR REPLACE TABLE mart_high_risk_watchlist AS
SELECT
    c.stock_code,
    c.company_name,
    c.industry_bucket,
    c.csrc_sector_name,
    f.revenue,
    f.operating_profit,
    f.other_income,
    f.net_profit,
    f.ocf,
    r.other_income_to_op,
    r.interest_coverage,
    r.cash_conversion,
    r.debt_ratio,
    rf.n_red_flags,
    rf.flag_subsidy_dependent,
    rf.flag_interest_cover_weak,
    rf.flag_cash_conversion_low,
    rf.flag_core_profit_off,
    rf.flag_cash_debt_high,
    rf.flag_other_receivables,
    rf.flag_goodwill
FROM dim_company AS c
JOIN fact_financials AS f  USING (stock_code, fiscal_year)
JOIN fact_ratios     AS r  USING (stock_code, fiscal_year)
JOIN fact_red_flags  AS rf USING (stock_code, fiscal_year)
WHERE rf.n_red_flags >= 3
   OR (rf.flag_subsidy_dependent AND r.other_income_to_op >= 0.50)
ORDER BY rf.n_red_flags DESC, r.other_income_to_op DESC NULLS LAST, f.revenue DESC;
