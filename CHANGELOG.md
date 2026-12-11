# Changelog / 更新日志

本项目遵循语义化版本（SemVer）与 Keep a Changelog 规范。
All notable changes follow Semantic Versioning and Keep a Changelog.

## [Unreleased]

## [v0.8.1] - 2026-12-11

浏览器本地免后端万能解析 + 一键双击本地启动器：彻底消除静态 GitHub Pages 上“上传按钮置灰不可用”的痛点，现在无需启动任何 Python 服务即可直接在浏览器里拖入解析 **PDF / Excel (`.xlsx`) / CSV** 财报并下载中英文模板；同时提供 Windows/macOS/Linux 一键启动脚本随时拉起完整 FastAPI 引擎。  
Zero-backend in-browser universal parser (`PDF.js` + `SheetJS`) & one-click local launchers: Tab 6 uploads and bilingual Excel template downloads now work 100% locally inside GitHub Pages without a server, with automatic upgrade to local FastAPI when launched via `start_workbench.bat` / `start_workbench.sh`.

### Added / 新增

- `web/src/utils/clientParser.ts` & `web/scripts/copy-assets.mjs`：新增纯浏览器端万能财报解析引擎——基于 **Mozilla `pdfjs-dist`（内置中文 CID 字体 CMap 映射表）** 实现视觉坐标行重组、跨页续表拼接、页眉前半段残留隔离、折行中文科目拼接、单位/币种自动缩放、CAS/IFRS/US GAAP 双语科目匹配、7 项红旗与实时 Top-5 余弦可比同行匹配；基于 **SheetJS (`xlsx`)** 支持多 Sheet Excel、GB18030/UTF-8 CSV 与纯前端 `.xlsx` 模板生成 / Zero-backend in-browser PDF (with bundled Chinese CMaps), multi-sheet Excel & CSV parser, bilingual `.xlsx` template generator, and live Top-5 cosine peer matcher
- `web/src/components/PdfUploadTab.tsx`：上传按钮、拖放区与中英文模板下载永久可用；未检测到后端时显示 `In-Browser Engine Ready · PDF.js + SheetJS (Zero Backend)`，检测到本地后端时无缝升级至 FastAPI 完整引擎，并在解析结果页展示 Top-5 AI 财务基因可比同行 / Always-on drag-and-drop & upload UX with automatic browser/FastAPI routing and comparable peer cards
- `start_workbench.bat` & `start_workbench.sh`：新增 Windows 双击 / macOS & Linux 一键启动脚本，自动定位项目目录、检测并补装依赖、启动本地 FastAPI 并在就绪后自动弹出默认浏览器 / Cross-platform one-click local workbench launchers

## [v0.8.0] - 2026-12-11

应用 AI 与可溯源金融智能套件升级（**Applied AI & Grounded RAG Suite**）：全面引入无监督财务异常检测、财务基因向量可比同行检索、四模型去泄漏表格 AI 基准与概率校准、年报全文分节 BM25 RAG 与审计风险挖掘，以及自带**确定性数值防幻觉核验器**的零 Key / BYOK 金融 AI Copilot。  
Applied AI & Agentic Financial Intelligence release: added Isolation Forest anomaly detection with red-flag cross-audit, Financial-DNA cosine peer retrieval, a 4-model zero-leakage tabular AI benchmark with calibration curves, section-aware annual-report PDF RAG, and a grounded Financial Audit Copilot with deterministic numerical hallucination verification.

### Added / 新增

- `ai_intelligence.py`：新增三大表格 AI 引擎——(1) **Isolation Forest 无监督财务异常检测**（全量 865 家打分 + 单家 z-score 异常归因，Top-5% 异常公司 44 家中 **86.4%** 同步触发会计红旗，Mann-Whitney U `p = 0.025`）；(2) **财务基因 L2 归一化余弦相似度可比同行检索**（支持 865 家预计算 Top-5 相似公司及新上传财报实时匹配）；(3) **四模型统一 5 折折内 CV 基准与 5 分箱概率校准**（正则化 **MLP `(32,16)`** ROC-AUC **`0.671`** / PR-AUC **`0.274`** [+101% 提升] / Brier **`0.117`** 领跑，紧随 RF `0.638`、HistGBDT `0.633` 与 L2 Logit `0.593`） / Isolation Forest anomaly detection, L2 cosine peer embeddings, and 4-model zero-leakage CV benchmark with reliability calibration
- `rag_copilot.py`：新增年报全文分节 **双语 Okapi BM25 检索器**（含中英跨语言同义词加权扩展、目录页过滤与 `[P1 · p.XX]` 页码溯源）、法定审计意见识别、5 类风险披露密度计数、审计事实库 `[F1]`–`[F6]`、零 Key 确定性研报引擎 + 可选 BYOK 大模型接口（OpenAI 兼容 / DeepSeek / 通义千问 / Gemini / 本地 Ollama），以及**确定性数值忠实度核验器（Numerical Faithfulness Guardrail）** / Bilingual section-aware PDF BM25 RAG, statutory audit opinion & narrative risk-signal mining, zero-key + BYOK LLM copilot, and deterministic numerical hallucination verifier
- `warehouse_builder.py` & `api_server.py`：数仓导出 `neeq_workbench.json` 升级至 `v0.8.0`（内嵌 865 家 AI 异常分、余弦可比同行、四模型基准与 126 页真实年报 `839944 神州精工` 预索引 RAG，GitHub Pages 零后端开箱即用）；FastAPI 新增 `POST /api/ai/rag-search`、`POST /api/ai/copilot` 及 16 会话 LRU PDF RAG 缓存 / Enriched static web bundle & Parquet with AI scores/peers/benchmark/sample RAG; added `/api/ai/rag-search` and `/api/ai/copilot` endpoints
- `web/src/components/AiCopilotTab.tsx` & `ScreenerTab.tsx` & `RiskModelTab.tsx` & `OverviewTab.tsx`：新增第 7 页签 **AI Copilot & RAG**（含 100% 数值核验徽章、实时 BM25 检索与 BYOK 切换），升级 Tab 2（AI 异常筛选器与可点击 Top-5 可比同行芯片）与 Tab 4（四模型基准表、ROC/PR/校准曲线与孤立森林交叉印证卡） / Added Tab 7 AI Copilot & RAG, AI anomaly filter & clickable peer chips in Tab 2, and 4-model benchmark + calibration curves in Tab 4
- `tests/test_ai_and_rag.py`：新增 6 项 AI/RAG 与防幻觉核验单元/接口测试（全量总计 **131 项 Python/SQL/API/AI 单测**） / 6 new Applied AI, RAG & hallucination guardrail tests (131 total)

## [v0.7.0] - 2026-12-11

跨会计准则万能财报引擎升级（**CAS + IFRS + US GAAP**）：突破纯新三板格式限制，全面兼容中国 A 股/北交所/新三板/英文年报 PDF（含自动单位换算与四列表合并识别）、任意公司多 Sheet Excel (`.xlsx`) / CSV 三大表上传（附中英文模板下载），以及美股 **SEC EDGAR 官方 10-K XBRL** 实时直查。  
Cross-standard universal financial statement engine (CAS / IFRS / US GAAP): added PDF unit/currency scaling & 4-column consolidated selection, multi-sheet Excel (`.xlsx`) & CSV adapters with bilingual templates, English GAAP/IFRS line-item mapping, and live US equity SEC EDGAR 10-K XBRL lookup.

### Added / 新增

- `statement_adapters.py`：新增三大通用适配器——(1) 多 Sheet Excel (`.xlsx`) / 单表 CSV 自动识别解析器（兼容中英文表头、括号负数与单位缩放）；(2) 中英文标准三表 `.xlsx` 模板生成器；(3) 美股 **SEC EDGAR 官方 `companyfacts` XBRL** 适配器（支持全部美股 10-K 年报直查） / Multi-format Excel/CSV adapter, bilingual `.xlsx` template generator, and official SEC EDGAR 10-K XBRL adapter
- `pdf_parser.py` & `company_metrics.py` & `financial_analysis.py`：新增表头单位/币种自动检测与换算（`元/千元/万元/百万元/亿元`、`in thousands/millions/billions`、`CNY/USD/HKD/EUR`）、A 股四列并排表「合并列」优先识别、全套英文 US GAAP/IFRS 三大表科目同义词、全市场板块识别（`SSE/SZSE/STAR/ChiNext/BSE/NEEQ/HKEX/US`）与银行/保险机构自动提示 / PDF unit/currency auto-scaling, 4-column A-share consolidated selection, full English GAAP/IFRS synonym mapping, global venue tagging, and bank/insurer detection
- `api_server.py` & `web/src/components/PdfUploadTab.tsx`：新增 `POST /api/analyze-file`（`.pdf`/`.xlsx`/`.csv`）、`GET /api/sec/{ticker}`、`GET /api/template.xlsx?lang=en|zh` 接口，并将前端第 6 页签升级为多币种自适应的 **Universal Analyzer（PDF / Excel / SEC）**（含中/美离线示例预览） / Universal file upload, SEC EDGAR lookup, template download endpoints, and currency-aware Universal Analyzer UI tab
- `tests/test_universal_adapters.py`：新增 7 项跨准则与多格式单测（总计 **125 项 Python/SQL/API 单测**） / 7 new cross-standard adapter & API tests (125 total)

## [v0.6.1] - 2026-12-11

仓库目录整洁重构：在不破坏任何核心流水线入口与 118 项单测的前提下，将 15 个非主入口文件按职责归档，显著降低根目录噪音。  
Repository layout cleanup: organized 15 secondary scripts and sub-reports into semantic folders (`experiments/`, `scripts/`, `docs/reports/`) with zero breaking changes across all 118 unit tests and Docker builds.

### Changed / 变更

- 早期现金流 ML/DL 对照实验脚本（`cashflow_features.py`、`ml_financial_health.py`、`ml_evaluation.py`、`shap_analysis.py`、`dl_financial_health.py`）迁入 `experiments/` 并补充说明文档 / Moved early cash-flow ML/DL control experiments into `experiments/` with `experiments/README.md`
- 辅助运维工具（`smoke_test.py`、`retry_backup_pdfs.py`、`csv_to_pdf.py`）迁入 `scripts/` 并补充说明文档 / Moved operational helper scripts into `scripts/` with `scripts/README.md`
- 分节底稿与指标字典（`preprocess.md`、`industry_portrait.md`、`dupont_pca.md`、`cash_gap_model.md`、`company_report_cards.md`、`company_metrics_dictionary.md`、`ANALYSIS_README.md`）统一收拢至 `docs/` 与 `docs/reports/`，同步更新全部相对链接与 `.dockerignore` / Consolidated sub-reports and data dictionary under `docs/` and `docs/reports/`, updated all cross-links and `.dockerignore`

## [v0.6.0] - 2026-12-11

新增可选 **FastAPI + Docker 实时年报 PDF 上传解析微服务**并与前端工作台无缝打通：一条 `docker compose up --build` 命令即可在本地启动“交互式前端 + 任意新三板年报 PDF 实时三表提取、CSRC 行业识别、7 项红旗审计与现金缺口风险评分”完整容器服务；纯静态 GitHub Pages 端无后端时优雅降级并提供离线示例预览。  
Optional FastAPI + Docker microservice release: adds a containerized REST API (`POST /api/analyze-pdf`, `POST /api/score`, `GET /api/firms`, `GET /api/health`, Swagger `/docs`), multi-stage `Dockerfile`, `docker-compose.yml`, and a 6th workbench tab (`Live PDF Parser`) with CI Docker smoke testing.

### Added / 新增

- `api_server.py` & `requirements-api.txt`：新增 FastAPI 异步微服务（线程池隔离 PDF 解析、`%PDF-` 魔数校验与 50 MB 上传保护、复用 `PDFParser` + `sector_extractor` + `company_metrics` + L2 现金缺口模型，并支持挂载 `web/dist/` 实现前后端单容器一体部署） / Production FastAPI microservice with `%PDF-` validation, threadpool PDF parsing, full 3-statement/CSRC/7-flag/risk scoring, and optional static UI mounting
- `Dockerfile`、`docker-compose.yml`、`.dockerignore`：多阶段 Docker 构建（Stage 1 `node:22-slim` 编译 React/WASM 前端；Stage 2 `python:3.11-slim` 非 root 运行 Uvicorn + `/api/health` 健康探针） / Multi-stage non-root Docker build with built-in healthcheck
- `web/src/components/PdfUploadTab.tsx`：前端新增第 6 个页签「实时 PDF 解析（API）」，支持自动探测本地/容器 FastAPI 后端、拖拽上传任意新三板年报 PDF、实时渲染利润瀑布/风险归因/7 项红旗与提取三表 CSV 下载，并在静态模式提供一键离线示例预览 / Live PDF Upload tab with drag-and-drop parsing, extracted CSV export, Docker quickstart, and offline preview fallback
- `tests/test_api_server.py` & `.github/workflows/test.yml`：新增 5 项 FastAPI 接口与真实/模拟 PDF 上传端到端测试（总计 **118 项单测**），并在 GitHub Actions CI 新增 `docker-smoke` 作业实测容器构建与 `/api/health` 探针 / 5 new FastAPI & PDF upload tests (118 total) plus `docker-smoke` CI job

## [v0.5.0] - 2026-12-11

全栈数据工程与在线研究工作台升级（Python + DuckDB/SQL/Parquet + TypeScript/React/ECharts/SQLite WASM）：构建星型分析数仓与原生 `.sql` 模型，并上线零后端、支持中英文切换的 GitHub Pages 在线研究终端（覆盖全部 865 家纯新三板公司、动态一页纸 Tearsheet、非参数统计实验室、去泄漏风险模拟器与浏览器内 WASM SQL 工作台）。  
Full-stack analytics warehouse & live interactive workbench release: added DuckDB + Parquet Star-Schema SQL models (`sql/`), automated SQL data-quality assertions, and a bilingual TypeScript/React/ECharts/SQLite-WASM research terminal auto-deployed to GitHub Pages.

### Added / 新增

- `sql/` & `warehouse_builder.py`：新增 5 份原生 DuckDB SQL 模型（`01_star_schema.sql`、`02_mart_sector_benchmarks.sql`、`03_mart_peer_percentiles.sql`、`04_mart_red_flag_audit.sql`、`05_audit_data_quality.sql`），物化 ZSTD 压缩 Parquet 星型数仓、计算行业窗口函数分位数（`PERCENT_RANK` / `NTILE`），并导出前端静态数据包与单文件 Parquet（`179 KB`） / 5 production DuckDB SQL models + columnar Parquet exporter & web bundle generator
- `web/`：新增 TypeScript + React 19 + Vite + Tailwind CSS + ECharts + `sql.js`（SQLite WASM）在线交互式研究工作台，包含 5 大核心视图：市场总览（可点击下钻 CSRC 19 门类）、865 家筛选器与交互式一页纸 Tearsheet、四口径非参数统计与杜邦/PCA 实验室、精确复现 sklearn 管道的现金缺口 What-If 模拟器、以及支持 CTE 与窗口函数的零后端浏览器内 SQL Playground / Bilingual interactive research workbench with 5 views including an in-browser WASM SQL warehouse and exact client-side sklearn L2 Logit What-If simulator
- `tests/test_warehouse.py`：新增 3 项 DuckDB 数仓、SQL 质量断言与数据包防回归单测（总计 **113 项 Python/SQL 单测**） / 3 new DuckDB warehouse & bundle integrity unit tests (113 total Python/SQL tests)
- `.github/workflows/test.yml` & `.github/workflows/pages.yml`：CI 升级为双作业（Python/DuckDB 单测 + TypeScript 严格类型检查与 Vite 构建），并配置推送到 `main` 自动部署 GitHub Pages / Dual-job CI (Python + DuckDB tests & TypeScript/Vite build) plus automated GitHub Pages deployment

## [v0.4.0] - 2026-12-10

轴 1 深度升级（修利润表截断 + 扩至全量纯新三板样本 + 自动证监会行业识别 + 非参数统计检验 + 政府补助审计）：有效样本从 195 家混杂样本扩容 4.4 倍至 **865 家纯新三板公司**，净利润覆盖率从 **64.1% → 99.3%**，OCF 从 **79.0% → 98.7%**，官方证监会行业覆盖率从 **74.9% → 98.4%**，无泄漏现金缺口模型 RF 5 折 ROC-AUC 从 `0.336` 跃升至 **`0.638 ± 0.046`**。  
Axis 1 data & rigor release: fixed continuation-table truncation and scaled to the full 927-filing pure-NEEQ corpus (**865** effective firms, **99.3%** net profit, **98.7%** OCF, **98.4%** CSRC sectors, **616** DuPont complete cases, Mann-Whitney U + Bootstrap CIs, and leak-free RF ROC-AUC **`0.638 ± 0.046`**).

### Fixed / 修复

- `pdf_parser.py`：修复导致 35.9% 利润表截断的四大根因——(1) `_is_main_financial_table` 改为扫描整张表而非仅前 15 行，补齐跨页续表关键词；(2) `_normalize_table_shape` 合并金额列左侧拆分文本列并取最密两列金额，避免稀疏左列抹掉整页行；(3) `_is_header_row` 剥离带年份的跨页重复 `项目` 表头；(4) 新增 `_is_statement_restart` / `_has_statement_ended` 在母公司表前止步；同时切换 `PyMuPDF` 优先定位起始页大幅提速 / Fixed all four root causes of statement truncation (full-table keyword scan, split-column text merging, repeated year-header removal, parent-statement stop) and accelerated locator with PyMuPDF-first scan
- `company_metrics.py` & `pdf_parser.py`：剥离粘在科目名末尾的附注编号（如 `五（一）`、`六、（3）`），资产负债表关键科目覆盖率恢复至 ~86% / Strip trailing footnote references (`五（一）`, `六、（3）`) from statement item names

### Added / 新增

- `sector_extractor.py`：从年报 PDF 正文自动提取官方证监会 19 大类行业（`A`–`S`），969 家中识别 940 家（97.0%），纯新三板 865 家行业覆盖率达 **98.4%** / Automated CSRC 19-category industry extraction from annual-report PDF overview text (98.4% classified on the 865-firm corpus)
- `reexport_csvs.py`：新增 `--workers` 多进程并行重导出、`--neeq-only` 纯新三板去重筛选、`--csv-dir` 与 `--fresh` 参数，927 份纯新三板 PDF 全量 0 异常导出（849 家三表齐全 = 91.6%） / Parallel multiprocessing re-export (`--workers`, `--neeq-only`, `--csv-dir`, `--fresh`)
- `stat_tests.py` & `industry_portrait.py`：新增纯 NumPy 双侧 Mann-Whitney U 检验（含秩和纠偏与效应量 `r`）和 2,000 次 Bootstrap 95% 置信区间，输出 `industry_hypothesis_tests.csv` / Pure-NumPy Mann-Whitney U tests and 2,000-resample Bootstrap 95% CIs integrated into `industry_portrait.py`
- `company_metrics.py` & `report_card.py` & `report_charts.py`：补抽 `other_income`（其他收益，95.7%）与 `income_tax`（所得税费用，91.6%），新增板块字段 `market`、`--neeq-only` 筛选、利润瀑布显式税项以及第 7 项红旗「补助依赖偏高」（`其他收益/营业利润 ≥ 30%`，525 家盈利公司触发 131 家 = 25.0%） / Added `other_income`, `income_tax`, `market` venue tag, `--neeq-only` scope flag, explicit tax step in P&L waterfalls, and `flag_subsidy_dependent` red flag
- `tests/test_axis1_upgrades.py`：新增 8 项单元测试（总计 **110 项单测全部通过**） / 8 new unit tests covering parser continuation fixes, CSRC sector parsing, Mann-Whitney/Bootstrap tests, and subsidy/venue filtering (110 total passing)

### Changed / 变更

- 刷新 `sample_data/csv/` 与 `sample_data/sector_map.csv` 为 v0.4.0 清洁解析结果（12 家纯新三板 100% 明确行业）；同步更新 `ANALYSIS_REPORT.en.md`、`ANALYSIS_REPORT.md`、`README.md`、`README.zh-CN.md` 及 `docs/assets/*_en.png` / Refreshed bundled `sample_data/`, reports, READMEs, and English showcase figures to the 865-firm pure-NEEQ v0.4.0 dataset

## [v0.3.1] - 2026-12-10

面向对外展示与可复现性的高优先级打磨：修复 ML/DL 交叉验证泄漏、图表遮挡与 CI 缺依赖问题，补齐英文分析报告、四张出版级英文展示图与 12 家纯新三板离线一键 Demo。  
Portfolio polish & rigor release: fix ML/DL CV leakage, chart overlaps, and skipped CI tests; add English analysis report, publication-grade English showcase figures, and a 12-firm pure-NEEQ zero-crawl demo.

### Added / 新增

- 英文完整分析报告 [`ANALYSIS_REPORT.en.md`](ANALYSIS_REPORT.en.md)，覆盖四层预处理、缺失机制、稳健性反转、行业杜邦、单家红旗审计与无泄漏建模附录 / Full English analytical report (`ANALYSIS_REPORT.en.md`)
- 英文展示图生成脚本 `showcase_charts.py` 及入库图表 `docs/assets/`（`industry_board_en.png`、`industry_sensitivity_en.png`、`dupont_factors_en.png`、`firm_tearsheet_en.png`），直接嵌入 `README.md` 与 `README.zh-CN.md` / English showcase figure generator (`showcase_charts.py`) and committed PNGs under `docs/assets/`
- 零爬虫可复现 Demo：`sample_data/`（12 家纯新三板公司 36 份三大表 CSV + `sector_map.csv`）与一键入口 `run_demo.py`；`industry_groups.scan_pdf_folders` 支持读取可选 `sector_map.csv` / Zero-crawl demo (`sample_data/` + `run_demo.py`) with `sector_map.csv` support in `industry_groups.py`
- `cash_gap_model.py` 新增 `QuantileWinsorizer`，在训练折内部执行 1%/99% 分位缩尾，并接入 `chart_theme.py` 风格 / In-fold `QuantileWinsorizer` inside sklearn pipelines for `cash_gap_model.py`, plus unified editorial styling on ROC/PR and SHAP plots
- 新增 7 项回归与 Demo 单元测试（总计 102 项通过） / 7 new regression & demo unit tests (102 total passing)

### Fixed / 修复

- `dl_financial_health.py`：早停保存最优权重改为 `copy.deepcopy(model.state_dict())`，修复浅拷贝引用被后续 epoch 覆盖的 Bug / Deep-copy `model.state_dict()` during PyTorch early stopping so best weights are not mutated in place
- `ml_financial_health.py`：移除复用留出集 `scaler` 的 `cross_val_predict` 调用，改用统一 5 折 `StratifiedKFold` 对原始特征评估 / Eliminate holdout-scaler leakage in `cross_val_predict`
- `cash_gap_model.py`：特征改用原始比率并在每一训练折内缩尾，消除全样本 `*_w` 分位数泄漏（5 折逻辑回归 ROC-AUC 更新为 `0.49 ± 0.15`） / Eliminate full-sample winsorization leakage in CV by switching to raw ratios + in-fold `QuantileWinsorizer`
- `chart_theme.py` / `report_charts.py` / `industry_portrait.py`：改用 `offset points` 定位眉题并调整图例布局，修复一页纸报告卡左下角文字重叠与行业图图例遮挡柱形的问题 / Fix overlapping kicker/title text on firm tearsheets and legend-over-bar collisions on industry boards & sensitivity plots
- `.github/workflows/test.yml`：补充安装 `matplotlib` 与 `scikit-learn`，使 CI 完整执行所有 102 项单测 / Install `matplotlib` and `scikit-learn` in GitHub Actions CI so modeling and chart tests run instead of skipping
- `retry_backup_pdfs.py`：日志文件名改为按当日日期动态生成 / Replace hardcoded log date with current date

## [v0.3.0] - 2026-09-29

竞赛口径预处理与分问题分析收口：质量标记、营运资金 / 应计 / 行业杜邦，公司四段报告卡改为一页纸。后续三条轴写在 `ROADMAP.md`，等抉择。未升 1.0.0：仍是单期 195 家，解析也不是全量可用。  
Contest-style preprocess and question-led analysis: quality flags, working-capital / accruals / industry DuPont, and one-pager firm cards. Next three axes live in `ROADMAP.md`. Not 1.0.0: still a single-year 195-firm sample, and the parser is not fully re-exported.

### Changed / 变更

- 报表预处理改为质量标记，而不是再筛一批公司：资产负债表勾稽、毛利只认营业成本、负权益冻结 ROE/乘数、存货 0 与缺行分开、净利润截断 vs 无表、DSO/DIO/DPO 超过 730 天打帽 / Statement preprocessing is now quality flags (BS articulation, COGS-only gross margin, freeze ROE on non-positive equity, inventory 0 vs missing, truncation vs absent statement, DSO/DIO/DPO caps at 730 days)
- 行业分析改为营运资金周期（DSO/DIO/DPO/CCC）和应计利润；12 例「利润为正且 OCF 为负」分类降为附录 / Industry write-up is the working-capital cycle and accruals; the 12-positive cash-gap classifier is an appendix
- 杜邦改为分行业 ROE 分解（净利率 / 周转 / 杠杆）；恒等式和 PCA 作为核对与结构附录 / DuPont is an industry ROE decomposition; the identity check and PCA are supporting
- `financial_analysis.py` 默认 CSV 目录与公司指标库对齐为 `output/analysis/_csv_255` / Descriptive stats default to the same `_csv_255` folder as company metrics
- 行业画像与杜邦按竞赛口径重做：分问题完整个案、每个中位数带 n、IQR / 730 天 / 缩尾稳健对照；分析章节不套用八步顺序。软件 DSO 主口径长于制造，去掉 IQR 后方向会翻 / Industry portraits and DuPont now use contest-style caliber (complete-case by question, n per median, IQR / 730-day / winsor robustness) without forcing the eight-step order. Headline software DSO is longer than manufacturing; the ranking flips after dropping IQR outliers

### Added / 新增

- 后续方向 `ROADMAP.md`：数据 / 问题 / 呈现三条轴，选定后再施工 / `ROADMAP.md` lists three next axes (data, questions, presentation) to choose before more work
- 公司报告卡改为一页纸 tearsheet（`*_card.png`），行业总图 `industry_board.png`；`chart_catalog.py` 按四问归类并把 CSRC 门类从「其他」里拆开。默认不再写单家六张散图。 / Firm cards are one tearsheet; industry has a one-page board; `chart_catalog.py` files charts by the four questions and unpacks CSRC sectors inside 其他. The six-file firm set is no longer written by default.
- 报告卡截面图：单家利润瀑布、现金流三分类、杜邦三因子、同行条形、红旗色块、当期 KPI（`report_charts.py`）；行业画像拆成一问一图，图题写成结论；营运资金柱不再把缺失中位数画成 0。投资/筹资净额并进公司宽表。 / Cross-section charts for firm cards (P&L waterfall, OCF/ICF/FCF, DuPont three-factor, named peers, flag color table) and one-question industry figures with conclusion titles; WC bars no longer 0-fill missing medians. ICF/FCF join the company wide table.
- 首块合并表补抽货币资金、短债、其他应收、商誉、合同负债/预收、营业利润、三费、利息、销售商品收现；公司四段报告卡 `report_card.py`（偿债 / 盈利 / 营运 / 现金流），红旗：存贷双高、其他应收、商誉、本业比、收现率、利息保障 / Extra first-block line items and firm-level four-section report cards (`report_card.py`) with cash-and-debt, other-receivables, goodwill, core-profit, cash-conversion, and interest-cover flags
- `company_metrics_quality.csv` 以及 DSO、DIO、DPO、现金周期、应计/收入列 / Quality-flag summary plus DSO, DIO, DPO, CCC, and accruals-to-revenue
- `preprocess.py`：竞赛顺序的字段体检、缺失机制表、IQR 离群计数、1%/99% 缩尾对照、Z-score/Min-Max 副本和处理前后图 / Contest-style preprocess log: field exam, missing-mechanism table, IQR outlier counts, winsorize comparison, scaling copy, before/after chart
- 行业覆盖表、稳健表与对照图：`industry_coverage.csv` / `industry_sensitivity.csv` / `industry_sensitivity.png`，杜邦 `dupont_coverage.csv` / `dupont_sensitivity.csv` / Coverage and robustness tables for industry portraits and DuPont

## [v0.2.0] - 2026-09-24

解析器定位与附注列修复之后，分析从描述统计扩到公司级指标、行业画像、杜邦/PCA 和现金缺口分类。默认数据源改为 NEEQ，并加上 GitHub Actions。
Parser locator and footnote-column fixes; analysis expands from descriptive stats to company metrics, industry portraits, DuPont/PCA, and a cash-gap classifier. Default source is NEEQ; CI added.

### Added / 新增

- 公司级指标库：`company_metrics.py` 从三大表第一张（合并）表生成一家一行宽表，含毛利率、净利率、杜邦、偿债、营运、OCF 与同比；比率另有 1%/99% 截尾列 / Company-level metrics wide table (`company_metrics.py`) from the first consolidated block of each statement, with DuPont, liquidity, working-capital, OCF, YoY, and winsorized ratio columns
- 指标数据字典 `company_metrics_dictionary.md`（公式与科目来源）/ Data dictionary for those columns
- 行业画像：`industry_portrait.py` 把 PDF 子目录收成制造 / 软件信息 / 其他，输出中位数、箱线图和「利润为正且 OCF 为负」占比 / Industry portraits (manufacturing / software / other) with medians, boxplots, and profit-positive-but-OCF-negative shares
- 杜邦核对 + Spearman 相关阵 + numpy SVD 主成分（规模 / 杠杆 / 现金），见 `dupont_pca.py` / DuPont identity, Spearman correlations, and SVD PCA (scale / leverage / cash)
- 现金缺口分类：`cash_gap_model.py` 用资产负债/利润表比率预测「利润为正且 OCF 为负」，随机森林对照逻辑回归，分层 5 折 + SHAP / Cash-gap classifier (profit>0 and OCF<0) with RF vs logit, stratified 5-fold CV, and SHAP
- 分析报告 `ANALYSIS_REPORT.md`：数据清洗、指标、行业画像、杜邦/PCA、现金缺口分类与局限；README 改为以该报告为封面结论 / Analysis report covering cleaning, metrics, industry portraits, DuPont/PCA, cash-gap classification, and limits

### Fixed / 修复

- 「半年度报告」因包含「年度报告」子串被当成年报下载；现过滤半年报 / 已取消 / 摘要 / 季报 / Half-year titles matched `年度报告` as a substring; they are now excluded with cancelled, summary, and quarterly reports
- 文本层起始页会命中管理层分析 / 审计封面，利润表标题与资产负债表尾巴同页时还会定晚一页；现要求「合并资产负债表+货币资金」，利润表允许标题页，附注封面误判不再中断扫描 / Start-page detector skips MD&A and audit covers; income statement may start on a title-only page
- 解析器将「附注」列（注释31 / 五、32）截成金额列，利润表页还会吞进资产负债表尾巴；现改为压缩空列、丢弃附注、按报表类型认主表 / Drop footnote columns and leftover balance-sheet tables instead of treating them as amounts
- 现金流量表页范围会扫到财务报表附注；现每张表最多 6–8 页，并在「年度财务报表附注」处停止定位 / Cap statement page spans and stop at the notes heading
- 资产负债表表头常用「2025年12月31日」而非「期末余额」，导致主表定位失败、误命中附注页 / Recognise year-end date headers when locating the balance sheet
- 利润表第二轮定位在未赋值 `sorted_pages` 时会 `NameError`，导致整份 PDF 解析失败 / Income-statement fallback used `sorted_pages` before it was assigned, aborting the whole PDF
- 三级解析全部失败时仍可能导出低质量表；现改为显式丢弃（宁可缺数据，不可存假数据）/ Failed three-tier parses are discarded instead of exporting low-quality tables
- 利润表增加「营业收入/营业总收入须带有效数值」校验，减少附注表被当成主表 / Income statements now require a numeric revenue row
- 单份 PDF 解析异常不再中断整批任务；进程失败以非零退出码结束 / One bad PDF no longer stops the batch; crashes exit non-zero
- 分析模块按主表行去重，避免「其中：营业收入」等附注明细重复计数 / Analysis picks primary rows so footnote lines are not double-counted
- 随机森林标准化改为仅在训练集 `fit`；全量预测改用交叉验证，避免乐观偏差 / Scaler fits on train only; full-set predictions use cross-validation

### Changed / 变更

- `financial_analysis.py` 清洗过小营收、优先营业成本、毛利率截尾；图输出为 `financial_analysis_clean.png` / Descriptive stats drop tiny revenue, prefer COGS, clip gross-margin mean; chart is `financial_analysis_clean.png`
- 分析 / ML / DL / SHAP 脚本加上 `if __name__ == '__main__'`，现金流特征抽到 `cashflow_features.py` / Analysis scripts no longer run on import; shared cash-flow features live in `cashflow_features.py`
- DL：去掉写死的 `C:\\torch`；StandardScaler 只在训练集 fit；early stopping 用训练子集验证，不再盯测试集 / Drop hardcoded `C:\\torch`; scaler fits on train; early stopping uses a val split, not the test set
- `reexport_csvs.py` 支持 `--limit` / Support `--limit` for sampled re-exports
- 默认 `--source` 改为 `neeq`；巨潮下载改为 `%PDF-` 头校验、`.part` 原子写入、跳过已有文件，导出年份用标题推断的报告年度 / Default source is NEEQ; CNINFO downloads validate PDF headers, write atomically, skip existing files, and use inferred report year
- 增加 GitHub Actions：`unittest discover`（不安装 torch）/ Add GitHub Actions running unit tests without torch
- README 拆成英文 `README.md` 与简体中文 `README.zh-CN.md`，内容与当前默认 NEEQ / 解析器 / CI 对齐 / Split docs into English `README.md` and Simplified Chinese `README.zh-CN.md`
- `.gitignore` 增加 `.trae/`，不提交 IDE 规则目录 / Ignore `.trae/` IDE metadata

## [v0.1.0] - 2026-08-27 正式版 / Stable Release

### Added / 新增

- 数据分析模块（pandas + matplotlib）：营收、毛利率、现金流统计分析与可视化 / Data analysis module (pandas + matplotlib): revenue, gross margin, and cash flow statistics with visualisation
- 三级 PDF 解析引擎：pdfplumber → PyMuPDF → RapidOCR OCR 回退，解决复杂排版与图片型表格解析失败 / Three-tier PDF parsing engine with RapidOCR fallback for complex layouts and image-based tables
- 机器学习财务健康度分类：RandomForest，542 家企业、7 维现金流特征 / ML financial health classification (RandomForest, 542 companies, 7 cash-flow features)
- 深度学习财务健康度分类：PyTorch MLP（7→64→32→1，早停 + Dropout）/ DL financial health classification (PyTorch MLP with early stopping + Dropout)
- 模型可解释性分析：SHAP 特征重要性 + 方向性财务解读（外部融资依赖为最强负向信号）/ Model interpretability with SHAP: feature importance and directional financial insights
- 严谨化评估：5 折 Stratified 交叉验证 + ROC-AUC / Precision-Recall 指标（AUC ≈ 0.62）/ Rigorous evaluation with 5-fold Stratified Cross-Validation and ROC-AUC / PR metrics (AUC ≈ 0.62)

### Changed / 变更

- README 全面中英双语化，新增数据分析 / 机器学习 / 深度学习 / 可解释性章节 / README fully bilingual with analysis, ML, DL, and interpretability sections
- 依赖更新：新增 rapidocr_onnxruntime、torch、shap / Dependencies updated: rapidocr_onnxruntime, torch, shap

## [v0.1.0-alpha.1] - 2026-08-07

### Added / 新增

- SQLite 持久化与日期范围查询（`crawl_state.db`），解决公告页码漂移问题 / SQLite persistence with date-range querying, eliminating announcement page drift
- 断点续爬：启动时自动恢复中断下载、WAL 模式 + busy_timeout / Resume support with automatic recovery of interrupted downloads
- 端到端冒烟测试 / End-to-end smoke test

### Fixed / 修复

- `_has_complete_csvs` 增加年份参数，修复多年度公告误跳过 / Added year parameter to prevent false skipping of multi-year announcements

## 2026-08-05 项目初始化 / Project Initiation

- 新三板与巨潮资讯网年报爬虫骨架：公告搜索、PDF 下载、CSV 导出 / NEEQ & CNINFO annual report crawler skeleton: announcement search, PDF download, CSV export
