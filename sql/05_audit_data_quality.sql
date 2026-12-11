-- ============================================================================
-- 05_audit_data_quality.sql
-- Automated SQL data-quality assertions executed during warehouse build & CI.
-- Every check returns: check_name, failed_rows, total_evaluated, status.
-- ============================================================================

CREATE OR REPLACE TABLE mart_data_quality_checks AS
SELECT
    'unique_primary_key'                                                    AS check_name,
    COUNT(*) - COUNT(DISTINCT stock_code || '_' || CAST(fiscal_year AS VARCHAR)) AS failed_rows,
    COUNT(*)                                                                AS total_evaluated,
    CASE WHEN COUNT(*) = COUNT(DISTINCT stock_code || '_' || CAST(fiscal_year AS VARCHAR))
         THEN 'PASS' ELSE 'FAIL' END                                        AS status
FROM dim_company

UNION ALL

SELECT
    'pure_neeq_market_scope'                                                AS check_name,
    SUM(CASE WHEN market <> 'NEEQ' THEN 1 ELSE 0 END)                       AS failed_rows,
    COUNT(*)                                                                AS total_evaluated,
    CASE WHEN SUM(CASE WHEN market <> 'NEEQ' THEN 1 ELSE 0 END) = 0
         THEN 'PASS' ELSE 'FAIL' END                                        AS status
FROM dim_company

UNION ALL

SELECT
    'dupont_exact_identity_1e9'                                             AS check_name,
    SUM(CASE WHEN ABS(r.roe - r.dupont_product) > 1e-9 THEN 1 ELSE 0 END)   AS failed_rows,
    COUNT(*)                                                                AS total_evaluated,
    CASE WHEN SUM(CASE WHEN ABS(r.roe - r.dupont_product) > 1e-9 THEN 1 ELSE 0 END) = 0
         THEN 'PASS' ELSE 'FAIL' END                                        AS status
FROM dim_company AS c
JOIN fact_ratios AS r USING (stock_code, fiscal_year)
WHERE c.roe_valid
  AND r.roe IS NOT NULL
  AND r.dupont_product IS NOT NULL

UNION ALL

SELECT
    'balance_sheet_articulation_gt99pct'                                    AS check_name,
    SUM(CASE WHEN NOT c.bs_articulation_ok THEN 1 ELSE 0 END)               AS failed_rows,
    COUNT(*)                                                                AS total_evaluated,
    CASE WHEN COUNT(*) = 0 OR (
             1.0 * SUM(CASE WHEN c.bs_articulation_ok THEN 1 ELSE 0 END) / COUNT(*) >= 0.99
         )
         THEN 'PASS' ELSE 'WARN' END                                        AS status
FROM dim_company AS c
JOIN fact_financials AS f USING (stock_code, fiscal_year)
WHERE f.bs_rel_gap IS NOT NULL;
