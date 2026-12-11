import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { CheckCircle2, AlertTriangle, ArrowUpRight, ShieldCheck, BarChart3 } from 'lucide-react';
import type { Lang, WorkbenchBundle } from '../types';
import { EChart } from './EChart';
import { flagMeta, fmtPct, fmtPVal } from '../utils/format';

interface OverviewTabProps {
  data: WorkbenchBundle;
  lang: Lang;
  onSelectSector: (secCode: string) => void;
  onJumpTab: (tab: 'screener' | 'statlab' | 'riskmodel' | 'sql') => void;
}

export function OverviewTab({ data, lang, onSelectSector, onJumpTab }: OverviewTabProps) {
  const { meta, sectors, redFlags, hypothesisTests, model, dataQualityChecks } = data;
  const en = lang === 'en';

  const rfCv = model?.cvSummary.find((r) => r.model === 'random_forest');
  const bestAiModel = data.ai?.benchmark?.models.length
    ? [...data.ai.benchmark.models].sort((a, b) => b.rocAucMean - a.rocAucMean)[0]
    : null;

  const topSectors = useMemo(() => sectors.slice(0, 12), [sectors]);

  const sectorOption: EChartsOption = useMemo(() => {
    const rev = [...topSectors].reverse();
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: unknown) => {
          const item = (params as { dataIndex: number }[])[0];
          const s = rev[item.dataIndex];
          return `
            <div style="font-size:12px;line-height:1.6">
              <strong>${en ? s.sector_en : s.csrc_sector_name}</strong> (${s.csrc_sector_code})<br/>
              ${en ? 'Firms' : '家数'}: <b>${s.n_firms}</b> (${s.sample_share_pct}%)<br/>
              ${en ? 'Median GM' : '毛利率中位数'}: ${fmtPct(s.median_gross_margin)}<br/>
              ${en ? 'Median ROE' : 'ROE 中位数'}: ${fmtPct(s.median_roe)}<br/>
              ${en ? 'Subsidy Dep. (OP>0)' : '盈利公司补助依赖'}: ${s.subsidy_dep_share_profitable_pct ?? '—'}%<br/>
              <span style="color:#1F4E79">${en ? 'Click bar to inspect firms →' : '点击柱条筛选该行业公司 →'}</span>
            </div>`;
        },
      },
      grid: { top: 10, right: 56, bottom: 24, left: en ? 185 : 120 },
      xAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E1' } },
        axisLabel: { color: '#64748B', fontSize: 11 },
      },
      yAxis: {
        type: 'category',
        data: rev.map((s) => (en ? s.sector_en : s.csrc_sector_name)),
        axisLine: { lineStyle: { color: '#D6D2C7' } },
        axisTick: { show: false },
        axisLabel: { color: '#1E293B', fontSize: 11.5 },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 18,
          cursor: 'pointer',
          data: rev.map((s) => ({
            value: s.n_firms,
            secCode: s.csrc_sector_code,
            itemStyle: {
              borderRadius: [0, 3, 3, 0],
              color:
                s.industry_bucket === '制造'
                  ? '#1F4E79'
                  : s.industry_bucket === '软件信息'
                    ? '#0F766E'
                    : '#64748B',
            },
          })),
          label: {
            show: true,
            position: 'right',
            color: '#334155',
            fontSize: 11,
            fontFamily: 'ui-monospace, monospace',
            formatter: (p: unknown) => {
              const idx = (p as { dataIndex: number }).dataIndex;
              const s = rev[idx];
              return `${s.n_firms} (${s.sample_share_pct.toFixed(1)}%)`;
            },
          },
        },
      ],
    };
  }, [topSectors, en]);

  const overallFlags = useMemo(() => {
    return redFlags
      .filter((r) => (r.industry === '合计' || r.industry === '全样本') && r.flag.startsWith('flag_'))
      .sort((a, b) => b.share_of_evaluated - a.share_of_evaluated);
  }, [redFlags]);

  const flagOption: EChartsOption = useMemo(() => {
    const rev = [...overallFlags].reverse();
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: unknown) => {
          const idx = (params as { dataIndex: number }[])[0].dataIndex;
          const r = rev[idx];
          const m = flagMeta(r.flag, lang);
          return `
            <div style="font-size:12px;line-height:1.6">
              <strong>${m.label}</strong><br/>
              ${en ? 'Rule' : '规则'}: ${m.rule}<br/>
              ${en ? 'Triggered' : '触发家数'}: <b>${r.n_flag} / ${r.n_evaluated}</b> (${fmtPct(r.share_of_evaluated)})
            </div>`;
        },
      },
      grid: { top: 10, right: 88, bottom: 24, left: en ? 145 : 108 },
      xAxis: {
        type: 'value',
        max: 0.55,
        axisLabel: {
          color: '#64748B',
          fontSize: 11,
          formatter: (v: number) => `${Math.round(v * 100)}%`,
        },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
      },
      yAxis: {
        type: 'category',
        data: rev.map((r) => flagMeta(r.flag, lang).label),
        axisLine: { lineStyle: { color: '#D6D2C7' } },
        axisTick: { show: false },
        axisLabel: { color: '#1E293B', fontSize: 11.5 },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 20,
          data: rev.map((r) => ({
            value: r.share_of_evaluated,
            itemStyle: {
              borderRadius: [0, 3, 3, 0],
              color:
                r.flag === 'flag_subsidy_dependent'
                  ? '#B45309'
                  : r.share_of_evaluated >= 0.15
                    ? '#B91C1C'
                    : '#475569',
            },
          })),
          label: {
            show: true,
            position: 'right',
            color: '#1E293B',
            fontSize: 11,
            fontFamily: 'ui-monospace, monospace',
            formatter: (p: unknown) => {
              const idx = (p as { dataIndex: number }).dataIndex;
              const r = rev[idx];
              return `${(r.share_of_evaluated * 100).toFixed(1)}% (${r.n_flag}/${r.n_evaluated})`;
            },
          },
        },
      ],
    };
  }, [overallFlags, lang, en]);

  const headlineTests = useMemo(() => {
    const pick = (field: string, treatment: string) =>
      hypothesisTests.find((h) => h.field === field && h.treatment === treatment);
    return [
      {
        title: en ? 'Gross Margin Spread' : '毛利率差（软件 vs 制造）',
        row: pick('gross_margin', 'quality'),
        accent: 'text-[#0F766E]',
        note: en
          ? 'Software commands higher gross margin, yet period expenses erase the edge.'
          : '软件毛利显著高出制造，但高研发与期间费用迅速吞噬毛利优势。',
      },
      {
        title: en ? 'Net Margin & ROE Inversion' : '净利率反转（软件 vs 制造）',
        row: pick('net_margin', 'quality'),
        accent: 'text-[#B91C1C]',
        note: en
          ? 'ROE mirrors Net Margin (Spearman r = 0.906): Software 0.9% vs Mfg 5.4% (p = 0.007).'
          : '净利率与 ROE 高度同步（Spearman 0.906），软件 ROE 仅 0.9% vs 制造 5.4%（p=0.007）。',
      },
      {
        title: en ? 'Inventory Cycle (DIO)' : '存货周转天数（DIO）',
        row: pick('dio', 'quality'),
        accent: 'text-[#1F4E79]',
        note: en
          ? 'Even among firms that explicitly carry inventory (n=101 vs 409), Software turns 46d faster.'
          : '即使只看有存货行公司（101 vs 409 家），软件周转仍显著快 46 天。',
      },
      {
        title: en ? 'DSO Outlier Illusion (IQR)' : 'DSO 极值假象证伪（去 IQR）',
        row: pick('dso', 'iqr'),
        accent: 'text-[#475569]',
        note: en
          ? 'Raw +6d gap (p=0.087) vanishes to 95d vs 94d (p=0.471) once right-tail outliers are trimmed.'
          : '主口径 +6 天（p=0.087）在剔除 IQR 极值后彻底收敛至 95 天 vs 94 天（p=0.471）。',
      },
    ];
  }, [hypothesisTests, en]);

  return (
    <div className="space-y-6">
      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 gap-3.5 md:grid-cols-5">
        <div className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
            {en ? 'Pure-NEEQ Corpus' : '纯新三板样本'}
          </div>
          <div className="font-mono-num mt-1 text-2xl font-bold text-[#15181C]">{meta.nFirms}</div>
          <div className="mt-1 text-xs text-[#555C66]">
            {en
              ? `${meta.nMfg} Mfg · ${meta.nSoftware} SW · ${meta.nOther} Other`
              : `制造 ${meta.nMfg} · 软件 ${meta.nSoftware} · 其他 ${meta.nOther}`}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
            {en ? 'Statement Completeness' : '核心科目完整度'}
          </div>
          <div className="font-mono-num mt-1 text-2xl font-bold text-[#1F4E79]">
            {(meta.npCoverage * 100).toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-[#555C66]">
            {en
              ? `Net Profit · OCF ${(meta.ocfCoverage * 100).toFixed(1)}%`
              : `净利润覆盖 · OCF ${(meta.ocfCoverage * 100).toFixed(1)}%`}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
            {en ? 'CSRC Sector Coverage' : '官方证监会行业'}
          </div>
          <div className="font-mono-num mt-1 text-2xl font-bold text-[#0F766E]">
            {(meta.csrcClassifiedShare * 100).toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-[#555C66]">
            {en ? `${sectors.length - 1} CSRC categories · 14 unfiled` : `${sectors.length - 1} 个门类 · 仅 14 家未归档`}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
            {en ? 'Exact DuPont / BS Audit' : '杜邦恒等与勾稽'}
          </div>
          <div className="font-mono-num mt-1 text-2xl font-bold text-[#15803D]">
            {meta.dupontCompleteN}
          </div>
          <div className="mt-1 text-xs text-[#555C66]">
            {en
              ? `BS pass ${meta.bsArticulationOk}/${meta.bsArticulationEval} (99.8%)`
              : `资产负债表勾稽 ${meta.bsArticulationOk}/${meta.bsArticulationEval} (99.8%)`}
          </div>
        </div>

        <div className="col-span-2 rounded-lg border border-[#E2DFD5] bg-white p-4 shadow-xs md:col-span-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
            {bestAiModel
              ? en ? 'Leak-Free AI ROC-AUC' : '去泄漏 AI ROC-AUC'
              : en ? 'Leak-Free RF ROC-AUC' : '去泄漏模型 ROC-AUC'}
          </div>
          <div className="font-mono-num mt-1 text-2xl font-bold text-[#B45309]">
            {bestAiModel ? bestAiModel.rocAucMean.toFixed(3) : rfCv ? rfCv.roc_auc_mean.toFixed(3) : '—'}
          </div>
          <div className="mt-1 text-xs text-[#555C66]">
            {bestAiModel && model
              ? en
                ? `MLP PR ${bestAiModel.prAucMean.toFixed(3)} (+${Math.round((bestAiModel.prAucMean / model.prevalence - 1) * 100)}% lift)`
                : `MLP PR ${bestAiModel.prAucMean.toFixed(3)}（+${Math.round((bestAiModel.prAucMean / model.prevalence - 1) * 100)}%）`
              : rfCv && model
                ? en
                  ? `PR-AUC ${rfCv.pr_auc_mean.toFixed(3)} (+${Math.round((rfCv.pr_auc_mean / model.prevalence - 1) * 100)}% lift)`
                  : `PR-AUC ${rfCv.pr_auc_mean.toFixed(3)}（基线提升 +${Math.round((rfCv.pr_auc_mean / model.prevalence - 1) * 100)}%）`
                : '—'}
          </div>
        </div>
      </div>

      {/* DuckDB SQL Automated Data-Quality Assertion Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D7E4D8] bg-[#F2F8F3] px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2 font-semibold text-[#166534]">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>
            {en
              ? 'DuckDB Star-Schema SQL Quality Assertions (sql/05_audit_data_quality.sql):'
              : 'DuckDB 星型数仓 SQL 自动化质量断言（sql/05_audit_data_quality.sql）：'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dataQualityChecks.map((chk) => (
            <span
              key={chk.check_name}
              className="font-mono-num inline-flex items-center gap-1 rounded-full border border-[#BBDFC2] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#166534]"
            >
              <CheckCircle2 className="h-3 w-3 text-[#15803D]" />
              {chk.check_name} ({chk.total_evaluated})
            </span>
          ))}
          <button
            onClick={() => onJumpTab('sql')}
            className="inline-flex items-center gap-1 rounded-md bg-[#166534] px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-[#14532D]"
          >
            {en ? 'Open SQL Warehouse' : '进入 SQL 数仓'}
            <ArrowUpRight className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Main 2-Col Visuals: CSRC Sectors + 7-Rule Red Flags */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1F4E79]">
                {en ? 'CSRC 19-Category Taxonomy · Clickable' : '证监会 19 门类行业分布 · 点击可下钻'}
              </div>
              <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
                {en
                  ? 'Top 12 Official CSRC Sectors Across 865 Pure-NEEQ Firms'
                  : '865 家纯新三板公司前 12 大证监会官方行业'}
              </h2>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[#555C66]">
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-2.5 w-2.5 rounded-xs bg-[#1F4E79]" />
                {en ? 'Mfg' : '制造'}
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-2.5 w-2.5 rounded-xs bg-[#0F766E]" />
                {en ? 'SW' : '软件'}
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-2.5 w-2.5 rounded-xs bg-[#64748B]" />
                {en ? 'Other' : '其他'}
              </span>
            </div>
          </div>
          <EChart
            option={sectorOption}
            height={360}
            onClick={(params: unknown) => {
              const secCode = (params as { data?: { secCode?: string } })?.data?.secCode;
              if (secCode) onSelectSector(secCode);
            }}
          />
        </section>

        <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#B91C1C]">
                {en ? '7-Rule Financial Audit Scorecard' : '7 项财务红旗审计检出率'}
              </div>
              <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
                {en
                  ? '47.0% Weak Interest Cover & 25.0% Profit-Firm Subsidy Dependence'
                  : '47.0% 触发利息保障偏弱，25.0% 盈利公司依赖政府补助'}
              </h2>
            </div>
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#B45309]" />
          </div>
          <EChart option={flagOption} height={360} />
        </section>
      </div>

      {/* Empirical Hypothesis Highlights */}
      <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0F766E]">
              {en ? 'Non-Parametric Statistical Inference · Software & IT vs Manufacturing' : '非参数假设检验核心发现 · 软件信息 vs 制造业'}
            </div>
            <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
              {en
                ? 'Four Headline Findings Verified by Two-Sided Mann-Whitney U & 2,000-Resample Bootstrap 95% CIs'
                : '经双侧 Mann-Whitney U 与 2,000 次 Bootstrap 95% 置信区间检验的四项核心结论'}
            </h2>
          </div>
          <button
            onClick={() => onJumpTab('statlab')}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#D6D2C7] bg-[#FAF9F5] px-3 py-1.5 text-xs font-medium text-[#15181C] transition hover:border-[#1F4E79] hover:text-[#1F4E79]"
          >
            <BarChart3 className="h-3.5 w-3.5" />
            {en ? 'Explore Full Statistical Lab' : '进入统计与杜邦实验室'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-4">
          {headlineTests.map((card) => {
            const r = card.row;
            const diffStr = r
              ? r.as_pct
                ? `${(r.median_diff ?? 0) > 0 ? '+' : ''}${((r.median_diff ?? 0) * 100).toFixed(1)} pp`
                : `${(r.median_diff ?? 0) > 0 ? '+' : ''}${(r.median_diff ?? 0).toFixed(1)}d`
              : '—';
            const ciStr = r
              ? r.as_pct
                ? `[${((r.ci_low ?? 0) * 100).toFixed(1)}, ${((r.ci_high ?? 0) * 100).toFixed(1)}] pp`
                : `[${(r.ci_low ?? 0).toFixed(0)}, ${(r.ci_high ?? 0).toFixed(0)}]d`
              : '—';
            const sig = r && r.p_value !== null && r.p_value < 0.05;
            return (
              <div key={card.title} className="rounded-md border border-[#EAE7DE] bg-[#FAF9F5] p-3.5">
                <div className="text-xs font-semibold text-[#334155]">{card.title}</div>
                <div className={`font-mono-num mt-1.5 text-xl font-bold ${card.accent}`}>{diffStr}</div>
                <div className="font-mono-num mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#555C66]">
                  <span>CI {ciStr}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold ${
                      sig ? 'bg-[#E6F4EA] text-[#15803D]' : 'bg-[#ECEAE2] text-[#475569]'
                    }`}
                  >
                    p {fmtPVal(r?.p_value)} {sig ? '✓' : 'n.s.'}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#555C66]">{card.note}</p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
