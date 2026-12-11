-- ============================================================================
-- 02_mart_sector_benchmarks.sql
-- Industry-bucket & CSRC 19-sector median/IQR benchmarks with exact sample n.
-- Avoids zero-filling missing financial items; respects quality flags.
-- ============================================================================

CREATE OR REPLACE TABLE mart_sector_benchmarks AS
WITH joined AS (
    SELECT
        c.stock_code,
        c.industry_bucket,
        c.csrc_sector_code,
        c.csrc_sector_name,
        c.gm_valid,
        c.roe_valid,
        f.revenue,
        f.operating_profit,
        r.gross_margin,
        r.net_margin,
        r.roe,
        r.asset_turnover,
        r.equity_multiplier,
        r.dso,
        r.dio,
        r.dpo,
        r.ccc,
        r.accruals_to_revenue,
        r.ocf_to_revenue,
        r.debt_ratio,
        r.current_ratio,
        r.other_income_to_op,
        r.cash_gap_label,
        rf.n_red_flags,
        rf.flag_subsidy_dependent,
        rf.flag_interest_cover_weak
    FROM dim_company AS c
    JOIN fact_financials AS f USING (stock_code, fiscal_year)
    JOIN fact_ratios     AS r USING (stock_code, fiscal_year)
    JOIN fact_red_flags  AS rf USING (stock_code, fiscal_year)
)
SELECT
    csrc_sector_code,
    csrc_sector_name,
    industry_bucket,
    COUNT(*)                                                                AS n_firms,
    ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER (), 2)                      AS sample_share_pct,
    QUANTILE_CONT(revenue, 0.5)                                             AS median_revenue,
    COUNT(CASE WHEN gm_valid THEN gross_margin END)                         AS n_gross_margin,
    QUANTILE_CONT(CASE WHEN gm_valid THEN gross_margin END, 0.5)            AS median_gross_margin,
    COUNT(net_margin)                                                       AS n_net_margin,
    QUANTILE_CONT(net_margin, 0.5)                                          AS median_net_margin,
    COUNT(CASE WHEN roe_valid THEN roe END)                                 AS n_roe,
    QUANTILE_CONT(CASE WHEN roe_valid THEN roe END, 0.5)                    AS median_roe,
    QUANTILE_CONT(dso, 0.5)                                                 AS median_dso,
    QUANTILE_CONT(dio, 0.5)                                                 AS median_dio,
    QUANTILE_CONT(ccc, 0.5)                                                 AS median_ccc,
    QUANTILE_CONT(accruals_to_revenue, 0.5)                                 AS median_accruals_to_rev,
    QUANTILE_CONT(debt_ratio, 0.5)                                          AS median_debt_ratio,
    ROUND(AVG(CAST(cash_gap_label AS DOUBLE)) * 100.0, 2)                   AS cash_gap_rate_pct,
    ROUND(AVG(CAST(n_red_flags AS DOUBLE)), 2)                              AS avg_red_flags,
    SUM(CASE WHEN flag_subsidy_dependent THEN 1 ELSE 0 END)                 AS n_subsidy_dependent,
    ROUND(
        100.0 * SUM(CASE WHEN flag_subsidy_dependent THEN 1 ELSE 0 END)
        / NULLIF(SUM(CASE WHEN operating_profit > 0 THEN 1 ELSE 0 END), 0),
        2
    )                                                                       AS subsidy_dep_share_profitable_pct
FROM joined
GROUP BY csrc_sector_code, csrc_sector_name, industry_bucket
ORDER BY n_firms DESC, csrc_sector_code;
