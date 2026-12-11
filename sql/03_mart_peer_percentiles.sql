-- ============================================================================
-- 03_mart_peer_percentiles.sql
-- Window-function peer positioning within each industry bucket:
-- computes exact PERCENT_RANK, quartile (NTILE), and spread vs sector median.
-- ============================================================================

CREATE OR REPLACE TABLE mart_peer_percentiles AS
WITH base AS (
    SELECT
        c.stock_code,
        c.company_name,
        c.fiscal_year,
        c.industry_bucket,
        c.csrc_sector_code,
        c.csrc_sector_name,
        c.gm_valid,
        c.roe_valid,
        f.revenue,
        f.net_profit,
        f.ocf,
        CASE WHEN c.gm_valid  THEN r.gross_margin END  AS gross_margin_clean,
        r.net_margin,
        CASE WHEN c.roe_valid THEN r.roe END           AS roe_clean,
        r.asset_turnover,
        r.equity_multiplier,
        r.dso,
        r.dio,
        r.ccc,
        r.accruals_to_revenue,
        r.current_ratio,
        r.debt_ratio,
        rf.n_red_flags
    FROM dim_company AS c
    JOIN fact_financials AS f USING (stock_code, fiscal_year)
    JOIN fact_ratios     AS r USING (stock_code, fiscal_year)
    JOIN fact_red_flags  AS rf USING (stock_code, fiscal_year)
),
industry_medians AS (
    SELECT
        industry_bucket,
        QUANTILE_CONT(gross_margin_clean, 0.5)  AS ind_med_gm,
        QUANTILE_CONT(net_margin, 0.5)          AS ind_med_nm,
        QUANTILE_CONT(roe_clean, 0.5)           AS ind_med_roe,
        QUANTILE_CONT(asset_turnover, 0.5)      AS ind_med_at,
        QUANTILE_CONT(equity_multiplier, 0.5)   AS ind_med_em,
        QUANTILE_CONT(dso, 0.5)                 AS ind_med_dso,
        QUANTILE_CONT(dio, 0.5)                 AS ind_med_dio
    FROM base
    GROUP BY industry_bucket
)
SELECT
    b.stock_code,
    b.company_name,
    b.industry_bucket,
    b.csrc_sector_code,
    b.csrc_sector_name,
    b.revenue,
    b.net_profit,
    b.ocf,
    b.gross_margin_clean                        AS gross_margin,
    b.net_margin,
    b.roe_clean                                 AS roe,
    b.asset_turnover,
    b.equity_multiplier,
    b.dso,
    b.dio,
    b.ccc,
    b.n_red_flags,
    -- Spread vs industry median
    b.gross_margin_clean - m.ind_med_gm         AS gm_vs_ind_median,
    b.net_margin         - m.ind_med_nm         AS nm_vs_ind_median,
    b.roe_clean          - m.ind_med_roe        AS roe_vs_ind_median,
    b.dso                - m.ind_med_dso        AS dso_vs_ind_median,
    -- Within-industry percentiles (0.0 to 1.0; NULL if metric missing)
    CASE WHEN b.gross_margin_clean IS NOT NULL THEN
        ROUND(PERCENT_RANK() OVER (
            PARTITION BY b.industry_bucket, (b.gross_margin_clean IS NOT NULL)
            ORDER BY b.gross_margin_clean
        ) * 100.0, 1)
    END                                         AS gm_pct_rank,
    CASE WHEN b.roe_clean IS NOT NULL THEN
        ROUND(PERCENT_RANK() OVER (
            PARTITION BY b.industry_bucket, (b.roe_clean IS NOT NULL)
            ORDER BY b.roe_clean
        ) * 100.0, 1)
    END                                         AS roe_pct_rank,
    CASE WHEN b.dso IS NOT NULL THEN
        ROUND(PERCENT_RANK() OVER (
            PARTITION BY b.industry_bucket, (b.dso IS NOT NULL)
            ORDER BY b.dso
        ) * 100.0, 1)
    END                                         AS dso_pct_rank,
    CASE WHEN b.revenue IS NOT NULL THEN
        NTILE(4) OVER (
            PARTITION BY b.industry_bucket
            ORDER BY b.revenue
        )
    END                                         AS revenue_quartile_in_industry,
    ROW_NUMBER() OVER (
        PARTITION BY b.industry_bucket
        ORDER BY b.revenue DESC NULLS LAST
    )                                           AS revenue_rank_in_industry
FROM base AS b
JOIN industry_medians AS m USING (industry_bucket)
ORDER BY b.industry_bucket, revenue_rank_in_industry;
