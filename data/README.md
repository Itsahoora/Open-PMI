# Bundled datasets

| File | Source | Rows |
| --- | --- | --- |
| `titanic.csv` | Seaborn sample dataset (seaborn-data/titanic.csv), derived from the Kaggle Titanic training set | 891 |
| `diabetes.csv` | Pima Indians Diabetes Database, UCI ML Repository (Plotly datasets mirror) | 768 |

These files are training/evaluation fixtures for the built-in models.
The browser bundle (`public/data`) is kept in sync manually and by the
training scripts (`train_extra_models.py` writes both roots), so the web
app's dataset analysis and
evaluation work offline. Do not add private data here — the directory is
part of the repository.
