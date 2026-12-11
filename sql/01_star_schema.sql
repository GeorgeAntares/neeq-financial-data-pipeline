-- ============================================================================
-- 01_star_schema.sql
-- Star-schema analytical views over the NEEQ FY2025 pure-market corpus.
-- Executed by DuckDB in warehouse_builder.py over Parquet / CSV staging tables.
-- ============================================================================

CREATE OR REPLACE VIEW dim_company AS
SELECT
    CAST(m.stock_code AS VARCHAR)                       AS stock_code,
    m.company_name,
    CAST(m.year AS INTEGER)                             AS fiscal_year,
    COALESCE(m.market, 'NEEQ')                          AS market,
    COALESCE(a.industry, '其他')                        AS industry_bucket,
    COALESCE(a.sector, 'unfiled')                       AS csrc_sector_code,
    COALESCE(a.sector_label, '未归档')                  AS csrc_sector_name,
    m.revenue_item,
    m.cost_source,
    m.equity_source,
    CAST(COALESCE(m.gm_valid, FALSE) AS BOOLEAN)        AS gm_valid,
    CAST(COALESCE(m.roe_valid, FALSE) AS BOOLEAN)       AS roe_valid,
    CAST(COALESCE(m.bs_articulation_ok, FALSE) AS BOOLEAN) AS bs_articulation_ok,
    CAST(COALESCE(m.np_truncated, FALSE) AS BOOLEAN)    AS np_truncated,
    m.ocf_missing_kind,
    m.inventory_status
FROM stg_company_metrics AS m
LEFT JOIN stg_industry_assignments AS a
    ON CAST(m.stock_code AS VARCHAR) = CAST(a.stock_code AS VARCHAR)
   AND CAST(m.year AS INTEGER) = CAST(a.year AS INTEGER);


CREATE OR REPLACE VIEW fact_financials AS
SELECT
    CAST(stock_code AS VARCHAR)                         AS stock_code,
    CAST(year AS INTEGER)                               AS fiscal_year,
    revenue,
    revenue_prior,
    cogs,
    total_operating_cost,
    operating_profit,
    selling_expense,
    admin_expense,
    rd_expense,
    finance_expense,
    interest_expense,
    other_income,
    non_operating_income,
    income_tax,
    net_profit,
    net_profit_prior,
    total_assets,
    total_assets_begin,
    current_assets,
    current_liabilities,
    total_liabilities,
    equity,
    equity_begin,
    cash,
    accounts_receivable,
    inventory,
    accounts_payable,
    st_borrowings,
    current_portion_ltd,
    st_interest_bearing,
    other_receivables,
    prepayments,
    goodwill,
    contract_liabilities,
    customer_advances,
    ocf,
    ocf_prior,
    icf,
    fcf,
    sales_cash,
    bs_gap,
    bs_rel_gap
FROM stg_company_metrics;


CREATE OR REPLACE VIEW fact_ratios AS
SELECT
    CAST(stock_code AS VARCHAR)                         AS stock_code,
    CAST(year AS INTEGER)                               AS fiscal_year,
    gross_margin,
    operating_margin,
    net_margin,
    roe,
    roa,
    asset_turnover,
    equity_multiplier,
    dupont_product,
    current_ratio,
    quick_ratio,
    cash_ratio,
    debt_ratio,
    ar_to_revenue,
    inventory_to_revenue,
    ocf_to_revenue,
    accruals_to_revenue,
    cash_conversion,
    core_profit_ratio,
    other_income_to_op,
    effective_tax_rate,
    interest_coverage,
    sga_to_revenue,
    rd_to_revenue,
    finance_to_revenue,
    cash_to_assets,
    st_debt_to_assets,
    other_receivables_to_assets,
    goodwill_to_assets,
    customer_advances_to_revenue,
    dso,
    dio,
    dpo,
    operating_cycle,
    ccc,
    revenue_yoy,
    net_profit_yoy,
    ocf_yoy,
    CASE
        WHEN net_profit > 0 AND ocf < 0 THEN 1
        WHEN net_profit IS NOT NULL AND ocf IS NOT NULL THEN 0
        ELSE NULL
    END                                                 AS cash_gap_label
FROM stg_company_metrics;


CREATE OR REPLACE VIEW fact_red_flags AS
SELECT
    CAST(stock_code AS VARCHAR)                         AS stock_code,
    CAST(year AS INTEGER)                               AS fiscal_year,
    CAST(COALESCE(n_red_flags, 0) AS INTEGER)           AS n_red_flags,
    CAST(COALESCE(flag_cash_debt_high, FALSE) AS BOOLEAN)       AS flag_cash_debt_high,
    CAST(COALESCE(flag_other_receivables, FALSE) AS BOOLEAN)    AS flag_other_receivables,
    CAST(COALESCE(flag_goodwill, FALSE) AS BOOLEAN)             AS flag_goodwill,
    CAST(COALESCE(flag_core_profit_off, FALSE) AS BOOLEAN)      AS flag_core_profit_off,
    CAST(COALESCE(flag_subsidy_dependent, FALSE) AS BOOLEAN)    AS flag_subsidy_dependent,
    CAST(COALESCE(flag_cash_conversion_low, FALSE) AS BOOLEAN)  AS flag_cash_conversion_low,
    CAST(COALESCE(flag_interest_cover_weak, FALSE) AS BOOLEAN)  AS flag_interest_cover_weak
FROM stg_company_metrics;
