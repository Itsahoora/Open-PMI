# Local training datasets

These CSV files are development-time training inputs. They are not fetched or used at prediction time.

- `titanic.csv` — 891 rows from the Seaborn sample dataset (`mwaskom/seaborn-data/titanic.csv`), derived from the Kaggle *Titanic: Machine Learning from Disaster* training set. Columns used by training: `survived`, `pclass`, `sex`, `age`, `sibsp`, `parch`, `fare`, `embarked`.
- `diabetes.csv` — 768 rows from the Pima Indians Diabetes Database, mirrored by Plotly (`plotly/datasets/diabetes.csv`). Original source: UCI Machine Learning Repository. Zero values in `Glucose`, `BloodPressure`, `SkinThickness`, `Insulin` and `BMI` are treated as missing during training.

Refresh with:

```powershell
curl.exe -L https://raw.githubusercontent.com/mwaskom/seaborn-data/master/titanic.csv -o data\titanic.csv
curl.exe -L https://raw.githubusercontent.com/plotly/datasets/master/diabetes.csv -o data\diabetes.csv
```

The training scripts intentionally fail if a CSV is absent; they do not synthesize data or metrics.
