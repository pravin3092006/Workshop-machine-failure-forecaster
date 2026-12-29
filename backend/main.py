"""
FastAPI REST API for Workshop Machine Failure Forecaster (ML-10).
Run with:
  uvicorn backend.main:app --reload --port 8000
"""

from datetime import datetime
import io
import json
from typing import Literal, Optional

import joblib
import pandas as pd
from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.database import Base, engine, get_db
from backend.ml_engine import EXCLUDED_FEATURES, NUMERIC_FEATURES, CATEGORICAL_FEATURES, train_and_evaluate
from backend.models import AuditLog, Dataset, DatasetRecord, Machine, ModelRun

Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="Workshop Machine Failure Forecaster (ML-10) API",
    version="1.0.0",
    description="Predictive maintenance API supporting UCI AI4I 2020 validation, Scikit-learn model comparison, and audit logging.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

REQUIRED_AI4I_COLS = [
    "Type",
    "Air temperature [K]",
    "Process temperature [K]",
    "Rotational speed [rpm]",
    "Torque [Nm]",
    "Tool wear [min]",
    "Machine failure",
]


class MachineCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    machine_type: str = Field(..., min_length=2, max_length=60)
    location: str = Field(..., min_length=2, max_length=120)
    installation_date: str
    status: Literal["Operational", "At Risk", "Needs Inspection", "Maintenance", "Offline"] = "Operational"
    description: str = ""


class TrainRequest(BaseModel):
    dataset_id: int
    split_strategy: Literal["stratified", "time_ordered"] = "stratified"
    test_size: float = Field(0.2, ge=0.1, le=0.4)
    random_seed: int = Field(42, ge=0)
    rf_trees: int = Field(120, ge=20, le=500)
    rf_max_depth: int = Field(10, ge=3, le=30)
    gb_estimators: int = Field(120, ge=20, le=500)
    gb_learning_rate: float = Field(0.08, ge=0.01, le=0.5)


class PredictRequest(BaseModel):
    machine_id: str
    product_type: Literal["L", "M", "H"]
    air_temp_k: float = Field(..., ge=250, le=360)
    process_temp_k: float = Field(..., ge=250, le=400)
    rotational_speed_rpm: float = Field(..., ge=100, le=6000)
    torque_nm: float = Field(..., ge=0, le=200)
    tool_wear_min: float = Field(..., ge=0, le=600)
    model_run_id: Optional[int] = None


@app.get("/api/health")
def health():
    return {"status": "ok", "backend": "fastapi", "timestamp": datetime.utcnow().isoformat()}


@app.get("/api/machines")
def list_machines(db: Session = Depends(get_db)):
    return db.query(Machine).order_by(Machine.machine_id.asc()).all()


@app.post("/api/machines", status_code=201)
def create_machine(payload: MachineCreate, db: Session = Depends(get_db)):
    existing_count = db.query(Machine).count()
    machine_id = f"MCH-{existing_count + 1:04d}"
    while db.query(Machine).filter(Machine.machine_id == machine_id).first():
        existing_count += 1
        machine_id = f"MCH-{existing_count + 1:04d}"

    now = datetime.utcnow().isoformat()
    m = Machine(
        machine_id=machine_id,
        name=payload.name,
        machine_type=payload.machine_type,
        location=payload.location,
        installation_date=payload.installation_date,
        status=payload.status,
        description=payload.description,
        has_failure_history=0,
        is_demo=0,
        created_at=now,
        updated_at=now,
    )
    db.add(m)
    db.add(AuditLog(
        action="Machine added",
        category="Inventory",
        entity_type="machine",
        entity_id=machine_id,
        machine_id=machine_id,
        user_name="Workshop Engineer",
        details=f"Registered {payload.name} ({payload.machine_type}) at {payload.location}.",
    ))
    db.commit()
    db.refresh(m)
    return m


@app.post("/api/datasets/upload", status_code=201)
async def upload_dataset(
    file: UploadFile = File(...),
    name: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only .csv files are supported.")
    raw_bytes = await file.read()
    df = pd.read_csv(io.BytesIO(raw_bytes))
    df.columns = [str(c).strip() for c in df.columns]

    missing_cols = [c for c in REQUIRED_AI4I_COLS if c not in df.columns]
    if missing_cols:
        raise HTTPException(status_code=400, detail=f"Missing required columns: {', '.join(missing_cols)}")

    missing_values = int(df[REQUIRED_AI4I_COLS].isna().sum().sum())
    duplicates = int(df.duplicated().sum())
    valid_df = df.dropna(subset=REQUIRED_AI4I_COLS).copy()
    valid_df["Type"] = valid_df["Type"].astype(str).str.strip().str.upper()
    valid_df = valid_df[valid_df["Type"].isin(["L", "M", "H"])]
    failed_rows = len(df) - len(valid_df)

    ds = Dataset(
        name=name or file.filename.replace(".csv", ""),
        filename=file.filename,
        source_type="uploaded",
        total_rows=len(df),
        valid_rows=len(valid_df),
        missing_values_count=missing_values,
        duplicate_rows_count=duplicates,
        failed_rows_count=failed_rows,
        failure_count=int(valid_df["Machine failure"].sum()),
        columns_json=json.dumps(list(df.columns)),
        is_selected=1,
        is_demo=0,
    )
    db.query(Dataset).update({Dataset.is_selected: 0})
    db.add(ds)
    db.flush()

    records = [
        DatasetRecord(
            dataset_id=ds.id,
            udi=int(row["UDI"]) if "UDI" in valid_df.columns and pd.notna(row["UDI"]) else None,
            product_id=str(row["Product ID"]) if "Product ID" in valid_df.columns and pd.notna(row["Product ID"]) else None,
            product_type=str(row["Type"]),
            air_temp_k=float(row["Air temperature [K]"]),
            process_temp_k=float(row["Process temperature [K]"]),
            rotational_speed_rpm=float(row["Rotational speed [rpm]"]),
            torque_nm=float(row["Torque [Nm]"]),
            tool_wear_min=float(row["Tool wear [min]"]),
            machine_failure=int(row["Machine failure"]),
            twf=int(row.get("TWF", 0) or 0),
            hdf=int(row.get("HDF", 0) or 0),
            pwf=int(row.get("PWF", 0) or 0),
            osf=int(row.get("OSF", 0) or 0),
            rnf=int(row.get("RNF", 0) or 0),
        )
        for _, row in valid_df.iterrows()
    ]
    db.bulk_save_objects(records)
    db.commit()
    return {"id": ds.id, "valid_rows": ds.valid_rows, "failed_rows_count": failed_rows}


@app.post("/api/models/train", status_code=201)
def train_models(payload: TrainRequest, db: Session = Depends(get_db)):
    ds = db.query(Dataset).filter(Dataset.id == payload.dataset_id).first()
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    rows = db.query(DatasetRecord).filter(DatasetRecord.dataset_id == payload.dataset_id).all()
    df = pd.DataFrame([
        {
            "product_type": r.product_type,
            "air_temp_k": r.air_temp_k,
            "process_temp_k": r.process_temp_k,
            "rotational_speed_rpm": r.rotational_speed_rpm,
            "torque_nm": r.torque_nm,
            "tool_wear_min": r.tool_wear_min,
            "machine_failure": r.machine_failure,
        }
        for r in rows
    ])
    version_tag = f"sk-v{db.query(ModelRun).count() // 3 + 1}"
    n_train, n_test, n_pos_test, results = train_and_evaluate(
        df=df,
        test_size=payload.test_size,
        random_seed=payload.random_seed,
        split_strategy=payload.split_strategy,
        rf_trees=payload.rf_trees,
        rf_max_depth=payload.rf_max_depth,
        gb_estimators=payload.gb_estimators,
        gb_learning_rate=payload.gb_learning_rate,
        version_tag=version_tag,
    )

    run_group_id = f"sk-run-{int(datetime.utcnow().timestamp())}"
    db.query(ModelRun).update({ModelRun.is_active: 0})
    best = max(results, key=lambda r: r["f1_score"])
    for r in results:
        db.add(ModelRun(
            run_group_id=run_group_id,
            model_key=r["model_key"],
            model_name=r["model_name"],
            version=r["version"],
            dataset_id=ds.id,
            dataset_name=ds.name,
            split_strategy=payload.split_strategy,
            test_size=payload.test_size,
            random_seed=payload.random_seed,
            train_samples=n_train,
            test_samples=n_test,
            positive_test_samples=n_pos_test,
            hyperparams_json=json.dumps({}),
            features_used_json=json.dumps(NUMERIC_FEATURES + CATEGORICAL_FEATURES),
            excluded_features_json=json.dumps(EXCLUDED_FEATURES),
            accuracy=r["accuracy"],
            precision=r["precision"],
            recall=r["recall"],
            f1_score=r["f1_score"],
            roc_auc=r["roc_auc"],
            confusion_matrix_json=json.dumps(r["confusion_matrix"]),
            roc_curve_json=json.dumps(r["roc_curve"]),
            feature_importance_json=json.dumps(r["feature_importance"]),
            artifact_path=r["artifact_path"],
            is_active=1 if r["model_key"] == best["model_key"] else 0,
            training_duration_ms=r["training_duration_ms"],
        ))
    db.commit()
    return {"run_group_id": run_group_id, "models": results}


@app.post("/api/predictions")
def predict(payload: PredictRequest, db: Session = Depends(get_db)):
    machine = db.query(Machine).filter(Machine.machine_id == payload.machine_id).first()
    if not machine:
        raise HTTPException(status_code=404, detail="Machine not found.")
    run = (
        db.query(ModelRun).filter(ModelRun.id == payload.model_run_id).first()
        if payload.model_run_id
        else db.query(ModelRun).filter(ModelRun.is_active == 1).order_by(ModelRun.id.desc()).first()
    )
    if not run:
        raise HTTPException(status_code=400, detail="No trained model available.")
    pipe = joblib.load(run.artifact_path)
    X_in = pd.DataFrame([{
        "product_type": payload.product_type,
        "air_temp_k": payload.air_temp_k,
        "process_temp_k": payload.process_temp_k,
        "rotational_speed_rpm": payload.rotational_speed_rpm,
        "torque_nm": payload.torque_nm,
        "tool_wear_min": payload.tool_wear_min,
    }])
    if run.model_key == "tool_wear_baseline":
        prob = float(pipe.predict_proba(X_in[["tool_wear_min"]])[0, 1])
    else:
        prob = float(pipe.predict_proba(X_in)[0, 1])

    risk = "Critical" if prob >= 0.75 else "High" if prob >= 0.5 else "Medium" if prob >= 0.25 else "Low"
    warning = (
        "Experimental AI4I benchmark estimate — not validated for this machine category."
        if machine.machine_type.upper() not in ("L", "M", "H", "AI4I")
        else None
    )
    return {
        "machine_id": machine.machine_id,
        "machine_name": machine.name,
        "failure_probability": round(prob, 4),
        "risk_category": risk,
        "model_name": run.model_name,
        "model_version": run.version,
        "applicability_warning": warning,
    }
