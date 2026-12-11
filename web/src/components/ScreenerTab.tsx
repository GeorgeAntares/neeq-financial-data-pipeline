import { useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { Search, Download, ArrowRight, CheckCircle2, AlertCircle, MinusCircle, SlidersHorizontal, Sparkles, Bot } from 'lucide-react';
import type { FirmRecord, Lang, WorkbenchBundle } from '../types';
import { EChart } from './EChart';
import { downloadCsv, flagMeta, fmtCny, fmtDays, fmtNum, fmtPct, industryLabel } from '../utils/format';

interface ScreenerTabProps {
  data: WorkbenchBundle;
  lang: Lang;
  initialSectorFilter: string;
  onClearSectorFilter: () => void;
  onSimulateFirm: (firm: FirmRecord) => void;
  onAskCopilot?: (firm: FirmRecord) => void;
}

type SortKey = 'rev' | 'np' | 'gm' | 'roe' | 'dso' | 'nFlags' | 'subRatio';

const FLAG_KEYS: { field: keyof FirmRecord; key: string; metric: (f: FirmRecord) => string }[] = [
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

export function ScreenerTab({
  data,
  lang,
  initialSectorFilter,
  onClearSectorFilter,
  onSimulateFirm,
  onAskCopilot,
}: ScreenerTabProps) {
  const en = lang === 'en';
  const [query, setQuery] = useState('');
  const [indFilter, setIndFilter] = useState<string>('ALL');
  const [sectorFilter, setSectorFilter] = useState<string>(initialSectorFilter || 'ALL');
  const [flagFilter, setFlagFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('rev');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (initialSectorFilter) {
      setSectorFilter(initialSectorFilter);
      setIndFilter('ALL');
      setPage(0);
    }
  }, [initialSectorFilter]);

  const defaultFirm = useMemo(
    () => data.firms.find((f) => f.code === '839944') ?? data.firms[0],
    [data.firms]
  );
  const [selectedCode, setSelectedCode] = useState<string>(defaultFirm?.code ?? '');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = data.firms.filter((f) => {
      if (q && !f.code.toLowerCase().includes(q) && !f.name.toLowerCase().includes(q)) return false;
      if (indFilter !== 'ALL' && f.ind !== indFilter) return false;
      if (sectorFilter !== 'ALL' && f.secCode !== sectorFilter) return false;
      if (flagFilter === 'CLEAN' && f.nFlags !== 0) return false;
      if (flagFilter === '2PLUS' && f.nFlags < 2) return false;
      if (flagFilter === '3PLUS' && f.nFlags < 3) return false;
      if (flagFilter === 'SUBSIDY' && !f.fSubsidy) return false;
      if (flagFilter === 'CASHGAP' && !((f.np ?? -1) > 0 && (f.ocf ?? 1) < 0)) return false;
      if (flagFilter === 'AI_ANOMALY' && !f.aiIsAnomaly) return false;
      return true;
    });
    const dir = sortAsc ? 1 : -1;
    list.sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return (Number(av) - Number(bv)) * dir;
    });
    return list;
  }, [data.firms, query, indFilter, sectorFilter, flagFilter, sortBy, sortAsc]);

  const pageSize = 18;
  const maxPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const safePage = Math.min(page, maxPage);
  const visibleRows = filtered.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const selectedFirm = useMemo(() => {
    return data.firms.find((f) => f.code === selectedCode) ?? filtered[0] ?? defaultFirm;
  }, [data.firms, selectedCode, filtered, defaultFirm]);

  const indMedian = useMemo(() => {
    if (!selectedFirm) return null;
    return data.industryMedians.find((m) => m.industry === selectedFirm.ind) ?? null;
  }, [data.industryMedians, selectedFirm]);

  const dupInd = useMemo(() => {
    if (!selectedFirm) return null;
    return data.dupont.industry.find((d) => d.industry === selectedFirm.ind) ?? null;
  }, [data.dupont.industry, selectedFirm]);

  // P&L Waterfall Bridge Option
  const waterfallOption: EChartsOption = useMemo(() => {
    if (!selectedFirm || !selectedFirm.rev) return {};
    const scale = 1e6; // ¥ Millions
    const rev = selectedFirm.rev / scale;
    const cogs = selectedFirm.cogs !== null ? -selectedFirm.cogs / scale : null;
    const gp = cogs !== null ? rev + cogs : null;
    const sgaRdFin =
      -((selectedFirm.sExp ?? 0) + (selectedFirm.aExp ?? 0) + (selectedFirm.rdExp ?? 0) + (selectedFirm.fExp ?? 0)) /
      scale;
    const othInc = selectedFirm.othInc !== null ? selectedFirm.othInc / scale : 0;
    const op = selectedFirm.op !== null ? selectedFirm.op / scale : null;
    const tax = selectedFirm.tax !== null ? -selectedFirm.tax / scale : 0;
    const np = selectedFirm.np !== null ? selectedFirm.np / scale : null;

    type Step = { label: string; kind: 'total' | 'delta'; value: number };
    const steps: Step[] = [{ label: en ? 'Revenue' : '营收', kind: 'total', value: rev }];
    if (cogs !== null && gp !== null) {
      steps.push({ label: en ? 'COGS' : '营业成本', kind: 'delta', value: cogs });
      steps.push({ label: en ? 'Gross Profit' : '毛利', kind: 'total', value: gp });
    }
    if (Math.abs(sgaRdFin) > 0.01) {
      steps.push({ label: en ? 'OpEx' : '期间费用', kind: 'delta', value: sgaRdFin });
    }
    if (Math.abs(othInc) > 0.01) {
      steps.push({ label: en ? 'Other Inc' : '其他收益', kind: 'delta', value: othInc });
    }
    if (op !== null) {
      steps.push({ label: en ? 'Op. Profit' : '营业利润', kind: 'total', value: op });
    }
    if (Math.abs(tax) > 0.01) {
      steps.push({ label: en ? 'Tax' : '所得税', kind: 'delta', value: tax });
    }
    if (np !== null) {
      steps.push({ label: en ? 'Net Profit' : '净利润', kind: 'total', value: np });
    }

    const baseData: number[] = [];
    const barData: { value: number; raw: number; itemStyle: { color: string; borderRadius: number[] } }[] = [];
    let running = 0;

    for (const s of steps) {
      if (s.kind === 'total') {
        const low = Math.min(0, s.value);
        baseData.push(Number(low.toFixed(2)));
        barData.push({
          value: Number(Math.abs(s.value).toFixed(2)),
          raw: s.value,
          itemStyle: {
            color: s.value >= 0 ? '#1F4E79' : '#B91C1C',
            borderRadius: [3, 3, 0, 0],
          },
        });
        running = s.value;
      } else {
        const next = running + s.value;
        const low = Math.min(running, next);
        baseData.push(Number(low.toFixed(2)));
        barData.push({
          value: Number(Math.abs(s.value).toFixed(2)),
          raw: s.value,
          itemStyle: {
            color: s.value >= 0 ? '#0F766E' : '#C2410C',
            borderRadius: [2, 2, 2, 2],
          },
        });
        running = next;
      }
    }

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: unknown) => {
          const arr = params as { name: string; data: { raw?: number } }[];
          const item = arr[1];
          const val = item?.data?.raw ?? 0;
          return `<b>${item?.name}</b>: ${val >= 0 ? '+' : ''}${val.toFixed(1)} ${en ? 'M CNY' : '百万元'}`;
        },
      },
      grid: { top: 24, right: 16, bottom: 32, left: 54 },
      xAxis: {
        type: 'category',
        data: steps.map((s) => s.label),
        axisLine: { lineStyle: { color: '#D6D2C7' } },
        axisTick: { show: false },
        axisLabel: { color: '#334155', fontSize: 10.5, interval: 0 },
      },
      yAxis: {
        type: 'value',
        name: en ? '¥M' : '百万元',
        nameTextStyle: { color: '#64748B', fontSize: 10 },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
        axisLabel: { color: '#64748B', fontSize: 10.5 },
      },
      series: [
        {
          type: 'bar',
          stack: 'wf',
          silent: true,
          itemStyle: { color: 'transparent' },
          data: baseData,
        },
        {
          type: 'bar',
          stack: 'wf',
          barMaxWidth: 34,
          data: barData,
          label: {
            show: true,
            position: 'top',
            fontSize: 10,
            fontFamily: 'ui-monospace, monospace',
            color: '#334155',
            formatter: (p: unknown) => {
              const raw = (p as { data: { raw: number } }).data.raw;
              return `${raw >= 0 ? '' : '-'}${Math.abs(raw).toFixed(1)}`;
            },
          },
        },
      ],
    };
  }, [selectedFirm, en]);

  // Cash Flow Triplet Option
  const cfOption: EChartsOption = useMemo(() => {
    if (!selectedFirm) return {};
    const vals = [
      { label: en ? 'Operating (OCF)' : '经营现金流', val: selectedFirm.ocf !== null ? selectedFirm.ocf / 1e6 : 0, present: selectedFirm.ocf !== null },
      { label: en ? 'Investing (ICF)' : '投资现金流', val: selectedFirm.icf !== null ? selectedFirm.icf / 1e6 : 0, present: selectedFirm.icf !== null },
      { label: en ? 'Financing (FCF)' : '筹资现金流', val: selectedFirm.fcf !== null ? selectedFirm.fcf / 1e6 : 0, present: selectedFirm.fcf !== null },
    ];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: unknown) => {
          const i = (params as { dataIndex: number }[])[0].dataIndex;
          const v = vals[i];
          return `<b>${v.label}</b>: ${v.present ? `${v.val.toFixed(2)} ${en ? 'M CNY' : '百万元'}` : 'N/A'}`;
        },
      },
      grid: { top: 22, right: 12, bottom: 26, left: 48 },
      xAxis: {
        type: 'category',
        data: vals.map((v) => v.label),
        axisLine: { lineStyle: { color: '#D6D2C7' } },
        axisTick: { show: false },
        axisLabel: { color: '#334155', fontSize: 10, interval: 0 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E1' } },
        axisLabel: { color: '#64748B', fontSize: 10 },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 32,
          data: vals.map((v) => ({
            value: Number(v.val.toFixed(2)),
            itemStyle: {
              color: !v.present ? '#CBD5E1' : v.val >= 0 ? '#0F766E' : '#B91C1C',
              borderRadius: v.val >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
            },
          })),
          label: {
            show: true,
            position: 'top',
            fontSize: 10,
            fontFamily: 'ui-monospace, monospace',
            color: '#334155',
            formatter: (p: unknown) => {
              const i = (p as { dataIndex: number }).dataIndex;
              return vals[i].present ? vals[i].val.toFixed(1) : 'N/A';
            },
          },
        },
      ],
    };
  }, [selectedFirm, en]);

  // Working Capital Comparison Option
  const wcOption: EChartsOption = useMemo(() => {
    if (!selectedFirm) return {};
    const cats = ['DSO', 'DIO', 'DPO', 'CCC'];
    const firmVals = [selectedFirm.dso, selectedFirm.dio, selectedFirm.dpo, selectedFirm.ccc];
    const peerVals = [
      indMedian?.median_dso ?? null,
      indMedian?.median_dio ?? null,
      indMedian?.median_dpo ?? null,
      indMedian?.median_ccc ?? null,
    ];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: {
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { fontSize: 10.5, color: '#475569' },
      },
      grid: { top: 28, right: 12, bottom: 24, left: 44 },
      xAxis: {
        type: 'category',
        data: cats,
        axisLine: { lineStyle: { color: '#D6D2C7' } },
        axisTick: { show: false },
        axisLabel: { color: '#334155', fontSize: 10.5 },
      },
      yAxis: {
        type: 'value',
        name: en ? 'Days' : '天',
        nameTextStyle: { color: '#64748B', fontSize: 10 },
        splitLine: { lineStyle: { color: '#ECE9E1' } },
        axisLabel: { color: '#64748B', fontSize: 10 },
      },
      series: [
        {
          name: selectedFirm.name,
          type: 'bar',
          barMaxWidth: 20,
          itemStyle: { color: '#1F4E79', borderRadius: [3, 3, 0, 0] },
          data: firmVals.map((v) => (v !== null ? Number(Math.min(v, 730).toFixed(0)) : null)),
        },
        {
          name: en ? `${selectedFirm.indEn} Med.` : `${selectedFirm.ind}中位`,
          type: 'bar',
          barMaxWidth: 20,
          itemStyle: { color: '#CBD5E1', borderRadius: [3, 3, 0, 0] },
          data: peerVals.map((v) => (v !== null ? Number(v.toFixed(0)) : null)),
        },
      ],
    };
  }, [selectedFirm, indMedian, en]);

  const handleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortAsc(!sortAsc);
    } else {
      setSortBy(key);
      setSortAsc(false);
    }
    setPage(0);
  };

  const handleExportCsv = () => {
    const headers = [
      'stock_code', 'company_name', 'industry', 'csrc_sector', 'revenue', 'net_profit', 'ocf',
      'gross_margin', 'net_margin', 'roe', 'dso', 'dio', 'other_income_to_op', 'n_red_flags',
    ];
    const rows = filtered.map((f) => [
      f.code, f.name, f.indEn, f.secEn, f.rev, f.np, f.ocf, f.gm, f.nm, f.roe, f.dso, f.dio, f.subRatio, f.nFlags,
    ]);
    downloadCsv(`neeq_screener_${filtered.length}_firms.csv`, headers, rows);
  };

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* LEFT: 865-Firm Screener */}
      <div className="flex flex-col rounded-lg border border-[#E2DFD5] bg-white shadow-xs xl:col-span-5">
        <div className="border-b border-[#ECE9E1] p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#15181C]">
                {en ? `Firm Screener (${filtered.length} / ${data.firms.length})` : `公司筛选器（${filtered.length} / ${data.firms.length} 家）`}
              </h2>
              <p className="text-[11px] text-[#64748B]">
                {en ? 'Click any firm to open live one-page tearsheet' : '点击任意行即时查看交互式一页纸体检'}
              </p>
            </div>
            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 rounded border border-[#D6D2C7] bg-[#FAF9F5] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#1F4E79] hover:text-[#1F4E79]"
            >
              <Download className="h-3 w-3" />
              CSV
            </button>
          </div>

          {/* Search box */}
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder={en ? 'Search code (e.g. 839944) or Chinese name...' : '搜索股票代码（如 839944）或公司简称...'}
              className="w-full rounded-md border border-[#D6D2C7] bg-[#FAF9F5] py-1.5 pl-8 pr-3 text-xs text-[#15181C] placeholder:text-[#94A3B8] focus:border-[#1F4E79] focus:bg-white focus:outline-none"
            />
          </div>

          {/* Filters */}
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <select
              value={indFilter}
              onChange={(e) => {
                setIndFilter(e.target.value);
                setSectorFilter('ALL');
                onClearSectorFilter();
                setPage(0);
              }}
              className="rounded-md border border-[#D6D2C7] bg-white px-2 py-1 text-xs text-[#1E293B]"
            >
              <option value="ALL">{en ? 'All Industry Buckets' : '全部三大行业'}</option>
              <option value="制造">{en ? 'Manufacturing (494)' : '制造业 (494)'}</option>
              <option value="软件信息">{en ? 'Software & IT (145)' : '软件信息 (145)'}</option>
              <option value="其他">{en ? 'Other Sectors (226)' : '其他门类 (226)'}</option>
            </select>

            <select
              value={sectorFilter}
              onChange={(e) => {
                setSectorFilter(e.target.value);
                onClearSectorFilter();
                setPage(0);
              }}
              className="rounded-md border border-[#D6D2C7] bg-white px-2 py-1 text-xs text-[#1E293B]"
            >
              <option value="ALL">{en ? 'All 19 CSRC Sectors' : '全部 19 个证监会门类'}</option>
              {data.sectors.map((s) => (
                <option key={s.csrc_sector_code} value={s.csrc_sector_code}>
                  {en ? `${s.sector_en} (${s.n_firms})` : `${s.csrc_sector_name} (${s.n_firms})`}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5">
            {[
              { id: 'ALL', en: 'All', zh: '全部' },
              { id: 'SUBSIDY', en: 'Subsidy ≥30%', zh: '补助依赖' },
              { id: 'CASHGAP', en: 'Cash Gap', zh: '盈利但负OCF' },
              { id: 'AI_ANOMALY', en: 'AI Anomaly (5%)', zh: 'AI 异常 (5%)' },
              { id: '3PLUS', en: '≥3 Flags', zh: '≥3 红旗' },
              { id: 'CLEAN', en: '0 Flags', zh: '0 红旗' },
            ].map((chip) => (
              <button
                key={chip.id}
                onClick={() => {
                  setFlagFilter(chip.id);
                  setPage(0);
                }}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                  flagFilter === chip.id
                    ? 'bg-[#1F4E79] text-white'
                    : 'bg-[#F1EFE8] text-[#475569] hover:bg-[#E5E2D8]'
                }`}
              >
                {en ? chip.en : chip.zh}
              </button>
            ))}
          </div>
        </div>

        {/* Screener Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2DFD5] bg-[#FAF9F5] text-[10.5px] uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-3 py-2">{en ? 'Firm' : '公司'}</th>
                <th className="cursor-pointer px-2 py-2 text-right hover:text-[#1F4E79]" onClick={() => handleSort('rev')}>
                  {en ? 'Rev' : '营收'} {sortBy === 'rev' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
                <th className="cursor-pointer px-2 py-2 text-right hover:text-[#1F4E79]" onClick={() => handleSort('gm')}>
                  GM {sortBy === 'gm' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
                <th className="cursor-pointer px-2 py-2 text-right hover:text-[#1F4E79]" onClick={() => handleSort('roe')}>
                  ROE {sortBy === 'roe' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
                <th className="cursor-pointer px-2.5 py-2 text-right hover:text-[#1F4E79]" onClick={() => handleSort('nFlags')}>
                  {en ? 'Flags' : '红旗'} {sortBy === 'nFlags' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EDE5]">
              {visibleRows.map((f) => {
                const active = selectedFirm?.code === f.code;
                return (
                  <tr
                    key={f.code}
                    onClick={() => setSelectedCode(f.code)}
                    className={`cursor-pointer transition ${
                      active ? 'bg-[#EBF3FA]' : 'hover:bg-[#FAF9F5]'
                    }`}
                  >
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num text-[11px] font-semibold text-[#1F4E79]">{f.code}</span>
                        <span className="max-w-[115px] truncate font-medium text-[#15181C]">{f.name}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#64748B]">
                        {en ? f.secEn : f.secZh}
                      </div>
                    </td>
                    <td className="font-mono-num px-2 py-2 text-right text-[#1E293B]">{fmtCny(f.rev, lang)}</td>
                    <td className="font-mono-num px-2 py-2 text-right text-[#1E293B]">{fmtPct(f.gm)}</td>
                    <td
                      className={`font-mono-num px-2 py-2 text-right ${
                        f.roe !== null && f.roe < 0 ? 'text-[#B91C1C]' : 'text-[#1E293B]'
                      }`}
                    >
                      {fmtPct(f.roe)}
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <span
                        className={`font-mono-num inline-block rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          f.nFlags >= 3
                            ? 'bg-[#FEE2E2] text-[#B91C1C]'
                            : f.nFlags >= 1
                              ? 'bg-[#FEF3C7] text-[#B45309]'
                              : 'bg-[#E6F4EA] text-[#15803D]'
                        }`}
                      >
                        {f.nFlags}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {visibleRows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#64748B]">
                    {en ? 'No firms match current filters.' : '当前筛选条件下无匹配公司。'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="mt-auto flex items-center justify-between border-t border-[#ECE9E1] px-3 py-2 text-xs text-[#555C66]">
          <span>
            {en
              ? `Page ${safePage + 1} / ${maxPage + 1} (${filtered.length} firms)`
              : `第 ${safePage + 1} / ${maxPage + 1} 页（共 ${filtered.length} 家）`}
          </span>
          <div className="flex gap-1.5">
            <button
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="rounded border border-[#D6D2C7] px-2 py-0.5 disabled:opacity-40"
            >
              {en ? 'Prev' : '上一页'}
            </button>
            <button
              disabled={safePage >= maxPage}
              onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
              className="rounded border border-[#D6D2C7] px-2 py-0.5 disabled:opacity-40"
            >
              {en ? 'Next' : '下一页'}
            </button>
          </div>
        </div>
      </div>

      {/* RIGHT: Interactive One-Page Firm Tearsheet */}
      {selectedFirm && (
        <div className="space-y-4 rounded-lg border border-[#E2DFD5] bg-white p-5 shadow-xs xl:col-span-7">
          {/* Tearsheet Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#ECE9E1] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-num rounded bg-[#1F4E79] px-2 py-0.5 text-xs font-bold text-white">
                  {selectedFirm.code}
                </span>
                <h2 className="text-xl font-bold text-[#15181C]">{selectedFirm.name}</h2>
                <span className="rounded-full bg-[#F1EFE8] px-2.5 py-0.5 text-[11px] font-medium text-[#334155]">
                  {en ? selectedFirm.secEn : selectedFirm.secZh}
                </span>
                <span className="rounded-full bg-[#E6F4F1] px-2.5 py-0.5 text-[11px] font-medium text-[#0F766E]">
                  {industryLabel(selectedFirm.ind, lang)}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
                <span>FY{selectedFirm.year} · Pure NEEQ</span>
                <span>·</span>
                <span className={selectedFirm.bsOk ? 'text-[#15803D]' : 'text-[#B45309]'}>
                  {selectedFirm.bsOk
                    ? en ? 'BS Articulation OK' : '资产负债表勾稽通过'
                    : en ? 'BS Check N/A or Gap' : '勾稽未评/偏差'}
                </span>
                {selectedFirm.revQ && (
                  <>
                    <span>·</span>
                    <span>
                      {en ? `Revenue Quartile Q${selectedFirm.revQ} in ${selectedFirm.indEn}` : `同业营收第 Q${selectedFirm.revQ} 四分位`}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {onAskCopilot && (
                <button
                  onClick={() => onAskCopilot(selectedFirm)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#0F766E] bg-[#F0FAF8] px-3 py-1.5 text-xs font-semibold text-[#0F766E] transition hover:bg-[#0F766E] hover:text-white"
                >
                  <Bot className="h-3.5 w-3.5" />
                  {en ? 'AI Copilot' : 'AI 审计助手'}
                </button>
              )}
              <button
                onClick={() => onSimulateFirm(selectedFirm)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#1F4E79] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#163A5B]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                {en ? 'Simulate Risk' : '导入风险模拟器'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* 4 Tearsheet KPI Cards with DuckDB Percentiles */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-md border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] font-semibold uppercase text-[#64748B]">{en ? 'Revenue (YoY)' : '营业收入（同比）'}</div>
              <div className="font-mono-num mt-1 text-base font-bold text-[#15181C]">{fmtCny(selectedFirm.rev, lang)}</div>
              <div className="font-mono-num mt-0.5 text-[11px] text-[#555C66]">
                YoY {selectedFirm.revYoy !== null ? `${selectedFirm.revYoy > 0 ? '+' : ''}${(selectedFirm.revYoy * 100).toFixed(1)}%` : '—'}
              </div>
            </div>

            <div className="rounded-md border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] font-semibold uppercase text-[#64748B]">{en ? 'Gross Margin' : '毛利率（仅营业成本）'}</div>
              <div className="font-mono-num mt-1 text-base font-bold text-[#1F4E79]">{fmtPct(selectedFirm.gm)}</div>
              <div className="font-mono-num mt-0.5 text-[11px] text-[#555C66]">
                {selectedFirm.gmPct !== null
                  ? en ? `Peer P${selectedFirm.gmPct.toFixed(0)}` : `同业 P${selectedFirm.gmPct.toFixed(0)} 分位`
                  : '—'}
              </div>
            </div>

            <div className="rounded-md border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] font-semibold uppercase text-[#64748B]">{en ? 'ROE (Exact DuPont)' : 'ROE（杜邦口径）'}</div>
              <div
                className={`font-mono-num mt-1 text-base font-bold ${
                  selectedFirm.roe !== null && selectedFirm.roe < 0 ? 'text-[#B91C1C]' : 'text-[#0F766E]'
                }`}
              >
                {fmtPct(selectedFirm.roe)}
              </div>
              <div className="font-mono-num mt-0.5 text-[11px] text-[#555C66]">
                {selectedFirm.roePct !== null
                  ? en ? `Peer P${selectedFirm.roePct.toFixed(0)}` : `同业 P${selectedFirm.roePct.toFixed(0)} 分位`
                  : en ? 'Frozen / N/A' : '负权益冻结/缺'}
              </div>
            </div>

            <div className="rounded-md border border-[#EAE7DE] bg-[#FAF9F5] p-3">
              <div className="text-[10.5px] font-semibold uppercase text-[#64748B]">{en ? 'Net Profit / OCF' : '净利润 / 经营现金流'}</div>
              <div className="font-mono-num mt-1 text-sm font-bold text-[#15181C]">
                {fmtCny(selectedFirm.np, lang)}
              </div>
              <div
                className={`font-mono-num mt-0.5 text-[11px] ${
                  selectedFirm.ocf !== null && selectedFirm.ocf < 0 ? 'font-semibold text-[#B91C1C]' : 'text-[#555C66]'
                }`}
              >
                OCF {fmtCny(selectedFirm.ocf, lang)}
              </div>
            </div>
          </div>

          {/* P&L Waterfall */}
          <div className="rounded-md border border-[#ECE9E1] p-3.5">
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? 'P&L Waterfall Bridge (Revenue → Net Profit, with Explicit Tax & Other Income)' : '利润表瀑布桥（营收 → 营业利润 → 显式所得税 → 净利润）'}
              </h3>
              <span className="font-mono-num text-[11px] text-[#64748B]">
                {en ? `Other Inc / OP: ${fmtPct(selectedFirm.subRatio)}` : `其他收益/营业利润：${fmtPct(selectedFirm.subRatio)}`}
              </span>
            </div>
            <EChart option={waterfallOption} height={210} />
          </div>

          {/* Cash Flow + Working Capital side-by-side */}
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <div className="rounded-md border border-[#ECE9E1] p-3.5">
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? 'Cash Flow Triplet (¥M)' : '三大现金流净额（百万元）'}
              </h3>
              <EChart option={cfOption} height={180} />
            </div>

            <div className="rounded-md border border-[#ECE9E1] p-3.5">
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? 'Working Capital Days vs Industry Median' : '营运资金周期 vs 行业中位数'}
              </h3>
              <EChart option={wcOption} height={180} />
            </div>
          </div>

          {/* DuPont 3-Factor Peer Strip */}
          <div className="rounded-md border border-[#ECE9E1] bg-[#FAF9F5] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en ? 'DuPont 3-Factor Decomposition vs Industry Median' : '杜邦三因子分解 vs 行业中位数'}
              </h3>
              <span className="font-mono-num text-[11px] text-[#64748B]">
                ROE = NM × AT × EM
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded border border-[#E6E3DA] bg-white p-2.5">
                <div className="text-[10.5px] text-[#64748B]">{en ? 'Net Margin' : '销售净利率'}</div>
                <div className="font-mono-num mt-0.5 text-sm font-bold text-[#1F4E79]">{fmtPct(selectedFirm.nm)}</div>
                <div className="font-mono-num text-[10.5px] text-[#64748B]">
                  {en ? 'Peer:' : '同业:'} {fmtPct(dupInd?.median_net_margin)}
                </div>
              </div>
              <div className="rounded border border-[#E6E3DA] bg-white p-2.5">
                <div className="text-[10.5px] text-[#64748B]">{en ? 'Asset Turnover' : '总资产周转率'}</div>
                <div className="font-mono-num mt-0.5 text-sm font-bold text-[#0F766E]">
                  {selectedFirm.at !== null ? `${fmtNum(selectedFirm.at)}×` : '—'}
                </div>
                <div className="font-mono-num text-[10.5px] text-[#64748B]">
                  {en ? 'Peer:' : '同业:'} {dupInd ? `${fmtNum(dupInd.median_asset_turnover)}×` : '—'}
                </div>
              </div>
              <div className="rounded border border-[#E6E3DA] bg-white p-2.5">
                <div className="text-[10.5px] text-[#64748B]">{en ? 'Equity Multiplier' : '权益乘数'}</div>
                <div className="font-mono-num mt-0.5 text-sm font-bold text-[#475569]">
                  {selectedFirm.em !== null ? `${fmtNum(selectedFirm.em)}×` : '—'}
                </div>
                <div className="font-mono-num text-[10.5px] text-[#64748B]">
                  {en ? 'Peer:' : '同业:'} {dupInd ? `${fmtNum(dupInd.median_equity_multiplier)}×` : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* 7-Rule Audit Red-Flag Matrix */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#334155]">
                {en
                  ? `7-Rule Financial Audit Scorecard (${selectedFirm.nFlags} Triggered)`
                  : `7 项财务红旗审计矩阵（触发 ${selectedFirm.nFlags} 项）`}
              </h3>
              <span className="font-mono-num text-[11px] text-[#64748B]">
                {en
                  ? `Current ${fmtNum(selectedFirm.cr)}× · Debt ${fmtPct(selectedFirm.dr)} · DSO ${fmtDays(selectedFirm.dso)}`
                  : `流动比率 ${fmtNum(selectedFirm.cr)}× · 负债率 ${fmtPct(selectedFirm.dr)} · DSO ${fmtDays(selectedFirm.dso)}`}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {FLAG_KEYS.map((item) => {
                const triggered = Boolean(selectedFirm[item.field]);
                const valStr = item.metric(selectedFirm);
                const missing = valStr === '—' && !triggered;
                const m = flagMeta(item.key, lang);
                return (
                  <div
                    key={item.key}
                    title={m.rule}
                    className={`rounded-md border px-2.5 py-2 text-xs ${
                      triggered
                        ? 'border-[#F5C2C2] bg-[#FEF2F2]'
                        : missing
                          ? 'border-[#EAE7DE] bg-[#FAF9F5]'
                          : 'border-[#CFE8D5] bg-[#F4FBF6]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`truncate font-semibold ${
                          triggered ? 'text-[#B91C1C]' : missing ? 'text-[#64748B]' : 'text-[#166534]'
                        }`}
                      >
                        {m.label}
                      </span>
                      {triggered ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#B91C1C]" />
                      ) : missing ? (
                        <MinusCircle className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                      )}
                    </div>
                    <div className="font-mono-num mt-1 text-[11px] text-[#334155]">{valStr}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Applied AI Strip: Unsupervised Anomaly Score + Cosine-Similarity Comparable Peers */}
          {(selectedFirm.aiAnomalyScore !== undefined || (selectedFirm.similarPeers && selectedFirm.similarPeers.length > 0)) && (
            <div className="rounded-md border border-[#D4E2EE] bg-[#F6FAFD] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#1F4E79]">
                  <Sparkles className="h-3.5 w-3.5" />
                  {en
                    ? 'Applied AI: Isolation Forest Anomaly & Financial-DNA Comparable Peers'
                    : 'AI 洞察：无监督异常评分（Isolation Forest）与财务基因相似同行'}
                </div>
                {selectedFirm.aiAnomalyScore !== null && selectedFirm.aiAnomalyScore !== undefined && (
                  <span
                    className={`font-mono-num rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      selectedFirm.aiIsAnomaly
                        ? 'bg-[#FEE2E2] text-[#B91C1C]'
                        : selectedFirm.aiAnomalyScore >= 60
                          ? 'bg-[#FEF3C7] text-[#B45309]'
                          : 'bg-[#E6F4EA] text-[#15803D]'
                    }`}
                  >
                    {en ? 'AI Anomaly Score' : 'AI 异常分'}: {selectedFirm.aiAnomalyScore.toFixed(1)} / 100
                    {selectedFirm.aiIsAnomaly ? (en ? ' (Top 5%)' : ' (Top 5% 异常)') : ''}
                  </span>
                )}
              </div>

              {selectedFirm.aiDrivers && selectedFirm.aiDrivers.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-[#475569]">
                  <span className="font-semibold text-[#334155]">{en ? 'Top z-score deviations:' : '主要偏离维度：'}</span>
                  {selectedFirm.aiDrivers.map((d) => (
                    <span key={d.feature} className="font-mono-num rounded bg-white px-2 py-0.5 border border-[#E2DFD5]">
                      {en ? d.labelEn : d.labelZh} {d.zScore >= 0 ? '+' : ''}
                      {d.zScore.toFixed(1)}σ
                    </span>
                  ))}
                </div>
              )}

              {selectedFirm.similarPeers && selectedFirm.similarPeers.length > 0 && (
                <div className="mt-2.5">
                  <div className="mb-1.5 text-[11px] font-semibold text-[#334155]">
                    {en
                      ? 'Top-5 Cosine-Similar Financial Peers (click to jump to tearsheet):'
                      : '余弦相似度 Top-5 财务基因可比公司（点击直接切换体检）：'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedFirm.similarPeers.map((p) => (
                      <button
                        key={p.code}
                        onClick={() => setSelectedCode(p.code)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#D4E2EE] bg-white px-2.5 py-1 text-[11px] transition hover:border-[#1F4E79] hover:bg-[#EBF3FA]"
                      >
                        <span className="font-mono-num font-bold text-[#1F4E79]">{p.code}</span>
                        <span className="font-medium text-[#15181C]">{p.name}</span>
                        <span className="font-mono-num rounded bg-[#E6F4F1] px-1.5 py-0.5 text-[10px] font-bold text-[#0F766E]">
                          {p.sim.toFixed(1)}%
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
