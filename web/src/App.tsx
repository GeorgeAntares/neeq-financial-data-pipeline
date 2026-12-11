import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Search,
  FlaskConical,
  Cpu,
  Database,
  Download,
  Github,
  Languages,
  Upload,
  Bot,
} from 'lucide-react';
import type { FirmRecord, Lang, TabId, WorkbenchBundle } from './types';
import { OverviewTab } from './components/OverviewTab';
import { ScreenerTab } from './components/ScreenerTab';
import { StatLabTab } from './components/StatLabTab';
import { RiskModelTab } from './components/RiskModelTab';
import { SqlPlaygroundTab } from './components/SqlPlaygroundTab';
import { PdfUploadTab } from './components/PdfUploadTab';
import { AiCopilotTab } from './components/AiCopilotTab';

const TABS: { id: TabId; en: string; zh: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', en: 'Market Overview', zh: '市场总览', icon: LayoutDashboard },
  { id: 'screener', en: '865-Firm Screener & Tearsheet', zh: '865 家筛选与一页纸', icon: Search },
  { id: 'statlab', en: 'Statistical & DuPont Lab', zh: '统计与杜邦实验室', icon: FlaskConical },
  { id: 'riskmodel', en: 'AI Risk Models & Simulator', zh: 'AI 风险模型与模拟器', icon: Cpu },
  { id: 'sql', en: 'SQL Warehouse', zh: 'SQL 数仓工作台', icon: Database },
  { id: 'upload', en: 'Universal Analyzer (PDF / Excel / SEC)', zh: '万能财报解析（PDF / Excel / 美股）', icon: Upload },
  { id: 'copilot', en: 'AI Copilot & RAG', zh: 'AI 研报助手与 RAG', icon: Bot },
];

export default function App() {
  const [data, setData] = useState<WorkbenchBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lang, setLang] = useState<Lang>('en');
  const [tab, setTab] = useState<TabId>('overview');
  const [sectorFilter, setSectorFilter] = useState<string>('');
  const [simFirm, setSimFirm] = useState<FirmRecord | null>(null);
  const [copilotFirm, setCopilotFirm] = useState<FirmRecord | null>(null);

  useEffect(() => {
    fetch('./data/neeq_workbench.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json: WorkbenchBundle) => setData(json))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const en = lang === 'en';

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-[#15181C]">
      {/* Institutional Editorial Header */}
      <header className="sticky top-0 z-30 border-b border-[#DFDCD2] bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-[1440px] px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="rounded bg-[#1F4E79] px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">
                  NEEQ FY2025
                </span>
                <h1 className="text-base font-extrabold tracking-tight text-[#15181C] sm:text-lg">
                  {en ? 'NEEQ Financial Research Workbench' : '新三板（NEEQ）财报数据与风险研究工作台'}
                </h1>
                <span className="font-mono-num hidden rounded-full border border-[#D6D2C7] bg-[#FAF9F5] px-2 py-0.5 text-[10.5px] font-semibold text-[#475569] sm:inline-block">
                  v0.8.1
                </span>
              </div>
              <p className="mt-0.5 text-[11.5px] text-[#555C66]">
                {en
                  ? '865 Pure-NEEQ Annual Reports · DuckDB Star Schema · 4-Model Tabular AI + Isolation Forest · Grounded PDF RAG Copilot'
                  : '865 家纯新三板 2025 年报 · DuckDB 星型数仓 · 四模型 AI 基准 + 孤立森林 · 零幻觉财报 RAG 助手'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setLang(en ? 'zh' : 'en')}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1.5 text-xs font-semibold text-[#15181C] transition hover:border-[#1F4E79] hover:text-[#1F4E79]"
              >
                <Languages className="h-3.5 w-3.5" />
                {en ? '中文' : 'English'}
              </button>

              <a
                href="./data/neeq_fy2025_865_firms.parquet"
                download="neeq_fy2025_865_firms.parquet"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1.5 text-xs font-medium text-[#334155] transition hover:border-[#0F766E] hover:text-[#0F766E]"
              >
                <Download className="h-3.5 w-3.5" />
                Parquet
              </a>

              <a
                href="https://github.com/GeorgeAntares/neeq-financial-data-pipeline"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#15181C] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#334155]"
              >
                <Github className="h-3.5 w-3.5" />
                GitHub
              </a>
            </div>
          </div>

          {/* 7-Tab Navigation Bar */}
          <nav className="mt-3 flex gap-1 overflow-x-auto pb-0.5">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-[#1F4E79] text-white shadow-xs'
                      : 'text-[#475569] hover:bg-[#F1EFE8] hover:text-[#15181C]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {en ? t.en : t.zh}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {error && (
          <div className="rounded-lg border border-[#F5C2C2] bg-[#FEF2F2] p-6 text-sm text-[#B91C1C]">
            Failed to load workbench bundle: {error}
          </div>
        )}

        {!data && !error && (
          <div className="flex flex-col items-center justify-center py-24 text-sm text-[#64748B]">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#1F4E79] border-t-transparent" />
            <p className="mt-3">{en ? 'Loading 865 pure-NEEQ filings...' : '正在加载 865 家纯新三板财报数据...'}</p>
          </div>
        )}

        {data && tab === 'overview' && (
          <OverviewTab
            data={data}
            lang={lang}
            onSelectSector={(secCode) => {
              setSectorFilter(secCode);
              setTab('screener');
            }}
            onJumpTab={(nextTab) => setTab(nextTab)}
          />
        )}

        {data && tab === 'screener' && (
          <ScreenerTab
            data={data}
            lang={lang}
            initialSectorFilter={sectorFilter}
            onClearSectorFilter={() => setSectorFilter('')}
            onSimulateFirm={(firm) => {
              setSimFirm(firm);
              setTab('riskmodel');
            }}
            onAskCopilot={(firm) => {
              setCopilotFirm(firm);
              setTab('copilot');
            }}
          />
        )}

        {data && tab === 'statlab' && <StatLabTab data={data} lang={lang} />}

        {data && tab === 'riskmodel' && <RiskModelTab data={data} lang={lang} preloadedFirm={simFirm} />}

        {data && tab === 'sql' && <SqlPlaygroundTab data={data} lang={lang} />}

        {data && tab === 'upload' && <PdfUploadTab data={data} lang={lang} />}

        {data && tab === 'copilot' && <AiCopilotTab data={data} lang={lang} preselectedFirm={copilotFirm} />}
      </main>

      {/* Compact Footer */}
      <footer className="mt-8 border-t border-[#E2DFD5] bg-white/70 py-4 text-center text-[11px] text-[#64748B]">
        <div className="mx-auto max-w-[1440px] px-4">
          {en
            ? 'Built with Python (PyMuPDF · DuckDB · scikit-learn · Isolation Forest · SHAP · BM25 RAG) + TypeScript (React · ECharts · SQLite WASM) · Pure-NEEQ FY2025 Research Portfolio'
            : '技术栈：Python（PyMuPDF · DuckDB · scikit-learn · 孤立森林 · SHAP · BM25 RAG）+ TypeScript（React · ECharts · SQLite WASM）· 纯新三板 2025 年报实证研究工作台'}
        </div>
      </footer>
    </div>
  );
}
