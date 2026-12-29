"""
Scikit-learn Machine Learning Engine for AI4I 2020 Predictive Maintenance.
Implements:
  1. Tool-Wear Baseline (LogisticRegression on tool_wear_min only)
  2. Random Forest Classifier (balanced class weight)
  3. Gradient Boosting Classifier

Enforces strict data-leakage prevention (SRS NFR-01):
  - Excludes UDI, Product ID, TWF, HDF, PWF, OSF, RNF from model inputs.
"""

from pathlib import Path
from typing import Dict, List, Literal, Tuple
import time
import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

NUMERIC_FEATURES = [
    "air_temp_k",
    "process_temp_k",
    "rotational_speed_rpm",
    "torque_nm",
    "tool_wear_min",
]
CATEGORICAL_FEATURES = ["product_type"]
EXCLUDED_FEATURES = ["UDI", "Product ID", "TWF", "HDF", "PWF", "OSF", "RNF"]

MODELS_DIR = Path(__file__).resolve().parent.parent / "data" / "models_sklearn"
MODELS_DIR.mkdir(parents=True, exist_ok=True)


def build_preprocessor() -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            ("num", StandardScaler(), NUMERIC_FEATURES),
            ("cat", OneHotEncoder(categories=[["L", "M", "H"]], handle_unknown="ignore"), CATEGORICAL_FEATURES),
        ]
    )


def evaluate_model(pipe: Pipeline, X_test: pd.DataFrame, y_test: np.ndarray) -> Dict:
    probs = pipe.predict_proba(X_test)[:, 1]
    preds = (probs >= 0.5).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_test, preds, labels=[0, 1]).ravel()

    auc = None
    curve: List[Dict[str, float]] = []
    if len(np.unique(y_test)) == 2:
        auc = round(float(roc_auc_score(y_test, probs)), 4)
        fpr, tpr, thr = roc_curve(y_test, probs)
        step = max(1, len(fpr) // 60)
        for i in range(0, len(fpr), step):
            curve.append({"fpr": round(float(fpr[i]), 4), "tpr": round(float(tpr[i]), 4), "threshold": round(float(thr[i]), 4)})
        if curve[-1]["fpr"] != 1.0 or curve[-1]["tpr"] != 1.0:
            curve.append({"fpr": 1.0, "tpr": 1.0, "threshold": 0.0})

    return {
        "accuracy": round(float(accuracy_score(y_test, preds)), 4),
        "precision": round(float(precision_score(y_test, preds, zero_division=0)), 4),
        "recall": round(float(recall_score(y_test, preds, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_test, preds, zero_division=0)), 4),
        "roc_auc": auc,
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
        "roc_curve": curve,
    }


def train_and_evaluate(
    df: pd.DataFrame,
    test_size: float = 0.2,
    random_seed: int = 42,
    split_strategy: Literal["stratified", "time_ordered"] = "stratified",
    rf_trees: int = 120,
    rf_max_depth: int = 10,
    gb_estimators: int = 120,
    gb_learning_rate: float = 0.08,
    version_tag: str = "v1.0",
) -> Tuple[int, int, int, List[Dict]]:
    X = df[NUMERIC_FEATURES + CATEGORICAL_FEATURES].copy()
    y = df["machine_failure"].astype(int).to_numpy()

    if split_strategy == "time_ordered":
        split_idx = int(len(df) * (1 - test_size))
        X_train, X_test = X.iloc[:split_idx], X.iloc[split_idx:]
        y_train, y_test = y[:split_idx], y[split_idx:]
    else:
        X_train, X_test, y_train, y_test = train_test_split(
            X, y, test_size=test_size, random_state=random_seed, stratify=y
        )

    results: List[Dict] = []

    # 1. Tool-Wear Baseline
    t0 = time.time()
    baseline = Pipeline(
        steps=[
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(class_weight="balanced", random_state=random_seed)),
        ]
    )
    baseline.fit(X_train[["tool_wear_min"]], y_train)
    b_metrics = evaluate_model(baseline, X_test[["tool_wear_min"]], y_test)
    b_path = MODELS_DIR / f"{version_tag}_tool_wear_baseline.joblib"
    joblib.dump(baseline, b_path)
    results.append({
        "model_key": "tool_wear_baseline",
        "model_name": "Tool-Wear Baseline",
        "version": f"{version_tag}-twb",
        "artifact_path": str(b_path),
        "training_duration_ms": int((time.time() - t0) * 1000),
        "feature_importance": [{"feature": "tool_wear_min", "label": "Tool Wear (min)", "importance": 1.0}],
        **b_metrics,
    })

    # 2. Random Forest Classifier
    t0 = time.time()
    rf = Pipeline(
        steps=[
            ("prep", build_preprocessor()),
            ("clf", RandomForestClassifier(
                n_estimators=rf_trees,
                max_depth=rf_max_depth,
                class_weight="balanced_subsample",
                random_state=random_seed,
                n_jobs=-1,
            )),
        ]
    )
    rf.fit(X_train, y_train)
    rf_metrics = evaluate_model(rf, X_test, y_test)
    rf_names = NUMERIC_FEATURES + ["type_L", "type_M", "type_H"]
    rf_imp = sorted(
        [{"feature": f, "label": f, "importance": round(float(v), 4)} for f, v in zip(rf_names, rf.named_steps["clf"].feature_importances_)],
        key=lambda x: x["importance"],
        reverse=True,
    )
    rf_path = MODELS_DIR / f"{version_tag}_random_forest.joblib"
    joblib.dump(rf, rf_path)
    results.append({
        "model_key": "random_forest",
        "model_name": "Random Forest Classifier",
        "version": f"{version_tag}-rf",
        "artifact_path": str(rf_path),
        "training_duration_ms": int((time.time() - t0) * 1000),
        "feature_importance": rf_imp,
        **rf_metrics,
    })

    # 3. Gradient Boosting Classifier
    t0 = time.time()
    gb = Pipeline(
        steps=[
            ("prep", build_preprocessor()),
            ("clf", GradientBoostingClassifier(
                n_estimators=gb_estimators,
                learning_rate=gb_learning_rate,
                max_depth=3,
                random_state=random_seed,
            )),
        ]
    )
    gb.fit(X_train, y_train)
    gb_metrics = evaluate_model(gb, X_test, y_test)
    gb_imp = sorted(
        [{"feature": f, "label": f, "importance": round(float(v), 4)} for f, v in zip(rf_names, gb.named_steps["clf"].feature_importances_)],
        key=lambda x: x["importance"],
        reverse=True,
    )
    gb_path = MODELS_DIR / f"{version_tag}_gradient_boosting.joblib"
    joblib.dump(gb, gb_path)
    results.append({
        "model_key": "gradient_boosting",
        "model_name": "Gradient Boosting Classifier",
        "version": f"{version_tag}-gb",
        "artifact_path": str(gb_path),
        "training_duration_ms": int((time.time() - t0) * 1000),
        "feature_importance": gb_imp,
        **gb_metrics,
    })

    return len(X_train), len(X_test), int(y_test.sum()), results
