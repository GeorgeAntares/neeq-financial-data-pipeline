# Utility & Maintenance Scripts / 辅助与运维脚本

One-off operational helpers kept separate from the core production pipeline:

| Script | Purpose | Usage |
|---|---|---|
| `smoke_test.py` | 30-second live/offline end-to-end smoke check of crawler + SQLite WAL + exporter | `python scripts/smoke_test.py` |
| `retry_backup_pdfs.py` | Re-parse backup PDFs archived under `output/pdf/00_待分类/` | `python scripts/retry_backup_pdfs.py` |
| `csv_to_pdf.py` | Render statement CSVs back into printable Chinese annual-report HTML/PDF tables | `python scripts/csv_to_pdf.py` |
