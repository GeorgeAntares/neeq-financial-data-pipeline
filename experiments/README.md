# Control Experiments / 早期对照实验

This folder archives the early cash-flow health classification experiments (`OCF > 0 AND net_cash_increase > 0`) built with scikit-learn Random Forest, SHAP, and PyTorch MLP:

| Script | Purpose |
|---|---|
| `cashflow_features.py` | Shared cash-flow statement feature extractor & leak-free `split_and_scale` helper |
| `ml_financial_health.py` | Random Forest baseline with 5-fold stratified CV |
| `ml_evaluation.py` | Stratified 5-fold ROC/PR curve evaluation |
| `shap_analysis.py` | TreeExplainer SHAP interpretability report |
| `dl_financial_health.py` | PyTorch MLP (`64→32→1`) with deep-copied early stopping |

**Why archived as control experiments?**  
Because the target label (`OCF > 0 & net_cash_increase > 0`) shares accounting components with cash-flow statement features, later versions (`v0.3.0+`) replaced this with the strictly leak-free **Cash-Gap** model (`cash_gap_model.py` at repo root), which predicts `Net Profit > 0 & OCF < 0` solely from balance-sheet and income-statement ratios with in-fold `QuantileWinsorizer`.

Run any script from the repository root:
```bash
python experiments/ml_financial_health.py
```
