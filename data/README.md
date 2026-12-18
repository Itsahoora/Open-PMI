# Bundled datasets

| File | Source | Rows |
| --- | --- | --- |
| `titanic.csv` | Seaborn sample dataset (seaborn-data/titanic.csv), derived from the Kaggle Titanic training set | 891 |
| `diabetes.csv` | Pima Indians Diabetes Database, UCI ML Repository (Plotly datasets mirror) | 768 |

These files are training/evaluation fixtures for the built-in models.
They are copied into the browser bundle (`public/data`) by
`scripts/prepare-web.mjs` so the web app's dataset analysis and
evaluation work offline. Do not add private data here — the directory is
part of the repository.
