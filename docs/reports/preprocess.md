# 数据清洗与预处理

按竞赛常用顺序：备份 → 字段体检 → 统一缺失标记 → 按机制处理缺失 → 异常值 → 去重/类型 → 无量纲化 → 处理前后对比。
对象是公司级宽表（PDF/CSV 原件不动）。单期截面，不按城市×年份对整张表插值，也不跨公司填净利润。

工作副本 865 行。主键重复 0 条（已按 stock_code+year 去重，保留首行）。

## 1. 备份

`output/pdf/` 与 `_csv_255` 不改。本阶段把宽表复制为 `company_metrics_raw.csv`，处理结果写 `company_metrics_prep.csv`。

## 2. 字段体检

| 字段 | 缺失率 | 唯一值 | 最小 | 中位数 | 最大 | 偏度 | 负数个数 |
|------|--------|--------|------|--------|------|------|----------|
| revenue | 0.0% | 865 | 248297.840 | 143744732.880 | 69948403365.770 | 27.10 | 0 |
| cogs | 2.4% | 844 | 0.000 | 98512571.505 | 69416553994.660 | 27.23 | 0 |
| net_profit | 0.7% | 859 | -356606246.090 | 2547616.880 | 271884084.420 | 0.42 | 321 |
| total_assets | 17.1% | 717 | 556785.940 | 261049682.210 | 8253740817.350 | 4.87 | 0 |
| equity | 20.1% | 691 | -235615022.170 | 128341201.180 | 7014470880.710 | 8.65 | 26 |
| accounts_receivable | 14.5% | 714 | 0.000 | 38964658.595 | 1082591094.940 | 3.23 | 0 |
| inventory | 20.2% | 670 | 0.000 | 29322217.710 | 1516181033.040 | 5.09 | 0 |
| accounts_payable | 23.1% | 665 | 5.170 | 22985516.320 | 1627063374.170 | 6.37 | 0 |
| ocf | 1.3% | 854 | -532619569.130 | 6835996.080 | 956306147.940 | 3.35 | 258 |
| gross_margin | 2.4% | 844 | -3.060 | 0.259 | 1.000 | -5.70 | 28 |
| net_margin | 0.7% | 859 | -402.659 | 0.022 | 0.881 | -26.47 | 321 |
| roe | 23.8% | 659 | -5.737 | 0.035 | 1.337 | -5.57 | 234 |
| current_ratio | 19.5% | 696 | 0.022 | 1.520 | 28.299 | 5.66 | 0 |
| debt_ratio | 22.1% | 674 | 0.025 | 0.509 | 4.457 | 3.91 | 0 |
| dso | 14.5% | 740 | 0.000 | 100.375 | 15141.266 | 18.99 | 0 |
| dio | 21.8% | 675 | 0.000 | 101.609 | 100550.523 | 23.35 | 0 |
| dpo | 24.6% | 652 | 7.732e-06 | 85.361 | 1875848.405 | 25.53 | 0 |
| ccc | 30.6% | 600 | -1775188.640 | 129.789 | 17798.565 | -24.48 | 81 |
| accruals_to_revenue | 2.0% | 848 | -261.702 | -0.052 | 4.620 | -22.80 | 588 |
| ar_to_revenue | 14.5% | 740 | 0.000 | 0.275 | 41.483 | 18.99 | 0 |
| inventory_to_revenue | 20.2% | 689 | 0.000 | 0.197 | 30.362 | 12.11 | 0 |
| ocf_to_revenue | 1.3% | 854 | -140.957 | 0.064 | 58.095 | -20.52 | 258 |
| cash_conversion | 1.3% | 854 | 0.055 | 1.023 | 50.352 | 14.49 | 0 |
| core_profit_ratio | 0.1% | 762 | -3.495 | 1.000 | 27.592 | 26.32 | 3 |
| cash_ratio | 23.2% | 664 | 0.000 | 0.200 | 17.589 | 7.80 | 0 |
| operating_margin | 0.1% | 864 | -402.096 | 0.024 | 0.836 | -26.67 | 322 |
| other_receivables_to_assets | 24.4% | 654 | 4.723e-09 | 0.007 | 0.795 | 8.23 | 0 |
| interest_coverage | 9.7% | 781 | -65921.148 | 2.609 | 27438.876 | -17.05 | 286 |

偏度明显的比率用中位数和分位截尾，不用均值描述中心。

## 3–4. 缺失标记与缺失机制

`--`、`—`、`未知`、空格等先变成真正的 NaN，再看机制。

| 字段 | 缺失率 | 机制 | 做法 | 理由 |
|------|--------|------|------|------|
| revenue | 0.0% | sample_screen | already_dropped_below_100k | 低于 10 万元多半是附注编号，删行属于样本筛选。 |
| net_profit | 0.7% | parser_truncation | keep_nan | 第一张利润表在净利润行前截断。均值填充会把没读到的公司当成平均盈利。截断 6 家。 |
| ocf | 1.3% | truncated_or_no_statement | keep_nan | 有现金流量表但缺经营净额行，或根本没有该表。不跨公司插值。truncated=4，no_statement=7。 |
| inventory | 20.2% | row_absent_not_zero | keep_nan_distinct_from_zero | 缺存货行不是存货为 0。软件缺行更常见，填 0 会压低 DIO。zero=2，missing=175。 |
| cogs | 2.4% | cost_source | no_fill_from_total_operating_cost | 营业总成本含期间费用，不能拿去算毛利。 |
| gross_margin | 2.4% | invalid_if_not_cogs | set_nan_when_gm_invalid | 只有营业成本口径才保留毛利率。 |
| roe | 23.8% | negative_equity | set_nan | 权益非正时 ROE 没有经济含义，冻结而不是填中位数。 |
| dso | 14.5% | economic_cap | flag_exclude_from_median | 天数 > 730 视为异常周转，中位数不用这些点；原始值保留。 |
| cash | 13.5% | row_absent | keep_nan | 货币资金空单元格保持缺失，不按 0 填。 |
| operating_profit | 0.1% | parser_truncation_or_absent | keep_nan | 营业利润与净利润一样可能被第一张表截断，不填。 |
| sales_cash | 1.3% | row_absent | keep_nan | 销售商品收现缺行则收现率缺失，不用 0。 |

分类信息（存货缺失、成本口径、截断）单独成列，相当于把「缺失」本身留下。

## 5. 异常值

IQR（$Q_1-1.5\,IQR$）用来**计数**离群点。处理默认 1%/99% 缩尾，保留样本量。
DSO/DIO/DPO 另加 730 天经济帽。营收的 IQR 离群当作真实规模差异，不盖帽、不删。

| 字段 | IQR 下界 | IQR 上界 | 离群家数 | 处理 |
|------|----------|----------|----------|------|
| gross_margin | -0.153 | 0.693 | 34 | winsorize_1_99 |
| net_margin | -0.328 | 0.332 | 107 | winsorize_1_99 |
| roe | -0.397 | 0.444 | 69 | winsorize_1_99 |
| asset_turnover | -0.331 | 1.660 | 38 | winsorize_1_99 |
| equity_multiplier | -0.444 | 4.777 | 58 | winsorize_1_99 |
| current_ratio | -1.087 | 4.611 | 48 | winsorize_1_99 |
| debt_ratio | -0.181 | 1.191 | 15 | winsorize_1_99 |
| ar_to_revenue | -0.457 | 1.121 | 56 | winsorize_1_99 |
| inventory_to_revenue | -0.331 | 0.797 | 54 | winsorize_1_99 |
| ocf_to_revenue | -0.297 | 0.431 | 83 | winsorize_1_99 |
| accruals_to_revenue | -0.507 | 0.340 | 104 | winsorize_1_99 |
| dso | -166.987 | 409.330 | 56 | economic_cap_730_and_winsorize_1_99 |
| dio | -179.022 | 426.347 | 52 | economic_cap_730_and_winsorize_1_99 |
| dpo | -126.477 | 323.974 | 56 | economic_cap_730_and_winsorize_1_99 |
| operating_cycle | -260.819 | 808.053 | 45 | economic_cap_730_and_winsorize_1_99 |
| ccc | -239.761 | 530.643 | 56 | economic_cap_730_and_winsorize_1_99 |
| revenue_yoy | -0.604 | 0.627 | 77 | winsorize_1_99 |
| net_profit_yoy | -2.248 | 2.127 | 142 | winsorize_1_99 |
| ocf_yoy | -3.659 | 4.369 | 120 | winsorize_1_99 |
| roa | -0.199 | 0.220 | 48 | winsorize_1_99 |
| operating_margin | -0.345 | 0.357 | 112 | winsorize_1_99 |
| core_profit_ratio | 0.986 | 1.009 | 262 | winsorize_1_99 |
| sga_to_revenue | -0.165 | 0.502 | 63 | winsorize_1_99 |
| rd_to_revenue | -0.049 | 0.176 | 65 | winsorize_1_99 |
| finance_to_revenue | -0.027 | 0.048 | 81 | winsorize_1_99 |
| cash_to_assets | -0.194 | 0.408 | 48 | winsorize_1_99 |
| st_debt_to_assets | -0.270 | 0.541 | 14 | winsorize_1_99 |
| cash_ratio | -0.659 | 1.269 | 66 | winsorize_1_99 |
| quick_ratio | -1.053 | 3.707 | 46 | winsorize_1_99 |
| other_receivables_to_assets | -0.024 | 0.046 | 63 | winsorize_1_99 |
| goodwill_to_assets | -0.029 | 0.050 | 11 | winsorize_1_99 |
| prepayments_to_assets | -0.027 | 0.053 | 79 | winsorize_1_99 |
| customer_advances_to_revenue | -0.130 | 0.238 | 75 | winsorize_1_99 |
| cash_conversion | 0.503 | 1.513 | 98 | winsorize_1_99 |
| interest_coverage | -39.454 | 52.798 | 168 | winsorize_1_99 |
| other_income_to_op | -0.353 | 0.681 | 65 | winsorize_1_99 |
| effective_tax_rate | -0.156 | 0.338 | 84 | winsorize_1_99 |
| revenue | -390665665.850 | 786558719.990 | 69 | keep_real_extreme |

## 6. 去重、类型、常量列

- 主键 `stock_code` + `year` 去重。
- 金额/比率列 `pd.to_numeric(..., errors='coerce')`。
- 全相同的特征列：market。

## 7. 无量纲化与正向化

描述用的 Z-score / Min-Max 写在 `preprocess_scaled.csv`（参数来自本表，只供对照）。
真正做预测时，标准化只在**训练折**上 fit，再应用到验证/测试，见 `cash_gap_model.py` 与 `cashflow_features.split_and_scale`。

- 效益型（越大越好）：毛利率、净利率、ROE、流动比率、OCF/收入。
- 成本型（越小越好）：资产负债率、DSO、DIO、CCC；应计/收入在盈余质量里是「利润相对现金超前」的程度。
- 本报告主分析用原始经济含义的比率和天数，不做熵权/TOPSIS 综合得分。

行业是无序三类，模型里独热并丢掉「其他」。

## 8. 处理前后

图 `output/analysis/preprocess_before_after.png`：毛利率、DSO、资产负债率、应计/收入的原始分布 vs 1%/99% 截尾。
截尾列给画像箱线和模型用；核对单家公司看无 `_w` 的原始列。

## 不在本阶段做的事

- 不按新三板/创业板代码再筛（样本范围，不是清洗）。
- 不把母公司净利润拼到合并营收上。
- 不对整张表做线性插值；同比只用表内上期列。
