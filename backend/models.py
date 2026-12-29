"""
SQLAlchemy ORM models mirroring the Workshop Machine Failure Forecaster (ML-10) schema.
"""

from datetime import datetime
from sqlalchemy import Column, Integer, String, Float, Text, ForeignKey
from backend.database import Base


class Machine(Base):
    __tablename__ = "machines"
    id = Column(Integer, primary_key=True, index=True)
    machine_id = Column(String, unique=True, nullable=False, index=True)
    name = Column(String, nullable=False)
    machine_type = Column(String, nullable=False)  # Inventory label (never mapped to AI4I L/M/H)
    location = Column(String, nullable=False)
    installation_date = Column(String, nullable=False)
    status = Column(String, nullable=False, default="Operational")
    description = Column(Text, default="")
    has_failure_history = Column(Integer, nullable=False, default=0)
    last_maintenance_date = Column(String, nullable=True)
    is_demo = Column(Integer, nullable=False, default=0)
    created_at = Column(String, nullable=False, default=lambda: datetime.utcnow().isoformat())
    updated_at = Column(String, nullable=False, default=lambda: datetime.utcnow().isoformat())


class Dataset(Base):
    __tablename__ = "datasets"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    filename = Column(String, nullable=False)
    source_type = Column(String, nullable=False, default="uploaded")
    total_rows = Column(Integer, nullable=False)
    valid_rows = Column(Integer, nullable=False)
    missing_values_count = Column(Integer, nullable=False, default=0)
    duplicate_rows_count = Column(Integer, nullable=False, default=0)
    failed_rows_count = Column(Integer, nullable=False, default=0)
    failure_count = Column(Integer, nullable=False, default=0)
    validation_errors_json = Column(Text, nullable=False, default="[]")
    columns_json = Column(Text, nullable=False, default="[]")
    is_selected = Column(Integer, nullable=False, default=0)
    is_demo = Column(Integer, nullable=False, default=0)
    created_at = Column(String, nullable=False, default=lambda: datetime.utcnow().isoformat())


class DatasetRecord(Base):
    __tablename__ = "dataset_records"
    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), nullable=False, index=True)
    udi = Column(Integer, nullable=True)
    product_id = Column(String, nullable=True)
    product_type = Column(String, nullable=False)
    air_temp_k = Column(Float, nullable=False)
    process_temp_k = Column(Float, nullable=False)
    rotational_speed_rpm = Column(Float, nullable=False)
    torque_nm = Column(Float, nullable=False)
    tool_wear_min = Column(Float, nullable=False)
    machine_failure = Column(Integer, nullable=False)
    twf = Column(Integer, default=0)
    hdf = Column(Integer, default=0)
    pwf = Column(Integer, default=0)
    osf = Column(Integer, default=0)
    rnf = Column(Integer, default=0)


class ModelRun(Base):
    __tablename__ = "model_runs"
    id = Column(Integer, primary_key=True, index=True)
    run_group_id = Column(String, nullable=False, index=True)
    model_key = Column(String, nullable=False)
    model_name = Column(String, nullable=False)
    version = Column(String, nullable=False)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), nullable=False)
    dataset_name = Column(String, nullable=False)
    split_strategy = Column(String, nullable=False)
    test_size = Column(Float, nullable=False)
    random_seed = Column(Integer, nullable=False)
    train_samples = Column(Integer, nullable=False)
    test_samples = Column(Integer, nullable=False)
    positive_test_samples = Column(Integer, nullable=False)
    hyperparams_json = Column(Text, nullable=False)
    features_used_json = Column(Text, nullable=False)
    excluded_features_json = Column(Text, nullable=False)
    accuracy = Column(Float, nullable=False)
    precision = Column(Float, nullable=False)
    recall = Column(Float, nullable=False)
    f1_score = Column(Float, nullable=False)
    roc_auc = Column(Float, nullable=True)
    confusion_matrix_json = Column(Text, nullable=False)
    roc_curve_json = Column(Text, nullable=False)
    feature_importance_json = Column(Text, nullable=False)
    artifact_path = Column(String, nullable=False)
    is_active = Column(Integer, nullable=False, default=0)
    status = Column(String, nullable=False, default="completed")
    training_duration_ms = Column(Integer, nullable=False, default=0)
    created_at = Column(String, nullable=False, default=lambda: datetime.utcnow().isoformat())


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(Integer, primary_key=True, index=True)
    action = Column(String, nullable=False)
    category = Column(String, nullable=False)
    entity_type = Column(String, nullable=True)
    entity_id = Column(String, nullable=True)
    machine_id = Column(String, nullable=True)
    user_name = Column(String, nullable=False)
    details = Column(Text, nullable=False)
    created_at = Column(String, nullable=False, default=lambda: datetime.utcnow().isoformat())
