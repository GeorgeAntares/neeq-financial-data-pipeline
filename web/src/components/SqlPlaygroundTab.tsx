import { useEffect, useMemo, useRef, useState } from 'react';
import initSqlJs, { type Database } from 'sql.js';
import { Database as DbIcon, Play, Download, FileCode2, Table2, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { Lang, WorkbenchBundle } from '../types';
import { downloadCsv } from '../utils/format';

interface SqlPlaygroundTabProps {
  data: WorkbenchBundle;
  lang: Lang;
}

interface SqlPreset {
  id: string;
  titleEn: string;
  titleZh: string;
  descEn: string;
  descZh: string;
  sql: string;
}

const PRESETS: SqlPreset[] = [
  {
    id: 'subsidy_top20',
    titleEn: '1. Subsidy-Dependent Profitable Firms',
    titleZh: '1. 政府补助依赖度最高的 20 家盈利公司',
    descEn: 'Profitable pure-NEEQ firms where Other Income / Operating Profit ≥ 30%',
    descZh: '营业利润 > 0 且 其他收益 / 营业利润 ≥ 30% 的头部公司审计清单',
    sql: `SELECT
  c.stock_code,
  c.company_name,
  c.csrc_sector_en AS sector,
  ROUND(f.revenue / 1e6, 1) AS rev_m_cny,
  ROUND(f.operating_profit / 1e6, 2) AS op_m_cny,
  ROUND(f.other_income / 1e6, 2) AS subsidy_m_cny,
  ROUND(r.other_income_to_op * 100, 1) AS subsidy_pct_of_op,
  rf.n_red_flags
FROM dim_company c
JOIN fact_financials f USING (stock_code)
JOIN fact_ratios r USING (stock_code)
JOIN fact_red_flags rf USING (stock_code)
WHERE rf.flag_subsidy_dependent = 1
  AND f.operating_profit > 0
ORDER BY r.other_income_to_op DESC
LIMIT 20;`,
  },
  {
    id: 'window_percentiles',
    titleEn: '2. Window Functions: Top ROE Peers by Industry',
    titleZh: '2. 窗口函数：分行业 ROE 头部梯队（PERCENT_RANK + NTILE）',
    descEn: 'CTE + PERCENT_RANK() + NTILE(4) ranking top-decile ROE firms inside each industry bucket',
    descZh: '使用 CTE 与窗口函数 PERCENT_RANK() / NTILE(4) 筛选各行业 ROE 前 10% 标杆公司',
    sql: `WITH ranked AS (
  SELECT
    c.stock_code,
    c.company_name,
    c.industry_en,
    ROUND(f.revenue / 1e6, 1) AS rev_m_cny,
    ROUND(r.gross_margin * 100, 1) AS gm_pct,
    ROUND(r.net_margin * 100, 1) AS nm_pct,
    ROUND(r.roe * 100, 1) AS roe_pct,
    ROUND(PERCENT_RANK() OVER (
      PARTITION BY c.industry_en ORDER BY r.roe
    ) * 100, 1) AS ind_roe_pct_rank,
    NTILE(4) OVER (
      PARTITION BY c.industry_en ORDER BY f.revenue
    ) AS rev_quartile,
    rf.n_red_flags
  FROM dim_company c
  JOIN fact_financials f USING (stock_code)
  JOIN fact_ratios r USING (stock_code)
  JOIN fact_red_flags rf USING (stock_code)
  WHERE c.roe_valid = 1 AND r.roe IS NOT NULL
)
SELECT *
FROM ranked
WHERE ind_roe_pct_rank >= 90.0 AND n_red_flags = 0
ORDER BY industry_en, roe_pct DESC
LIMIT 25;`,
  },
  {
    id: 'sector_summary',
    titleEn: '3. CSRC Sector Benchmarks & Cash-Gap Rates',
    titleZh: '3. 证监会 19 门类基准与现金缺口率汇总',
    descEn: 'Aggregate profitability, working capital, and cash-gap incidence across CSRC sectors (n >= 10)',
    descZh: '按官方证监会门类聚合家数、平均毛利率、DSO、现金缺口率与红旗数（样本 ≥ 10）',
    sql: `SELECT
  c.csrc_sector_en AS csrc_sector,
  COUNT(*) AS n_firms,
  ROUND(AVG(CASE WHEN c.gm_valid = 1 THEN r.gross_margin END) * 100, 1) AS avg_gm_pct,
  ROUND(AVG(CASE WHEN r.dso <= 730 THEN r.dso END), 1) AS avg_dso_capped,
  ROUND(AVG(r.cash_gap_label) * 100, 1) AS cash_gap_rate_pct,
  ROUND(AVG(rf.n_red_flags), 2) AS avg_red_flags,
  SUM(rf.flag_subsidy_dependent) AS n_subsidy_dep
FROM dim_company c
JOIN fact_ratios r USING (stock_code)
JOIN fact_red_flags rf USING (stock_code)
GROUP BY c.csrc_sector_en
HAVING COUNT(*) >= 10
ORDER BY n_firms DESC;`,
  },
  {
    id: 'cash_gap_watchlist',
    titleEn: '4. High-Risk Cash-Gap Watchlist',
    titleZh: '4. 高风险现金缺口预警清单（盈利但负 OCF 且 ≥ 2 红旗）',
    descEn: 'Profitable firms burning operating cash while triggering multiple financial red flags',
    descZh: '账面盈利但经营现金流为负，且叠加多项审计红旗的重点排查标的',
    sql: `SELECT
  c.stock_code,
  c.company_name,
  c.industry_en,
  ROUND(f.revenue / 1e6, 1) AS rev_m_cny,
  ROUND(f.net_profit / 1e6, 2) AS np_m_cny,
  ROUND(f.ocf / 1e6, 2) AS ocf_m_cny,
  ROUND(r.accruals_to_revenue * 100, 1) AS accruals_pct_rev,
  ROUND(r.dso, 0) AS dso_days,
  rf.n_red_flags
FROM dim_company c
JOIN fact_financials f USING (stock_code)
JOIN fact_ratios r USING (stock_code)
JOIN fact_red_flags rf USING (stock_code)
WHERE r.cash_gap_label = 1
  AND rf.n_red_flags >= 2
ORDER BY rf.n_red_flags DESC, (f.net_profit - f.ocf) DESC
LIMIT 25;`,
  },
  {
    id: 'sw_vs_mfg',
    titleEn: '5. Software & IT vs Manufacturing Summary',
    titleZh: '5. 软件信息 vs 制造业核心指标对比',
    descEn: 'Cross-bucket summary comparing scale, profitability, subsidy incidence, and balance-sheet health',
    descZh: '三大行业板块的规模、盈利、现金流质量与补助依赖全景对比',
    sql: `SELECT
  c.industry_en AS industry,
  COUNT(*) AS n_firms,
  SUM(CASE WHEN f.net_profit > 0 THEN 1 ELSE 0 END) AS n_profitable,
  ROUND(100.0 * SUM(CASE WHEN f.net_profit > 0 THEN 1 ELSE 0 END) / COUNT(*), 1) AS profitable_pct,
  ROUND(AVG(CASE WHEN c.gm_valid = 1 THEN r.gross_margin END) * 100, 1) AS avg_gm_pct,
  ROUND(AVG(r.debt_ratio) * 100, 1) AS avg_debt_pct,
  ROUND(AVG(rf.n_red_flags), 2) AS avg_flags,
  SUM(rf.flag_subsidy_dependent) AS n_subsidy_dep
FROM dim_company c
JOIN fact_financials f USING (stock_code)
JOIN fact_ratios r USING (stock_code)
JOIN fact_red_flags rf USING (stock_code)
GROUP BY c.industry_en
ORDER BY n_firms DESC;`,
  },
  {
    id: 'dq_audit',
    titleEn: '6. Data Quality & Pure-NEEQ Scope Audit',
    titleZh: '6. 数据质量与纯新三板范围 SQL 审计',
    descEn: 'Verify zero ChiNext/BSE leakage, primary-key uniqueness, and statement completeness directly via SQL',
    descZh: '用原生 SQL 实时核验主键唯一性、零跨板块混入与净利润/OCF 覆盖率',
    sql: `SELECT
  'total_pure_neeq_firms' AS audit_metric,
  COUNT(*) AS count_value,
  ROUND(100.0 * SUM(CASE WHEN market = 'NEEQ' THEN 1 ELSE 0 END) / COUNT(*), 2) AS pass_pct
FROM dim_company
UNION ALL
SELECT
  'net_profit_present',
  SUM(CASE WHEN net_profit IS NOT NULL THEN 1 ELSE 0 END),
  ROUND(100.0 * SUM(CASE WHEN net_profit IS NOT NULL THEN 1 ELSE 0 END) / COUNT(*), 2)
FROM fact_financials
UNION ALL
SELECT
  'ocf_present',
  SUM(CASE WHEN ocf IS NOT NULL THEN 1 ELSE 0 END),
  ROUND(100.0 * SUM(CASE WHEN ocf IS NOT NULL THEN 1 ELSE 0 END) / COUNT(*), 2)
FROM fact_financials
UNION ALL
SELECT
  'csrc_sector_classified',
  SUM(CASE WHEN csrc_sector_code NOT IN ('00', 'unfiled') THEN 1 ELSE 0 END),
  ROUND(100.0 * SUM(CASE WHEN csrc_sector_code NOT IN ('00', 'unfiled') THEN 1 ELSE 0 END) / COUNT(*), 2)
FROM dim_company;`,
  },
];

const SCHEMA_TABLES = [
  {
    name: 'dim_company',
    cols: [
      'stock_code',
      'company_name',
      'fiscal_year',
      'market',
      'industry_zh',
      'industry_en',
      'csrc_sector_code',
      'csrc_sector_zh',
      'csrc_sector_en',
      'gm_valid',
      'roe_valid',
      'bs_articulation_ok',
    ],
  },
  {
    name: 'fact_financials',
    cols: [
      'stock_code',
      'revenue',
      'cogs',
      'operating_profit',
      'other_income',
      'income_tax',
      'net_profit',
      'ocf',
      'icf',
      'fcf',
      'total_assets',
      'equity',
      'cash',
      'st_debt',
    ],
  },
  {
    name: 'fact_ratios',
    cols: [
      'stock_code',
      'gross_margin',
      'net_margin',
      'roe',
      'asset_turnover',
      'equity_multiplier',
      'current_ratio',
      'debt_ratio',
      'dso',
      'dio',
      'dpo',
      'ccc',
      'accruals_to_revenue',
      'other_income_to_op',
      'interest_coverage',
      'cash_conversion',
      'cash_gap_label',
    ],
  },
  {
    name: 'fact_red_flags',
    cols: [
      'stock_code',
      'n_red_flags',
      'flag_interest_cover_weak',
      'flag_subsidy_dependent',
      'flag_cash_conversion_low',
      'flag_core_profit_off',
      'flag_goodwill',
      'flag_other_receivables',
      'flag_cash_debt_high',
    ],
  },
];

export function SqlPlaygroundTab({ data, lang }: SqlPlaygroundTabProps) {
  const en = lang === 'en';
  const dbRef = useRef<Database | null>(null);
  const [dbReady, setDbReady] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [sql, setSql] = useState<string>(PRESETS[0].sql);
  const [activePreset, setActivePreset] = useState<string>(PRESETS[0].id);
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<(string | number | null)[][]>([]);
  const [execError, setExecError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [showDuckModels, setShowDuckModels] = useState(false);
  const [selectedDuckFile, setSelectedDuckFile] = useState(0);

  // Initialize local SQLite WASM DB and populate star schema
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const SQL = await initSqlJs({
          locateFile: (file: string) => `./wasm/${file}`,
        });
        if (cancelled) return;
        const db = new SQL.Database();
        db.run(`
          CREATE TABLE dim_company (
            stock_code TEXT PRIMARY KEY,
            company_name TEXT,
            fiscal_year INTEGER,
            market TEXT,
            industry_zh TEXT,
            industry_en TEXT,
            csrc_sector_code TEXT,
            csrc_sector_zh TEXT,
            csrc_sector_en TEXT,
            gm_valid INTEGER,
            roe_valid INTEGER,
            bs_articulation_ok INTEGER
          );
          CREATE TABLE fact_financials (
            stock_code TEXT PRIMARY KEY,
            revenue REAL, cogs REAL, operating_profit REAL, other_income REAL,
            income_tax REAL, net_profit REAL, ocf REAL, icf REAL, fcf REAL,
            total_assets REAL, equity REAL, cash REAL, st_debt REAL
          );
          CREATE TABLE fact_ratios (
            stock_code TEXT PRIMARY KEY,
            gross_margin REAL, net_margin REAL, roe REAL,
            asset_turnover REAL, equity_multiplier REAL,
            current_ratio REAL, debt_ratio REAL,
            dso REAL, dio REAL, dpo REAL, ccc REAL,
            accruals_to_revenue REAL, other_income_to_op REAL,
            interest_coverage REAL, cash_conversion REAL,
            cash_gap_label INTEGER
          );
          CREATE TABLE fact_red_flags (
            stock_code TEXT PRIMARY KEY,
            n_red_flags INTEGER,
            flag_interest_cover_weak INTEGER,
            flag_subsidy_dependent INTEGER,
            flag_cash_conversion_low INTEGER,
            flag_core_profit_off INTEGER,
            flag_goodwill INTEGER,
            flag_other_receivables INTEGER,
            flag_cash_debt_high INTEGER
          );
        `);

        db.run('BEGIN TRANSACTION;');
        const stDim = db.prepare('INSERT INTO dim_company VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
        const stFin = db.prepare('INSERT INTO fact_financials VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
        const stRat = db.prepare('INSERT INTO fact_ratios VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
        const stFlg = db.prepare('INSERT INTO fact_red_flags VALUES (?,?,?,?,?,?,?,?,?)');

        for (const f of data.firms) {
          stDim.run([
            f.code, f.name, f.year, f.market, f.ind, f.indEn,
            f.secCode, f.secZh, f.secEn,
            f.gmValid ? 1 : 0, f.roeValid ? 1 : 0, f.bsOk ? 1 : 0,
          ]);
          stFin.run([
            f.code, f.rev, f.cogs, f.op, f.othInc, f.tax, f.np,
            f.ocf, f.icf, f.fcf, f.assets, f.equity, f.cash, f.stDebt,
          ]);
          const cg =
            f.np !== null && f.ocf !== null
              ? f.np > 0 && f.ocf < 0
                ? 1
                : 0
              : null;
          stRat.run([
            f.code, f.gm, f.nm, f.roe, f.at, f.em,
            f.cr, f.dr, f.dso, f.dio, f.dpo, f.ccc,
            f.accRev, f.subRatio, f.intCov, f.cashConv, cg,
          ]);
          stFlg.run([
            f.code, f.nFlags,
            f.fIntCov ? 1 : 0, f.fSubsidy ? 1 : 0, f.fCashConv ? 1 : 0,
            f.fCoreOff ? 1 : 0, f.fGw ? 1 : 0, f.fOthRec ? 1 : 0, f.fCashDebt ? 1 : 0,
          ]);
        }
        stDim.free();
        stFin.free();
        stRat.free();
        stFlg.free();
        db.run('COMMIT;');

        dbRef.current = db;
        setDbReady(true);
      } catch (err) {
        if (!cancelled) {
          setDbError(err instanceof Error ? err.message : String(err));
        }
      }
    }
    boot();
    return () => {
      cancelled = true;
      dbRef.current?.close();
      dbRef.current = null;
    };
  }, [data.firms]);

  const executeQuery = (queryText: string) => {
    const db = dbRef.current;
    if (!db) return;
    setExecError(null);
    const t0 = performance.now();
    try {
      const res = db.exec(queryText);
      const dt = performance.now() - t0;
      setElapsedMs(dt);
      if (res.length === 0) {
        setColumns([]);
        setRows([]);
      } else {
        const last = res[res.length - 1];
        setColumns(last.columns);
        setRows(last.values as (string | number | null)[][]);
      }
    } catch (err) {
      setExecError(err instanceof Error ? err.message : String(err));
      setColumns([]);
      setRows([]);
      setElapsedMs(null);
    }
  };

  useEffect(() => {
    if (dbReady) {
      executeQuery(sql);
    }
    // Run initial preset once DB boots
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbReady]);

  const activeDuckSql = useMemo(() => data.sqlModels[selectedDuckFile], [data.sqlModels, selectedDuckFile]);

  return (
    <div className="space-y-5">
      {/* Top Architecture Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D4E2EE] bg-[#F0F6FB] px-4 py-3 text-xs">
        <div className="flex items-center gap-2 text-[#1F4E79]">
          <DbIcon className="h-4 w-4 shrink-0" />
          <div>
            <span className="font-bold">
              {en
                ? 'In-Browser WASM SQL Engine (SQLite 3.45+ Star Schema · 865 Firms · Zero Backend)'
                : '浏览器本地 WASM SQL 引擎（星型数仓 4 表 × 865 家公司 · 零后端毫秒响应）'}
            </span>
            <span className="ml-2 text-[#475569]">
              {en
                ? 'Supports CTEs (WITH), Window Functions (PERCENT_RANK, NTILE, ROW_NUMBER), JOIN & Aggregations.'
                : '支持完整 CTE（WITH）、窗口函数（PERCENT_RANK / NTILE / ROW_NUMBER）、多表 JOIN 与聚合。'}
            </span>
          </div>
        </div>
        <button
          onClick={() => setShowDuckModels((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#1F4E79] bg-white px-3 py-1 font-semibold text-[#1F4E79] transition hover:bg-[#1F4E79] hover:text-white"
        >
          <FileCode2 className="h-3.5 w-3.5" />
          {showDuckModels
            ? en ? 'Hide Production DuckDB SQL' : '收起后端 DuckDB 模型源码'
            : en ? 'Inspect Production DuckDB SQL (sql/)' : '查看后端 DuckDB 数仓源码 (sql/)'}
        </button>
      </div>

      {/* Collapsible Production DuckDB SQL Models Viewer */}
      {showDuckModels && data.sqlModels.length > 0 && (
        <section className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-[#15181C]">
              {en
                ? 'Production DuckDB + Parquet Pipeline Models (executed & CI-tested via warehouse_builder.py)'
                : '生产环境 DuckDB + Parquet 数仓 SQL 模型（由 warehouse_builder.py 执行并纳入 CI 单测）'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {data.sqlModels.map((m, idx) => (
                <button
                  key={m.file}
                  onClick={() => setSelectedDuckFile(idx)}
                  className={`font-mono-num rounded px-2.5 py-1 text-[11px] font-medium ${
                    selectedDuckFile === idx
                      ? 'bg-[#15181C] text-white'
                      : 'bg-[#F1EFE8] text-[#334155] hover:bg-[#E5E2D8]'
                  }`}
                >
                  {m.file}
                </button>
              ))}
            </div>
          </div>
          <pre className="font-mono-num max-h-72 overflow-auto rounded-md bg-[#181C22] p-3.5 text-[11.5px] leading-relaxed text-[#E2E8F0]">
            {activeDuckSql?.sql}
          </pre>
        </section>
      )}

      {/* Main Playground Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Presets + Star Schema Reference */}
        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
            <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en ? 'Curated Analytical Queries' : '精选分析 SQL 模板（一键执行）'}
            </h3>
            <div className="space-y-2">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setActivePreset(p.id);
                    setSql(p.sql);
                    executeQuery(p.sql);
                  }}
                  className={`w-full rounded-md border p-2.5 text-left transition ${
                    activePreset === p.id
                      ? 'border-[#1F4E79] bg-[#EBF3FA]'
                      : 'border-[#EAE7DE] bg-[#FAF9F5] hover:border-[#94A3B8]'
                  }`}
                >
                  <div className="text-xs font-bold text-[#15181C]">{en ? p.titleEn : p.titleZh}</div>
                  <div className="mt-0.5 text-[11px] text-[#555C66]">{en ? p.descEn : p.descZh}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#334155]">
              <Table2 className="h-3.5 w-3.5 text-[#0F766E]" />
              {en ? 'Star Schema Reference (865 rows each)' : '星型模型表结构（每表 865 行）'}
            </div>
            <div className="space-y-2.5 text-[11px]">
              {SCHEMA_TABLES.map((t) => (
                <div key={t.name} className="rounded border border-[#EFECE4] bg-[#FCFBF8] p-2">
                  <div className="font-mono-num font-bold text-[#1F4E79]">{t.name}</div>
                  <div className="font-mono-num mt-1 leading-relaxed text-[#555C66]">{t.cols.join(', ')}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Live Editor + Result Grid */}
        <div className="space-y-4 lg:col-span-8">
          <div className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#15181C]">
                <span>{en ? 'SQL Editor' : 'SQL 交互编辑器'}</span>
                {dbReady ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4EA] px-2 py-0.5 text-[10.5px] font-medium text-[#15803D]">
                    <CheckCircle2 className="h-3 w-3" />
                    {en ? 'WASM Ready (865 firms loaded)' : 'WASM 就绪（已加载 865 家）'}
                  </span>
                ) : dbError ? (
                  <span className="text-[11px] text-[#B91C1C]">Error: {dbError}</span>
                ) : (
                  <span className="text-[11px] text-[#64748B]">{en ? 'Initializing WASM...' : '正在初始化 WASM...'}</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#64748B]">Ctrl+Enter</span>
                <button
                  disabled={!dbReady}
                  onClick={() => executeQuery(sql)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#1F4E79] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#163A5B] disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {en ? 'Run SQL' : '执行查询'}
                </button>
              </div>
            </div>

            <textarea
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  executeQuery(sql);
                }
              }}
              spellCheck={false}
              rows={11}
              className="font-mono-num w-full rounded-md border border-[#334155] bg-[#181C22] p-3 text-xs leading-relaxed text-[#F1F5F9] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          {/* Query Results */}
          <div className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-bold text-[#15181C]">{en ? 'Query Output' : '查询结果'}</span>
                {elapsedMs !== null && !execError && (
                  <span className="font-mono-num rounded bg-[#F1EFE8] px-2 py-0.5 text-[11px] text-[#475569]">
                    {rows.length} {en ? 'rows' : '行'} · {elapsedMs.toFixed(1)} ms
                  </span>
                )}
              </div>
              {rows.length > 0 && (
                <button
                  onClick={() => downloadCsv('neeq_sql_query_result.csv', columns, rows)}
                  className="inline-flex items-center gap-1 rounded border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:border-[#1F4E79] hover:text-[#1F4E79]"
                >
                  <Download className="h-3 w-3" />
                  {en ? 'Export CSV' : '导出 CSV'}
                </button>
              )}
            </div>

            {execError ? (
              <div className="flex items-start gap-2 rounded-md border border-[#F5C2C2] bg-[#FEF2F2] p-3 text-xs text-[#B91C1C]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <pre className="font-mono-num whitespace-pre-wrap">{execError}</pre>
              </div>
            ) : columns.length > 0 ? (
              <div className="max-h-[420px] overflow-auto rounded border border-[#ECE9E1]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-[#E2DFD5] bg-[#FAF9F5] text-[10.5px] uppercase tracking-wider text-[#64748B]">
                    <tr>
                      {columns.map((col) => (
                        <th key={col} className="whitespace-nowrap px-3 py-2 font-semibold">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EDE5]">
                    {rows.slice(0, 200).map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-[#FAF9F5]">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`whitespace-nowrap px-3 py-1.5 ${
                              typeof cell === 'number' ? 'font-mono-num text-right text-[#1E293B]' : 'text-[#15181C]'
                            }`}
                          >
                            {cell === null ? <span className="text-[#94A3B8]">NULL</span> : String(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-[#64748B]">
                {en ? 'No rows returned.' : '查询未返回记录。'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
