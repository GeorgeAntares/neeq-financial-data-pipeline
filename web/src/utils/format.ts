import type { FirmRecord, Lang, ModelArtifact } from '../types';

export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

export function fmtPp(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${(v * 100).toFixed(digits)} pp`;
}

export function fmtDays(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}d`;
}

export function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toFixed(digits);
}

export function currencySymbol(currency = 'CNY'): string {
  const c = currency.toUpperCase();
  if (c === 'USD') return '$';
  if (c === 'HKD') return 'HK$';
  if (c === 'EUR') return '€';
  if (c === 'GBP') return '£';
  return '¥';
}

export function fmtMoney(v: number | null | undefined, currency = 'CNY', lang: Lang = 'en'): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sym = currencySymbol(currency);
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (lang === 'zh' && currency.toUpperCase() === 'CNY') {
    if (abs >= 1e8) return `${sign}${sym}${(abs / 1e8).toFixed(2)}亿`;
    if (abs >= 1e4) return `${sign}${sym}${(abs / 1e4).toFixed(1)}万`;
    return `${sign}${sym}${abs.toFixed(0)}`;
  }
  if (abs >= 1e9) return `${sign}${sym}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${sym}${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}${sym}${(abs / 1e3).toFixed(0)}K`;
  return `${sign}${sym}${abs.toFixed(0)}`;
}

export function fmtCny(v: number | null | undefined, lang: Lang = 'en'): string {
  return fmtMoney(v, 'CNY', lang);
}

export function fmtPVal(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  if (p < 0.001) return '< 0.001';
  return p.toFixed(3);
}

export function industryLabel(indZh: string, lang: Lang): string {
  if (lang === 'zh') return indZh;
  if (indZh === '制造') return 'Manufacturing';
  if (indZh === '软件信息') return 'Software & IT';
  if (indZh === '其他') return 'Other Sectors';
  if (indZh === '全样本') return 'All Firms';
  return indZh;
}

export function flagMeta(key: string, lang: Lang): { label: string; rule: string } {
  const map: Record<string, { en: string; zh: string; ruleEn: string; ruleZh: string }> = {
    flag_interest_cover_weak: {
      en: 'Weak Interest Cover',
      zh: '利息保障偏弱',
      ruleEn: '(OP + Interest) / Interest < 2×',
      ruleZh: '(营业利润 + 利息) / 利息 < 2 倍',
    },
    flag_subsidy_dependent: {
      en: 'Subsidy Dependent',
      zh: '补助依赖偏高',
      ruleEn: 'Other Income / OP ≥ 30% (OP > 0)',
      ruleZh: '其他收益 / 营业利润 ≥ 30%（盈利公司）',
    },
    flag_cash_conversion_low: {
      en: 'Low Cash Conversion',
      zh: '收现率偏低',
      ruleEn: 'Sales Cash / Revenue < 80%',
      ruleZh: '销售商品收现 / 营收 < 80%',
    },
    flag_core_profit_off: {
      en: 'Core Profit Off',
      zh: '本业比偏离',
      ruleEn: 'Core Profit Ratio < 90% or > 110%',
      ruleZh: '本业比 < 90% 或 > 110%',
    },
    flag_goodwill: {
      en: 'High Goodwill',
      zh: '商誉偏高',
      ruleEn: 'Goodwill / Total Assets > 10%',
      ruleZh: '商誉 / 总资产 > 10%',
    },
    flag_other_receivables: {
      en: 'High Other Rec.',
      zh: '其他应收偏高',
      ruleEn: 'Other Receivables / Assets > 10%',
      ruleZh: '其他应收款 / 总资产 > 10%',
    },
    flag_cash_debt_high: {
      en: 'High Cash & ST Debt',
      zh: '存贷双高',
      ruleEn: 'Cash/Assets > 20% & ST Debt/Assets > 20%',
      ruleZh: '货币资金/资产 > 20% 且 短债/资产 > 20%',
    },
  };
  const m = map[key];
  if (!m) return { label: key, rule: '' };
  return {
    label: lang === 'en' ? m.en : m.zh,
    rule: lang === 'en' ? m.ruleEn : m.ruleZh,
  };
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number | boolean | null | undefined)[][]): void {
  const esc = (cell: string | number | boolean | null | undefined) => {
    if (cell === null || cell === undefined) return '';
    const s = String(cell);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export interface LogitSimResult {
  probability: number;
  logOdds: number;
  contributions: {
    feature: string;
    labelEn: string;
    labelZh: string;
    rawVal: number;
    zScore: number;
    contribution: number;
  }[];
}

/** Exact client-side replica of sklearn's QuantileWinsorizer -> SimpleImputer -> StandardScaler -> LogisticRegression */
export function computeLogitRisk(model: ModelArtifact, inputs: Record<string, number | null>): LogitSimResult {
  let z = model.logitIntercept;
  const contributions = model.features.map((spec) => {
    const raw = inputs[spec.feature];
    let v = raw !== null && raw !== undefined && Number.isFinite(raw) ? raw : spec.imputeMedian;
    if (spec.winsorLow !== null) v = Math.max(v, spec.winsorLow);
    if (spec.winsorHigh !== null) v = Math.min(v, spec.winsorHigh);
    const zScore = spec.scalerScale > 0 ? (v - spec.scalerMean) / spec.scalerScale : 0;
    const contrib = zScore * spec.logitCoef;
    z += contrib;
    return {
      feature: spec.feature,
      labelEn: spec.labelEn,
      labelZh: spec.labelZh,
      rawVal: v,
      zScore,
      contribution: contrib,
    };
  });
  const probability = 1 / (1 + Math.exp(-z));
  return { probability, logOdds: z, contributions };
}

export function firmToModelInputs(firm: FirmRecord, model: ModelArtifact): Record<string, number> {
  const med = Object.fromEntries(model.features.map((f) => [f.feature, f.imputeMedian]));
  return {
    log_revenue: firm.logRev ?? med.log_revenue,
    gross_margin: firm.gm ?? med.gross_margin,
    asset_turnover: firm.at ?? med.asset_turnover,
    current_ratio: firm.cr ?? med.current_ratio,
    debt_ratio: firm.dr ?? med.debt_ratio,
    equity_multiplier: firm.em ?? med.equity_multiplier,
    ar_to_revenue: firm.arRev ?? med.ar_to_revenue,
    inventory_to_revenue: firm.invRev ?? med.inventory_to_revenue,
    revenue_yoy: firm.revYoy ?? med.revenue_yoy,
    ind_制造: firm.ind === '制造' ? 1 : 0,
    ind_软件信息: firm.ind === '软件信息' ? 1 : 0,
  };
}
