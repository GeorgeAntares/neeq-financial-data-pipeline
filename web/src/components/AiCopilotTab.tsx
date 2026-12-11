import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  ShieldCheck,
  Search,
  Send,
  FileSearch,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import type { FirmRecord, Lang, WorkbenchBundle } from '../types';
import { fmtCny, fmtPct } from '../utils/format';

interface AiCopilotTabProps {
  data: WorkbenchBundle;
  lang: Lang;
  preselectedFirm: FirmRecord | null;
}

interface FactEntry {
  id: string;
  labelEn: string;
  labelZh: string;
  textEn: string;
  textZh: string;
  numbers: number[];
}

interface RagHit {
  citeId: string;
  page: number;
  sectionEn: string;
  sectionZh: string;
  score: number;
  text: string;
}

interface FaithfulnessResult {
  score: number;
  verifiedCount: number;
  totalClaims: number;
  unverified: string[];
  claims: { token: string; verified: boolean }[];
}

interface CopilotResponse {
  mode: string;
  llmFallbackReason?: string | null;
  reply: string;
  factBank: FactEntry[];
  ragPassages: RagHit[];
  faithfulness: FaithfulnessResult;
}

function guessApiBase(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8000';
  const { hostname, port } = window.location;
  if (!hostname.endsWith('github.io') && port !== '5173' && port !== '4173') {
    return window.location.origin;
  }
  return 'http://127.0.0.1:8000';
}

/** Pure client-side bilingual tokenizer + BM25 for zero-backend static GitHub Pages RAG */
function tokenizeBilingualClient(text: string): string[] {
  const out: string[] = [];
  const enMatches = text.toLowerCase().match(/[a-z][a-z0-9_-]{1,24}|\d{4,6}/g) ?? [];
  for (const w of enMatches) out.push(w);
  const zhRuns = text.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of zhRuns) {
    if (run.length === 2) {
      out.push(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        out.push(run.slice(i, i + 2));
      }
    }
  }
  return out;
}

const BILINGUAL_QUERY_MAP: [string, string][] = [
  ['subsidy', '政府补助 其他收益 补贴 补助'],
  ['red flag', '重大风险 风险提示 政府补助 应收账款 利息'],
  ['audit', '审计意见 审计报告 无保留意见 会计师'],
  ['opinion', '审计意见 标准无保留意见 审计报告'],
  ['risk', '重大风险 风险提示 风险因素 诉讼 担保'],
  ['working capital', '应收账款 存货 现金流量 营运资金 周转'],
  ['dso', '应收账款 坏账准备 信用减值'],
  ['dio', '存货 跌价准备 周转'],
  ['cash', '经营活动 现金流量 货币资金 流动性'],
  ['customer', '主要客户 前五名客户 客户集中'],
  ['supplier', '供应商 采购'],
  ['r&d', '研发费用 研发投入 专利 技术'],
  ['litigation', '诉讼 仲裁 担保 涉诉'],
  ['memo', '主营业务 经营情况 政府补助 重大风险 审计意见'],
  ['executive', '主营业务 经营情况 政府补助 重大风险 审计意见'],
];

const RISK_SHORT_ZH: Record<string, string> = {
  litigation: '诉讼担保',
  customer_concentration: '客户集中',
  liquidity_pressure: '流动性',
  subsidy_policy: '政府补助',
  rd_patents: '研发专利',
};

function expandWeightedQueryTokens(query: string): [string, number][] {
  const weighted = new Map<string, number>();
  for (const t of tokenizeBilingualClient(query)) weighted.set(t, 1.0);
  const low = query.toLowerCase();
  for (const [enKw, zh] of BILINGUAL_QUERY_MAP) {
    if (low.includes(enKw)) {
      for (const zt of tokenizeBilingualClient(zh)) {
        if (!weighted.has(zt)) weighted.set(zt, 0.35);
      }
    }
  }
  return Array.from(weighted.entries());
}

function clientBm25(
  chunks: { id: string; page: number; sectionEn: string; sectionZh: string; text: string }[],
  query: string,
  topK = 4
): RagHit[] {
  const qWeighted = expandWeightedQueryTokens(query);
  if (!chunks.length || !qWeighted.length) return [];
  const docs = chunks.map((c) => tokenizeBilingualClient(`${c.text} ${c.sectionEn} ${c.sectionZh}`));
  const N = docs.length;
  const avgdl = docs.reduce((acc, d) => acc + d.length, 0) / Math.max(N, 1);
  const df = new Map<string, number>();
  for (const d of docs) {
    for (const tok of new Set(d)) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }
  const scored: { score: number; idx: number }[] = [];
  for (let i = 0; i < N; i++) {
    const d = docs[i];
    if (!d.length) continue;
    const tf = new Map<string, number>();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    let sc = 0;
    for (const [qt, w] of qWeighted) {
      const f = tf.get(qt) ?? 0;
      if (!f) continue;
      const docFreq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      sc += (w * idf * (f * 2.5)) / (f + 1.5 * (0.25 + (0.75 * d.length) / Math.max(avgdl, 1)));
    }
    if (sc > 0) {
      if ((chunks[i].text.match(/\.{6,}/g) ?? []).length >= 2) sc *= 0.15;
      scored.push({ score: sc, idx: i });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK).map((s, r) => {
    const c = chunks[s.idx];
    return {
      citeId: `P${r + 1}`,
      page: c.page,
      sectionEn: c.sectionEn,
      sectionZh: c.sectionZh,
      score: Number(s.score.toFixed(3)),
      text: c.text,
    };
  });
}

function buildClientFactBank(firm: FirmRecord): FactEntry[] {
  const mk = (id: string, labelEn: string, labelZh: string, textEn: string, textZh: string, raw: (number | null | undefined)[]): FactEntry => ({
    id,
    labelEn,
    labelZh,
    textEn,
    textZh,
    numbers: raw.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v)),
  });

  const list: FactEntry[] = [
    mk(
      'F1',
      'Scale & Cash Generation',
      '营收规模与现金流',
      `Revenue ${fmtCny(firm.rev, 'en')}, Net Profit ${fmtCny(firm.np, 'en')}, OCF ${fmtCny(firm.ocf, 'en')}.`,
      `营业收入 ${fmtCny(firm.rev, 'zh')}，净利润 ${fmtCny(firm.np, 'zh')}，经营现金流 ${fmtCny(firm.ocf, 'zh')}。`,
      [firm.rev, firm.np, firm.ocf]
    ),
    mk(
      'F2',
      'Profitability & DuPont',
      '盈利能力与杜邦分解',
      `Gross Margin ${fmtPct(firm.gm)} | Net Margin ${fmtPct(firm.nm)} | ROE ${fmtPct(firm.roe)} (Asset Turnover ${firm.at !== null ? `${firm.at.toFixed(2)}x` : 'N/A'}, Leverage ${firm.em !== null ? `${firm.em.toFixed(2)}x` : 'N/A'}).`,
      `毛利率 ${fmtPct(firm.gm)}，净利率 ${fmtPct(firm.nm)}，ROE ${fmtPct(firm.roe)}（周转 ${firm.at !== null ? `${firm.at.toFixed(2)}×` : '缺'}，权益乘数 ${firm.em !== null ? `${firm.em.toFixed(2)}×` : '缺'}）。`,
      [firm.gm, firm.nm, firm.roe, firm.at, firm.em]
    ),
    mk(
      'F3',
      'Working Capital Cycle',
      '营运资金周期',
      `DSO ${firm.dso !== null ? `${firm.dso.toFixed(1)}d` : 'N/A'}, DIO ${firm.dio !== null ? `${firm.dio.toFixed(1)}d` : 'N/A'}, CCC ${firm.ccc !== null ? `${firm.ccc.toFixed(1)}d` : 'N/A'}.`,
      `应收周转 DSO ${firm.dso !== null ? `${firm.dso.toFixed(1)}天` : '缺'}，存货周转 DIO ${firm.dio !== null ? `${firm.dio.toFixed(1)}天` : '缺'}，现金周期 CCC ${firm.ccc !== null ? `${firm.ccc.toFixed(1)}天` : '缺'}。`,
      [firm.dso, firm.dio, firm.ccc]
    ),
    mk(
      'F4',
      'Solvency & Interest Cover',
      '偿债结构与利息保障',
      `Debt Ratio ${fmtPct(firm.dr)}, Current Ratio ${firm.cr !== null ? `${firm.cr.toFixed(2)}x` : 'N/A'}, Interest Coverage ${firm.intCov !== null ? `${firm.intCov.toFixed(1)}x` : 'N/A'}.`,
      `资产负债率 ${fmtPct(firm.dr)}，流动比率 ${firm.cr !== null ? `${firm.cr.toFixed(2)}×` : '缺'}，利息保障倍数 ${firm.intCov !== null ? `${firm.intCov.toFixed(1)}×` : '缺'}。`,
      [firm.dr, firm.cr, firm.intCov]
    ),
    mk(
      'F5',
      'Red Flags & Subsidy Audit',
      '7 项红旗与政府补助审计',
      `Other Income / OP ${fmtPct(firm.subRatio)}, Sales Cash / Rev ${fmtPct(firm.cashConv)}, Triggered Red Flags: ${firm.nFlags} / 7.`,
      `其他收益/营业利润 ${fmtPct(firm.subRatio)}，销售收现率 ${fmtPct(firm.cashConv)}，触发红旗 ${firm.nFlags} / 7 项。`,
      [firm.subRatio, firm.cashConv, firm.nFlags, 7]
    ),
  ];
  if (firm.aiAnomalyScore !== null && firm.aiAnomalyScore !== undefined) {
    list.push(
      mk(
        'F6',
        'Unsupervised AI Anomaly',
        '无监督 AI 异常评分',
        `Isolation Forest Anomaly Score: ${firm.aiAnomalyScore.toFixed(1)} / 100 (${firm.aiIsAnomaly ? 'Flagged Top-5% Anomaly' : 'Normal Distribution'}).`,
        `Isolation Forest 异常评分：${firm.aiAnomalyScore.toFixed(1)} / 100（${firm.aiIsAnomaly ? '触发 Top-5% 异常预警' : '正常分布区间'}）。`,
        [firm.aiAnomalyScore, 100, 5]
      )
    );
  }
  return list;
}

function verifyClientFaithfulness(reply: string, factBank: FactEntry[], passages: RagHit[]): FaithfulnessResult {
  const cleaned = reply
    .replace(/\[(?:F\d+|P\d+|p\.\d+)[^\]]*\]/g, ' ')
    .replace(/(?:\bp\.\d+|第\s*\d+\s*页)/gi, ' ')
    .replace(/\b[A-Za-z]{1,6}\d{1,4}\b/g, ' ')
    .replace(/(?<!\d)20[12]\d(?!\d)/g, ' ')
    .replace(/\b\d{6}\b/g, ' ');

  const refs: number[] = [];
  for (const f of factBank) {
    for (const v of f.numbers) {
      refs.push(Math.abs(v));
      refs.push(Math.abs(v) * 100);
    }
  }
  for (const p of passages) {
    const ms = p.text.match(/\d+(?:,\d{3})*(?:\.\d+)?/g) ?? [];
    for (const m of ms) refs.push(Math.abs(parseFloat(m.replace(/,/g, ''))));
  }

  const mults: Record<string, number> = { B: 1e9, M: 1e6, K: 1e3, 亿: 1e8, 万: 1e4 };
  const re = /(-?)(¥|\$|HK\$|€)?(\d+(?:,\d{3})*(?:\.\d+)?)(%|pp|B|M|K|亿|万|×|x|d|天)?/g;
  const claims: { token: string; verified: boolean }[] = [];
  let ok = 0;

  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    const token = m[0];
    const curr = m[2] ?? '';
    const numStr = m[3];
    const unit = m[4] ?? '';
    if (!unit && !curr && numStr.length === 1) continue;
    const base = Math.abs(parseFloat(numStr.replace(/,/g, '')));
    if (!Number.isFinite(base)) continue;
    const scaled = base * (mults[unit] ?? 1);
    let matched = false;
    for (const rv of refs) {
      const tol = Math.max(0.15, rv * 0.025);
      if (Math.abs(scaled - rv) <= tol || Math.abs(base - rv) <= tol) {
        matched = true;
        break;
      }
    }
    if (matched) ok++;
    claims.push({ token, verified: matched });
  }
  const total = claims.length;
  return {
    score: total > 0 ? Number((ok / total).toFixed(4)) : 1.0,
    verifiedCount: ok,
    totalClaims: total,
    unverified: claims.filter((c) => !c.verified).map((c) => c.token),
    claims: claims.slice(0, 30),
  };
}

function buildOfflineGroundedResponse(
  firm: FirmRecord,
  question: string,
  lang: Lang,
  sampleChunks: { id: string; page: number; sectionEn: string; sectionZh: string; text: string }[]
): CopilotResponse {
  const en = lang === 'en';
  const factBank = buildClientFactBank(firm);
  const fMap = Object.fromEntries(factBank.map((f) => [f.id, f]));
  const ragHits = firm.code === '839944' ? clientBm25(sampleChunks, question || '政府补助 风险 客户 审计', 3) : [];

  const lines: string[] = [];
  if (en) {
    lines.push(`### Grounded Audit & Investment Brief — ${firm.code} ${firm.name}`);
    lines.push('');
    lines.push(`- **Scale & Cash Flow [F1]**: ${fMap.F1.textEn}`);
    lines.push(`- **Profitability & DuPont [F2]**: ${fMap.F2.textEn}`);
    lines.push(`- **Working Capital [F3]**: ${fMap.F3.textEn}`);
    lines.push(`- **Solvency & Coverage [F4]**: ${fMap.F4.textEn}`);
    lines.push(`- **Red-Flag & Subsidy Audit [F5]**: ${fMap.F5.textEn}`);
    if (fMap.F6) lines.push(`- **Unsupervised AI Audit [F6]**: ${fMap.F6.textEn}`);
    if (firm.similarPeers && firm.similarPeers.length > 0) {
      const topPeers = firm.similarPeers.slice(0, 3).map((p) => `${p.code} ${p.name}`).join(', ');
      lines.push(`- **Top Financial-DNA Comparable Peers**: ${topPeers}`);
    }
    lines.push('');
    lines.push(
      `**Verdict**: ${
        firm.nFlags >= 3
          ? `High-priority due diligence recommended (${firm.nFlags} / 7 red flags triggered [F5]).`
          : firm.nFlags >= 1
            ? `Selective watch warranted (${firm.nFlags} / 7 red flags triggered [F5]).`
            : `Clean baseline screen (0 / 7 red flags triggered [F5]).`
      }`
    );
    if (ragHits.length > 0) {
      lines.push('');
      lines.push('**Annual-Report Narrative Evidence (BM25 RAG)**:');
      for (const p of ragHits) {
        const snippet = p.text.slice(0, 190).replace(/[\d,.-]+$/, '').trim();
        lines.push(`- **[${p.citeId} · p.${p.page} · ${p.sectionEn}]**: "${snippet}..."`);
      }
    }
  } else {
    lines.push(`### 财报审计与投研摘要 — ${firm.code} ${firm.name}`);
    lines.push('');
    lines.push(`- **规模与现金流 [F1]**：${fMap.F1.textZh}`);
    lines.push(`- **盈利与杜邦分解 [F2]**：${fMap.F2.textZh}`);
    lines.push(`- **营运资金周期 [F3]**：${fMap.F3.textZh}`);
    lines.push(`- **偿债与利息保障 [F4]**：${fMap.F4.textZh}`);
    lines.push(`- **红旗与政府补助审计 [F5]**：${fMap.F5.textZh}`);
    if (fMap.F6) lines.push(`- **无监督 AI 异常检测 [F6]**：${fMap.F6.textZh}`);
    if (firm.similarPeers && firm.similarPeers.length > 0) {
      const topPeers = firm.similarPeers.slice(0, 3).map((p) => `${p.code} ${p.name}`).join('、');
      lines.push(`- **财务基因最相似可比公司**：${topPeers}`);
    }
    lines.push('');
    lines.push(
      `**综合结论**：${
        firm.nFlags >= 3
          ? `建议重点核查（触发 ${firm.nFlags} / 7 项会计红旗 [F5]）。`
          : firm.nFlags >= 1
            ? `建议结合附注跟踪关注（触发 ${firm.nFlags} / 7 项会计红旗 [F5]）。`
            : `基础财务体检健康（触发 0 / 7 项会计红旗 [F5]）。`
      }`
    );
    if (ragHits.length > 0) {
      lines.push('');
      lines.push('**年报原文检索证据（BM25 页码溯源）**：');
      for (const p of ragHits) {
        const snippet = p.text.slice(0, 170).replace(/[\d,.-]+$/, '').trim();
        lines.push(`- **[${p.citeId} · 第 ${p.page} 页 · ${p.sectionZh}]**："${snippet}..."`);
      }
    }
  }

  const reply = lines.join('\n');
  return {
    mode: 'deterministic-client',
    reply,
    factBank,
    ragPassages: ragHits,
    faithfulness: verifyClientFaithfulness(reply, factBank, ragHits),
  };
}

export function AiCopilotTab({ data, lang, preselectedFirm }: AiCopilotTabProps) {
  const en = lang === 'en';
  const defaultFirm = useMemo(
    () => preselectedFirm ?? data.firms.find((f) => f.code === '839944') ?? data.firms[0],
    [data.firms, preselectedFirm]
  );

  const [selectedCode, setSelectedCode] = useState<string>(defaultFirm?.code ?? '839944');
  const [firmSearch, setFirmSearch] = useState('');
  const [question, setQuestion] = useState(
    en
      ? 'Generate an executive audit memo covering profitability, red flags, government subsidies, and cash-flow risks.'
      : '生成一份审计与投研备忘录，重点分析盈利质量、政府补助依赖、红旗项与现金流风险。'
  );
  const [provider, setProvider] = useState<'deterministic' | 'openai_compatible' | 'gemini' | 'ollama'>('deterministic');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [modelName, setModelName] = useState('gpt-4o-mini');
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<CopilotResponse | null>(null);

  const [ragQuery, setRagQuery] = useState('政府补助 客户集中 重大风险 审计意见');
  const [ragHits, setRagHits] = useState<RagHit[]>([]);

  useEffect(() => {
    if (preselectedFirm) {
      setSelectedCode(preselectedFirm.code);
    }
  }, [preselectedFirm]);

  const firm = useMemo(
    () => data.firms.find((f) => f.code === selectedCode) ?? defaultFirm,
    [data.firms, selectedCode, defaultFirm]
  );

  const sampleRag = data.ai?.sampleRag ?? null;

  // Run initial client-side BM25 search over the bundled 126-page annual report
  useEffect(() => {
    if (sampleRag && sampleRag.chunks.length > 0) {
      setRagHits(clientBm25(sampleRag.chunks, ragQuery, 4));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleRag]);

  // Run initial deterministic grounded brief when firm or lang changes
  useEffect(() => {
    if (!firm) return;
    setResponse(buildOfflineGroundedResponse(firm, question, lang, sampleRag?.chunks ?? []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firm, lang]);

  const matchingFirms = useMemo(() => {
    const q = firmSearch.trim().toLowerCase();
    if (!q) {
      const topAnom = (data.ai?.topAnomalies ?? []).slice(0, 4).map((a) => a.code);
      const featured = ['839944', '873893', '873762', ...topAnom];
      const uniq = Array.from(new Set(featured));
      return uniq.map((c) => data.firms.find((f) => f.code === c)).filter(Boolean) as FirmRecord[];
    }
    return data.firms
      .filter((f) => f.code.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
      .slice(0, 8);
  }, [data.firms, data.ai, firmSearch]);

  const handleRunCopilot = async (customPrompt?: string) => {
    if (!firm) return;
    const q = (customPrompt ?? question).trim();
    if (customPrompt) setQuestion(customPrompt);
    setLoading(true);

    // If user selected an external BYOK LLM provider, call FastAPI backend /api/ai/copilot
    if (provider !== 'deterministic') {
      try {
        const res = await fetch(`${guessApiBase()}/api/ai/copilot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stockCode: firm.code,
            question: q,
            lang,
            currency: 'CNY',
            provider,
            apiKey,
            baseUrl: provider === 'openai_compatible' || provider === 'ollama' ? baseUrl : undefined,
            model: modelName || undefined,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json: CopilotResponse = await res.json();
        setResponse(json);
        setLoading(false);
        return;
      } catch (err) {
        const fallback = buildOfflineGroundedResponse(firm, q, lang, sampleRag?.chunks ?? []);
        fallback.llmFallbackReason =
          (err instanceof Error ? err.message : String(err)) +
          (en ? ' — fell back to deterministic zero-key grounded engine.' : ' — 已安全降级为零 Key 确定性引擎。');
        setResponse(fallback);
        setLoading(false);
        return;
      }
    }

    // Zero-key grounded engine (instant, 100% faithful on both GitHub Pages & localhost)
    setResponse(buildOfflineGroundedResponse(firm, q, lang, sampleRag?.chunks ?? []));
    setLoading(false);
  };

  const handleRagSearch = () => {
    if (!sampleRag) return;
    setRagHits(clientBm25(sampleRag.chunks, ragQuery, 4));
  };

  const quickPrompts = en
    ? [
        'Generate full executive audit & investment memo.',
        'Audit subsidy dependence and all triggered red flags.',
        'Evaluate working capital cycle (DSO/DIO) and cash-flow quality.',
        'Summarize annual-report narrative risk disclosures & audit opinion.',
      ]
    : [
        '生成完整的财报审计与投研备忘录。',
        '重点核查政府补助依赖与全部触发的财务红旗。',
        '评估营运资金周期（DSO/DIO）与经营现金流质量。',
        '检索年报原文里的重大风险提示与审计意见。',
      ];

  return (
    <div className="space-y-5">
      {/* Architecture Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D4E2EE] bg-[#F0F6FB] px-4 py-3 text-xs">
        <div className="flex items-center gap-2 text-[#1F4E79]">
          <Bot className="h-4 w-4 shrink-0" />
          <div>
            <span className="font-bold">
              {en
                ? 'Grounded Financial Audit Copilot + Annual-Report BM25 RAG + Numerical Hallucination Guardrail'
                : '可溯源 AI 财务审计助手 + 年报原文 BM25 RAG 检索 + 数值防幻觉核验护栏'}
            </span>
            <span className="ml-2 text-[#475569]">
              {en
                ? 'Every figure in AI replies is verified against audited facts [F1]–[F6] & page-cited passages [P1]–[P4].'
                : '回复中出现的每一个金额与比率都会与结构化审计事实 [F1]–[F6] 及原文页码 [P1]–[P4] 自动交叉核验。'}
            </span>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4EA] px-2.5 py-0.5 text-[11px] font-semibold text-[#15803D]">
          <ShieldCheck className="h-3.5 w-3.5" />
          {en ? 'Zero-Key Mode Active · BYOK Optional' : '零 Key 确定性模式就绪 · 可选接入 BYOK 大模型'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN: Firm Context + Fact Bank + 126-Page Annual-Report RAG */}
        <div className="space-y-4 lg:col-span-5">
          {/* Firm Context Selector */}
          <section className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en ? '1. Select Target Company (865 Pure-NEEQ Corpus)' : '1. 选择审计目标公司（865 家纯新三板库）'}
            </h3>
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
              <input
                type="text"
                value={firmSearch}
                onChange={(e) => setFirmSearch(e.target.value)}
                placeholder={en ? 'Search any of 865 firms (code or name)...' : '搜索任意公司代码或简称...'}
                className="w-full rounded-md border border-[#D6D2C7] bg-[#FAF9F5] py-1.5 pl-8 pr-3 text-xs focus:border-[#1F4E79] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {matchingFirms.map((f) => (
                <button
                  key={f.code}
                  onClick={() => setSelectedCode(f.code)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                    firm?.code === f.code
                      ? 'border-[#1F4E79] bg-[#1F4E79] text-white'
                      : 'border-[#E2DFD5] bg-[#FAF9F5] text-[#1E293B] hover:border-[#1F4E79]'
                  }`}
                >
                  <span className="font-mono-num font-bold">{f.code}</span> {f.name}
                  {f.aiIsAnomaly ? ' ⚠' : ''}
                </button>
              ))}
            </div>

            {/* Structured Fact Bank */}
            {response && (
              <div className="mt-3.5 border-t border-[#ECE9E1] pt-3">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#1F4E79]">
                  <BookOpen className="h-3.5 w-3.5" />
                  {en ? 'Audited Citation Fact Bank (Injected Context)' : '已注入的结构化审计事实库（引用锚点）'}
                </div>
                <div className="space-y-1.5">
                  {response.factBank.map((f) => (
                    <div key={f.id} className="rounded border border-[#EFECE4] bg-[#FCFBF8] px-2.5 py-1.5 text-[11px]">
                      <span className="font-mono-num mr-1.5 rounded bg-[#1F4E79] px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {f.id}
                      </span>
                      <span className="font-semibold text-[#15181C]">{en ? f.labelEn : f.labelZh}: </span>
                      <span className="text-[#475569]">{en ? f.textEn : f.textZh}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Annual-Report Narrative RAG + Audit Opinion & Risk Signals */}
          {sampleRag && (
            <section className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#0F766E]">
                  <FileSearch className="h-3.5 w-3.5" />
                  {en
                    ? `Annual-Report PDF RAG (${sampleRag.stockCode} · ${sampleRag.nPagesIndexed}p)`
                    : `年报全文 RAG 检索（${sampleRag.stockCode} · ${sampleRag.nPagesIndexed} 页）`}
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                    sampleRag.auditOpinion.isClean
                      ? 'bg-[#E6F4EA] text-[#15803D]'
                      : 'bg-[#FEF3C7] text-[#B45309]'
                  }`}
                >
                  {en ? sampleRag.auditOpinion.labelEn : sampleRag.auditOpinion.labelZh}
                  {sampleRag.auditOpinion.page ? ` (p.${sampleRag.auditOpinion.page})` : ''}
                </span>
              </div>

              {/* 5-Category Risk Signal Density */}
              <div className="mt-2.5 grid grid-cols-5 gap-1.5 text-center">
                {sampleRag.riskSignals.map((sig) => (
                  <div
                    key={sig.key}
                    title={sig.sampleQuote}
                    className="rounded border border-[#EFECE4] bg-[#FAF9F5] px-1.5 py-1.5"
                  >
                    <div className="font-mono-num text-sm font-bold text-[#1F4E79]">{sig.mentions}</div>
                    <div className="text-[10px] leading-tight text-[#555C66]">
                      {en ? sig.labelEn.split(' ')[0] : (RISK_SHORT_ZH[sig.key] ?? sig.labelZh)}
                    </div>
                  </div>
                ))}
              </div>

              {/* Live BM25 Search Box */}
              <div className="mt-3 flex gap-1.5">
                <input
                  type="text"
                  value={ragQuery}
                  onChange={(e) => setRagQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRagSearch();
                  }}
                  placeholder={en ? 'Search PDF narrative (e.g. 政府补助 客户 风险)...' : '检索年报原文（如 政府补助、客户集中、研发、诉讼）...'}
                  className="flex-1 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
                <button
                  onClick={handleRagSearch}
                  className="rounded-md bg-[#0F766E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B5A54]"
                >
                  BM25
                </button>
              </div>

              <div className="mt-2.5 max-h-60 space-y-2 overflow-auto">
                {ragHits.map((hit) => (
                  <div key={`${hit.citeId}_${hit.page}`} className="rounded border border-[#ECE9E1] bg-[#FCFBF8] p-2.5 text-[11px]">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="font-mono-num font-bold text-[#0F766E]">
                        [{hit.citeId} · p.{hit.page} · {en ? hit.sectionEn : hit.sectionZh}]
                      </span>
                      <span className="font-mono-num text-[#64748B]">BM25 {hit.score.toFixed(2)}</span>
                    </div>
                    <p className="mt-1 leading-relaxed text-[#334155]">{hit.text.slice(0, 220)}...</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* RIGHT COLUMN: Grounded AI Copilot + BYOK Config + Numerical Faithfulness Guardrail */}
        <div className="space-y-4 lg:col-span-7">
          <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECE9E1] pb-3">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#1F4E79]">
                  <Sparkles className="h-3.5 w-3.5" />
                  {en ? '2. Grounded Financial Copilot & Memo Synthesizer' : '2. 可溯源 AI 财务审计问答与投研备忘录'}
                </div>
                <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
                  {firm ? `${firm.code} ${firm.name} · FY${firm.year}` : ''}
                </h2>
              </div>

              {/* Engine Mode Selector */}
              <div className="flex items-center gap-1.5 text-xs">
                <KeyRound className="h-3.5 w-3.5 text-[#64748B]" />
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as typeof provider)}
                  className="rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-2 py-1 text-xs font-medium text-[#15181C]"
                >
                  <option value="deterministic">{en ? 'Zero-Key Grounded Engine (Default)' : '零 Key 确定性引擎（默认免配置）'}</option>
                  <option value="openai_compatible">{en ? 'BYOK: OpenAI / DeepSeek / Qwen' : 'BYOK：OpenAI / DeepSeek / 通义千问'}</option>
                  <option value="gemini">{en ? 'BYOK: Google Gemini' : 'BYOK：Google Gemini'}</option>
                  <option value="ollama">{en ? 'Local Ollama (Zero Cloud)' : '本地 Ollama（纯本地大模型）'}</option>
                </select>
              </div>
            </div>

            {/* Optional BYOK Config Drawer */}
            {provider !== 'deterministic' && (
              <div className="mt-3 grid grid-cols-1 gap-2 rounded-md border border-[#E2DFD5] bg-[#FAF9F5] p-3 text-xs sm:grid-cols-3">
                {provider !== 'gemini' && (
                  <input
                    type="text"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={provider === 'ollama' ? 'http://localhost:11434/v1' : 'https://api.openai.com/v1'}
                    className="font-mono-num rounded border border-[#D6D2C7] bg-white px-2 py-1 text-[11px]"
                  />
                )}
                <input
                  type="text"
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder={provider === 'gemini' ? 'gemini-2.0-flash' : 'gpt-4o-mini / deepseek-chat'}
                  className="font-mono-num rounded border border-[#D6D2C7] bg-white px-2 py-1 text-[11px]"
                />
                {provider !== 'ollama' && (
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={en ? 'API Key (session memory only)' : 'API Key（仅内存透传不落盘）'}
                    className="font-mono-num rounded border border-[#D6D2C7] bg-white px-2 py-1 text-[11px]"
                  />
                )}
              </div>
            )}

            {/* Quick Prompt Chips */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {quickPrompts.map((qp) => (
                <button
                  key={qp}
                  onClick={() => handleRunCopilot(qp)}
                  className="rounded-full border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#1F4E79] hover:text-[#1F4E79]"
                >
                  {qp}
                </button>
              ))}
            </div>

            {/* Question Box */}
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !loading) handleRunCopilot();
                }}
                placeholder={en ? 'Ask any financial or audit question about this company...' : '输入任意财务/审计追问...'}
                className="flex-1 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-3 py-2 text-xs text-[#15181C] focus:border-[#1F4E79] focus:bg-white focus:outline-none"
              />
              <button
                disabled={loading}
                onClick={() => handleRunCopilot()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#1F4E79] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#163A5B] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {loading ? (en ? 'Running...' : '生成中...') : en ? 'Analyze' : '生成分析'}
              </button>
            </div>

            {/* Fallback warning if BYOK failed */}
            {response?.llmFallbackReason && (
              <div className="mt-3 flex items-center gap-2 rounded-md border border-[#F6D58E] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{response.llmFallbackReason}</span>
              </div>
            )}

            {/* Numerical Faithfulness Guardrail Banner */}
            {response && (
              <div
                className={`mt-4 rounded-md border px-3.5 py-2.5 text-xs ${
                  response.faithfulness.score >= 0.99
                    ? 'border-[#CFE8D5] bg-[#F2F8F3]'
                    : 'border-[#F5C2C2] bg-[#FEF2F2]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold">
                    {response.faithfulness.score >= 0.99 ? (
                      <CheckCircle2 className="h-4 w-4 text-[#15803D]" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-[#B91C1C]" />
                    )}
                    <span className={response.faithfulness.score >= 0.99 ? 'text-[#166534]' : 'text-[#B91C1C]'}>
                      {en
                        ? `AI Hallucination Guardrail · Numerical Faithfulness: ${(response.faithfulness.score * 100).toFixed(0)}% (${response.faithfulness.verifiedCount}/${response.faithfulness.totalClaims} figures verified)`
                        : `AI 防幻觉数值护栏 · 忠实度评分：${(response.faithfulness.score * 100).toFixed(0)}%（已核验 ${response.faithfulness.verifiedCount}/${response.faithfulness.totalClaims} 项数字）`}
                    </span>
                  </div>
                  <span className="font-mono-num rounded bg-white px-2 py-0.5 text-[10.5px] text-[#475569] border border-[#E2DFD5]">
                    {response.mode}
                  </span>
                </div>

                {response.faithfulness.claims.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {response.faithfulness.claims.slice(0, 14).map((c, idx) => (
                      <span
                        key={`${c.token}_${idx}`}
                        className={`font-mono-num rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          c.verified ? 'bg-[#E6F4EA] text-[#166534]' : 'bg-[#FEE2E2] text-[#B91C1C]'
                        }`}
                      >
                        {c.verified ? '✓' : '✗'} {c.token}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Grounded Output Body */}
            {response && (
              <div className="mt-4 space-y-2 rounded-md border border-[#ECE9E1] bg-[#FCFBF8] p-4 text-xs leading-relaxed text-[#1E293B]">
                {response.reply.split('\n').map((line, i) => {
                  const trimmed = line.trim();
                  if (!trimmed) return <div key={i} className="h-1" />;
                  if (trimmed.startsWith('### ')) {
                    return (
                      <h3 key={i} className="text-sm font-bold text-[#15181C]">
                        {trimmed.slice(4)}
                      </h3>
                    );
                  }
                  // Render bold markdown segments + citation badges cleanly
                  const parts = trimmed.split(/(\*\*[^*]+\*\*|\[(?:F\d+|P\d+[^\]]*)\])/g);
                  return (
                    <p key={i} className={trimmed.startsWith('- ') ? 'pl-2' : ''}>
                      {parts.map((part, pIdx) => {
                        if (part.startsWith('**') && part.endsWith('**')) {
                          return (
                            <strong key={pIdx} className="font-semibold text-[#15181C]">
                              {part.slice(2, -2)}
                            </strong>
                          );
                        }
                        if (/^\[(?:F\d+|P\d+[^\]]*)\]$/.test(part)) {
                          return (
                            <span
                              key={pIdx}
                              className="font-mono-num mx-0.5 rounded bg-[#EBF3FA] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1F4E79]"
                            >
                              {part}
                            </span>
                          );
                        }
                        return <span key={pIdx}>{part}</span>;
                      })}
                    </p>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
