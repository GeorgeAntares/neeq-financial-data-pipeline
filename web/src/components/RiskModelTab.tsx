import { useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { RotateCcw, ShieldAlert, Cpu } from 'lucide-react';
import type { FirmRecord, Lang, WorkbenchBundle } from '../types';
import { EChart } from './EChart';
import { computeLogitRisk, firmToModelInputs, fmtPct } from '../utils/format';

interface RiskModelTabProps {
  data: WorkbenchBundle;
  lang: Lang;
  preloadedFirm: FirmRecord | null;
}

export function RiskModelTab({ data, lang, preloadedFirm }: RiskModelTabProps) {
  const en = lang === 'en';
  const model = data.model;

  const defaultInputs = useMemo(() => {
    if (!model) return {};
    const m: Record<string, number> = {};
    for (const f of model.features) {
      m[f.feature] = f.feature === 'ind_制造' ? 1 : f.feature === 'ind_软件信息' ? 0 : f.imputeMedian;
    }
    return m;
  }, [model]);

  const [inputs, setInputs] = useState<Record<string, number>>(defaultInputs);
  const [loadedLabel, setLoadedLabel] = useState<string>('');

  useEffect(() => {
    if (preloadedFirm && model) {
      setInputs(firmToModelInputs(preloadedFirm, model));
      setLoadedLabel(`${preloadedFirm.code} ${preloadedFirm.name}`);
    }
  }, [preloadedFirm, model]);

  if (!model) {
    return (
      <div className="rounded-lg border border-[#E2DFD5] bg-white p-8 text-center text-sm text-[#64748B]">
        Model artifact unavailable.
      </div>
    );
  }

  const sim = useMemo(() => computeLogitRisk(model, inputs), [model, inputs]);

  const rfRow = model.cvSummary.find((r) => r.model === 'random_forest');
  const logitRow = model.cvSummary.find((r) => r.model === 'logit');

  // OOF ROC Curve
  const rocOpt: EChartsOption = useMemo(
    () => ({
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0, itemGap: 10, textStyle: { fontSize: 10, color: '#334155' } },
      grid: { top: 14, right: 16, bottom: 72, left: 46 },
      xAxis: {
        type: 'value',
        min: 0,
        max: 1,
        name: 'FPR',
        nameLocation: 'middle',
        nameGap: 22,
        axisLabel: { fontSize: 10, color: '#64748B' },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 1,
        name: 'TPR',
        axisLabel: { fontSize: 10, color: '#64748B' },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
      },
      series: [
        {
          name: `RF (AUC ${rfRow?.roc_auc_mean.toFixed(3)})`,
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.5, color: '#1F4E79' },
          itemStyle: { color: '#1F4E79' },
          data: model.curves.random_forest.roc,
        },
        {
          name: `L2 Logit (${logitRow?.roc_auc_mean.toFixed(3)})`,
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#B45309' },
          itemStyle: { color: '#B45309' },
          data: model.curves.logit.roc,
        },
        {
          name: en ? 'Random (0.50)' : '随机基线 (0.50)',
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 1.2, type: 'dashed', color: '#94A3B8' },
          data: [
            [0, 0],
            [1, 1],
          ],
        },
      ],
    }),
    [model, rfRow, logitRow, en]
  );

  // OOF PR Curve
  const prOpt: EChartsOption = useMemo(
    () => ({
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0, itemGap: 10, textStyle: { fontSize: 10, color: '#334155' } },
      grid: { top: 14, right: 16, bottom: 72, left: 48 },
      xAxis: {
        type: 'value',
        min: 0,
        max: 1,
        name: 'Recall',
        nameLocation: 'middle',
        nameGap: 22,
        axisLabel: { fontSize: 10, color: '#64748B' },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 0.75,
        name: 'Precision',
        axisLabel: { fontSize: 10, color: '#64748B' },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
      },
      series: [
        {
          name: `RF (PR ${rfRow?.pr_auc_mean.toFixed(3)})`,
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.5, color: '#1F4E79' },
          itemStyle: { color: '#1F4E79' },
          data: model.curves.random_forest.pr,
        },
        {
          name: `Logit (PR ${logitRow?.pr_auc_mean.toFixed(3)})`,
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#B45309' },
          itemStyle: { color: '#B45309' },
          data: model.curves.logit.pr,
        },
        {
          name: `${en ? 'Base' : '基线'} (${(model.prevalence * 100).toFixed(1)}%)`,
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 1.2, type: 'dashed', color: '#94A3B8' },
          data: [
            [0, model.prevalence],
            [1, model.prevalence],
          ],
        },
      ],
    }),
    [model, rfRow, logitRow, en]
  );

  // Global SHAP importance
  const shapOpt: EChartsOption = useMemo(() => {
    const sorted = [...model.features]
      .filter((f) => f.meanAbsShap !== null)
      .sort((a, b) => (a.meanAbsShap ?? 0) - (b.meanAbsShap ?? 0));
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: unknown) => {
          const idx = (params as { dataIndex: number }[])[0].dataIndex;
          const f = sorted[idx];
          return `<b>${en ? f.labelEn : f.labelZh}</b><br/>Mean |SHAP|: <b>${f.meanAbsShap?.toFixed(4)}</b><br/>corr(val, SHAP): <b>${f.corrValueShap ?? '—'}</b>`;
        },
      },
      grid: { top: 10, right: 64, bottom: 24, left: en ? 128 : 96 },
      xAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E1' } },
        axisLabel: { fontSize: 10.5, color: '#64748B' },
      },
      yAxis: {
        type: 'category',
        data: sorted.map((f) => (en ? f.labelEn : f.labelZh)),
        axisLine: { lineStyle: { color: '#D6D2C7' } },
        axisTick: { show: false },
        axisLabel: { fontSize: 11, color: '#1E293B' },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 16,
          data: sorted.map((f) => ({
            value: f.meanAbsShap ?? 0,
            itemStyle: {
              borderRadius: [0, 3, 3, 0],
              color: (f.corrValueShap ?? 0) >= 0 ? '#B91C1C' : '#0F766E',
            },
          })),
          label: {
            show: true,
            position: 'right',
            fontSize: 10,
            fontFamily: 'ui-monospace, monospace',
            color: '#475569',
            formatter: (p: unknown) => {
              const idx = (p as { dataIndex: number }).dataIndex;
              const f = sorted[idx];
              const sign = (f.corrValueShap ?? 0) >= 0 ? '+' : '';
              return `${f.meanAbsShap?.toFixed(3)} (r=${sign}${f.corrValueShap?.toFixed(2)})`;
            },
          },
        },
      ],
    };
  }, [model.features, en]);

  // Live Log-Odds Contribution Bar Chart for Simulator
  const contribOpt: EChartsOption = useMemo(() => {
    const sorted = [...sim.contributions].sort((a, b) => Math.abs(a.contribution) - Math.abs(b.contribution));
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: unknown) => {
          const idx = (params as { dataIndex: number }[])[0].dataIndex;
          const c = sorted[idx];
          return `<b>${en ? c.labelEn : c.labelZh}</b><br/>z-score: ${c.zScore.toFixed(2)}<br/>Log-Odds Δ: <b>${c.contribution >= 0 ? '+' : ''}${c.contribution.toFixed(3)}</b>`;
        },
      },
      grid: { top: 10, right: 44, bottom: 24, left: en ? 118 : 88 },
      xAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E1' } },
        axisLabel: { fontSize: 10, color: '#64748B' },
      },
      yAxis: {
        type: 'category',
        data: sorted.map((c) => (en ? c.labelEn : c.labelZh)),
        axisLine: { lineStyle: { color: '#D6D2C7' } },
        axisTick: { show: false },
        axisLabel: { fontSize: 10.5, color: '#334155' },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 15,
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
  }, [sim.contributions, en]);

  const continuousFeatures = model.features.filter((f) => f.unit !== 'binary');
  const currentInd = inputs['ind_制造'] === 1 ? '制造' : inputs['ind_软件信息'] === 1 ? '软件信息' : '其他';

  const riskTier =
    sim.probability >= 0.65
      ? { label: en ? 'Elevated Cash-Gap Risk' : '高现金缺口风险', cls: 'bg-[#FEE2E2] text-[#B91C1C] border-[#F5C2C2]' }
      : sim.probability >= 0.45
        ? { label: en ? 'Moderate Watch' : '中等关注区间', cls: 'bg-[#FEF3C7] text-[#B45309] border-[#F6D58E]' }
        : { label: en ? 'Low Cash-Gap Risk' : '低现金缺口风险', cls: 'bg-[#E6F4EA] text-[#15803D] border-[#BBDFC2]' };

  const samplePresets = useMemo(() => {
    const picks = ['839944', '873893', '873762', '873567'];
    const found = picks.map((c) => data.firms.find((f) => f.code === c)).filter(Boolean) as FirmRecord[];
    return found.length ? found : data.firms.slice(0, 4);
  }, [data.firms]);

  return (
    <div className="space-y-5">
      {/* CV Summary Header */}
      <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#B45309]">
              <Cpu className="h-3.5 w-3.5" />
              {en
                ? 'Zero-Leakage 5-Fold Stratified CV · In-Fold QuantileWinsorizer · No OCF / Net Margin Inputs'
                : '严格去泄漏 5 折分层交叉验证 · 折内分位缩尾 · 禁用 OCF/净利率/ROE 特征'}
            </div>
            <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
              {en
                ? `Cash-Gap Classification (Net Profit > 0 & OCF < 0): n = ${model.n}, ${model.nPos} Positives (${(model.prevalence * 100).toFixed(1)}%)`
                : `现金缺口预警模型（净利润 > 0 且 OCF < 0）：n = ${model.n}，正例 ${model.nPos} 家（${(model.prevalence * 100).toFixed(1)}%）`}
            </h2>
          </div>
          <div className="flex flex-wrap gap-3 text-xs">
            <div className="rounded-md border border-[#D4E2EE] bg-[#F0F6FB] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase text-[#1F4E79]">Random Forest</div>
              <div className="font-mono-num font-bold text-[#15181C]">
                ROC {rfRow?.roc_auc_mean.toFixed(3)} ± {rfRow?.roc_auc_std.toFixed(3)} · PR {rfRow?.pr_auc_mean.toFixed(3)}
              </div>
            </div>
            <div className="rounded-md border border-[#EBDCC3] bg-[#FDF8EE] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase text-[#B45309]">L2 Logistic Regression</div>
              <div className="font-mono-num font-bold text-[#15181C]">
                ROC {logitRow?.roc_auc_mean.toFixed(3)} ± {logitRow?.roc_auc_std.toFixed(3)} · PR {logitRow?.pr_auc_mean.toFixed(3)}
              </div>
            </div>
          </div>
        </div>

        {/* ROC + PR + SHAP 3-col */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="rounded-md border border-[#ECE9E1] p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en ? 'Out-of-Fold ROC Curve' : '5 折折外 ROC 曲线'}
            </h3>
            <EChart option={rocOpt} height={265} />
          </div>
          <div className="rounded-md border border-[#ECE9E1] p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en ? 'Out-of-Fold Precision-Recall Curve' : '5 折折外 PR 曲线'}
            </h3>
            <EChart option={prOpt} height={265} />
          </div>
          <div className="rounded-md border border-[#ECE9E1] p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
              {en ? 'Random Forest Global SHAP (Red = Risk ↑)' : '随机森林全局 SHAP（红 = 推高缺口风险）'}
            </h3>
            <EChart option={shapOpt} height={265} />
          </div>
        </div>
      </section>

      {/* Interactive What-If Cash-Gap Risk Simulator */}
      <section className="rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECE9E1] pb-4">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#1F4E79]">
              <ShieldAlert className="h-3.5 w-3.5" />
              {en
                ? 'Interactive What-If Simulator · Exact Exported sklearn Pipeline (Winsorizer → StandardScaler → L2 Logit)'
                : '实时 What-If 风险模拟器 · 客户端精确复现 sklearn（分位缩尾 → 标准化 → L2 逻辑回归）'}
            </div>
            <h2 className="mt-0.5 text-base font-bold text-[#15181C]">
              {en
                ? 'Stress-Test Firm Fundamentals & Inspect Live Log-Odds Feature Attribution'
                : '拖动基本面指标或载入真实新三板公司，实时观察现金缺口概率与特征归因'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-[#64748B]">{en ? 'Load real firm:' : '一键载入样本:'}</span>
            {samplePresets.map((f) => (
              <button
                key={f.code}
                onClick={() => {
                  setInputs(firmToModelInputs(f, model));
                  setLoadedLabel(`${f.code} ${f.name}`);
                }}
                className="rounded border border-[#D6D2C7] bg-[#FAF9F5] px-2 py-1 text-[11px] font-medium text-[#1E293B] hover:border-[#1F4E79] hover:text-[#1F4E79]"
              >
                {f.code} {f.name}
              </button>
            ))}
            <button
              onClick={() => {
                setInputs(defaultInputs);
                setLoadedLabel('');
              }}
              className="inline-flex items-center gap-1 rounded border border-[#D6D2C7] px-2 py-1 text-[11px] text-[#64748B] hover:text-[#15181C]"
            >
              <RotateCcw className="h-3 w-3" />
              {en ? 'Median' : '重置中位'}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Sliders */}
          <div className="space-y-3 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#ECE9E1] bg-[#FAF9F5] px-3 py-2 text-xs">
              <span className="font-semibold text-[#334155]">
                {en ? 'Industry Bucket:' : '所属行业板块：'}
                {loadedLabel && (
                  <span className="ml-2 rounded bg-[#EBF3FA] px-1.5 py-0.5 text-[10.5px] text-[#1F4E79]">
                    {loadedLabel}
                  </span>
                )}
              </span>
              <div className="flex gap-1.5">
                {[
                  { id: '制造', en: 'Manufacturing', zh: '制造业' },
                  { id: '软件信息', en: 'Software & IT', zh: '软件信息' },
                  { id: '其他', en: 'Other Sectors', zh: '其他门类' },
                ].map((b) => (
                  <button
                    key={b.id}
                    onClick={() =>
                      setInputs((prev) => ({
                        ...prev,
                        ind_制造: b.id === '制造' ? 1 : 0,
                        ind_软件信息: b.id === '软件信息' ? 1 : 0,
                      }))
                    }
                    className={`rounded px-2.5 py-0.5 text-[11px] font-medium ${
                      currentInd === b.id ? 'bg-[#1F4E79] text-white' : 'bg-white text-[#475569] border border-[#D6D2C7]'
                    }`}
                  >
                    {en ? b.en : b.zh}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
              {continuousFeatures.map((feat) => {
                const val = inputs[feat.feature] ?? feat.imputeMedian;
                const displayVal =
                  feat.unit === 'ratio'
                    ? fmtPct(val, 1)
                    : feat.unit === '×'
                      ? `${val.toFixed(2)}×`
                      : val.toFixed(2);
                return (
                  <div key={feat.feature} className="rounded border border-[#EFECE4] bg-[#FCFBF8] px-3 py-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#1E293B]">{en ? feat.labelEn : feat.labelZh}</span>
                      <span className="font-mono-num font-bold text-[#1F4E79]">{displayVal}</span>
                    </div>
                    <input
                      type="range"
                      min={feat.sliderMin}
                      max={feat.sliderMax}
                      step={feat.sliderStep}
                      value={Math.min(feat.sliderMax, Math.max(feat.sliderMin, val))}
                      onChange={(e) => {
                        const next = parseFloat(e.target.value);
                        setInputs((prev) => ({ ...prev, [feat.feature]: next }));
                      }}
                      className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#1F4E79]"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live Output & Attribution */}
          <div className="flex flex-col justify-between space-y-4 rounded-md border border-[#E2DFD5] bg-[#FAF9F5] p-4 lg:col-span-5">
            <div className="flex items-center justify-between border-b border-[#E6E3DA] pb-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  {en ? 'Predicted Balanced Score P(Cash Gap)' : '均衡权重现金缺口风险评分'}
                </div>
                <div className="font-mono-num mt-1 text-3xl font-extrabold text-[#15181C]">
                  {(sim.probability * 100).toFixed(1)}%
                </div>
                <div className="font-mono-num text-[11px] text-[#64748B]">
                  log-odds = {sim.logOdds >= 0 ? '+' : ''}
                  {sim.logOdds.toFixed(3)} (intercept {model.logitIntercept.toFixed(3)})
                </div>
              </div>
              <span className={`rounded-full border px-3 py-1 text-xs font-bold ${riskTier.cls}`}>{riskTier.label}</span>
            </div>

            <div>
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? 'Per-Feature Log-Odds Attribution (β × z)' : '单特征对数几率贡献分解（β × z）'}
              </h3>
              <EChart option={contribOpt} height={260} />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
