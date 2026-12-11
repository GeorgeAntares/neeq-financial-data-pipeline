# 后续方向 / Next directions

供抉择，不是施工清单。选定一条后再写具体任务。  
A decision note, not a work queue. Pick one axis, then schedule tasks.

当前版本 **v0.8.0**。采集 → 解析 → 预处理 → DuckDB/SQL 星型数仓 → 非参数假设检验 → **四模型去泄漏 AI 基准 + 孤立森林无监督异常检测 + 财务基因余弦同行检索 + 零幻觉年报 RAG Copilot** → 在线交互式研究工作台（GitHub Pages）→ 跨会计准则（CAS / IFRS / US GAAP）FastAPI + Docker 万能解析引擎，全栈工程与 Applied AI 闭环已完整交付。  
Current tag is **v0.8.0**. Crawl, parse, preprocess, DuckDB/Parquet SQL warehouse, non-parametric tests, 4-model AI benchmark + Isolation Forest + Cosine peers + Grounded PDF RAG Copilot, the live 7-tab bilingual workbench, and the cross-standard (CAS / IFRS / US GAAP) FastAPI + Docker universal analyzer now run end-to-end.

分析报告：[`ANALYSIS_REPORT.md`](ANALYSIS_REPORT.md) / [`ANALYSIS_REPORT.en.md`](ANALYSIS_REPORT.en.md)。指标口径：[`docs/company_metrics_dictionary.md`](docs/company_metrics_dictionary.md)。

---

## 现在站在哪 / Where we are

| 板块 | 大约完成度 | 已经能交的东西 |
|------|------------|----------------|
| 采集 | ~85% | 日期范围搜索、SQLite 断点、默认纯 NEEQ 过滤 |
| 解析 | ~95% | PyMuPDF 文本定位 + 跨页整表拼接 + 附注尾缀清洗；**927 份纯新三板全量重导出，98.7% 净利润 / OCF、91.6% 三表齐全** |
| 行业分类 | ~98% | `sector_extractor.py` 自动从年报“挂牌公司管理型行业分类”提取证监会 19 门类，**98.4% 已归类**（未归档仅 14 家 / 1.6%） |
| 预处理 | ~90% | 报表质量标记 + 竞赛口径体检 / 缺失机制 / IQR / 折内缩尾 + 新增 `其他收益` / `所得税费用` / 政府补助依赖红旗 |
| 分析 | ~85% | 营运资金、应计、行业杜邦（616 家完整）、PCA（515 家）、Mann-Whitney U + Bootstrap 95% CI 检验、865 张四段报告卡 |
| 呈现 | ~95% | **在线交互式研究工作台（`web/` → GitHub Pages，TypeScript + React + ECharts + 浏览器内 SQL WASM）**、英文四联展示图（`docs/assets/`）、单家 `*_card.png`、12 家开箱 Demo |
| 数仓 | ~95% | **DuckDB + Parquet 星型模型（`sql/01–05` + `warehouse_builder.py`）**，含行业窗口函数（`PERCENT_RANK` / `NTILE`）与 CI 自动化 SQL 质量断言 |
| 模型与 AI | ~95% | 四模型去泄漏 5 折 CV（n=848，115 正例）：正则化 **MLP `(32,16)`** ROC-AUC **0.671** / PR-AUC **0.274**（+101%）/ Brier **0.117** 领跑（RF 0.638 / HistGBDT 0.633 / Logit 0.593）；孤立森林异常检测（86.4% 印证会计红旗，p=0.025）、余弦可比同行检索、年报分节 BM25 RAG 与防数值幻觉 AI Copilot |

样本是 **865 家纯新三板（`43`/`83`/`87`）、全部 2025 年报** 的大截面（制造业 494、软件信息 145、其他 226），无创业板/北交所混入。同比用表内上期列。

这批数据已经统计检验站稳的结论：软件毛利率显著高于制造（+6.8 pp, p<0.001），但净利率与 ROE 显著更低（-4.6 pp, p<0.001; -4.5 pp, p=0.007）；软件 DIO 显著更短（-46d, p<0.001），而 DSO 差异不显著（IQR 后 95d vs 94d, p=0.471），彻底证伪小样本右尾假象；盈利公司中 25.0%（131/525）触发“补助依赖”红旗（`其他收益/营业利润 ≥ 30%`）。

撑不住的目标：多年面板趋势与跨期预测、附注级科目拆解、信用违约评级。那些需要多年度采集（2022–2025）或外部事件标签。

---

## 三条轴进展 / Three axes status

| 轴 | 状态 | 一句话 | 大概体量 |
|----|------|--------|----------|
| **1. 数据** | **✅ 已完成（v0.4.0）** | 修利润表/现金表跨页截断、清洗附注尾缀、927 份纯新三板全量重导出、CSRC 行业 98.4% 自动提取、补全其他收益/所得税与假设检验 | 已交付 |
| **2. 问题** | 可选下一阶段 | 多年度面板（2022–2025 纵向趋势与跨期现金缺口预测），或围绕补助依赖（25%）/ 利息保障（47%）做专题研究 | 中 |
| **3. 呈现与工程** | **✅ 已完成（v0.5.0）** | DuckDB/SQL/Parquet 星型数仓 + TypeScript/React/ECharts/WASM SQL 在线工作台 + GitHub Actions 双作业 CI 与 GitHub Pages 自动部署 | 已交付 |

三条可以先后做，同时铺开会互相抢口径。一次只开一条。  
The three can follow each other. Opening all three at once fights over the same sample. Run one at a time.

---

## 轴 1 · 数据 / Data（✅ 已于 v0.4.0 完成）

**成果**：
- 修复跨页扫描（取消 `table[:15]` 截断）、多列拆分拼接、中文附注尾缀清洗及 PyMuPDF 页面初筛：净利润覆盖率从 `64.1%` 升至 **`99.3%`（859/865）**，OCF 升至 **`98.7%`（854/865）**。
- 补全 `其他收益`（95.7%）与 `所得税费用`（91.6%），新增第 7 条红旗 `flag_subsidy_dependent`，并引入无 SciPy 依赖的 Mann-Whitney U + Bootstrap 95% CI 检验（`stat_tests.py`）。
- 剔除创业板/北交所混入，全量并行重导出 927 份纯新三板年报；通过 `sector_extractor.py` 从年报正文提取官方 CSRC 分类，已归类比例达 **`98.4%`**。

---

## 轴 2 · 问题 / Questions

**目标**：不换样本，把已经站得住的故事讲深一层。

**可以选做的子项**：

- 利息保障偏弱（54/107）和制造收现率偏低（21/90）做成专节，而不是红旗表上的两行
- 把「其他」79 家里的待分类 / 未归档 / 小品类分开读，对照中位数仍是制造 / 软件信息 / 其他
- 在现有科目上加一张更干净的同行对照（现在一页纸上的杜邦是行业中位，具名同行条是可选散图）
- 软件 DSO 右尾那 3 家点名：长账期是谁、去掉之后行业结论怎么写

**做完会变什么**：报告更像行业研究，而不只是指标册。  
**做完仍做不到**：违约预测、18 门类各自中位数（小品类样本不够）。  
**风险**：把附录里的 12 例现金缺口再拿回来当封面，故事会变弱。

---

## 轴 3 · 呈现 / Presentation

**目标**：同一套数，把图改到你愿意给人看。

**可以选做的子项**：

- 单家一页纸：字重、间距、杜邦/营运区标签、红旗条在窄屏上的疏密
- 行业总图 `industry_board.png` 与分题图统一到同一套印刷风
- 目录页和例卡（神州精工 / 明远创意 / 智达科技 / 成记泰达）当成对外封面
- 图题继续写成结论，表负责精确数字

**做完会变什么**：观感接近「图解三大报表」，而不是脚本默认图。  
**做完仍做不到**：交互仪表盘、多年动画、把缺科目画成 0。  
**风险**：为了好看把缺失填上，分析口径会退步。

---

## 先不做 / Out of scope until you say otherwise

- 升到 **v1.0.0**（目前仍是 2025 单期截面，尚缺多年纵向面板）
- 默认安装 RapidOCR（927 份纯新三板年报里真正需要 OCR 的扫描件极少）
- 把深度学习当主叙事替代截面金融解释
- 把母公司净利润接到合并营收上
- 用板块/代码筛选代替报表预处理

---

## 怎么拍板 / How to choose

直接回一条轴的名字，或轴 + 子项，例如：「轴 3，先改神州精工那张一页纸」。选定之前不写新的分析代码。

Reply with an axis name, or an axis plus a sub-item, for example: “axis 3, start with the 神州精工 tearsheet.” No new analysis code until that call.
