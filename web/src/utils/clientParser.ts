import type { FirmRecord, SimilarPeer, WorkbenchBundle } from '../types';
import { computeLogitRisk, firmToModelInputs } from './format';

export interface ClientStatementPreview {
  present: boolean;
  nRows: number;
  columns: string[];
  rows: (string | number | null)[][];
}

export interface ClientAnalyzeResponse {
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
  statements: Record<'balance_sheet' | 'income_statement' | 'cash_flow', ClientStatementPreview>;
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

type StmtKey = 'balance_sheet' | 'income_statement' | 'cash_flow';
type ParsedRow = [string, number | null, number | null];

interface UnitInfo {
  multiplier: number;
  label: string;
  currency: string;
  standard: string;
}

const CSRC_SECTORS: Record<string, { zh: string; en: string; bucketZh: string; bucketEn: string }> = {
  A: { zh: '农、林、牧、渔业', en: 'Agriculture & Forestry', bucketZh: '其他', bucketEn: 'Other Sectors' },
  B: { zh: '采矿业', en: 'Mining', bucketZh: '其他', bucketEn: 'Other Sectors' },
  C: { zh: '制造业', en: 'Manufacturing', bucketZh: '制造', bucketEn: 'Manufacturing' },
  D: { zh: '电力、热力、燃气及水生产', en: 'Utilities', bucketZh: '其他', bucketEn: 'Other Sectors' },
  E: { zh: '建筑业', en: 'Construction', bucketZh: '其他', bucketEn: 'Other Sectors' },
  F: { zh: '批发和零售业', en: 'Wholesale & Retail', bucketZh: '其他', bucketEn: 'Other Sectors' },
  G: { zh: '交通运输、仓储和邮政业', en: 'Transportation & Logistics', bucketZh: '其他', bucketEn: 'Other Sectors' },
  H: { zh: '住宿和餐饮业', en: 'Hospitality & Catering', bucketZh: '其他', bucketEn: 'Other Sectors' },
  I: { zh: '信息传输、软件和信息技术服务业', en: 'Software & IT Services', bucketZh: '软件信息', bucketEn: 'Software & IT' },
  J: { zh: '金融业', en: 'Finance', bucketZh: '其他', bucketEn: 'Other Sectors' },
  K: { zh: '房地产业', en: 'Real Estate', bucketZh: '其他', bucketEn: 'Other Sectors' },
  L: { zh: '租赁和商务服务业', en: 'Leasing & Business Services', bucketZh: '其他', bucketEn: 'Other Sectors' },
  M: { zh: '科学研究和技术服务业', en: 'Scientific & Tech Services', bucketZh: '其他', bucketEn: 'Other Sectors' },
  N: { zh: '水利、环境和公共设施管理业', en: 'Water & Environment', bucketZh: '其他', bucketEn: 'Other Sectors' },
  O: { zh: '居民服务、修理和其他服务业', en: 'Resident Services', bucketZh: '其他', bucketEn: 'Other Sectors' },
  P: { zh: '教育', en: 'Education', bucketZh: '其他', bucketEn: 'Other Sectors' },
  Q: { zh: '卫生和社会工作', en: 'Healthcare & Social Work', bucketZh: '其他', bucketEn: 'Other Sectors' },
  R: { zh: '文化、体育和娱乐业', en: 'Culture, Sports & Media', bucketZh: '其他', bucketEn: 'Other Sectors' },
  S: { zh: '综合', en: 'Conglomerate', bucketZh: '其他', bucketEn: 'Other Sectors' },
};

/** Parse numeric cell value supporting commas, parenthesized negatives, currency symbols, and dashes */
function parseNumberCell(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '–' || s === '--' || s === 'N/A' || s === 'n/a' || s === '/') {
    return null;
  }
  // Reject obvious date / footnote / Chinese reference tokens
  if (/^\d{4}[-/.年]\d{1,2}/.test(s) || /^[\u4e00-\u9fff]/.test(s)) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s) || /^（.*）$/.test(s)) {
    neg = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/[¥$€£,\s]/g, '').replace(/^HK\$/i, '').replace(/^RMB/i, '').replace(/^CNY/i, '').replace(/^USD/i, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const val = Number(s);
  if (!Number.isFinite(val)) return null;
  return neg ? -Math.abs(val) : val;
}

/** Detect unit multiplier, reporting currency, and accounting standard from header text */
function detectUnitAndCurrency(text: string): UnitInfo {
  const sample = (text || '').slice(0, 2600);
  const low = sample.toLowerCase();
  const compact = sample.replace(/\s+/g, '');

  let currency = 'CNY';
  let standard = 'CAS';
  if (/(?:us\$|usd|\bin\s+dollars\b|u\.s\.\s*dollars|美元|\$\s*in\s+(?:thousands|millions|billions))/i.test(sample)) {
    currency = 'USD';
    standard = 'US GAAP';
  } else if (/(?:hk\$|hkd|港元|港币)/i.test(sample)) {
    currency = 'HKD';
    standard = 'HKFRS / IFRS';
  } else if (/(?:€|eur|欧元)/i.test(sample)) {
    currency = 'EUR';
    standard = 'IFRS';
  } else if (/(?:ifrs|international financial reporting)/i.test(low)) {
    standard = 'IFRS';
  } else if (/(?:u\.s\.\s*gaap|us\s*gaap|form\s*10-k|consolidated statements of operations)/i.test(low)) {
    currency = 'USD';
    standard = 'US GAAP';
  }

  let multiplier = 1;
  let label = currency === 'CNY' ? '元' : currency;

  if (/(?:单位[：:是为]?[^。\n]{0,8}亿元|in\s+hundred\s+millions)/i.test(compact) || /单位[：:]?(?:人民币)?亿元/.test(compact)) {
    multiplier = 1e8;
    label = '亿元';
  } else if (/(?:in\s+billions|\bbillions\b)/i.test(low)) {
    multiplier = 1e9;
    label = `${currency} Billions`;
  } else if (/单位[：:]?(?:人民币|港币|美元)?百万元/.test(compact) || /(?:\(\s*in\s+millions|\bin\s+millions\b|\$\s*in\s+millions)/i.test(low)) {
    multiplier = 1e6;
    label = currency === 'CNY' ? '百万元' : `${currency} Millions`;
  } else if (/单位[：:]?(?:人民币|港币|美元)?万元/.test(compact)) {
    multiplier = 1e4;
    label = '万元';
  } else if (/单位[：:]?(?:人民币|港币|美元)?千元/.test(compact) || /(?:\(\s*in\s+thousands|\bin\s+thousands\b|\$\s*in\s+thousands)/i.test(low)) {
    multiplier = 1e3;
    label = currency === 'CNY' ? '千元' : `${currency} Thousands`;
  } else if (/单位[：:]?(?:人民币)?元/.test(compact)) {
    multiplier = 1;
    label = '元';
  }

  return { multiplier, label, currency, standard };
}

/** Infer stock venue market code from 6-digit China stock code or currency */
function inferMarket(code: string, currency: string): string {
  if (currency === 'USD') return 'US';
  if (currency === 'HKD') return 'HKEX';
  if (/^(43|83|87)\d{4}$/.test(code)) return 'NEEQ';
  if (/^(920|82|88)\d{3,4}$/.test(code)) return 'BSE';
  if (/^688\d{3}$/.test(code)) return 'STAR';
  if (/^30[01]\d{3}$/.test(code)) return 'ChiNext';
  if (/^60\d{4}$/.test(code)) return 'SSE';
  if (/^00\d{4}$/.test(code)) return 'SZSE';
  return currency === 'CNY' ? 'CN' : 'GLOBAL';
}

/** Strip Chinese footnote markers and numbering prefixes from statement line items */
function cleanItemName(raw: string): string {
  let s = (raw || '').replace(/\s+/g, ' ').trim();
  // Strip trailing footnote annotations like "五（一）", "六、(1)", "附注五、1", "七、1"
  s = s.replace(/\s*(?:附注\s*)?[一二三四五六七八九十]+[\s、.．]*(?:[（(]\s*[一二三四五六七八九十\d]+\s*[)）]|\d+)?\s*$/u, '');
  s = s.replace(/\s*注释\s*\d+\s*$/u, '');
  // Strip leading bullets / Chinese numbering for matching while keeping readable text
  s = s.replace(/^[（(]?[一二三四五六七八九十\d]+[)）]?[、.．]\s*/u, '');
  return s.trim();
}

function normKey(s: string): string {
  return cleanItemName(s)
    .toLowerCase()
    .replace(/[\s:：()（）\[\]【】,，.。、\-_/—–'"`]/g, '');
}

/** Check if a line item is a sub-item ("其中：...") that should not overwrite top-level lines */
function isSubDetailLine(raw: string): boolean {
  const s = (raw || '').trim();
  return /^(?:其中[:：]?|加[:：]?|减[:：]?)/.test(s);
}

/** Lookup a statement value (current & prior) using ordered exact/substring bilingual synonyms */
function lookupLine(
  rows: ParsedRow[],
  exactSyns: string[],
  containsSyns: string[] = [],
  allowSubDetail = false,
  excludeTerms: string[] = []
): { cur: number | null; prev: number | null } {
  const exactNorm = exactSyns.map(normKey);
  const containsNorm = containsSyns.map(normKey);
  const excludeNorm = excludeTerms.map(normKey);

  // Pass 1: exact normalized match
  for (const [name, cur, prev] of rows) {
    if (!allowSubDetail && isSubDetailLine(name)) continue;
    if (cur === null && prev === null) continue;
    const nk = normKey(name);
    if (!nk) continue;
    if (excludeNorm.some((ex) => nk.includes(ex))) continue;
    if (exactNorm.includes(nk)) return { cur, prev };
  }

  // Pass 2: strip leading "其中：" if allowSubDetail
  if (allowSubDetail) {
    for (const [name, cur, prev] of rows) {
      if (cur === null && prev === null) continue;
      const stripped = name.replace(/^(?:其中[:：]?|加[:：]?|减[:：]?)\s*/, '');
      const nk = normKey(stripped);
      if (!nk) continue;
      if (excludeNorm.some((ex) => nk.includes(ex))) continue;
      if (exactNorm.includes(nk)) return { cur, prev };
    }
  }

  // Pass 3: substring match
  if (containsNorm.length > 0) {
    for (const [name, cur, prev] of rows) {
      if (!allowSubDetail && isSubDetailLine(name)) continue;
      if (cur === null && prev === null) continue;
      const nk = normKey(name);
      if (!nk) continue;
      if (excludeNorm.some((ex) => nk.includes(ex))) continue;
      if (containsNorm.some((cn) => nk.includes(cn))) return { cur, prev };
    }
  }

  return { cur: null, prev: null };
}

function safeDiv(num: number | null, den: number | null, minAbsDen = 1e-6): number | null {
  if (num === null || den === null || !Number.isFinite(num) || !Number.isFinite(den)) return null;
  if (Math.abs(den) < minAbsDen) return null;
  const v = num / den;
  return Number.isFinite(v) ? v : null;
}

/** Find Top-5 Financial-DNA Cosine-Similar Peers from the 865-firm corpus right in-browser */
function findSimilarPeersInBrowser(firm: FirmRecord, corpusFirms: FirmRecord[], topK = 5): SimilarPeer[] {
  const feats: (keyof FirmRecord)[] = ['logRev', 'gm', 'nm', 'at', 'dr', 'cr', 'arRev', 'invRev', 'subRatio', 'cashConv'];
  const means: number[] = [];
  const stds: number[] = [];

  for (const k of feats) {
    const vals = corpusFirms
      .map((f) => f[k] as number | null)
      .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
    if (!vals.length) {
      means.push(0);
      stds.push(1);
      continue;
    }
    const sorted = [...vals].sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.02)];
    const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98))];
    const clipped = vals.map((v) => Math.max(lo, Math.min(hi, v)));
    const mean = clipped.reduce((a, b) => a + b, 0) / clipped.length;
    const variance = clipped.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(clipped.length, 1);
    means.push(mean);
    stds.push(Math.sqrt(variance) || 1);
  }

  const embed = (f: FirmRecord): number[] => {
    const raw = feats.map((k, idx) => {
      const v = f[k] as number | null;
      if (v === null || v === undefined || !Number.isFinite(v)) return 0;
      return Math.max(-3, Math.min(3, (v - means[idx]) / stds[idx]));
    });
    const norm = Math.sqrt(raw.reduce((a, b) => a + b * b, 0)) || 1;
    return raw.map((x) => x / norm);
  };

  const targetVec = embed(firm);
  const scored: { peer: FirmRecord; sim: number }[] = [];
  for (const cand of corpusFirms) {
    if (cand.code === firm.code) continue;
    const cv = embed(cand);
    let dot = 0;
    for (let i = 0; i < targetVec.length; i++) dot += targetVec[i] * cv[i];
    scored.push({ peer: cand, sim: dot });
  }
  scored.sort((a, b) => b.sim - a.sim);
  return scored.slice(0, topK).map(({ peer, sim }) => ({
    code: peer.code,
    name: peer.name,
    ind: peer.ind,
    indEn: peer.indEn,
    sim: Number(Math.max(0, Math.min(1, sim)).toFixed(4)),
    gm: peer.gm,
    roe: peer.roe,
    nFlags: peer.nFlags,
  }));
}

/** Build full ClientAnalyzeResponse from normalized 3-statement tables */
function assembleAnalyzeResponse(args: {
  filename: string;
  stockCode: string;
  companyName: string;
  fiscalYear: number;
  pageCount: number;
  parseMs: number;
  sourceFormat: string;
  unitInfo: UnitInfo;
  csrcLetter: string | null;
  isFinancialInstitution: boolean;
  statements: Record<StmtKey, ParsedRow[]>;
  corpus: WorkbenchBundle;
  extraWarnings?: string[];
}): ClientAnalyzeResponse {
  const { statements, unitInfo, corpus } = args;
  const mult = unitInfo.multiplier || 1;

  // Apply unit scaling to numeric columns
  const scaled: Record<StmtKey, ParsedRow[]> = {
    balance_sheet: statements.balance_sheet.map(([k, c, p]) => [k, c !== null ? c * mult : null, p !== null ? p * mult : null]),
    income_statement: statements.income_statement.map(([k, c, p]) => [k, c !== null ? c * mult : null, p !== null ? p * mult : null]),
    cash_flow: statements.cash_flow.map(([k, c, p]) => [k, c !== null ? c * mult : null, p !== null ? p * mult : null]),
  };

  const bs = scaled.balance_sheet;
  const is = scaled.income_statement;
  const cf = scaled.cash_flow;

  // Balance Sheet lookups (CAS / IFRS / US GAAP)
  const cash = lookupLine(bs, ['货币资金', '现金及现金等价物', 'Cash and cash equivalents', 'Cash and short-term investments'], ['货币资金', 'cashandcashequivalents']);
  const ar = lookupLine(bs, ['应收账款', 'Accounts receivable', 'Accounts receivable, net', 'Trade receivables', 'Trade and other receivables'], ['应收账款', 'accountsreceivable', 'tradereceivable']);
  const inv = lookupLine(bs, ['存货', 'Inventories', 'Inventory'], ['存货', 'inventor']);
  const ca = lookupLine(bs, ['流动资产合计', 'Total current assets', 'Current assets'], ['流动资产合计', 'totalcurrentassets']);
  const gw = lookupLine(bs, ['商誉', 'Goodwill'], ['商誉', 'goodwill']);
  const othRec = lookupLine(bs, ['其他应收款', 'Other receivables'], ['其他应收款', 'otherreceivable']);
  const assets = lookupLine(bs, ['资产总计', '资产合计', 'Total assets'], ['资产总计', 'totalassets']);
  const stDebt = lookupLine(bs, ['短期借款', 'Short-term debt', 'Short-term borrowings', 'Commercial paper'], ['短期借款', 'shorttermdebt', 'shorttermborrow']);
  const curLtDebt = lookupLine(bs, ['一年内到期的非流动负债', 'Current portion of long-term debt', 'Term debt current'], ['一年内到期的非流动负债', 'currentportionoflongtermdebt']);
  const cl = lookupLine(bs, ['流动负债合计', 'Total current liabilities', 'Current liabilities'], ['流动负债合计', 'totalcurrentliabilities']);
  const liab = lookupLine(bs, ['负债合计', '负债总计', 'Total liabilities'], ['负债合计', 'totalliabilities']);
  const eq = lookupLine(
    bs,
    ['所有者权益合计', '股东权益合计', '所有者权益（或股东权益）合计', 'Total shareholders\' equity', 'Total stockholders\' equity', 'Total equity'],
    ['所有者权益合计', '股东权益合计', 'totalequity', 'totalstockholdersequity', 'totalshareholdersequity'],
    false,
    ['负债和所有者权益', '负债和股东权益', 'liabilitiesand']
  );

  // Income Statement lookups (CAS / IFRS / US GAAP)
  const rev = lookupLine(
    is,
    ['营业收入', '营业总收入', 'Total net sales', 'Total revenues', 'Total revenue', 'Net sales', 'Revenue', 'Revenues'],
    ['营业收入', '营业总收入', 'totalrevenue', 'totalnetsales'],
    true,
    ['其他业务收入', '利息收入']
  );
  const cogs = lookupLine(
    is,
    ['营业成本', 'Total cost of sales', 'Cost of sales', 'Cost of goods sold', 'Cost of revenue', 'Cost of revenues'],
    ['营业成本', 'costofsales', 'costofrevenue', 'costofgoods'],
    true,
    ['营业总成本']
  );
  const sExp = lookupLine(is, ['销售费用', 'Selling and marketing', 'Sales and marketing', 'Selling expenses'], ['销售费用', 'sellingandmarketing'], true);
  const aExp = lookupLine(is, ['管理费用', 'General and administrative', 'Selling, general and administrative', 'Administrative expenses'], ['管理费用', 'generalandadministrative'], true);
  const rdExp = lookupLine(is, ['研发费用', 'Research and development', 'R&D expenses'], ['研发费用', 'researchanddevelopment'], true);
  const fExp = lookupLine(is, ['财务费用', 'Finance costs', 'Interest expense, net'], ['财务费用', 'financecost'], true);
  const intExp = lookupLine(is, ['利息费用', 'Interest expense', 'Interest expenses'], ['利息费用', 'interestexpense'], true);
  const othInc = lookupLine(is, ['其他收益', 'Government grants', 'Other operating income'], ['其他收益', 'governmentgrant'], true);
  const op = lookupLine(is, ['营业利润', 'Operating income', 'Operating profit', 'Income from operations'], ['营业利润', 'operatingincome', 'operatingprofit']);
  const nonOpInc = lookupLine(is, ['营业外收入', 'Non-operating income'], ['营业外收入'], true);
  const tax = lookupLine(is, ['所得税费用', 'Provision for income taxes', 'Income tax expense', 'Income taxes'], ['所得税费用', 'incometax'], true);
  const np = lookupLine(
    is,
    ['净利润', '归属于母公司所有者的净利润', '归属于挂牌公司股东的净利润', 'Net income', 'Net profit', 'Profit for the year'],
    ['净利润', 'netincome', 'netprofit'],
    false,
    ['持续经营', '终止经营', '少数股东', '扣除非经常性']
  );

  // Cash Flow Statement lookups
  const ocf = lookupLine(
    cf,
    ['经营活动产生的现金流量净额', 'Cash generated by operating activities', 'Net cash provided by operating activities', 'Net cash from operating activities', 'Operating cash flow'],
    ['经营活动产生的现金流量净额', 'operatingactivities'],
    false,
    ['流入小计', '流出小计']
  );
  const salesCash = lookupLine(cf, ['销售商品、提供劳务收到的现金', 'Cash received from sales of goods and services'], ['销售商品提供劳务收到的现金']);
  const icf = lookupLine(
    cf,
    ['投资活动产生的现金流量净额', 'Cash generated by/(used in) investing activities', 'Net cash used in investing activities', 'Net cash from investing activities'],
    ['投资活动产生的现金流量净额', 'investingactivities'],
    false,
    ['流入小计', '流出小计']
  );
  const fcf = lookupLine(
    cf,
    ['筹资活动产生的现金流量净额', 'Cash used in financing activities', 'Net cash used in financing activities', 'Net cash from financing activities'],
    ['筹资活动产生的现金流量净额', 'financingactivities'],
    false,
    ['流入小计', '流出小计']
  );

  // Compute ratios matching company_metrics.py
  const revV = rev.cur;
  const cogsV = cogs.cur !== null ? Math.abs(cogs.cur) : null;
  const npV = np.cur;
  const ocfV = ocf.cur;
  const assetsV = assets.cur;
  const liabV = liab.cur;
  const eqV = eq.cur ?? (assetsV !== null && liabV !== null ? assetsV - liabV : null);
  const avgAssets = assetsV !== null && assets.prev !== null ? (assetsV + assets.prev) / 2 : assetsV;
  const avgEq = eqV !== null && eq.prev !== null ? (eqV + eq.prev) / 2 : eqV;
  const avgAr = ar.cur !== null && ar.prev !== null ? (ar.cur + ar.prev) / 2 : ar.cur;
  const avgInv = inv.cur !== null && inv.prev !== null ? (inv.cur + inv.prev) / 2 : inv.cur;

  const gm = revV !== null && revV > 0 && cogsV !== null ? (revV - cogsV) / revV : null;
  const opm = revV !== null && revV > 0 && op.cur !== null ? op.cur / revV : null;
  const nm = revV !== null && revV > 0 && npV !== null ? npV / revV : null;
  const roe = avgEq !== null && avgEq > 0 && npV !== null ? npV / avgEq : null;
  const at = revV !== null && avgAssets !== null && avgAssets > 0 ? revV / avgAssets : null;
  const em = avgAssets !== null && avgEq !== null && avgEq > 0 ? avgAssets / avgEq : null;
  const dr = safeDiv(liabV, assetsV);
  const cr = safeDiv(ca.cur, cl.cur);
  const qr = ca.cur !== null && cl.cur !== null && cl.cur > 0 ? (ca.cur - (inv.cur ?? 0)) / cl.cur : null;

  const dsoRaw = avgAr !== null && revV !== null && revV > 0 ? (avgAr / revV) * 365 : null;
  const dioRaw = avgInv !== null && cogsV !== null && cogsV > 0 ? (avgInv / cogsV) * 365 : null;
  const dso = dsoRaw !== null && dsoRaw >= 0 && dsoRaw <= 1500 ? dsoRaw : null;
  const dio = dioRaw !== null && dioRaw >= 0 && dioRaw <= 1500 ? dioRaw : null;
  const ccc = dso !== null && dio !== null ? dso + dio : null;

  const arRev = safeDiv(ar.cur, revV);
  const invRev = safeDiv(inv.cur, revV);
  const revYoy = revV !== null && rev.prev !== null && Math.abs(rev.prev) > 0 ? (revV - rev.prev) / Math.abs(rev.prev) : null;
  const accRev = npV !== null && ocfV !== null && revV !== null && revV > 0 ? (npV - ocfV) / revV : null;
  const ocfRev = safeDiv(ocfV, revV);

  const cashA = safeDiv(cash.cur, assetsV);
  const stDebtTotal = (stDebt.cur ?? 0) + (curLtDebt.cur ?? 0);
  const stDebtA = (stDebt.cur !== null || curLtDebt.cur !== null) ? safeDiv(stDebtTotal, assetsV) : null;
  const othRecA = safeDiv(othRec.cur, assetsV);
  const gwA = safeDiv(gw.cur, assetsV);
  const cashConv = safeDiv(salesCash.cur, revV);
  const subRatio = othInc.cur !== null && op.cur !== null && op.cur > 0 ? othInc.cur / op.cur : null;
  const preTaxProfit = op.cur !== null ? op.cur + (nonOpInc.cur ?? 0) : null;
  const coreRatio = op.cur !== null && preTaxProfit !== null && Math.abs(preTaxProfit) > 1e-6 ? op.cur / preTaxProfit : null;
  const intEff = intExp.cur !== null && intExp.cur > 0 ? intExp.cur : fExp.cur !== null && fExp.cur > 0 ? fExp.cur : null;
  const intCov = op.cur !== null && intEff !== null && intEff > 0 ? (op.cur + intEff) / intEff : null;

  // 7 accounting red flags
  const fCashDebt = cashA !== null && stDebtA !== null ? cashA > 0.2 && stDebtA > 0.2 : null;
  const fOthRec = othRecA !== null ? othRecA > 0.1 : null;
  const fGw = gwA !== null ? gwA > 0.1 : null;
  const fCoreOff = coreRatio !== null ? coreRatio < 0.9 || coreRatio > 1.1 : null;
  const fSubsidy = subRatio !== null ? subRatio >= 0.3 : null;
  const fCashConv = cashConv !== null ? cashConv < 0.8 : null;
  const fIntCov = intCov !== null ? intCov < 2.0 : null;
  const nFlags = [fCashDebt, fOthRec, fGw, fCoreOff, fSubsidy, fCashConv, fIntCov].filter((x) => x === true).length;

  const secMeta = args.csrcLetter && CSRC_SECTORS[args.csrcLetter] ? CSRC_SECTORS[args.csrcLetter] : null;
  const market = inferMarket(args.stockCode, unitInfo.currency);

  const firm: FirmRecord = {
    code: args.stockCode,
    name: args.companyName,
    year: args.fiscalYear,
    market,
    ind: secMeta?.bucketZh ?? '其他',
    indEn: secMeta?.bucketEn ?? 'Other Sectors',
    secCode: args.csrcLetter ?? 'unfiled',
    secZh: secMeta?.zh ?? (unitInfo.currency === 'USD' ? '美股 / 国际准则' : '未归档行业'),
    secEn: secMeta?.en ?? (unitInfo.currency === 'USD' ? 'US / International Filing' : 'Unclassified Sector'),
    rev: revV,
    logRev: revV !== null && revV > 0 ? Math.log10(revV) : null,
    cogs: cogsV,
    sExp: sExp.cur !== null ? Math.abs(sExp.cur) : null,
    aExp: aExp.cur !== null ? Math.abs(aExp.cur) : null,
    rdExp: rdExp.cur !== null ? Math.abs(rdExp.cur) : null,
    fExp: fExp.cur,
    othInc: othInc.cur,
    op: op.cur,
    tax: tax.cur !== null ? Math.abs(tax.cur) : null,
    np: npV,
    ocf: ocfV,
    icf: icf.cur,
    fcf: fcf.cur,
    assets: assetsV,
    equity: eqV,
    cash: cash.cur,
    stDebt: stDebt.cur !== null || curLtDebt.cur !== null ? stDebtTotal : null,
    ar: ar.cur,
    inv: inv.cur,
    gm,
    opm,
    nm,
    roe,
    at,
    em,
    cr,
    qr,
    dr,
    arRev,
    invRev,
    dso,
    dio,
    dpo: null,
    ccc,
    accRev,
    ocfRev,
    revYoy,
    cashConv,
    coreRatio,
    subRatio,
    intCov,
    othRecA,
    gwA,
    cashA,
    stDebtA,
    gmValid: gm !== null,
    roeValid: roe !== null,
    bsOk: assetsV !== null && liabV !== null && eqV !== null ? Math.abs(assetsV - (liabV + eqV)) / Math.max(Math.abs(assetsV), 1) < 0.02 : false,
    npTrunc: npV === null && revV !== null,
    gmPct: null,
    roePct: null,
    dsoPct: null,
    revQ: null,
    nFlags,
    fCashDebt: Boolean(fCashDebt),
    fOthRec: Boolean(fOthRec),
    fGw: Boolean(fGw),
    fCoreOff: Boolean(fCoreOff),
    fSubsidy: Boolean(fSubsidy),
    fCashConv: Boolean(fCashConv),
    fIntCov: Boolean(fIntCov),
  };

  let riskPrediction: ClientAnalyzeResponse['riskPrediction'] = null;
  if (corpus.model) {
    const sim = computeLogitRisk(corpus.model, firmToModelInputs(firm, corpus.model));
    riskPrediction = {
      probability: sim.probability,
      logOdds: sim.logOdds,
      riskTier: sim.probability >= 0.65 ? 'Elevated Cash-Gap Risk' : sim.probability >= 0.45 ? 'Moderate Watch' : 'Low Cash-Gap Risk',
      riskTierZh: sim.probability >= 0.65 ? '高现金缺口风险' : sim.probability >= 0.45 ? '中等关注区间' : '低现金缺口风险',
      intercept: corpus.model.logitIntercept,
      prevalence: corpus.model.prevalence,
      contributions: sim.contributions,
    };
  }

  const similarPeers = findSimilarPeersInBrowser(firm, corpus.firms, 5);
  firm.similarPeers = similarPeers;

  const warnings: string[] = [...(args.extraWarnings ?? [])];
  if (args.isFinancialInstitution) {
    warnings.push(
      'Detected financial institution (bank/insurer/securities) statement layout — standard industrial gross margin / DSO / DIO ratios are not applicable.'
    );
  }
  if (!bs.length) warnings.push('Balance sheet table not detected in this file.');
  if (!is.length) warnings.push('Income statement table not detected in this file.');
  if (!cf.length) warnings.push('Cash flow statement table not detected in this file.');
  if (bs.length + is.length + cf.length === 0) {
    warnings.push(
      'No machine-readable financial table rows were found. If this PDF is a scanned image, launch the local Python engine via start_workbench.bat (with RapidOCR) or upload an Excel/CSV file.'
    );
  }

  const mkPreview = (rows: ParsedRow[]): ClientStatementPreview => ({
    present: rows.length > 0,
    nRows: rows.length,
    columns: ['项目 / Line Item', `本期 / Current (${unitInfo.currency})`, `上期 / Prior (${unitInfo.currency})`],
    rows: rows.slice(0, 60).map(([k, c, p]) => [k, c !== null ? Math.round(c * 100) / 100 : null, p !== null ? Math.round(p * 100) / 100 : null]),
  });

  return {
    meta: {
      filename: args.filename,
      stockCode: args.stockCode,
      companyName: args.companyName,
      fiscalYear: args.fiscalYear,
      market,
      pageCount: args.pageCount,
      parseMs: args.parseMs,
      csrcLetter: args.csrcLetter,
      sectorCode: firm.secCode,
      sectorZh: firm.secZh,
      sectorEn: firm.secEn,
      industryZh: firm.ind,
      industryEn: firm.indEn,
      sourceFormat: args.sourceFormat,
      currency: unitInfo.currency,
      standard: unitInfo.standard,
      unitLabel: unitInfo.label,
      unitMultiplier: mult,
      engineMode: 'browser',
    },
    firm,
    statements: {
      balance_sheet: mkPreview(bs),
      income_statement: mkPreview(is),
      cash_flow: mkPreview(cf),
    },
    riskPrediction,
    similarPeers,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 1. Browser PDF Statement Parser (Mozilla pdfjs-dist)
// ---------------------------------------------------------------------------

interface TextChunk {
  str: string;
  x: number;
  y: number;
}

/** Reconstruct visual text rows from PDF.js textContent items */
function itemsToVisualRows(items: unknown[]): TextChunk[][] {
  const chunks: TextChunk[] = [];
  for (const raw of items) {
    const it = raw as { str?: string; transform?: number[] };
    if (!it || typeof it.str !== 'string') continue;
    const s = it.str.trim();
    if (!s) continue;
    const tr = it.transform;
    if (!tr || tr.length < 6) continue;
    chunks.push({ str: s, x: tr[4], y: tr[5] });
  }
  if (!chunks.length) return [];

  // Sort top-to-bottom (higher y is top in PDF user space), then left-to-right
  chunks.sort((a, b) => (Math.abs(b.y - a.y) > 3.5 ? b.y - a.y : a.x - b.x));

  const rows: TextChunk[][] = [];
  let cur: TextChunk[] = [chunks[0]];
  let curY = chunks[0].y;
  for (let i = 1; i < chunks.length; i++) {
    const ch = chunks[i];
    if (Math.abs(ch.y - curY) <= 3.8) {
      cur.push(ch);
    } else {
      cur.sort((a, b) => a.x - b.x);
      rows.push(cur);
      cur = [ch];
      curY = ch.y;
    }
  }
  cur.sort((a, b) => a.x - b.x);
  rows.push(cur);
  return rows;
}

/** Convert a visual PDF row into [itemName, currentVal, priorVal] (handles 2-col & 4-col A-share consolidated) */
function visualRowToStatementEntry(row: TextChunk[], isFourColConsolidated: boolean): ParsedRow | null {
  const numericTokens: { idx: number; val: number }[] = [];
  for (let i = 0; i < row.length; i++) {
    const tok = row[i].str;
    // Skip obvious footnote/note numbers placed in narrow middle columns (e.g. "五、1", "7", "12" without decimal when followed by large decimals)
    const v = parseNumberCell(tok);
    if (v !== null) {
      numericTokens.push({ idx: i, val: v });
    }
  }
  if (!numericTokens.length) return null;

  // Identify financial amount tokens vs small integer note numbers (e.g. Note 1..99 sitting before two monetary amounts)
  let amounts = numericTokens;
  if (amounts.length >= 3) {
    const first = amounts[0];
    const tok0 = row[first.idx].str;
    const isSmallBareInt = /^\d{1,2}$/.test(tok0) && Math.abs(first.val) <= 99;
    const nextLooksMonetary = amounts.slice(1).some((a) => Math.abs(a.val) >= 100 || row[a.idx].str.includes('.') || row[a.idx].str.includes(','));
    if (isSmallBareInt && nextLooksMonetary) {
      amounts = amounts.slice(1);
    }
  }

  const firstAmountIdx = amounts[0].idx;
  const labelParts = row
    .slice(0, firstAmountIdx)
    .map((c) => c.str)
    .filter((s) => !/^(?:附注|注释)?[一二三四五六七八九十]+[、.．]?(?:[（(]?[\d一二三四五六七八九十]+[)）]?)?$/.test(s));
  const rawLabel = labelParts
    .reduce((acc, part) => {
      if (!acc) return part;
      return /[A-Za-z0-9]$/.test(acc) && /^[A-Za-z0-9]/.test(part) ? `${acc} ${part}` : `${acc}${part}`;
    }, '')
    .trim();
  if (!rawLabel || rawLabel.length > 90) return null;
  if (/^(?:项目|科目|编制单位|法定代表人|主管会计|单位[：:]|合并资产负债表|合并利润表|合并现金流量表|Assets|Liabilities|In\s+millions|In\s+thousands)/i.test(rawLabel.replace(/\s+/g, ''))) {
    return null;
  }

  let curVal: number | null = null;
  let prevVal: number | null = null;

  if (isFourColConsolidated && amounts.length >= 4) {
    // 4-column A-share layout: [Consolidated Current, Parent Current, Consolidated Prior, Parent Prior] OR [Cons Cur, Cons Prior, Parent Cur, Parent Prior]
    curVal = amounts[0].val;
    prevVal = amounts[2].val;
  } else if (amounts.length >= 2) {
    curVal = amounts[0].val;
    prevVal = amounts[1].val;
  } else if (amounts.length === 1) {
    curVal = amounts[0].val;
  }

  const cleaned = cleanItemName(rawLabel);
  if (!cleaned) return null;
  return [cleaned, curVal, prevVal];
}

function detectCsrcLetter(text: string): string | null {
  const m =
    text.match(/(?:挂牌公司管理型行业分类|证监会行业|所属行业|行业分类)[^\n]{0,40}?([A-S])\s*[—\-–:：\s]/) ||
    text.match(/行业代码[^\n]{0,16}?([A-S])\d{2}/);
  if (m && CSRC_SECTORS[m[1]]) return m[1];
  return null;
}

async function parsePdfInBrowser(file: File, corpus: WorkbenchBundle): Promise<ClientAnalyzeResponse> {
  const t0 = performance.now();
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = './wasm/pdf.worker.min.mjs';

  const buf = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buf),
    cMapUrl: './wasm/cmaps/',
    cMapPacked: true,
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const scanLimit = Math.min(totalPages, 180);

  // Fast pass: read text per page to locate metadata, CSRC sector, and the 3 statements
  const pageTexts: string[] = new Array(scanLimit).fill('');
  for (let p = 1; p <= scanLimit; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    pageTexts[p - 1] = tc.items.map((it) => ('str' in it ? it.str : '')).join(' ');
  }

  // Metadata inference from filename + first 15 pages
  const headText = pageTexts.slice(0, Math.min(15, scanLimit)).join('\n');
  const codeMatch = file.name.match(/\b(\d{6})\b/) || headText.match(/(?:证券代码|股票代码|公司代码)[^\d]{0,12}(\d{6})/);
  const stockCode = codeMatch ? codeMatch[1] : file.name.replace(/\.[^.]+$/, '').slice(0, 12).toUpperCase();

  let companyName = file.name.replace(/\.[^.]+$/, '');
  const nameMatch =
    headText.match(/(?:证券简称|股票简称|公司简称)\s*[:：]?\s*([\u4e00-\u9fffA-Za-z0-9·]{2,18})/) ||
    file.name.match(/\d{6}[_\-\s]+([^\d_\-.]{2,20})/);
  if (nameMatch) companyName = nameMatch[1].trim();

  const yearMatch = file.name.match(/\b(20[12]\d)\b/) || headText.match(/(20[12]\d)\s*年\s*度?\s*报\s*告/) || headText.match(/Fiscal\s+Year\s+(20[12]\d)/i);
  const fiscalYear = yearMatch ? Number(yearMatch[1]) : 2025;
  const csrcLetter = detectCsrcLetter(headText);
  const isFinInst = csrcLetter === 'J' || /(?:银行|证券|保险|信托|期货|Bank|Insurance|Financial\s+Group)/i.test(companyName);

  // Locate consolidated statement start pages (skip Table of Contents pages with "目录" / dot leaders)
  const isToc = (txt: string): boolean => {
    const compactHead = txt.slice(0, 80).replace(/\s+/g, '');
    return /^\d{0,3}目录/.test(compactHead) || (txt.match(/\.{5,}/g)?.length ?? 0) >= 3;
  };
  const isNotesCover = (txt: string): boolean => {
    const compact = txt.slice(0, 260).replace(/\s+/g, '');
    return /财务报表附注/.test(compact) && !/合并资产负债表|合并利润表|合并现金流量表/.test(compact);
  };

  let bsStart = -1;
  let isStart = -1;
  let cfStart = -1;
  let notesStart = scanLimit;

  for (let i = 0; i < scanLimit; i++) {
    const txt = pageTexts[i];
    if (isToc(txt)) continue;
    const compact = txt.replace(/\s+/g, '');
    const low = txt.toLowerCase();

    if (bsStart < 0) {
      const zhBs = compact.includes('合并资产负债表') && (compact.includes('货币资金') || compact.includes('流动资产')) && !compact.slice(0, 120).includes('母公司资产负债表');
      const enBs = /consolidated\s+balance\s+sheets?/i.test(low) && /total\s+assets/i.test(low);
      if (zhBs || enBs) bsStart = i;
    }
    if (isStart < 0 && (bsStart < 0 || i >= bsStart)) {
      const zhIs = compact.includes('合并利润表') && (compact.includes('营业收入') || compact.includes('营业总收入') || compact.includes('净利润')) && !compact.slice(0, 120).includes('母公司利润表');
      const enIs = /consolidated\s+statements?\s+of\s+(?:operations|income|earnings|comprehensive)/i.test(low) && /(?:net\s+sales|total\s+revenue|gross\s+margin|operating\s+income)/i.test(low);
      if (zhIs || enIs) isStart = i;
    }
    if (cfStart < 0 && (isStart < 0 || i >= isStart)) {
      const zhCf = compact.includes('合并现金流量表') && (compact.includes('经营活动') || compact.includes('销售商品')) && !compact.slice(0, 120).includes('母公司现金流量表');
      const enCf = /consolidated\s+statements?\s+of\s+cash\s+flows?/i.test(low) && /operating\s+activities/i.test(low);
      if (zhCf || enCf) cfStart = i;
    }
    if (bsStart >= 0 && i > Math.max(bsStart, isStart, cfStart) && isNotesCover(txt)) {
      notesStart = i;
      break;
    }
  }

  // Fallback for non-consolidated single-entity reports (e.g. smaller NEEQ firms without subsidiaries)
  if (bsStart < 0) {
    for (let i = 0; i < scanLimit; i++) {
      const compact = pageTexts[i].replace(/\s+/g, '');
      if (!isToc(pageTexts[i]) && compact.includes('资产负债表') && compact.includes('货币资金') && compact.includes('资产总计')) {
        bsStart = i;
        break;
      }
    }
  }
  if (isStart < 0) {
    for (let i = Math.max(0, bsStart); i < scanLimit; i++) {
      const compact = pageTexts[i].replace(/\s+/g, '');
      if (!isToc(pageTexts[i]) && compact.includes('利润表') && compact.includes('营业收入') && compact.includes('净利润')) {
        isStart = i;
        break;
      }
    }
  }
  if (cfStart < 0) {
    for (let i = Math.max(0, isStart); i < scanLimit; i++) {
      const compact = pageTexts[i].replace(/\s+/g, '');
      if (!isToc(pageTexts[i]) && compact.includes('现金流量表') && compact.includes('经营活动产生的现金流量净额')) {
        cfStart = i;
        break;
      }
    }
  }

  // Detect unit & currency from the statement start pages
  const unitSample = [bsStart, isStart, cfStart]
    .filter((idx) => idx >= 0)
    .map((idx) => pageTexts[idx].slice(0, 900))
    .join('\n');
  const unitInfo = detectUnitAndCurrency(unitSample || headText);

  const extractStatementPages = async (
    startIdx: number,
    stopBefore: number[],
    startHeaderRegex: RegExp,
    parentStopRegex: RegExp,
    endMarkers: string[]
  ): Promise<ParsedRow[]> => {
    if (startIdx < 0) return [];
    const hardStop = Math.min(scanLimit, notesStart, startIdx + 4, ...stopBefore.filter((x) => x > startIdx));
    const collected: ParsedRow[] = [];
    const seenKeys = new Set<string>();

    const firstCompact = pageTexts[startIdx].replace(/\s+/g, '');
    const isFourCol =
      firstCompact.includes('合并') && firstCompact.includes('母公司') && /(?:期末|本期)[^。\n]{0,20}(?:合并|母公司)/.test(firstCompact);

    const rowHasNumeric = (vr: TextChunk[]): boolean => vr.some((c) => parseNumberCell(c.str) !== null);
    const isHeaderNoise = (txt: string): boolean =>
      /^(?:项目|科目|编制单位|法定代表人|主管会计|单位[：:]|\d{4}年|期末|期初|本期|上期|附注|注释)/.test(txt);

    for (let idx = startIdx; idx < hardStop; idx++) {
      const pTxt = pageTexts[idx];
      const pCompact = pTxt.replace(/\s+/g, '');
      if (idx > startIdx && parentStopRegex.test(pCompact.slice(0, 200))) break;
      if (idx > startIdx && isNotesCover(pTxt)) break;

      const page = await pdf.getPage(idx + 1);
      const tc = await page.getTextContent();
      const vRows = itemsToVisualRows(tc.items);
      let reachedParentMidPage = false;

      // On the start page, locate the exact statement header row so preceding tables on the same page don't leak in
      let rowStart = 0;
      if (idx === startIdx) {
        for (let r = 0; r < vRows.length; r++) {
          const lt = vRows[r].map((c) => c.str).join('').replace(/\s+/g, '');
          if (startHeaderRegex.test(lt)) {
            rowStart = r + 1;
            break;
          }
        }
      }

      for (let r = rowStart; r < vRows.length; r++) {
        const vr = vRows[r];
        const lineText = vr.map((c) => c.str).join('').replace(/\s+/g, '');
        if (parentStopRegex.test(lineText) && (idx > startIdx || collected.length >= 3)) {
          reachedParentMidPage = true;
          break;
        }
        // Skip repeated page-header rows like "项目 | 附注 | 2025 | 年 | 2024 | 年"
        if (/^(?:项目|科目)(?:附注)?\d{4}/.test(lineText) || /^20\d{2}年/.test(lineText)) continue;

        let workingRow = vr;
        // Stitch wrapped 2-line Chinese labels where numbers sit on their own middle line
        if (rowHasNumeric(vr) && parseNumberCell(vr[0].str) !== null) {
          const stitched: TextChunk[] = [];
          if (r > rowStart && !rowHasNumeric(vRows[r - 1])) {
            const prevTxt = vRows[r - 1].map((c) => c.str).join('').replace(/\s+/g, '');
            if (prevTxt.length >= 2 && prevTxt.length <= 45 && !isHeaderNoise(prevTxt)) {
              stitched.push(...vRows[r - 1]);
            }
          }
          if (r + 1 < vRows.length && !rowHasNumeric(vRows[r + 1])) {
            const nextTxt = vRows[r + 1].map((c) => c.str).join('').replace(/\s+/g, '');
            if (nextTxt.length >= 1 && nextTxt.length <= 30 && !isHeaderNoise(nextTxt) && !parentStopRegex.test(nextTxt)) {
              stitched.push(...vRows[r + 1]);
            }
          }
          if (stitched.length > 0) {
            workingRow = [...stitched, ...vr];
          }
        }

        const entry = visualRowToStatementEntry(workingRow, isFourCol);
        if (!entry) continue;
        // Skip standalone page numbers at bottom/top of page (e.g. "38")
        if (/^\d{1,3}$/.test(entry[0])) continue;
        const dedupKey = `${normKey(entry[0])}_${entry[1]}`;
        if (!seenKeys.has(dedupKey)) {
          seenKeys.add(dedupKey);
          collected.push(entry);
        }
      }

      if (reachedParentMidPage) break;
      if (endMarkers.some((m) => pCompact.includes(m)) && collected.length >= 5) {
        // Only break early if the end marker appeared AFTER our statement started (not from an earlier table on startIdx)
        if (idx > startIdx || collected.some((row) => endMarkers.some((m) => row[0].includes(m.slice(0, 8))))) {
          break;
        }
      }
    }
    return collected;
  };

  const bsRows = await extractStatementPages(
    bsStart,
    [isStart, cfStart],
    /(?:合并资产负债表|资产负债表|ConsolidatedBalanceSheet)/i,
    /(?:母公司资产负债表|合并利润表|母公司利润表|合并所有者权益变动表)/,
    ['负债和所有者权益总计', '负债和股东权益总计', '负债和所有者权益（或股东权益）总计', '负债和所有者权益（或股东权益）合计', 'Total liabilities and shareholders', 'Total liabilities and stockholders']
  );
  const isRows = await extractStatementPages(
    isStart,
    [cfStart],
    /(?:合并利润表|利润表|ConsolidatedStatements?of(?:Operations|Income))/i,
    /(?:母公司利润表|合并现金流量表|母公司现金流量表|合并所有者权益变动表)/,
    ['稀释每股收益', '综合收益总额', 'Diluted earnings per share']
  );
  const cfRows = await extractStatementPages(
    cfStart,
    [],
    /(?:合并现金流量表|现金流量表|ConsolidatedStatements?ofCashFlows)/i,
    /(?:母公司现金流量表|合并所有者权益变动表|所有者权益变动表)/,
    ['期末现金及现金等价物余额', 'Cash, cash equivalents and restricted cash, ending']
  );

  return assembleAnalyzeResponse({
    filename: file.name,
    stockCode,
    companyName,
    fiscalYear,
    pageCount: totalPages,
    parseMs: Math.round(performance.now() - t0),
    sourceFormat: 'PDF (Browser PDF.js)',
    unitInfo,
    csrcLetter,
    isFinancialInstitution: isFinInst,
    statements: {
      balance_sheet: bsRows,
      income_statement: isRows,
      cash_flow: cfRows,
    },
    corpus,
  });
}

// ---------------------------------------------------------------------------
// 2. Browser Excel (.xlsx / .xls) & CSV Parser + Template Generator (SheetJS)
// ---------------------------------------------------------------------------

function classifySheetName(name: string): StmtKey | null {
  const s = name.toLowerCase();
  if (/资产负债|balance\s*sheet|financial\s*position|^bs$/i.test(s)) return 'balance_sheet';
  if (/利润表|损益|income|profit|operations|p&l|^is$/i.test(s)) return 'income_statement';
  if (/现金流|cash\s*flow|^cf$/i.test(s)) return 'cash_flow';
  return null;
}

function classifyLineItemStatement(item: string): StmtKey {
  const nk = normKey(item);
  if (/经营活动|投资活动|筹资活动|销售商品提供劳务|cashflow|operatingactivities|investingactivities|financingactivities/.test(nk)) {
    return 'cash_flow';
  }
  if (/营业收入|营业成本|销售费用|管理费用|研发费用|财务费用|利息费用|其他收益|营业利润|所得税|净利润|revenue|netsales|costofsales|grossprofit|operatingincome|netincome/.test(nk)) {
    return 'income_statement';
  }
  return 'balance_sheet';
}

function parseSheetGrid(grid: unknown[][]): { rows: ParsedRow[]; headerText: string } {
  const headerText = grid
    .slice(0, 8)
    .map((r) => (r ?? []).map((c) => String(c ?? '')).join(' '))
    .join('\n');

  const rows: ParsedRow[] = [];
  for (const r of grid) {
    if (!r || r.length < 2) continue;
    // Find first non-empty text cell as label and subsequent numeric cells
    let labelIdx = -1;
    for (let i = 0; i < Math.min(3, r.length); i++) {
      const s = String(r[i] ?? '').trim();
      if (s && parseNumberCell(s) === null) {
        labelIdx = i;
        break;
      }
    }
    if (labelIdx < 0) continue;
    const rawLabel = String(r[labelIdx] ?? '').trim();
    if (/^(?:项目|科目|line\s*item|item|statement|metric|单位|编制单位)/i.test(rawLabel)) continue;

    const nums: number[] = [];
    for (let i = labelIdx + 1; i < r.length; i++) {
      const v = parseNumberCell(r[i]);
      if (v !== null) nums.push(v);
    }
    if (!nums.length) continue;
    const cleaned = cleanItemName(rawLabel);
    if (!cleaned) continue;
    rows.push([cleaned, nums[0] ?? null, nums[1] ?? null]);
  }
  return { rows, headerText };
}

async function parseSpreadsheetInBrowser(file: File, corpus: WorkbenchBundle): Promise<ClientAnalyzeResponse> {
  const t0 = performance.now();
  const XLSX = await import('xlsx');
  const isCsv = file.name.toLowerCase().endsWith('.csv');
  const buf = await file.arrayBuffer();

  let wb: ReturnType<typeof XLSX.read>;
  if (isCsv) {
    // Try UTF-8 first; auto-fallback to GB18030 for Windows Chinese Excel CSV exports
    let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    if (text.includes('\uFFFD')) {
      try {
        text = new TextDecoder('gb18030').decode(buf);
      } catch {
        // keep utf-8 decoded text
      }
    }
    wb = XLSX.read(text, { type: 'string' });
  } else {
    wb = XLSX.read(buf, { type: 'array' });
  }

  const stmts: Record<StmtKey, ParsedRow[]> = {
    balance_sheet: [],
    income_statement: [],
    cash_flow: [],
  };
  let allHeaderText = '';

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const { rows, headerText } = parseSheetGrid(grid);
    allHeaderText += `\n${sheetName}\n${headerText}`;
    const target = classifySheetName(sheetName);
    if (target) {
      stmts[target].push(...rows);
    } else {
      // Stacked single-sheet workbook or CSV: route each row by accounting signature
      for (const row of rows) {
        const bucket = classifyLineItemStatement(row[0]);
        stmts[bucket].push(row);
      }
    }
  }

  const unitInfo = detectUnitAndCurrency(allHeaderText);
  const codeMatch = file.name.match(/\b(\d{6})\b/) || file.name.match(/\b([A-Z]{2,5})\b/);
  const stockCode = codeMatch ? codeMatch[1] : 'CUSTOM';
  const companyName = file.name.replace(/\.[^.]+$/, '');
  const yearMatch = file.name.match(/\b(20[12]\d)\b/) || allHeaderText.match(/\b(20[12]\d)\b/);
  const fiscalYear = yearMatch ? Number(yearMatch[1]) : 2025;

  return assembleAnalyzeResponse({
    filename: file.name,
    stockCode,
    companyName,
    fiscalYear,
    pageCount: wb.SheetNames.length,
    parseMs: Math.round(performance.now() - t0),
    sourceFormat: isCsv ? 'CSV (Browser SheetJS)' : 'Excel .xlsx (Browser SheetJS)',
    unitInfo,
    csrcLetter: null,
    isFinancialInstitution: false,
    statements: stmts,
    corpus,
  });
}

/** Main entry point for zero-backend browser file analysis */
export async function parseFileInBrowser(file: File, corpus: WorkbenchBundle): Promise<ClientAnalyzeResponse> {
  const low = file.name.toLowerCase();
  if (low.endsWith('.pdf')) {
    return parsePdfInBrowser(file, corpus);
  }
  if (low.endsWith('.xlsx') || low.endsWith('.xlsm') || low.endsWith('.xls') || low.endsWith('.csv')) {
    return parseSpreadsheetInBrowser(file, corpus);
  }
  throw new Error('Unsupported file format. Please upload .pdf, .xlsx, .xls, or .csv.');
}

/** Generate & download a bilingual 3-statement Excel (.xlsx) template purely in-browser (no backend needed) */
export async function downloadClientExcelTemplate(lang: 'en' | 'zh'): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  if (lang === 'zh') {
    const bs = [
      ['编制单位：示例精密制造股份有限公司', '单位：元', '币种：CNY'],
      ['项目', '期末余额', '期初余额'],
      ['货币资金', 85000000, 72000000],
      ['应收账款', 96000000, 84000000],
      ['其他应收款', 6500000, 5800000],
      ['存货', 78000000, 69000000],
      ['流动资产合计', 285000000, 248000000],
      ['商誉', 12000000, 12000000],
      ['资产总计', 520000000, 475000000],
      ['短期借款', 45000000, 38000000],
      ['一年内到期的非流动负债', 12000000, 10000000],
      ['流动负债合计', 178000000, 162000000],
      ['负债合计', 235000000, 215000000],
      ['所有者权益合计', 285000000, 260000000],
    ];
    const is = [
      ['编制单位：示例精密制造股份有限公司', '单位：元', '币种：CNY'],
      ['项目', '本期金额', '上期金额'],
      ['营业收入', 410000000, 365000000],
      ['营业成本', 292000000, 263000000],
      ['销售费用', 21000000, 19500000],
      ['管理费用', 26000000, 24000000],
      ['研发费用', 24000000, 21000000],
      ['财务费用', 4200000, 3800000],
      ['其中：利息费用', 4800000, 4200000],
      ['其他收益', 6500000, 4200000],
      ['营业利润', 49300000, 37900000],
      ['营业外收入', 800000, 500000],
      ['所得税费用', 7500000, 5700000],
      ['净利润', 42600000, 32700000],
    ];
    const cf = [
      ['编制单位：示例精密制造股份有限公司', '单位：元', '币种：CNY'],
      ['项目', '本期金额', '上期金额'],
      ['销售商品、提供劳务收到的现金', 388000000, 342000000],
      ['经营活动产生的现金流量净额', 51000000, 39000000],
      ['投资活动产生的现金流量净额', -28000000, -21000000],
      ['筹资活动产生的现金流量净额', -10000000, -8000000],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(bs), '资产负债表');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(is), '利润表');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cf), '现金流量表');
    XLSX.writeFile(wb, '财务三大表标准模板_zh.xlsx');
  } else {
    const bs = [
      ['Company: Demo Global Industrials Inc.', 'Unit: USD Millions (in millions)', 'Standard: US GAAP'],
      ['Line Item', 'FY2025', 'FY2024'],
      ['Cash and cash equivalents', 142.5, 118.0],
      ['Accounts receivable, net', 184.2, 162.4],
      ['Other receivables', 11.4, 9.8],
      ['Inventories', 129.8, 115.2],
      ['Total current assets', 492.0, 428.5],
      ['Goodwill', 44.0, 44.0],
      ['Total assets', 980.0, 895.0],
      ['Short-term debt', 62.0, 54.0],
      ['Current portion of long-term debt', 18.0, 15.0],
      ['Total current liabilities', 284.0, 261.0],
      ['Total liabilities', 462.0, 430.0],
      ["Total stockholders' equity", 518.0, 465.0],
    ];
    const is = [
      ['Company: Demo Global Industrials Inc.', 'Unit: USD Millions (in millions)', 'Standard: US GAAP'],
      ['Line Item', 'FY2025', 'FY2024'],
      ['Total revenue', 845.0, 760.0],
      ['Cost of revenue', 532.0, 488.0],
      ['Selling and marketing', 68.0, 62.0],
      ['General and administrative', 54.0, 49.0],
      ['Research and development', 64.0, 58.0],
      ['Interest expense', 11.5, 10.2],
      ['Operating income', 127.0, 103.0],
      ['Provision for income taxes', 24.5, 19.8],
      ['Net income', 91.0, 73.0],
    ];
    const cf = [
      ['Company: Demo Global Industrials Inc.', 'Unit: USD Millions (in millions)', 'Standard: US GAAP'],
      ['Line Item', 'FY2025', 'FY2024'],
      ['Net cash provided by operating activities', 118.5, 96.4],
      ['Net cash used in investing activities', -54.0, -42.5],
      ['Net cash used in financing activities', -40.0, -35.0],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(bs), 'Balance Sheet');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(is), 'Income Statement');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cf), 'Cash Flow');
    XLSX.writeFile(wb, 'financial_statements_template_en.xlsx');
  }
}
