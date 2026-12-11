export type Lang = 'en' | 'zh';

export type TabId = 'overview' | 'screener' | 'statlab' | 'riskmodel' | 'sql' | 'upload' | 'copilot';

export interface MetaInfo {
  version: string;
  fiscalYear: number;
  generatedAt: string;
  nFirms: number;
  nMfg: number;
  nSoftware: number;
  nOther: number;
  npCoverage: number;
  ocfCoverage: number;
  csrcClassifiedShare: number;
  bsArticulationOk: number;
  bsArticulationEval: number;
  dupontCompleteN: number;
  dupontMaxGap: number | null;
}

export interface SimilarPeer {
  code: string;
  name: string;
  indEn?: string;
  ind?: string;
  sim: number;
  gm: number | null;
  roe: number | null;
  nFlags: number;
}

export interface FirmRecord {
  code: string;
  name: string;
  year: number;
  market: string;
  ind: string;
  indEn: string;
  secCode: string;
  secZh: string;
  secEn: string;
  // Raw CNY financials
  rev: number | null;
  logRev: number | null;
  cogs: number | null;
  sExp: number | null;
  aExp: number | null;
  rdExp: number | null;
  fExp: number | null;
  othInc: number | null;
  op: number | null;
  tax: number | null;
  np: number | null;
  ocf: number | null;
  icf: number | null;
  fcf: number | null;
  assets: number | null;
  equity: number | null;
  cash: number | null;
  stDebt: number | null;
  ar: number | null;
  inv: number | null;
  // Ratios
  gm: number | null;
  opm: number | null;
  nm: number | null;
  roe: number | null;
  at: number | null;
  em: number | null;
  cr: number | null;
  qr: number | null;
  dr: number | null;
  arRev: number | null;
  invRev: number | null;
  dso: number | null;
  dio: number | null;
  dpo: number | null;
  ccc: number | null;
  accRev: number | null;
  ocfRev: number | null;
  revYoy: number | null;
  cashConv: number | null;
  coreRatio: number | null;
  subRatio: number | null;
  intCov: number | null;
  othRecA: number | null;
  gwA: number | null;
  cashA: number | null;
  stDebtA: number | null;
  // Quality & DuckDB window percentiles
  gmValid: boolean;
  roeValid: boolean;
  bsOk: boolean;
  npTrunc: boolean;
  gmPct: number | null;
  roePct: number | null;
  dsoPct: number | null;
  revQ: number | null;
  // 7 Red Flags
  nFlags: number;
  fCashDebt: boolean;
  fOthRec: boolean;
  fGw: boolean;
  fCoreOff: boolean;
  fSubsidy: boolean;
  fCashConv: boolean;
  fIntCov: boolean;
  // Applied AI fields
  aiAnomalyScore?: number | null;
  aiIsAnomaly?: boolean;
  aiDrivers?: { feature: string; labelEn: string; labelZh: string; zScore: number }[];
  similarPeers?: SimilarPeer[];
}

export interface SectorBenchmark {
  csrc_sector_code: string;
  csrc_sector_name: string;
  sector_en: string;
  industry_bucket: string;
  industry_en: string;
  n_firms: number;
  sample_share_pct: number;
  median_revenue: number | null;
  n_gross_margin: number;
  median_gross_margin: number | null;
  n_net_margin: number;
  median_net_margin: number | null;
  n_roe: number;
  median_roe: number | null;
  median_dso: number | null;
  median_dio: number | null;
  median_ccc: number | null;
  median_accruals_to_rev: number | null;
  median_debt_ratio: number | null;
  cash_gap_rate_pct: number | null;
  avg_red_flags: number | null;
  n_subsidy_dependent: number;
  subsidy_dep_share_profitable_pct: number | null;
}

export interface IndustryMedianRow {
  industry: string;
  n: number;
  median_revenue: number | null;
  median_gross_margin: number | null;
  median_net_margin: number | null;
  median_roe: number | null;
  median_dso: number | null;
  median_dio: number | null;
  median_dpo: number | null;
  median_ccc: number | null;
  median_accruals_to_revenue: number | null;
  median_ocf_to_revenue: number | null;
  median_current_ratio: number | null;
  median_debt_ratio: number | null;
  share_profit_pos_ocf_neg: number | null;
}

export interface SensitivityRow {
  industry: string;
  field: string;
  treatment: string;
  treatment_label: string;
  median: number | null;
  n: number;
}

export interface HypothesisTestRow {
  field: string;
  treatment: string;
  n_x: number;
  n_y: number;
  median_x: number | null;
  median_y: number | null;
  median_diff: number | null;
  ci_low: number | null;
  ci_high: number | null;
  u_stat: number | null;
  p_value: number | null;
  rank_biserial: number | null;
  label: string;
  as_pct: boolean;
}

export interface DupIndustryRow {
  industry: string;
  n: number;
  median_net_margin: number;
  median_asset_turnover: number;
  median_equity_multiplier: number;
  median_roe: number;
  product_of_medians: number;
  median_dupont_product: number;
}

export interface PcaVarianceRow {
  component: string;
  explained_ratio: number;
  cumulative: number;
  theme: string;
}

export interface PcaLoadingRow {
  feature: string;
  label: string;
  theme: string;
  PC1: number;
  PC2: number;
  PC3: number;
}

export interface RedFlagSummaryRow {
  industry: string;
  flag: string;
  label: string;
  rule: string;
  n_flag: number;
  n_evaluated: number;
  n_group: number;
  share_of_group: number;
  share_of_evaluated: number;
}

export interface ModelFeatureSpec {
  feature: string;
  labelEn: string;
  labelZh: string;
  unit: string;
  sliderMin: number;
  sliderMax: number;
  sliderStep: number;
  winsorLow: number | null;
  winsorHigh: number | null;
  imputeMedian: number;
  scalerMean: number;
  scalerScale: number;
  logitCoef: number;
  rfImportance: number | null;
  meanAbsShap: number | null;
  corrValueShap: number | null;
}

export interface ModelCvRow {
  model: string;
  n_folds: number;
  accuracy_mean: number;
  accuracy_std: number;
  precision_mean: number;
  precision_std: number;
  recall_mean: number;
  recall_std: number;
  f1_mean: number;
  f1_std: number;
  roc_auc_mean: number;
  roc_auc_std: number;
  pr_auc_mean: number;
  pr_auc_std: number;
}

export interface ModelArtifact {
  n: number;
  nPos: number;
  prevalence: number;
  cvSummary: ModelCvRow[];
  curves: {
    random_forest: { roc: [number, number][]; pr: [number, number][] };
    logit: { roc: [number, number][]; pr: [number, number][] };
  };
  logitIntercept: number;
  features: ModelFeatureSpec[];
}

export interface DataQualityCheck {
  check_name: string;
  failed_rows: number;
  total_evaluated: number;
  status: string;
}

export interface SqlModelSource {
  file: string;
  sql: string;
}

export interface AiBenchmarkModelRow {
  model: string;
  labelEn: string;
  labelZh: string;
  nFolds: number;
  rocAucMean: number;
  rocAucStd: number;
  prAucMean: number;
  prAucStd: number;
  f1Mean: number;
  recallMean: number;
  precisionMean: number;
  brierScore: number | null;
}

export interface AiCalibrationBin {
  bin: number;
  n: number;
  meanPred: number;
  obsRate: number;
}

export interface AiBundle {
  benchmark: {
    n: number;
    nPos: number;
    prevalence: number;
    models: AiBenchmarkModelRow[];
    curves: Record<string, { roc: [number, number][]; pr: [number, number][] }>;
    calibration: Record<string, AiCalibrationBin[]>;
  } | null;
  anomalySummary: {
    nTotal: number;
    nAnomalies: number;
    contamination: number;
    meanFlagsAnomaly: number;
    meanFlagsNormal: number;
    pctAnomaliesWithRedFlag: number;
    mannWhitneyP: number | null;
    rankBiserial: number | null;
  } | null;
  topAnomalies: {
    code: string;
    name: string;
    score: number;
    nFlags: number;
    drivers: { feature: string; labelEn: string; labelZh: string; zScore: number }[];
  }[];
  sampleRag: {
    stockCode: string;
    companyName: string;
    filename: string;
    nPagesIndexed: number;
    auditOpinion: {
      code: string;
      labelEn: string;
      labelZh: string;
      page: number | null;
      isClean: boolean | null;
    };
    riskSignals: {
      key: string;
      labelEn: string;
      labelZh: string;
      mentions: number;
      samplePage: number | null;
      sampleQuote: string;
    }[];
    chunks: {
      id: string;
      page: number;
      sectionEn: string;
      sectionZh: string;
      text: string;
    }[];
  } | null;
}

export interface WorkbenchBundle {
  meta: MetaInfo;
  firms: FirmRecord[];
  sectors: SectorBenchmark[];
  industryMedians: IndustryMedianRow[];
  sensitivity: SensitivityRow[];
  hypothesisTests: HypothesisTestRow[];
  dupont: {
    industry: DupIndustryRow[];
    check: { n: number; max_abs_gap: number; median_abs_gap: number; n_match: number } | null;
    pcaVariance: PcaVarianceRow[];
    pcaLoadings: PcaLoadingRow[];
  };
  redFlags: RedFlagSummaryRow[];
  model: ModelArtifact | null;
  ai?: AiBundle;
  dataQualityChecks: DataQualityCheck[];
  sqlModels: SqlModelSource[];
}
