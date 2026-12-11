import { useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { FlaskConical, Sigma } from 'lucide-react';
import type { Lang, WorkbenchBundle } from '../types';
import { EChart } from './EChart';
import { fmtNum, fmtPct, fmtPVal, industryLabel } from '../utils/format';

interface StatLabTabProps {
  data: WorkbenchBundle;
  lang: Lang;
}

const TREATMENTS = [
  { id: 'all', en: 'All Observed (Raw)', zh: '全样本（未去极值）' },
  { id: 'quality', en: '730-Day Cap (Main)', zh: '主口径（730 天打帽）' },
  { id: 'winsor', en: '1%/99% Winsorized', zh: '1%/99% 缩尾' },
  { id: 'iqr', en: 'IQR Trimmed (1.5×IQR)', zh: '去 IQR 极值' },
];

const METRIC_LABEL_EN: Record<string, string> = {
  dso: 'DSO (Days)',
  dio: 'DIO (Days)',
  ccc: 'Cash Conversion Cycle (Days)',
  gross_margin: 'Gross Margin',
  net_margin: 'Net Margin',
  roe: 'ROE (Valid Equity)',
  accruals_to_revenue: 'Accruals / Revenue',
};

export function StatLabTab({ data, lang }: StatLabTabProps) {
  const en = lang === 'en';
  const [treatment, setTreatment] = useState<string>('iqr');
  const [testFilter, setTestFilter] = useState<'quality' | 'iqr' | 'both'>('both');

  const getMed = (ind: string, field: string, tr: string): { median: number | null; n: number } => {
    const row = data.sensitivity.find((s) => s.industry === ind && s.field === field && s.treatment === tr);
    return { median: row?.median ?? null, n: row?.n ?? 0 };
  };

  // Working Capital Days chart under selected outlier treatment
  const wcOpt: EChartsOption = useMemo(() => {
    const fields = ['dso', 'dio', 'dpo', 'ccc'];
    const labels = ['DSO', 'DIO', 'DPO', 'CCC'];
    const inds = [
      { key: '制造', name: en ? 'Manufacturing' : '制造业', color: '#1F4E79' },
      { key: '软件信息', name: en ? 'Software & IT' : '软件信息', color: '#0F766E' },
      { key: '其他', name: en ? 'Other Sectors' : '其他门类', color: '#64748B' },
    ];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { top: 0, right: 8, textStyle: { fontSize: 11, color: '#334155' } },
      grid: { top: 34, right: 16, bottom: 28, left: 46 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: '#D6D2C7' } },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        name: en ? 'Median Days' : '中位天数',
        nameTextStyle: { color: '#64748B', fontSize: 11 },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
      },
      series: inds.map((ind) => ({
        name: ind.name,
        type: 'bar',
        barMaxWidth: 24,
        itemStyle: { color: ind.color, borderRadius: [3, 3, 0, 0] },
        label: {
          show: true,
          position: 'top',
          fontSize: 10,
          fontFamily: 'ui-monospace, monospace',
          color: '#334155',
          formatter: (p: unknown) => {
            const v = (p as { value: number | null }).value;
            return v !== null && v !== undefined ? `${Math.round(v)}d` : '';
          },
        },
        data: fields.map((f) => {
          const val = getMed(ind.key, f, treatment).median;
          return val !== null ? Number(val.toFixed(1)) : null;
        }),
      })),
    };
  }, [data.sensitivity, treatment, en]);

  // DSO trajectory across all 4 outlier treatments
  const dsoTrajectoryOpt: EChartsOption = useMemo(() => {
    const trIds = ['all', 'quality', 'winsor', 'iqr'];
    const trNames = trIds.map((id) => {
      const m = TREATMENTS.find((t) => t.id === id)!;
      return en ? m.en.split(' ')[0] : m.zh.replace(/（.*）/, '');
    });
    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, right: 8, textStyle: { fontSize: 11, color: '#334155' } },
      grid: { top: 34, right: 16, bottom: 28, left: 48 },
      xAxis: {
        type: 'category',
        data: trNames,
        axisLine: { lineStyle: { color: '#D6D2C7' } },
      },
      yAxis: {
        type: 'value',
        min: 70,
        max: 115,
        name: en ? 'Median DSO (d)' : 'DSO 中位数（天）',
        nameTextStyle: { color: '#64748B', fontSize: 11 },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
      },
      series: [
        {
          name: en ? 'Software & IT' : '软件信息',
          type: 'line',
          symbolSize: 8,
          lineStyle: { width: 2.5, color: '#0F766E' },
          itemStyle: { color: '#0F766E' },
          label: { show: true, position: 'top', fontSize: 10.5, fontFamily: 'ui-monospace, monospace' },
          data: trIds.map((t) => {
            const v = getMed('软件信息', 'dso', t).median;
            return v !== null ? Number(v.toFixed(1)) : null;
          }),
        },
        {
          name: en ? 'Manufacturing' : '制造业',
          type: 'line',
          symbolSize: 8,
          lineStyle: { width: 2.5, color: '#1F4E79' },
          itemStyle: { color: '#1F4E79' },
          label: { show: true, position: 'bottom', fontSize: 10.5, fontFamily: 'ui-monospace, monospace' },
          data: trIds.map((t) => {
            const v = getMed('制造', 'dso', t).median;
            return v !== null ? Number(v.toFixed(1)) : null;
          }),
        },
      ],
    };
  }, [data.sensitivity, en]);

  // DuPont 3-Factor grouped chart
  const dupontOpt: EChartsOption = useMemo(() => {
    const rows = data.dupont.industry;
    const inds = rows.map((r) => industryLabel(r.industry, lang));
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { top: 0, right: 8, textStyle: { fontSize: 11, color: '#334155' } },
      grid: { top: 34, right: 16, bottom: 26, left: 48 },
      xAxis: { type: 'category', data: inds, axisLine: { lineStyle: { color: '#D6D2C7' } } },
      yAxis: {
        type: 'value',
        name: '%',
        splitLine: { lineStyle: { color: '#ECE9E1' } },
      },
      series: [
        {
          name: en ? 'Median Net Margin (%)' : '净利率中位数 (%)',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#1F4E79', borderRadius: [3, 3, 0, 0] },
          data: rows.map((r) => Number((r.median_net_margin * 100).toFixed(2))),
          label: { show: true, position: 'top', fontSize: 10.5, formatter: '{c}%' },
        },
        {
          name: en ? 'Median ROE (%)' : 'ROE 中位数 (%)',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#0F766E', borderRadius: [3, 3, 0, 0] },
          data: rows.map((r) => Number((r.median_roe * 100).toFixed(2))),
          label: { show: true, position: 'top', fontSize: 10.5, formatter: '{c}%' },
        },
      ],
    };
  }, [data.dupont.industry, lang, en]);

  // PCA Explained Variance + Loadings Heatmap
  const pcaHeatmapOpt: EChartsOption = useMemo(() => {
    const loads = data.dupont.pcaLoadings;
    const comps = ['PC1 (30.6% Lev.)', 'PC2 (23.3% Scale)', 'PC3 (13.6% Cash)'];
    const heatData: [number, number, number][] = [];
    loads.forEach((row, yIdx) => {
      heatData.push([0, yIdx, Number(row.PC1.toFixed(2))]);
      heatData.push([1, yIdx, Number(row.PC2.toFixed(2))]);
      heatData.push([2, yIdx, Number(row.PC3.toFixed(2))]);
    });
    const featureEn: Record<string, string> = {
      debt_ratio_w: 'Debt Ratio',
      current_ratio_w: 'Current Ratio',
      equity_multiplier_w: 'Equity Multiplier',
      log_revenue: 'Log10 Revenue',
      log_assets: 'Log10 Assets',
      ar_to_revenue_w: 'AR / Revenue',
      inventory_to_revenue_w: 'Inventory / Revenue',
      gross_margin_w: 'Gross Margin',
      net_margin_w: 'Net Margin',
      asset_turnover_w: 'Asset Turnover',
      ocf_to_revenue_w: 'OCF / Revenue',
    };
    return {
      tooltip: {
        position: 'top',
        formatter: (p: unknown) => {
          const d = (p as { data: [number, number, number] }).data;
          const row = loads[d[1]];
          return `<b>${en ? featureEn[row.feature] ?? row.label : row.label}</b> × ${comps[d[0]]}: <b>${d[2]}</b>`;
        },
      },
      grid: { top: 14, right: 18, bottom: 42, left: en ? 115 : 88 },
      xAxis: {
        type: 'category',
        data: comps,
        splitArea: { show: true },
        axisLabel: { fontSize: 10.5, color: '#334155' },
      },
      yAxis: {
        type: 'category',
        data: loads.map((r) => (en ? featureEn[r.feature] ?? r.label : r.label)),
        splitArea: { show: true },
        axisLabel: { fontSize: 10.5, color: '#334155' },
      },
      visualMap: {
        min: -0.7,
        max: 0.7,
        calculable: false,
        orient: 'horizontal',
        left: 'center',
        bottom: 0,
        itemWidth: 10,
        itemHeight: 110,
        textStyle: { fontSize: 10, color: '#64748B' },
        inRange: {
          color: ['#B91C1C', '#F8FAFC', '#1F4E79'],
        },
      },
      series: [
        {
          type: 'heatmap',
          data: heatData,
          label: { show: true, fontSize: 10.5, fontFamily: 'ui-monospace, monospace', color: '#15181C' },
        },
      ],
    };
  }, [data.dupont.pcaLoadings, en]);

  const filteredTests = useMemo(() => {
    if (testFilter === 'both') return data.hypothesisTests;
    return data.hypothesisTests.filter((t) => t.treatment === testFilter);
  }, [data.hypothesisTests, testFilter]);

  return (
    <div className="space-y-5">
      {/* Outlier Treatment Robustness Lab */}
      <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECE9E1] pb-4">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#0F766E]">
              <FlaskConical className="h-3.5 w-3.5" />
              {en ? 'Interactive Outlier & Robustness Sensitivity Lab' : '异常值与口径稳健性交互实验室'}
            </div>
            <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
              {en
                ? 'Toggle Outlier Treatment to Inspect DSO Convergence (95d vs 94d, p = 0.471)'
                : '实时切换极值处理口径，验证软件 vs 制造 DSO 差异收敛（95 天 vs 94 天，p = 0.471）'}
            </h2>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {TREATMENTS.map((tr) => (
              <button
                key={tr.id}
                onClick={() => setTreatment(tr.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  treatment === tr.id
                    ? 'bg-[#1F4E79] text-white shadow-xs'
                    : 'border border-[#D6D2C7] bg-[#FAF9F5] text-[#334155] hover:border-[#1F4E79]'
                }`}
              >
                {en ? tr.en : tr.zh}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div>
            <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en ? 'Working Capital Cycle Across 3 Industry Buckets' : '三大行业营运资金周期中位数对照'}
            </h3>
            <EChart option={wcOpt} height={270} />
          </div>
          <div>
            <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en ? 'DSO Median Trajectory Across Treatments (Software vs Manufacturing)' : '四套口径下 DSO 中位数收敛轨迹（软件 vs 制造）'}
            </h3>
            <EChart option={dsoTrajectoryOpt} height={270} />
          </div>
        </div>
      </section>

      {/* Non-Parametric Mann-Whitney U + Bootstrap Table */}
      <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#1F4E79]">
              <Sigma className="h-3.5 w-3.5" />
              {en ? 'Non-Parametric Inference · stat_tests.py (Zero-SciPy Pure NumPy)' : '非参数统计检验明细 · stat_tests.py（纯 NumPy 实现）'}
            </div>
            <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
              {en
                ? 'Two-Sided Mann-Whitney U & 2,000-Resample Bootstrap 95% CIs (Software & IT − Manufacturing)'
                : '软件信息 vs 制造业：双侧 Mann-Whitney U 检验与 2,000 次 Bootstrap 95% 置信区间'}
            </h2>
          </div>

          <div className="flex gap-1.5">
            {[
              { id: 'both' as const, en: 'All 14 Tests', zh: '全部 14 项' },
              { id: 'quality' as const, en: 'Main Caliber', zh: '主口径' },
              { id: 'iqr' as const, en: 'IQR Trimmed', zh: '去 IQR' },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setTestFilter(f.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  testFilter === f.id
                    ? 'bg-[#0F766E] text-white'
                    : 'border border-[#D6D2C7] bg-[#FAF9F5] text-[#475569]'
                }`}
              >
                {en ? f.en : f.zh}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2DFD5] bg-[#FAF9F5] text-[10.5px] uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-3 py-2">{en ? 'Metric' : '指标'}</th>
                <th className="px-2 py-2">{en ? 'Treatment' : '口径'}</th>
                <th className="px-2 py-2 text-right">{en ? 'Software Med (n)' : '软件中位数 (n)'}</th>
                <th className="px-2 py-2 text-right">{en ? 'Mfg Med (n)' : '制造中位数 (n)'}</th>
                <th className="px-2 py-2 text-right">{en ? 'Diff (SW − Mfg)' : '差值（软 − 制）'}</th>
                <th className="px-2 py-2 text-right">{en ? 'Bootstrap 95% CI' : 'Bootstrap 95% CI'}</th>
                <th className="px-2 py-2 text-right">{en ? 'Rank-Biserial r' : '效应量 r'}</th>
                <th className="px-3 py-2 text-right">p-value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EDE5]">
              {filteredTests.map((t) => {
                const fmtVal = (v: number | null) =>
                  v === null ? '—' : t.as_pct ? `${(v * 100).toFixed(1)}%` : `${v.toFixed(1)}d`;
                const fmtDiff = (v: number | null) =>
                  v === null
                    ? '—'
                    : t.as_pct
                      ? `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)} pp`
                      : `${v > 0 ? '+' : ''}${v.toFixed(1)}d`;
                const ci =
                  t.ci_low !== null && t.ci_high !== null
                    ? t.as_pct
                      ? `[${(t.ci_low * 100).toFixed(1)}, ${(t.ci_high * 100).toFixed(1)}] pp`
                      : `[${t.ci_low.toFixed(0)}, ${t.ci_high.toFixed(0)}]d`
                    : '—';
                const sig = t.p_value !== null && t.p_value < 0.05;
                return (
                  <tr key={`${t.field}_${t.treatment}`} className="hover:bg-[#FAF9F5]">
                    <td className="px-3 py-2 font-semibold text-[#15181C]">
                      {en ? METRIC_LABEL_EN[t.field] ?? t.label : t.label}
                    </td>
                    <td className="px-2 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                          t.treatment === 'iqr' ? 'bg-[#E6F4F1] text-[#0F766E]' : 'bg-[#F1EFE8] text-[#475569]'
                        }`}
                      >
                        {t.treatment === 'iqr' ? (en ? 'IQR Trimmed' : '去 IQR') : en ? 'Main Caliber' : '主口径'}
                      </span>
                    </td>
                    <td className="font-mono-num px-2 py-2 text-right">
                      {fmtVal(t.median_x)} <span className="text-[#94A3B8]">({t.n_x})</span>
                    </td>
                    <td className="font-mono-num px-2 py-2 text-right">
                      {fmtVal(t.median_y)} <span className="text-[#94A3B8]">({t.n_y})</span>
                    </td>
                    <td
                      className={`font-mono-num px-2 py-2 text-right font-semibold ${
                        (t.median_diff ?? 0) > 0 ? 'text-[#0F766E]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {fmtDiff(t.median_diff)}
                    </td>
                    <td className="font-mono-num px-2 py-2 text-right text-[#475569]">{ci}</td>
                    <td className="font-mono-num px-2 py-2 text-right text-[#475569]">
                      {t.rank_biserial !== null ? `${t.rank_biserial > 0 ? '+' : ''}${t.rank_biserial.toFixed(2)}` : '—'}
                    </td>
                    <td className="font-mono-num px-3 py-2 text-right">
                      <span
                        className={`rounded px-1.5 py-0.5 font-semibold ${
                          sig ? 'bg-[#E6F4EA] text-[#15803D]' : 'bg-[#F1EFE8] text-[#64748B]'
                        }`}
                      >
                        {fmtPVal(t.p_value)} {sig ? '✓' : 'n.s.'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* DuPont + PCA Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
          <div className="mb-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1F4E79]">
              {en
                ? `Exact DuPont Decomposition · n = ${data.dupont.check?.n ?? 616} (max|gap| = 2.22e-16)`
                : `精确杜邦分解 · n = ${data.dupont.check?.n ?? 616}（最大误差 2.22e-16）`}
            </div>
            <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
              {en
                ? 'ROE Divergence Is Driven Primarily by Net Margin, Not Leverage'
                : '行业 ROE 差距主要由销售净利率驱动，而非财务杠杆'}
            </h2>
          </div>
          <EChart option={dupontOpt} height={240} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DFD5] bg-[#FAF9F5] text-[10.5px] text-[#64748B]">
                <tr>
                  <th className="px-2 py-1.5">{en ? 'Industry' : '行业'}</th>
                  <th className="px-2 py-1.5 text-right">n</th>
                  <th className="px-2 py-1.5 text-right">{en ? 'Net Margin' : '净利率'}</th>
                  <th className="px-2 py-1.5 text-right">{en ? 'Asset Turn.' : '周转率'}</th>
                  <th className="px-2 py-1.5 text-right">{en ? 'Eq. Mult.' : '权益乘数'}</th>
                  <th className="px-2 py-1.5 text-right">ROE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EDE5]">
                {data.dupont.industry.map((r) => (
                  <tr key={r.industry}>
                    <td className="px-2 py-1.5 font-medium">{industryLabel(r.industry, lang)}</td>
                    <td className="font-mono-num px-2 py-1.5 text-right text-[#64748B]">{r.n}</td>
                    <td className="font-mono-num px-2 py-1.5 text-right">{fmtPct(r.median_net_margin)}</td>
                    <td className="font-mono-num px-2 py-1.5 text-right">{fmtNum(r.median_asset_turnover)}×</td>
                    <td className="font-mono-num px-2 py-1.5 text-right">{fmtNum(r.median_equity_multiplier)}×</td>
                    <td className="font-mono-num px-2 py-1.5 text-right font-bold text-[#1F4E79]">{fmtPct(r.median_roe)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
          <div className="mb-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0F766E]">
              {en ? 'Principal Component Analysis · n = 515 Complete Cases' : '主成分结构分析（PCA）· n = 515 完整个案'}
            </div>
            <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
              {en
                ? 'Top 3 Factors Explain 67.4% of Financial Variance (Leverage · Scale · Cash)'
                : '前三主成分累计解释 67.4% 方差（杠杆 30.6% · 规模 23.3% · 现金 13.6%）'}
            </h2>
          </div>
          <EChart option={pcaHeatmapOpt} height={340} />
        </section>
      </div>
    </div>
  );
}
