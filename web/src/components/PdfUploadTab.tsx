import { useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsOption } from 'echarts';
import {
  Upload,
  Server,
  CheckCircle2,
  AlertCircle,
  MinusCircle,
  Download,
  RefreshCw,
  Terminal,
  Copy,
  Check,
  ExternalLink,
  FileText,
  Sparkles,
  Globe,
  FileSpreadsheet,
} from 'lucide-react';
import type { FirmRecord, Lang, SimilarPeer, WorkbenchBundle } from '../types';
import { EChart } from './EChart';
import {
  downloadClientExcelTemplate,
  parseFileInBrowser,
} from '../utils/clientParser';
import {
  computeLogitRisk,
  currencySymbol,
  downloadCsv,
  firmToModelInputs,
  flagMeta,
  fmtMoney,
  fmtNum,
  fmtPct,
  industryLabel,
} from '../utils/format';

interface PdfUploadTabProps {
  data: WorkbenchBundle;
  lang: Lang;
}

interface HealthInfo {
  status: string;
  version: string;
  corpusFirms: number;
  modelLoaded: boolean;
  maxUploadMb: number;
  supportedFormats?: string[];
}

interface StatementPreview {
  present: boolean;
  nRows: number;
  columns: string[];
  rows: (string | number | null)[][];
}

interface AnalyzeResponse {
  meta: {
    filename: string;
    stockCode: string;
    companyName: string;
    fiscalYear: number;
    market: string;
    pageCount: number;
    parseMs: number;
    csrcLetter: string | null;
    sectorCode: string;
    sectorZh: string;
    sectorEn: string;
    industryZh: string;
    industryEn: string;
    sourceFormat?: string;
    currency?: string;
    standard?: string;
    unitLabel?: string;
    unitMultiplier?: number;
    engineMode?: 'browser' | 'fastapi' | 'offline-preview';
  };
  firm: FirmRecord;
  statements: Record<'balance_sheet' | 'income_statement' | 'cash_flow', StatementPreview>;
  riskPrediction: {
    probability: number;
    logOdds: number;
    riskTier: string;
    riskTierZh: string;
    intercept: number;
    prevalence: number;
    contributions: {
      feature: string;
      labelEn: string;
      labelZh: string;
      rawVal: number;
      zScore: number;
      contribution: number;
    }[];
  } | null;
  similarPeers?: SimilarPeer[];
  warnings: string[];
}

const FLAG_SPECS: { field: keyof FirmRecord; key: string; metric: (f: FirmRecord) => string }[] = [
  { field: 'fIntCov', key: 'flag_interest_cover_weak', metric: (f) => (f.intCov !== null ? `${f.intCov.toFixed(1)}×` : '—') },
  { field: 'fSubsidy', key: 'flag_subsidy_dependent', metric: (f) => fmtPct(f.subRatio) },
  { field: 'fCashConv', key: 'flag_cash_conversion_low', metric: (f) => fmtPct(f.cashConv) },
  { field: 'fCoreOff', key: 'flag_core_profit_off', metric: (f) => fmtPct(f.coreRatio) },
  { field: 'fGw', key: 'flag_goodwill', metric: (f) => fmtPct(f.gwA) },
  { field: 'fOthRec', key: 'flag_other_receivables', metric: (f) => fmtPct(f.othRecA) },
  {
    field: 'fCashDebt',
    key: 'flag_cash_debt_high',
    metric: (f) => (f.cashA !== null && f.stDebtA !== null ? `${(f.cashA * 100).toFixed(0)}% / ${(f.stDebtA * 100).toFixed(0)}%` : '—'),
  },
];

const QUICK_US_TICKERS = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'META'];

function guessDefaultApiBase(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8000';
  const { hostname, port } = window.location;
  if (!hostname.endsWith('github.io') && port !== '5173' && port !== '4173') {
    return window.location.origin;
  }
  return 'http://127.0.0.1:8000';
}

export function PdfUploadTab({ data, lang }: PdfUploadTabProps) {
  const en = lang === 'en';
  const [apiBase, setApiBase] = useState<string>(guessDefaultApiBase);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyMsg, setBusyMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [tickerInput, setTickerInput] = useState('AAPL');
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [stmtTab, setStmtTab] = useState<'income_statement' | 'balance_sheet' | 'cash_flow'>('income_statement');
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const probeHealth = async (base: string) => {
    setChecking(true);
    const cleaned = base.replace(/\/+$/, '');
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 2500);
    try {
      const res = await fetch(`${cleaned}/api/health`, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: HealthInfo = await res.json();
      setHealth(json);
    } catch {
      setHealth(null);
    } finally {
      window.clearTimeout(timer);
      setChecking(false);
    }
  };

  useEffect(() => {
    probeHealth(apiBase);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUploadFile = async (file: File) => {
    setErrorMsg(null);
    const low = file.name.toLowerCase();
    if (!low.endsWith('.pdf') && !low.endsWith('.xlsx') && !low.endsWith('.xlsm') && !low.endsWith('.xls') && !low.endsWith('.csv')) {
      setErrorMsg(en ? 'Supported formats: .pdf, .xlsx, .xls, .csv.' : '仅支持 .pdf、.xlsx、.xls、.csv 格式的财报文件。');
      return;
    }
    setBusy(true);
    setBusyMsg(
      health
        ? low.endsWith('.pdf')
          ? en ? 'Parsing PDF via Python FastAPI engine (2–7s)...' : '正在通过本地 Python 引擎解析 PDF 三大表（约 2–7 秒）...'
          : en ? 'Normalizing Excel / CSV via Python FastAPI...' : '正在通过本地 Python 引擎解析 Excel / CSV...'
        : low.endsWith('.pdf')
          ? en ? 'Parsing PDF locally in browser (PDF.js · zero upload)...' : '正在浏览器本地解析 PDF 三大表（PDF.js · 免后端）...'
          : en ? 'Parsing Excel / CSV locally in browser (SheetJS)...' : '正在浏览器本地解析 Excel / CSV 三大表（SheetJS）...'
    );
    try {
      if (health) {
        const form = new FormData();
        form.append('file', file);
        const cleaned = apiBase.replace(/\/+$/, '');
        const res = await fetch(`${cleaned}/api/analyze-file`, {
          method: 'POST',
          body: form,
        });
        if (!res.ok) {
          let detail = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson.detail) detail = String(errJson.detail);
          } catch {
            // ignore
          }
          throw new Error(detail);
        }
        const json: AnalyzeResponse = await res.json();
        json.meta.engineMode = 'fastapi';
        setResult(json);
        setStmtTab('income_statement');
      } else {
        const parsed = await parseFileInBrowser(file, data);
        setResult(parsed);
        setStmtTab(parsed.statements.income_statement.nRows > 0 ? 'income_statement' : parsed.statements.balance_sheet.nRows > 0 ? 'balance_sheet' : 'cash_flow');
      }
    } catch (err) {
      // If FastAPI failed due to connection drop, fall back cleanly to in-browser engine
      if (health) {
        try {
          const parsed = await parseFileInBrowser(file, data);
          parsed.warnings.unshift(
            en
              ? 'FastAPI server became unreachable — seamlessly fell back to the In-Browser Engine (PDF.js + SheetJS).'
              : '本地后端连接中断，已自动切换为浏览器本地解析引擎（PDF.js + SheetJS）。'
          );
          setResult(parsed);
          setStmtTab('income_statement');
          return;
        } catch {
          // surface original error below
        }
      }
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setBusyMsg('');
    }
  };

  const handleFetchSec = async (tickerRaw: string) => {
    const tk = tickerRaw.trim().toUpperCase();
    if (!tk) return;
    setErrorMsg(null);
    setTickerInput(tk);
    setBusy(true);
    setBusyMsg(en ? `Fetching SEC EDGAR 10-K XBRL for ${tk}...` : `正在拉取 ${tk} 的 SEC EDGAR 官方 10-K XBRL 财报...`);
    try {
      const cleaned = apiBase.replace(/\/+$/, '');
      const res = await fetch(`${cleaned}/api/sec/${encodeURIComponent(tk)}`);
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson.detail) detail = String(errJson.detail);
        } catch {
          // ignore
        }
        throw new Error(detail);
      }
      const json: AnalyzeResponse = await res.json();
      setResult(json);
      setStmtTab('income_statement');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setBusyMsg('');
    }
  };

  const loadOfflinePreview = (kind: 'neeq' | 'aapl') => {
    setErrorMsg(null);
    if (kind === 'aapl') {
      // Static illustrative US GAAP 10-K preview (Apple FY2024 published SEC 10-K numbers)
      const aaplFirm: FirmRecord = {
        code: 'AAPL',
        name: 'Apple Inc.',
        year: 2024,
        market: 'US',
        ind: '软件信息',
        indEn: 'Software & IT',
        secCode: 'unfiled',
        secZh: '美股 SEC 10-K',
        secEn: 'US Equity (SEC 10-K)',
        rev: 391035e6,
        logRev: 11.5922,
        cogs: 210352e6,
        sExp: null,
        aExp: 26097e6,
        rdExp: 31370e6,
        fExp: null,
        othInc: null,
        op: 123216e6,
        tax: 29749e6,
        np: 93736e6,
        ocf: 118254e6,
        icf: 2935e6,
        fcf: -121983e6,
        assets: 364980e6,
        equity: 56950e6,
        cash: 29943e6,
        stDebt: 20879e6,
        ar: 33410e6,
        inv: 7286e6,
        gm: 0.4621,
        opm: 0.3151,
        nm: 0.2397,
        roe: 1.5741,
        at: 1.09,
        em: 6.02,
        cr: 0.87,
        qr: 0.82,
        dr: 0.844,
        arRev: 0.0854,
        invRev: 0.0186,
        dso: 31.2,
        dio: 12.6,
        dpo: 119.6,
        ccc: -75.8,
        accRev: -0.0627,
        ocfRev: 0.3024,
        revYoy: 0.0202,
        cashConv: null,
        coreRatio: null,
        subRatio: null,
        intCov: null,
        othRecA: null,
        gwA: null,
        cashA: 0.082,
        stDebtA: 0.057,
        gmValid: true,
        roeValid: true,
        bsOk: true,
        npTrunc: false,
        gmPct: null,
        roePct: null,
        dsoPct: null,
        revQ: null,
        nFlags: 0,
        fCashDebt: false,
        fOthRec: false,
        fGw: false,
        fCoreOff: false,
        fSubsidy: false,
        fCashConv: false,
        fIntCov: false,
      };
      const sim = data.model ? computeLogitRisk(data.model, firmToModelInputs(aaplFirm, data.model)) : null;
      setResult({
        meta: {
          filename: 'SEC EDGAR 10-K XBRL · CIK 0000320193 (Offline Preview)',
          stockCode: 'AAPL',
          companyName: 'Apple Inc.',
          fiscalYear: 2024,
          market: 'US',
          pageCount: 3,
          parseMs: 420,
          csrcLetter: null,
          sectorCode: 'unfiled',
          sectorZh: '美股 SEC 10-K',
          sectorEn: 'US Equity (SEC 10-K)',
          industryZh: '软件信息',
          industryEn: 'Software & IT',
          sourceFormat: 'sec_edgar',
          currency: 'USD',
          standard: 'US_GAAP',
          unitLabel: 'USD',
          unitMultiplier: 1,
        },
        firm: aaplFirm,
        statements: {
          income_statement: {
            present: true,
            nRows: 7,
            columns: ['Line Item', 'FY2024 (USD)', 'FY2023 (USD)'],
            rows: [
              ['Total Revenue', 391035000000, 383285000000],
              ['Cost of Revenue', 210352000000, 214137000000],
              ['Research and Development', 31370000000, 29915000000],
              ['Selling, General and Administrative', 26097000000, 24932000000],
              ['Operating Income', 123216000000, 114301000000],
              ['Provision for Income Taxes', 29749000000, 16741000000],
              ['Net Income', 93736000000, 96995000000],
            ],
          },
          balance_sheet: {
            present: true,
            nRows: 6,
            columns: ['Line Item', 'FY2024 (USD)', 'FY2023 (USD)'],
            rows: [
              ['Cash and Cash Equivalents', 29943000000, 29965000000],
              ['Accounts Receivable', 33410000000, 29508000000],
              ['Inventories', 7286000000, 6331000000],
              ['Total Assets', 364980000000, 352583000000],
              ['Total Liabilities', 308030000000, 290437000000],
              ["Total Stockholders' Equity", 56950000000, 62146000000],
            ],
          },
          cash_flow: {
            present: true,
            nRows: 3,
            columns: ['Line Item', 'FY2024 (USD)', 'FY2023 (USD)'],
            rows: [
              ['Net Cash Provided by Operating Activities', 118254000000, 110543000000],
              ['Net Cash Provided by Investing Activities', 2935000000, 3705000000],
              ['Net Cash Used in Financing Activities', -121983000000, -108488000000],
            ],
          },
        },
        riskPrediction:
          sim && data.model
            ? {
                probability: Number(sim.probability.toFixed(4)),
                logOdds: Number(sim.logOdds.toFixed(4)),
                riskTier: sim.probability >= 0.65 ? 'Elevated Cash-Gap Risk' : sim.probability >= 0.45 ? 'Moderate Watch' : 'Low Cash-Gap Risk',
                riskTierZh: sim.probability >= 0.65 ? '高现金缺口风险' : sim.probability >= 0.45 ? '中等关注区间' : '低现金缺口风险',
                intercept: data.model.logitIntercept,
                prevalence: data.model.prevalence,
                contributions: sim.contributions,
              }
            : null,
        warnings: [
          en
            ? 'Offline US GAAP 10-K preview (Apple FY2024). Connect FastAPI / Docker to query any live US ticker via SEC EDGAR.'
            : '当前为美股 US GAAP 10-K 离线示例（Apple FY2024）；连接本地 FastAPI / Docker 后可实时查询任意美股代码。',
        ],
      });
      return;
    }

    const sample = data.firms.find((f) => f.code === '839944') ?? data.firms[0];
    if (!sample) return;
    const sim = data.model ? computeLogitRisk(data.model, firmToModelInputs(sample, data.model)) : null;
    const prob = sim?.probability ?? 0.432;
    setResult({
      meta: {
        filename: `${sample.code}_${sample.name}_2025年年度报告.pdf (Offline Preview)`,
        stockCode: sample.code,
        companyName: sample.name,
        fiscalYear: sample.year,
        market: sample.market,
        pageCount: 129,
        parseMs: 2140,
        csrcLetter: 'C',
        sectorCode: sample.secCode,
        sectorZh: sample.secZh,
        sectorEn: sample.secEn,
        industryZh: sample.ind,
        industryEn: sample.indEn,
        sourceFormat: 'pdf',
        currency: 'CNY',
        standard: 'CAS',
        unitLabel: '元',
        unitMultiplier: 1,
      },
      firm: sample,
      statements: {
        income_statement: {
          present: true,
          nRows: 10,
          columns: ['项目', '本期金额 (CNY)'],
          rows: [
            ['一、营业总收入', sample.rev],
            ['其中：营业成本', sample.cogs],
            ['销售费用', sample.sExp],
            ['管理费用', sample.aExp],
            ['研发费用', sample.rdExp],
            ['财务费用', sample.fExp],
            ['加：其他收益', sample.othInc],
            ['三、营业利润', sample.op],
            ['减：所得税费用', sample.tax],
            ['五、净利润', sample.np],
          ],
        },
        balance_sheet: {
          present: true,
          nRows: 6,
          columns: ['项目', '期末余额 (CNY)'],
          rows: [
            ['货币资金', sample.cash],
            ['应收账款', sample.ar],
            ['存货', sample.inv],
            ['资产总计', sample.assets],
            ['短期有息负债', sample.stDebt],
            ['归属于母公司所有者权益合计', sample.equity],
          ],
        },
        cash_flow: {
          present: true,
          nRows: 3,
          columns: ['项目', '本期金额 (CNY)'],
          rows: [
            ['经营活动产生的现金流量净额 (OCF)', sample.ocf],
            ['投资活动产生的现金流量净额 (ICF)', sample.icf],
            ['筹资活动产生的现金流量净额 (FCF)', sample.fcf],
          ],
        },
      },
      riskPrediction:
        sim && data.model
          ? {
              probability: Number(sim.probability.toFixed(4)),
              logOdds: Number(sim.logOdds.toFixed(4)),
              riskTier: prob >= 0.65 ? 'Elevated Cash-Gap Risk' : prob >= 0.45 ? 'Moderate Watch' : 'Low Cash-Gap Risk',
              riskTierZh: prob >= 0.65 ? '高现金缺口风险' : prob >= 0.45 ? '中等关注区间' : '低现金缺口风险',
              intercept: data.model.logitIntercept,
              prevalence: data.model.prevalence,
              contributions: sim.contributions,
            }
          : null,
      warnings: [
        en
          ? 'Offline CAS preview from the FY2025 corpus. Start FastAPI / Docker to parse arbitrary PDF / Excel / CSV files live.'
          : '当前为 CAS 离线示例预览；启动本地 FastAPI 或 Docker 容器后即可拖入任意 PDF / Excel / CSV 实时解析。',
      ],
    });
  };

  const curr = result?.meta.currency ?? 'CNY';
  const sym = currencySymbol(curr);

  // Currency & scale-adaptive P&L Waterfall
  const waterfallOpt: EChartsOption = useMemo(() => {
    const f = result?.firm;
    if (!f || !f.rev) return {};
    const useBillions = Math.abs(f.rev) >= 1e10;
    const scale = useBillions ? 1e9 : 1e6;
    const unitTag = useBillions ? `${sym}B` : `${sym}M`;

    const rev = f.rev / scale;
    const cogs = f.cogs !== null ? -f.cogs / scale : null;
    const gp = cogs !== null ? rev + cogs : null;
    const opex = -((f.sExp ?? 0) + (f.aExp ?? 0) + (f.rdExp ?? 0) + (f.fExp ?? 0)) / scale;
    const oth = f.othInc !== null ? f.othInc / scale : 0;
    const op = f.op !== null ? f.op / scale : null;
    const tax = f.tax !== null ? -f.tax / scale : 0;
    const np = f.np !== null ? f.np / scale : null;

    const steps: { label: string; kind: 'total' | 'delta'; value: number }[] = [
      { label: en ? 'Revenue' : '营收', kind: 'total', value: rev },
    ];
    if (cogs !== null && gp !== null) {
      steps.push({ label: en ? 'COGS' : '成本', kind: 'delta', value: cogs });
      steps.push({ label: en ? 'Gross Profit' : '毛利', kind: 'total', value: gp });
    }
    if (Math.abs(opex) > 0.01) steps.push({ label: en ? 'OpEx' : '期间费用', kind: 'delta', value: opex });
    if (Math.abs(oth) > 0.01) steps.push({ label: en ? 'Other Inc' : '其他收益', kind: 'delta', value: oth });
    if (op !== null) steps.push({ label: en ? 'Op. Profit' : '营业利润', kind: 'total', value: op });
    if (Math.abs(tax) > 0.01) steps.push({ label: en ? 'Tax' : '所得税', kind: 'delta', value: tax });
    if (np !== null) steps.push({ label: en ? 'Net Profit' : '净利润', kind: 'total', value: np });

    const base: number[] = [];
    const bars: { value: number; raw: number; itemStyle: { color: string; borderRadius: number[] } }[] = [];
    let cur = 0;
    for (const st of steps) {
      if (st.kind === 'total') {
        base.push(Number(Math.min(0, st.value).toFixed(2)));
        bars.push({
          value: Number(Math.abs(st.value).toFixed(2)),
          raw: st.value,
          itemStyle: { color: st.value >= 0 ? '#1F4E79' : '#B91C1C', borderRadius: [3, 3, 0, 0] },
        });
        cur = st.value;
      } else {
        const nxt = cur + st.value;
        base.push(Number(Math.min(cur, nxt).toFixed(2)));
        bars.push({
          value: Number(Math.abs(st.value).toFixed(2)),
          raw: st.value,
          itemStyle: { color: st.value >= 0 ? '#0F766E' : '#C2410C', borderRadius: [2, 2, 2, 2] },
        });
        cur = nxt;
      }
    }
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 34, right: 14, bottom: 28, left: 54 },
      xAxis: {
        type: 'category',
        data: steps.map((x) => x.label),
        axisLabel: { fontSize: 10, interval: 0, color: '#334155' },
        axisLine: { lineStyle: { color: '#D6D2C7' } },
      },
      yAxis: {
        type: 'value',
        name: unitTag,
        nameTextStyle: { color: '#64748B', fontSize: 10 },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
        axisLabel: { fontSize: 10, color: '#64748B' },
      },
      series: [
        { type: 'bar', stack: 'w', silent: true, itemStyle: { color: 'transparent' }, data: base },
        {
          type: 'bar',
          stack: 'w',
          barMaxWidth: 32,
          data: bars,
          label: {
            show: true,
            position: 'top',
            fontSize: 9.5,
            fontFamily: 'ui-monospace, monospace',
            formatter: (p: unknown) => {
              const raw = (p as { data: { raw: number } }).data.raw;
              return `${raw >= 0 ? '' : '-'}${Math.abs(raw).toFixed(1)}`;
            },
          },
        },
      ],
    };
  }, [result, en, sym]);

  const riskOpt: EChartsOption = useMemo(() => {
    const contribs = result?.riskPrediction?.contributions;
    if (!contribs) return {};
    const sorted = [...contribs].sort((a, b) => Math.abs(a.contribution) - Math.abs(b.contribution));
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { top: 10, right: 42, bottom: 24, left: en ? 116 : 86 },
      xAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E1' } },
        axisLabel: { fontSize: 10, color: '#64748B' },
      },
      yAxis: {
        type: 'category',
        data: sorted.map((c) => (en ? c.labelEn : c.labelZh)),
        axisLabel: { fontSize: 10, color: '#334155' },
        axisLine: { lineStyle: { color: '#D6D2C7' } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 14,
          data: sorted.map((c) => ({
            value: Number(c.contribution.toFixed(3)),
            itemStyle: {
              color: c.contribution >= 0 ? '#B91C1C' : '#0F766E',
              borderRadius: c.contribution >= 0 ? [0, 3, 3, 0] : [3, 0, 0, 3],
            },
          })),
        },
      ],
    };
  }, [result, en]);

  const dockerCmd = 'docker compose up --build';
  const copyDockerCmd = () => {
    navigator.clipboard?.writeText(dockerCmd);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const activeStmt = result?.statements[stmtTab];
  const cleanedBase = apiBase.replace(/\/+$/, '');

  return (
    <div className="space-y-5">
      {/* Connection Bar */}
      <section className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Server className="h-4 w-4 text-[#1F4E79]" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[#15181C]">
                  {en
                    ? 'Universal Cross-Standard Financial Analyzer (CAS · IFRS · US GAAP)'
                    : '跨会计准则通用财报解析引擎（CAS · IFRS · US GAAP）'}
                </span>
                {health ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4EA] px-2.5 py-0.5 text-[11px] font-semibold text-[#15803D]">
                    <CheckCircle2 className="h-3 w-3" />
                    {en
                      ? `Connected · FastAPI v${health.version} (Python + SEC EDGAR)`
                      : `已连接 · FastAPI v${health.version}（Python 完整引擎 + 美股 SEC）`}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4F1] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F766E]">
                    <CheckCircle2 className="h-3 w-3" />
                    {en
                      ? 'In-Browser Engine Ready · PDF.js + SheetJS (Zero Backend)'
                      : '浏览器本地解析就绪 · PDF.js + SheetJS（免后端直接拖入）'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#64748B]">
                {en
                  ? 'Ingests China A-Share / BSE / NEEQ / English PDFs (auto unit scaling), multi-sheet Excel (.xlsx), CSVs, and live US SEC EDGAR 10-K XBRL.'
                  : '支持中国 A 股 / 北交所 / 新三板 / 英文 PDF（自动换算元/千元/万元/百万美元）、多 Sheet Excel (.xlsx)、CSV，以及美股 SEC EDGAR 10-K 直查。'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={apiBase}
              onChange={(e) => setApiBase(e.target.value)}
              className="font-mono-num w-52 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1 text-xs text-[#15181C] focus:border-[#1F4E79] focus:bg-white focus:outline-none"
              placeholder="http://127.0.0.1:8000"
            />
            <button
              onClick={() => probeHealth(apiBase)}
              disabled={checking}
              className="inline-flex items-center gap-1 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1 text-xs font-medium text-[#334155] hover:border-[#1F4E79] hover:text-[#1F4E79]"
            >
              <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
              {en ? 'Test' : '检测连接'}
            </button>
            {health && (
              <a
                href={`${cleanedBase}/docs`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md bg-[#1F4E79] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#163A5B]"
              >
                Swagger /docs
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      </section>

      {/* Universal Input Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Universal File Uploader (PDF / Excel / CSV) */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleUploadFile(f);
          }}
          className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-7 text-center transition lg:col-span-7 ${
            dragOver ? 'border-[#1F4E79] bg-[#EBF3FA]' : 'border-[#CFCAC0] bg-white hover:border-[#1F4E79]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.xlsx,.xlsm,.xls,.csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUploadFile(f);
              e.target.value = '';
            }}
          />

          <div className="rounded-full bg-[#EBF3FA] p-3 text-[#1F4E79]">
            <Upload className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-base font-bold text-[#15181C]">
            {en ? 'Drop Any Financial Report: PDF · Excel (.xlsx) · CSV' : '拖入任意财报文件：PDF · Excel (.xlsx) · CSV'}
          </h2>
          <p className="mt-1 max-w-lg text-xs text-[#555C66]">
            {en
              ? 'Works right in your browser (zero server needed, files never leave your PC) or upgrades automatically when local FastAPI is running.'
              : '支持直接在浏览器本地解析（无需启动后端，文件不离机），支持 A 股/北交所/新三板/英文 PDF（自动换算万元/千元/$M）、多 Sheet Excel 及 CSV。'}
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#1F4E79] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#163A5B] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Upload className="h-3.5 w-3.5" />
              {busy ? busyMsg || (en ? 'Processing...' : '解析中...') : en ? 'Upload PDF / Excel / CSV' : '上传 PDF / Excel / CSV'}
            </button>

            <button
              type="button"
              onClick={() => {
                if (health) {
                  window.open(`${cleanedBase}/api/template.xlsx?lang=en`, '_blank');
                } else {
                  downloadClientExcelTemplate('en');
                }
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-3 py-2 text-xs font-medium text-[#334155] hover:border-[#0F766E] hover:text-[#0F766E]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#0F766E]" />
              {en ? 'Excel Template (EN)' : '下载英文模板 (.xlsx)'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (health) {
                  window.open(`${cleanedBase}/api/template.xlsx?lang=zh`, '_blank');
                } else {
                  downloadClientExcelTemplate('zh');
                }
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-3 py-2 text-xs font-medium text-[#334155] hover:border-[#0F766E] hover:text-[#0F766E]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#0F766E]" />
              {en ? 'Excel Template (中文)' : '下载中文模板 (.xlsx)'}
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 border-t border-[#EFECE4] pt-3 text-[11px]">
            <span className="text-[#64748B]">{en ? 'Offline Previews (no backend needed):' : '离线示例（无需启动后端）：'}</span>
            <button
              onClick={() => loadOfflinePreview('neeq')}
              className="inline-flex items-center gap-1 rounded-full border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-0.5 font-medium text-[#15181C] hover:border-[#1F4E79] hover:text-[#1F4E79]"
            >
              <Sparkles className="h-3 w-3 text-[#1F4E79]" />
              {en ? 'CAS · 839944 (CNY)' : 'CAS · 839944 神州精工'}
            </button>
            <button
              onClick={() => loadOfflinePreview('aapl')}
              className="inline-flex items-center gap-1 rounded-full border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-0.5 font-medium text-[#15181C] hover:border-[#0F766E] hover:text-[#0F766E]"
            >
              <Globe className="h-3 w-3 text-[#0F766E]" />
              {en ? 'US GAAP · Apple Inc. (USD)' : 'US GAAP · Apple 10-K (USD)'}
            </button>
          </div>

          {errorMsg && (
            <div className="mt-4 flex items-center gap-2 rounded-md border border-[#F5C2C2] bg-[#FEF2F2] px-3.5 py-2 text-xs text-[#B91C1C]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </section>

        {/* Right Column: Live SEC EDGAR US Equity Lookup + Docker */}
        <section className="flex flex-col justify-between space-y-4 rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs lg:col-span-5">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#0F766E]">
              <Globe className="h-3.5 w-3.5" />
              {en ? 'Live US Equity Lookup · Official SEC EDGAR XBRL' : '美股财报直查 · 官方 SEC EDGAR 10-K XBRL'}
            </div>
            <h3 className="mt-1 text-sm font-bold text-[#15181C]">
              {en ? 'Analyze Any US Public Company Directly via SEC 10-K' : '输入任意美股代码，直连 SEC 官方拉取最新 10-K 三大表'}
            </h3>

            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={tickerInput}
                onChange={(e) => setTickerInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && health && !busy) handleFetchSec(tickerInput);
                }}
                placeholder="AAPL, MSFT, NVDA..."
                className="font-mono-num flex-1 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-3 py-1.5 text-xs font-bold uppercase text-[#15181C] focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
              <button
                disabled={!health || busy}
                onClick={() => handleFetchSec(tickerInput)}
                className="rounded-md bg-[#0F766E] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0B5A54] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {en ? 'Fetch 10-K' : '拉取分析'}
              </button>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {QUICK_US_TICKERS.map((tk) => (
                <button
                  key={tk}
                  disabled={!health || busy}
                  onClick={() => handleFetchSec(tk)}
                  className="font-mono-num rounded border border-[#D6D2C7] bg-[#FAF9F5] px-2 py-0.5 text-[11px] font-semibold text-[#334155] hover:border-[#0F766E] hover:text-[#0F766E] disabled:opacity-45"
                >
                  {tk}
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-[#ECE9E1] pt-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#334155]">
              <Terminal className="h-3.5 w-3.5 text-[#1F4E79]" />
              {en
                ? 'Optional Full Python Backend (for SEC EDGAR / Scanned OCR):'
                : '可选本地 Python 引擎（用于美股 SEC 直查 / 扫描件 OCR）：'}
            </div>
            <p className="mt-1 text-[11px] text-[#64748B]">
              {en
                ? 'Windows: double-click start_workbench.bat · macOS/Linux: ./start_workbench.sh · or Docker:'
                : 'Windows 直接双击项目根目录 start_workbench.bat（macOS/Linux 运行 ./start_workbench.sh），或用 Docker：'}
            </p>
            <div className="mt-1.5 flex items-center justify-between rounded-md bg-[#181C22] px-3 py-1.5 text-xs text-[#F1F5F9]">
              <code className="font-mono-num">{dockerCmd}</code>
              <button onClick={copyDockerCmd} className="text-[#94A3B8] hover:text-white" title="Copy">
                {copied ? <Check className="h-3.5 w-3.5 text-[#4ADE80]" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="font-mono-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-[#64748B]">
              <span>start_workbench.bat</span>
              <span>POST /api/analyze-file</span>
              <span>GET /api/sec/{'{ticker}'}</span>
            </div>
          </div>
        </section>
      </div>

      {/* Live Analysis Result */}
      {result && (
        <div className="space-y-4 rounded-lg border border-[#D4E2EE] bg-white p-5 shadow-xs">
          {/* Result Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#ECE9E1] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-num rounded bg-[#1F4E79] px-2 py-0.5 text-xs font-bold text-white">
                  {result.meta.stockCode}
                </span>
                <h2 className="text-lg font-bold text-[#15181C]">{result.meta.companyName}</h2>
                <span className="rounded-full bg-[#EBF3FA] px-2.5 py-0.5 text-[11px] font-semibold text-[#1F4E79]">
                  {result.meta.market}
                </span>
                <span className="rounded-full bg-[#E6F4F1] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F766E]">
                  {(result.meta.standard ?? 'CAS').replace('_', ' ')} · {curr}
                </span>
                {result.meta.csrcLetter && (
                  <span className="rounded-full bg-[#F1EFE8] px-2.5 py-0.5 text-[11px] font-medium text-[#334155]">
                    {en ? result.meta.sectorEn : result.meta.sectorZh} (CSRC {result.meta.csrcLetter})
                  </span>
                )}
                {result.meta.unitMultiplier && result.meta.unitMultiplier !== 1 && (
                  <span className="font-mono-num rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#B45309]">
                    {result.meta.unitLabel} (×{result.meta.unitMultiplier.toLocaleString()})
                  </span>
                )}
              </div>
              <div className="font-mono-num mt-1 text-[11px] text-[#64748B]">
                {result.meta.filename} · FY{result.meta.fiscalYear} · {industryLabel(result.meta.industryZh, lang)}
                {result.meta.sourceFormat ? ` · ${result.meta.sourceFormat}` : ''} · parsed in{' '}
                <b>{(result.meta.parseMs / 1000).toFixed(2)}s</b>
              </div>
            </div>

            {result.riskPrediction && (
              <div className="rounded-md border border-[#E2DFD5] bg-[#FAF9F5] px-4 py-2 text-right">
                <div className="text-[10.5px] font-semibold uppercase text-[#64748B]">
                  {en ? 'Cash-Gap Risk Score' : '现金缺口风险评分'}
                </div>
                <div className="font-mono-num text-xl font-extrabold text-[#15181C]">
                  {(result.riskPrediction.probability * 100).toFixed(1)}%
                </div>
                <div className="text-[11px] font-semibold text-[#B45309]">
                  {en ? result.riskPrediction.riskTier : result.riskPrediction.riskTierZh}
                </div>
              </div>
            )}
          </div>

          {result.warnings.length > 0 && (
            <div className="rounded-md border border-[#F6D58E] bg-[#FFFBEB] px-3.5 py-2 text-xs text-[#92400E]">
              {result.warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] uppercase text-[#64748B]">{en ? 'Revenue' : '营业收入'}</div>
              <div className="font-mono-num mt-0.5 text-base font-bold">{fmtMoney(result.firm.rev, curr, lang)}</div>
            </div>
            <div className="rounded border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] uppercase text-[#64748B]">{en ? 'Gross Margin' : '毛利率'}</div>
              <div className="font-mono-num mt-0.5 text-base font-bold text-[#1F4E79]">{fmtPct(result.firm.gm)}</div>
            </div>
            <div className="rounded border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] uppercase text-[#64748B]">ROE</div>
              <div className="font-mono-num mt-0.5 text-base font-bold text-[#0F766E]">{fmtPct(result.firm.roe)}</div>
            </div>
            <div className="rounded border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] uppercase text-[#64748B]">{en ? 'Net Profit' : '净利润'}</div>
              <div className="font-mono-num mt-0.5 text-base font-bold">{fmtMoney(result.firm.np, curr, lang)}</div>
            </div>
            <div className="rounded border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] uppercase text-[#64748B]">{en ? 'Operating CF' : '经营现金流'}</div>
              <div
                className={`font-mono-num mt-0.5 text-base font-bold ${
                  (result.firm.ocf ?? 0) < 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                }`}
              >
                {fmtMoney(result.firm.ocf, curr, lang)}
              </div>
            </div>
          </div>

          {/* Waterfall + Risk Attribution */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-md border border-[#ECE9E1] p-3.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? `Extracted P&L Waterfall Bridge (${curr})` : `解析利润表瀑布桥（${curr}）`}
              </h3>
              <EChart option={waterfallOpt} height={225} />
            </div>
            <div className="rounded-md border border-[#ECE9E1] p-3.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? 'Live Cash-Gap Log-Odds Attribution (β × z)' : '实时现金缺口对数几率归因（β × z）'}
              </h3>
              <EChart option={riskOpt} height={225} />
            </div>
          </div>

          {/* 7-Rule Standard-Aware Audit Matrix */}
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en
                ? `7-Rule Standard-Aware Audit Scorecard (${result.firm.nFlags} Triggered · Undisclosed Items Stay N/A)`
                : `7 项跨准则审计红旗（触发 ${result.firm.nFlags} 项 · 准则未披露项自动记 N/A 不误报）`}
            </h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {FLAG_SPECS.map((item) => {
                const on = Boolean(result.firm[item.field]);
                const val = item.metric(result.firm);
                const na = val === '—' && !on;
                const m = flagMeta(item.key, lang);
                return (
                  <div
                    key={item.key}
                    title={m.rule}
                    className={`rounded-md border px-2.5 py-2 text-xs ${
                      on
                        ? 'border-[#F5C2C2] bg-[#FEF2F2]'
                        : na
                          ? 'border-[#EAE7DE] bg-[#FAF9F5]'
                          : 'border-[#CFE8D5] bg-[#F4FBF6]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={`truncate font-semibold ${on ? 'text-[#B91C1C]' : na ? 'text-[#64748B]' : 'text-[#166534]'}`}>
                        {m.label}
                      </span>
                      {on ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#B91C1C]" />
                      ) : na ? (
                        <MinusCircle className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                      )}
                    </div>
                    <div className="font-mono-num mt-1 text-[11px] text-[#334155]">{val}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Comparable Financial-DNA Peers (from 865-Firm Corpus) */}
          {result.similarPeers && result.similarPeers.length > 0 && (
            <div className="rounded-md border border-[#E2DFD5] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#1F4E79]">
                {en
                  ? 'AI Financial-DNA Comparable Peers (Cosine Similarity vs 865 Pure-NEEQ Corpus)'
                  : 'AI 财务基因最相似可比同行（与 865 家样本库余弦相似度 Top-5）'}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {result.similarPeers.map((p) => (
                  <div
                    key={p.code}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#D6D2C7] bg-white px-2.5 py-1 text-[11px]"
                  >
                    <span className="font-mono-num font-bold text-[#1F4E79]">{p.code}</span>
                    <span className="font-medium text-[#15181C]">{p.name}</span>
                    <span className="font-mono-num rounded bg-[#E6F4F1] px-1.5 py-0.5 text-[10px] font-bold text-[#0F766E]">
                      {(p.sim * 100).toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Extracted Statements Inspector */}
          <div className="rounded-md border border-[#ECE9E1] p-3.5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <FileText className="h-4 w-4 text-[#1F4E79]" />
                <span className="text-xs font-bold text-[#15181C]">
                  {en ? 'Normalized Consolidated Statements' : '标准化提取的合并三大表明细'}
                </span>
                {(
                  [
                    ['income_statement', en ? 'Income Statement' : '利润表'],
                    ['balance_sheet', en ? 'Balance Sheet' : '资产负债表'],
                    ['cash_flow', en ? 'Cash Flow' : '现金流量表'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setStmtTab(key)}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                      stmtTab === key ? 'bg-[#1F4E79] text-white' : 'bg-[#F1EFE8] text-[#475569]'
                    }`}
                  >
                    {label} ({result.statements[key].nRows})
                  </button>
                ))}
              </div>
              {activeStmt && activeStmt.rows.length > 0 && (
                <button
                  onClick={() =>
                    downloadCsv(
                      `${result.meta.stockCode}_${result.meta.companyName}_${stmtTab}.csv`,
                      activeStmt.columns,
                      activeStmt.rows
                    )
                  }
                  className="inline-flex items-center gap-1 rounded border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:border-[#1F4E79]"
                >
                  <Download className="h-3 w-3" />
                  CSV
                </button>
              )}
            </div>

            {activeStmt && activeStmt.rows.length > 0 ? (
              <div className="max-h-72 overflow-auto rounded border border-[#ECE9E1]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-[#E2DFD5] bg-[#FAF9F5] text-[10.5px] text-[#64748B]">
                    <tr>
                      {activeStmt.columns.map((c, idx) => (
                        <th key={idx} className="px-3 py-1.5 font-semibold">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EDE5]">
                    {activeStmt.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-[#FAF9F5]">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`px-3 py-1.5 ${
                              cIdx > 0 ? 'font-mono-num text-right text-[#1E293B]' : 'text-[#15181C]'
                            }`}
                          >
                            {cell === null ? '—' : typeof cell === 'number' ? fmtNum(cell, 2) : String(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-[#64748B]">
                {en ? 'Statement not present.' : '未提取到该报表。'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
