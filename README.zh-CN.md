<p align="center">
  <a href="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/test.yml"><img src="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/test.yml/badge.svg" alt="tests"></a>
  <a href="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/pages.yml"><img src="https://github.com/GeorgeAntares/neeq-financial-data-pipeline/actions/workflows/pages.yml/badge.svg" alt="pages"></a>
  <img src="https://img.shields.io/badge/Version-0.6.0-blue?logo=git&logoColor=white" alt="Version">
  <img src="https://img.shields.io/badge/Python-3.11-blue?logo=python&logoColor=white" alt="Python">
  <img src="https://img.shields.io/badge/DuckDB-SQL%20%2B%20Parquet-FFF000?logo=duckdb&logoColor=black" alt="DuckDB">
  <img src="https://img.shields.io/badge/FastAPI-Docker-009688?logo=fastapi&logoColor=white" alt="FastAPI">
  <img src="https://img.shields.io/badge/TypeScript-React%20%2B%20WASM-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License">
</p>

<h1 align="center">NEEQ 财报数据工程、SQL 数仓与交互式研究工作台</h1>

<p align="center">
  <a href="https://georgeantares.github.io/neeq-financial-data-pipeline/"><strong>🚀 在线交互式研究工作台（865 家纯新三板 · 浏览器内 SQL WASM）</strong></a> ·
  <a href="README.md">English</a> | <strong>简体中文</strong> ·
  <a href="ANALYSIS_REPORT.en.md">English Report</a> |
  <a href="ANALYSIS_REPORT.md"><strong>中文分析报告</strong></a>
</p>

<p align="center">
全栈新三板（NEEQ）财报数据采集、三级 PDF 解析、<strong>DuckDB + Parquet 星型 SQL 数仓</strong>、非参数统计检验、去泄漏风险预警模型，以及托管在 GitHub Pages 的 <strong>TypeScript + React + ECharts + SQLite WASM</strong> 零后端在线研究工作台。
</p>

## 功能

- 按**日期范围**搜索新三板年报，避免新公告把页码挤乱
- SQLite 下载状态机：断点续爬、`%PDF-` 校验、`.part` 原子写入
- 过滤摘要、已取消、半年报、季报
- 三级 PDF 解析：pdfplumber → PyMuPDF → RapidOCR
- 文本层起始页定位（跳过管理层分析 / 审计封面，丢掉附注列）
- 导出合并资产负债表、利润表、现金流量表 CSV
- 公司级指标、证监会 19 门类自动识别（98.4%）、非参数 Mann-Whitney U + Bootstrap 95% CI 检验、7 项红旗审计（含政府补助依赖）、杜邦 / PCA、公司一页纸报告卡及去泄漏现金缺口模型
- **DuckDB + Parquet 星型 SQL 数仓**（`sql/01_star_schema.sql` ~ `05_audit_data_quality.sql` + `warehouse_builder.py`）：CTE、窗口函数（`PERCENT_RANK` / `NTILE`）与 SQL 自动化数据质量断言
- **在线交互式工作台（`web/` → GitHub Pages）**：865 家公司筛选与动态一页纸 Tearsheet、四口径稳健性实验室、可拖动滑块的现金缺口 What-If 模拟器、支持直接写 SQL 的浏览器端 WASM 查询引擎，以及中英文一键切换与 Parquet 直接下载
- **可选 FastAPI + Docker 实时 PDF 解析服务（`api_server.py` + `Dockerfile` + `docker-compose.yml`）**：一条 `docker compose up --build` 命令在 `http://localhost:8000` 同时启动交互式前端与实时上传解析接口（`POST /api/analyze-pdf` + Swagger `/docs`），支持拖入任意新三板年报 PDF 实时返回三表提取、CSRC 行业分类、7 项红旗体检与现金缺口打分

默认数据源是 **NEEQ**。巨潮请加 `--source cninfo`。

## 环境

- Python 3.9+
- Windows / macOS / Linux

```bash
git clone https://github.com/GeorgeAntares/neeq-financial-data-pipeline.git
cd neeq-financial-data-pipeline
pip install -r requirements.txt
```

`requirements.txt` 含可选的 ML/OCR（`torch`、`shap`、`rapidocr_onnxruntime`）。只爬取和解析的话，`requests`、`pdfplumber`、`pymupdf`、`pandas` 即可。

## 快速开始

### 方式一：零爬虫一键复现 Demo（内置 12 家纯新三板样本）

仓库已内置脱敏/公开的 12 家纯新三板公司三大表（`sample_data/csv/` + `sample_data/sector_map.csv`，共 183 KB），克隆后无需联网爬取即可在约 25 秒内跑通全部指标计算、清洗日志、行业画像、杜邦分解、公司一页纸报告卡及英文展示图：

```bash
python run_demo.py
```

产物输出在 `output/demo/`。

### 方式二：实时抓取与解析年报 PDF

```bash
# 下载 2025 年新三板年报 PDF（不解析 CSV）
python main.py --start-date 2025-01-01 --end-date 2025-12-31 --skip-parse

# 只把公告写入 SQLite，不下载
python main.py --year 2025 --skip-download

# 下载并解析
python main.py --year 2025
```

再次执行相同命令时，会跳过 `output/crawl_state.db` 里已是 `downloaded` 的 PDF。

`--resume` 只用于把旧的 `announcements_list.csv` 导入 SQLite：

```bash
python main.py --resume
```

在项目根目录创建 `STOP.txt`，当前这家公司处理完后退出（PowerShell：`New-Item STOP.txt`）。

从磁盘上年报 PDF 重导出 CSV（自动跳过半年报 / 已取消）：

```bash
python reexport_csvs.py
```

## 命令行

| 参数 | 说明 | 默认 |
|------|------|------|
| `--source` | `neeq` 或 `cninfo` | `neeq` |
| `--year` | 公告**发布**年份，不一定等于报告年度 | 去年 |
| `--start-date` / `--end-date` | 查询区间 `YYYY-MM-DD` | 无 |
| `--max-pages` | 搜索页数上限，`0` 不限 | `0` |
| `--start-page` | 搜索结果偏移（故障恢复） | `1` |
| `--skip-parse` | 只下载不解析 | 关 |
| `--skip-download` | 只搜索 / 写元数据 | 关 |
| `--resume` | 导入旧公告 CSV | 关 |

巨潮路径同样校验 PDF 头、原子写入。导出年份从标题推断（2025 年发布的「2024年年度报告」会标成 2024）。

## SQLite 状态库

NEEQ 爬取状态在 `output/crawl_state.db`（WAL）。唯一键：`(source, pdf_url)`。

```
pending → downloading → downloaded
              ↓
            failed
```

启动时会把残留的 `downloading` 重置为 `pending`。

**`announcements`**：`source`、`pdf_url`、`company_code`、`company_name`、`title`、`report_year`、`publish_date`、`status`、`file_path`、`file_size`、`attempts`、`last_error`、`sha256`。

**`crawl_runs`**：查询区间、`discovered_count` / `downloaded_count` / `failed_count`、`started_at` / `finished_at`。

## 解析

```
pdfplumber（文本层）→ PyMuPDF（备用文本）→ RapidOCR（页面截图）
```

定位要求「合并资产负债表 + 货币资金」，利润表 / 现金流量表允许本页只有标题，遇到「YYYY年度财务报表附注」封面即停。会丢掉 `注释31` / `五、32` 这类附注列。解析失败的表直接丢弃，不写假数据。

定位修好后，36 份分层抽样：**至少一张表 100%**，**三张都可用 92%**，利润表 **97%**。剩下多半是图片型页面（本机未装 OCR）或特殊排版。

## 成果预览（FY2025 全量纯新三板截面，865 家）

![行业金融画像（英文展示版）](docs/assets/industry_board_en.png)

![稳健性检验：软件 DSO 扩样本后与制造趋同](docs/assets/industry_sensitivity_en.png)

![公司一页纸报告卡（839944 神州精工）](docs/assets/firm_tearsheet_en.png)

## 分析与模型

完整报告：[`ANALYSIS_REPORT.md`](ANALYSIS_REPORT.md)（英文版：[`ANALYSIS_REPORT.en.md`](ANALYSIS_REPORT.en.md)）。指标公式：[`company_metrics_dictionary.md`](company_metrics_dictionary.md)。后续方向：[`ROADMAP.md`](ROADMAP.md)。

v0.4.0 已完成全量 **927 份纯新三板 2025 年报**并行重导出（0 异常，849 家三表齐全 = 91.6%，严格排除创业板/北交所），有效营收（≥ 10 万元）样本达 **865 家**（较 v0.3 扩容 4.4×），官方证监会行业自动识别率达 **98.4%**（`sector_extractor.py`）。

- **覆盖率跃升**：净利润 **99.3%（859/865，仅 6 家截断）**，OCF **98.7%（854/865）**，毛利率营业成本口径 **97.6%（844/865，中位数 25.9%）**，资产负债表勾稽通过 **644/645（99.8%）**；负权益 27 家冻结 ROE。
- **非参数统计检验（软件 145 家 vs 制造 494 家，`stat_tests.py`）**：扩样本后软件与制造 DSO 差收窄为不显著（104 vs 97 天，`p=0.087`；去 IQR 后 95 vs 94 天，`p=0.471`）；**存货周转 DIO** 显著更快（71 vs 117 天，`p<0.001`）；**毛利率**显著更高（31.8% vs 25.0%，`p<0.001`），但**净利率**（−0.4% vs 4.2%，`p<0.001`）与 **ROE**（0.9% vs 5.4%，`p=0.007`）均显著低于制造。
- **杜邦与 PCA**：有效正权益完整个案 **616 家**（制造 360 / 软件 93 / 其他 163，恒等式最大误差 `2.22e-16`），ROE 差异主要由净利率驱动（Spearman `0.906`）；SVD PCA（`n=515`）前三主成分解释 67.4% 方差（杠杆 / 规模 / 现金）。
- **公司报告卡与七项红旗**：新增 **其他收益（95.7%）** 与 **所得税费用（91.6%）**；525 家盈利公司中有 **131 家（25.0%）** 触发「补助依赖偏高（其他收益/营业利润 ≥ 30%）」，其余高频红旗为利息保障偏弱（367/781 = 47.0%）与收现率偏低（148/854 = 17.3%）。
- **无泄漏现金缺口分类（`n=848`，115 正例 = 13.6%）**：训练折内 `QuantileWinsorizer` + 中位数填补，修截断扩样本后随机森林 5 折 ROC-AUC 从 `0.34` 跃升至 **`0.638 ± 0.046`**（PR-AUC `0.226 ± 0.026`，较基线提升 66%；逻辑回归 `0.592 ± 0.050`）。

```bash
python run_demo.py                # 零爬虫一键跑通 sample_data/ 12 家纯新三板样本
python sector_extractor.py        # 从年报 PDF 正文提取官方证监会行业（98.4%）
python reexport_csvs.py --neeq-only --workers 6 --csv-dir output/analysis/_csv_neeq_v4
python company_metrics.py --csv-dir output/analysis/_csv_neeq_v4 --neeq-only
python preprocess.py              # 字段体检、缺失机制、IQR、处理前后图
python industry_portrait.py       # 行业画像 + Mann-Whitney U / Bootstrap 95% CI
python dupont_pca.py              # 分行业杜邦（n=616）+ SVD PCA（n=515）
python cash_gap_model.py          # 无泄漏折内 CV 现金缺口分类（n=848）
python report_card.py             # 公司四段报告卡 + 七项红旗 + 一页纸截面图
python showcase_charts.py         # 生成 docs/assets/ 英文展示图
python chart_catalog.py           # 按四问归类现有图（默认：行业图 + 4 家例卡）
python financial_analysis.py --csv-dir output/analysis/_csv_255
python ml_financial_health.py     # 对照：OCF>0 且现金净增加>0
python ml_evaluation.py
python shap_analysis.py
python dl_financial_health.py     # 附录 MLP
python csv_to_pdf.py
```

`company_metrics.py` 做报表质量标记（勾稽、毛利口径、负权益、存货 0 vs 缺失、DSO/DIO 帽）。`preprocess.py` 按竞赛顺序做字段体检、缺失机制、IQR 计数和 1%/99% 缩尾对照，PDF/CSV 原件不动。行业画像和杜邦跟同一套口径，但不套八步顺序：分问题完整个案、中位数带 n、IQR / 730 天 / 缩尾稳健对照。`financial_analysis.py` 默认读 `_csv_255`，营收低于 10 万元是样本筛选，毛利率图截到 [-50%, 80%]。图用新文件名（`financial_analysis_clean.png`），避免 Windows 资源管理器仍显示旧的创建时间。

旧脚本仍用 **OCF>0 且现金净增加>0** 加现金流科目（542 家，5 折 ROC-AUC ≈ 0.62）。那是对照实验，不是信用评级。

`output/analysis/` 已 gitignore。仓库里的文字底稿：`preprocess.md`、`industry_portrait.md`、`dupont_pca.md`、`cash_gap_model.md`、`company_report_cards.md`、`ROADMAP.md`。

## 目录

```
neeq-financial-data-pipeline/
├── main.py
├── neeq_crawler.py
├── cninfo_api.py
├── database.py
├── pdf_parser.py
├── data_exporter.py
├── reexport_csvs.py
├── financial_analysis.py
├── company_metrics.py
├── company_metrics_dictionary.md
├── preprocess.py
├── preprocess.md
├── industry_groups.py
├── industry_portrait.py
├── industry_portrait.md
├── dupont_pca.py
├── dupont_pca.md
├── cash_gap_model.py
├── cash_gap_model.md
├── report_card.py
├── report_charts.py
├── chart_catalog.py
├── chart_theme.py
├── company_report_cards.md
├── ANALYSIS_REPORT.md
├── ANALYSIS_README.md
├── ROADMAP.md
├── ml_financial_health.py
├── ml_evaluation.py
├── shap_analysis.py
├── dl_financial_health.py
├── csv_to_pdf.py
├── retry_backup_pdfs.py
├── smoke_test.py
├── config.py
├── tests/
├── .github/workflows/test.yml
├── requirements.txt
├── README.md
└── README.zh-CN.md
```

CSV 列为「项目 + 两列金额」（期末/期初或本期/上期）。产物在 `output/`（已 gitignore）：`crawl_state.db`、`pdf/`、`csv/`、`analysis/`、`log/`。

```bash
python -m unittest discover -s tests
```

CI 在 Python 3.11 上跑同一命令（含 `matplotlib` 与 `scikit-learn`，不安 `torch`）。

## 数据源

- [全国股转系统信息披露](https://www.neeq.com.cn/m/disclosure/announcement.html)
- [巨潮资讯网](https://www.cninfo.com.cn/)

## 已知局限

- 少数扫描件 / 图片表仍需 RapidOCR；没装 OCR 时这些表会被跳过
- 附注仍可能混进报表；分析会优先主表行并跳过「其中：」明细
- 磁盘上的 CSV 可能是新旧解析器混着的，需要重导出才会统一
- 分析是单期截面，制造业偏多，没有违约标签；后续三条轴见 [`ROADMAP.md`](ROADMAP.md)
- OCR 大约 1–2 秒/页

## 许可

MIT，见 [LICENSE](LICENSE)。
