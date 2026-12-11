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
} from 'lucide-react';
import type { FirmRecord, Lang, WorkbenchBundle } from '../types';
import { EChart } from './EChart';
import { computeLogitRisk, downloadCsv, firmToModelInputs, flagMeta, fmtCny, fmtNum, fmtPct, industryLabel } from '../utils/format';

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

function guessDefaultApiBase(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8000';
  const { hostname, port } = window.location;
  // When served directly by FastAPI/Docker (e.g. port 8000 or custom non-Pages host), use same-origin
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
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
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
    // Probe once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUploadFile = async (file: File) => {
    setUploadError(null);
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setUploadError(en ? 'Please select a .pdf annual report file.' : '请上传 .pdf 格式的年报文件。');
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const cleaned = apiBase.replace(/\/+$/, '');
      const res = await fetch(`${cleaned}/api/analyze-pdf`, {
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
      setResult(json);
      setStmtTab('income_statement');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const loadOfflinePreview = () => {
    const sample = data.firms.find((f) => f.code === '839944') ?? data.firms[0];
    if (!sample) return;
    const sim = data.model ? computeLogitRisk(data.model, firmToModelInputs(sample, data.model)) : null;
    const prob = sim?.probability ?? 0.432;
    const tierEn = prob >= 0.65 ? 'Elevated Cash-Gap Risk' : prob >= 0.45 ? 'Moderate Watch' : 'Low Cash-Gap Risk';
    const tierZh = prob >= 0.65 ? '高现金缺口风险' : prob >= 0.45 ? '中等关注区间' : '低现金缺口风险';

    setResult({
      meta: {
        filename: `${sample.code}_${sample.name}_2025年年度报告.pdf (Offline Preview)`,
        stockCode: sample.code,
        companyName: sample.name,
        fiscalYear: sample.year,
        market: sample.market,
        pageCount: 162,
        parseMs: 2140,
        csrcLetter: 'C',
        sectorCode: sample.secCode,
        sectorZh: sample.secZh,
        sectorEn: sample.secEn,
        industryZh: sample.ind,
        industryEn: sample.indEn,
      },
      firm: sample,
      statements: {
        income_statement: {
          present: true,
          nRows: 38,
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
          nRows: 74,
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
          nRows: 46,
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
              riskTier: tierEn,
              riskTierZh: tierZh,
              intercept: data.model.logitIntercept,
              prevalence: data.model.prevalence,
              contributions: sim.contributions,
            }
          : null,
      warnings: [
        en
          ? 'Offline preview generated from the bundled FY2025 corpus. Start FastAPI / Docker to upload and parse any new NEEQ PDF live.'
          : '当前为内置样本离线预览；启动本地 FastAPI 或 Docker 容器后即可拖入任意新三板年报 PDF 实时解析。',
      ],
    });
    setUploadError(null);
  };

  // Waterfall option for parsed firm
  const waterfallOpt: EChartsOption = useMemo(() => {
    const f = result?.firm;
    if (!f || !f.rev) return {};
    const s = 1e6;
    const rev = f.rev / s;
    const cogs = f.cogs !== null ? -f.cogs / s : null;
    const gp = cogs !== null ? rev + cogs : null;
    const opex = -((f.sExp ?? 0) + (f.aExp ?? 0) + (f.rdExp ?? 0) + (f.fExp ?? 0)) / s;
    const oth = f.othInc !== null ? f.othInc / s : 0;
    const op = f.op !== null ? f.op / s : null;
    const tax = f.tax !== null ? -f.tax / s : 0;
    const np = f.np !== null ? f.np / s : null;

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
      grid: { top: 32, right: 14, bottom: 28, left: 52 },
      xAxis: {
        type: 'category',
        data: steps.map((x) => x.label),
        axisLabel: { fontSize: 10, interval: 0, color: '#334155' },
        axisLine: { lineStyle: { color: '#D6D2C7' } },
      },
      yAxis: {
        type: 'value',
        name: en ? '¥M' : '百万元',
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
  }, [result, en]);

  // Risk contribution option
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

  return (
    <div className="space-y-5">
      {/* FastAPI Backend Connection Bar */}
      <section className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Server className="h-4 w-4 text-[#1F4E79]" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[#15181C]">
                  {en ? 'Optional FastAPI + Docker PDF Analysis Engine' : '可选 FastAPI + Docker 年报 PDF 实时解析后端'}
                </span>
                {health ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4EA] px-2.5 py-0.5 text-[11px] font-semibold text-[#15803D]">
                    <CheckCircle2 className="h-3 w-3" />
                    {en
                      ? `Connected · FastAPI v${health.version} (max ${health.maxUploadMb} MB)`
                      : `已连接 · FastAPI v${health.version}（上限 ${health.maxUploadMb} MB）`}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
                    <MinusCircle className="h-3 w-3" />
                    {en ? 'Static Mode (Backend Not Running)' : '纯静态模式（未检测到本地后端）'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#64748B]">
                {en
                  ? 'Point to your local Docker container (http://127.0.0.1:8000) or any deployed FastAPI endpoint to parse arbitrary NEEQ PDFs live.'
                  : '指向本地 Docker 容器（http://127.0.0.1:8000）或任意远程 FastAPI 实例，即可直接上传解析任意新三板年报 PDF。'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={apiBase}
              onChange={(e) => setApiBase(e.target.value)}
              className="font-mono-num w-56 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1 text-xs text-[#15181C] focus:border-[#1F4E79] focus:bg-white focus:outline-none"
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
                href={`${apiBase.replace(/\/+$/, '')}/docs`}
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

      {/* Upload Dropzone + Docker Quickstart */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Dropzone */}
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
          className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 text-center transition lg:col-span-7 ${
            dragOver
              ? 'border-[#1F4E79] bg-[#EBF3FA]'
              : 'border-[#CFCAC0] bg-white hover:border-[#1F4E79]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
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
            {en ? 'Drop Any China NEEQ Annual Report PDF Here' : '将任意新三板年报 PDF 拖入此处实时解析'}
          </h2>
          <p className="mt-1 max-w-md text-xs text-[#555C66]">
            {en
              ? 'Extracts consolidated Balance Sheet, Income Statement & Cash Flow via PyMuPDF + pdfplumber, detects CSRC 19-category sector, audits 7 red flags, and computes leak-free Cash-Gap risk.'
              : '调用 PyMuPDF + pdfplumber 自动提取合并三大表，识别证监会 19 门类行业，计算 7 项审计红旗与去泄漏现金缺口风险评分。'}
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              disabled={uploading || !health}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#1F4E79] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#163A5B] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading
                ? en ? 'Parsing PDF (2–6s)...' : '正在解析三大表（约 2–6 秒）...'
                : en ? 'Choose Annual Report PDF' : '选择年报 PDF 文件'}
            </button>

            <button
              onClick={loadOfflinePreview}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-3.5 py-2 text-xs font-semibold text-[#15181C] transition hover:border-[#0F766E] hover:text-[#0F766E]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#0F766E]" />
              {en ? 'Preview Sample Response (Offline)' : '查看离线示例返回（无需后端）'}
            </button>
          </div>

          {uploadError && (
            <div className="mt-4 flex items-center gap-2 rounded-md border border-[#F5C2C2] bg-[#FEF2F2] px-3.5 py-2 text-xs text-[#B91C1C]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}
        </section>

        {/* Docker & OpenAPI Card */}
        <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs lg:col-span-5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#0F766E]">
            <Terminal className="h-3.5 w-3.5" />
            {en ? 'One-Command Docker Deployment & OpenAPI' : 'Docker 一键容器部署与 OpenAPI 接口'}
          </div>
          <h3 className="mt-1 text-sm font-bold text-[#15181C]">
            {en ? 'Self-Host UI + Live PDF Parser in 1 Command' : '一条命令启动完整前端 + 实时 PDF 解析服务'}
          </h3>

          <div className="mt-3 flex items-center justify-between rounded-md bg-[#181C22] px-3 py-2 text-xs text-[#F1F5F9]">
            <code className="font-mono-num">{dockerCmd}</code>
            <button onClick={copyDockerCmd} className="text-[#94A3B8] hover:text-white" title="Copy">
              {copied ? <Check className="h-3.5 w-3.5 text-[#4ADE80]" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>

          <div className="mt-3 rounded-md border border-[#EAE7DE] bg-[#FAF9F5] p-3 text-[11px] leading-relaxed text-[#475569]">
            <div className="font-semibold text-[#15181C]">{en ? 'Or run locally without Docker:' : '或无需 Docker 本地直启：'}</div>
            <code className="font-mono-num mt-1 block text-[#1F4E79]">
              pip install -r requirements-api.txt &amp;&amp; uvicorn api_server:app --port 8000
            </code>
          </div>

          <div className="mt-3 space-y-1.5 text-[11px]">
            <div className="font-semibold text-[#334155]">{en ? 'REST Endpoints (/docs Swagger UI):' : '内置 REST 接口（Swagger /docs）：'}</div>
            <div className="font-mono-num flex justify-between border-b border-[#F0EDE5] py-1">
              <span className="font-bold text-[#0F766E]">POST /api/analyze-pdf</span>
              <span className="text-[#64748B]">{en ? 'Upload PDF → Tearsheet + Risk' : '上传 PDF → 体检与打分'}</span>
            </div>
            <div className="font-mono-num flex justify-between border-b border-[#F0EDE5] py-1">
              <span className="font-bold text-[#1F4E79]">POST /api/score</span>
              <span className="text-[#64748B]">{en ? 'Score custom ratios' : '自定义指标风险评分'}</span>
            </div>
            <div className="font-mono-num flex justify-between border-b border-[#F0EDE5] py-1">
              <span className="font-bold text-[#475569]">GET /api/firms</span>
              <span className="text-[#64748B]">{en ? 'Query 865-firm corpus' : '检索 865 家纯新三板库'}</span>
            </div>
            <div className="font-mono-num flex justify-between py-1">
              <span className="font-bold text-[#475569]">GET /api/health</span>
              <span className="text-[#64748B]">{en ? 'Docker health probe' : '容器健康检查探针'}</span>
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
                <span className="rounded-full bg-[#F1EFE8] px-2.5 py-0.5 text-[11px] font-medium text-[#334155]">
                  {en ? result.meta.sectorEn : result.meta.sectorZh}
                  {result.meta.csrcLetter ? ` (CSRC ${result.meta.csrcLetter})` : ''}
                </span>
                <span className="rounded-full bg-[#E6F4F1] px-2.5 py-0.5 text-[11px] font-medium text-[#0F766E]">
                  {industryLabel(result.meta.industryZh, lang)}
                </span>
              </div>
              <div className="font-mono-num mt-1 text-[11px] text-[#64748B]">
                {result.meta.filename} · FY{result.meta.fiscalYear} · {result.meta.pageCount} pages · parsed in{' '}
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
              <div className="font-mono-num mt-0.5 text-base font-bold">{fmtCny(result.firm.rev, lang)}</div>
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
              <div className="font-mono-num mt-0.5 text-base font-bold">{fmtCny(result.firm.np, lang)}</div>
            </div>
            <div className="rounded border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] uppercase text-[#64748B]">{en ? 'Operating CF' : '经营现金流'}</div>
              <div
                className={`font-mono-num mt-0.5 text-base font-bold ${
                  (result.firm.ocf ?? 0) < 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                }`}
              >
                {fmtCny(result.firm.ocf, lang)}
              </div>
            </div>
          </div>

          {/* Waterfall + Risk Attribution */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-md border border-[#ECE9E1] p-3.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? 'Extracted P&L Waterfall Bridge (¥M)' : '解析利润表瀑布桥（百万元）'}
              </h3>
              <EChart option={waterfallOpt} height={220} />
            </div>
            <div className="rounded-md border border-[#ECE9E1] p-3.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? 'Live Cash-Gap Log-Odds Attribution (β × z)' : '实时现金缺口对数几率归因（β × z）'}
              </h3>
              <EChart option={riskOpt} height={220} />
            </div>
          </div>

          {/* 7-Rule Audit Matrix */}
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en
                ? `7-Rule Financial Audit Scorecard (${result.firm.nFlags} Triggered)`
                : `7 项财务红旗审计结果（触发 ${result.firm.nFlags} 项）`}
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

          {/* Raw Extracted Statements Table Inspector */}
          <div className="rounded-md border border-[#ECE9E1] p-3.5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <FileText className="h-4 w-4 text-[#1F4E79]" />
                <span className="text-xs font-bold text-[#15181C]">
                  {en ? 'Extracted Consolidated Statements' : '解析提取的合并三大表明细'}
                </span>
                {(
                  [
                    ['income_statement', en ? 'Income Statement' : '合并利润表'],
                    ['balance_sheet', en ? 'Balance Sheet' : '合并资产负债表'],
                    ['cash_flow', en ? 'Cash Flow' : '合并现金流量表'],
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
                {en ? 'Statement not extracted.' : '未提取到该报表。'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
