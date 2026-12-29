export type PageId =
  | 'dashboard'
  | 'machines'
  | 'datasets'
  | 'prediction'
  | 'training'
  | 'evaluation'
  | 'alerts'
  | 'maintenance'
  | 'scheduler'
  | 'analytics'
  | 'reports'
  | 'audit'
  | 'settings';

export type RiskCategory = 'Low' | 'Medium' | 'High' | 'Critical' | 'Unassessed';

export interface Machine {
  id: number;
  machine_id: string;
  name: string;
  machine_type: string;
  location: string;
  installation_date: string;
  status: 'Operational' | 'At Risk' | 'Needs Inspection' | 'Maintenance' | 'Offline';
  description: string;
  has_failure_history: boolean;
  last_maintenance_date: string | null;
  is_demo: boolean;
  latest_probability?: number | null;
  latest_risk?: RiskCategory;
  last_predicted_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DatasetItem {
  id: number;
  name: string;
  filename: string;
  source_type: string;
  total_rows: number;
  valid_rows: number;
  missing_values_count: number;
  duplicate_rows_count: number;
  failed_rows_count: number;
  failure_count: number;
  validation_errors: Array<{ row: number; reason: string }>;
  columns: string[];
  is_selected: boolean;
  is_demo: boolean;
  created_at: string;
}

export interface DatasetRecord {
  id: number;
  udi: number | null;
  product_id: string | null;
  product_type: 'L' | 'M' | 'H';
  air_temp_k: number;
  process_temp_k: number;
  rotational_speed_rpm: number;
  torque_nm: number;
  tool_wear_min: number;
  machine_failure: number;
  twf: number;
  hdf: number;
  pwf: number;
  osf: number;
  rnf: number;
}

export interface ModelRun {
  id: number;
  run_group_id: string;
  model_key: 'tool_wear_baseline' | 'random_forest' | 'gradient_boosting';
  model_name: string;
  version: string;
  dataset_id: number;
  dataset_name: string;
  split_strategy: 'stratified' | 'time_ordered';
  test_size: number;
  random_seed: number;
  train_samples: number;
  test_samples: number;
  positive_test_samples: number;
  hyperparams: Record<string, string | number>;
  features_used: string[];
  excluded_features: string[];
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  roc_auc: number | null;
  confusion_matrix: { tn: number; fp: number; fn: number; tp: number };
  roc_curve: Array<{ fpr: number; tpr: number; threshold: number }>;
  feature_importance: Array<{ feature: string; label: string; importance: number }>;
  artifact_path: string;
  is_active: boolean;
  status: string;
  training_duration_ms: number;
  created_at: string;
}

export interface FeatureContribution {
  feature: string;
  label: string;
  value: string | number;
  impact: number;
  direction: 'increases' | 'decreases' | 'neutral';
}

export interface PredictionRecord {
  id: number;
  machine_id: string;
  machine_name: string;
  machine_type: string;
  product_type: 'L' | 'M' | 'H';
  air_temp_k: number;
  process_temp_k: number;
  rotational_speed_rpm: number;
  torque_nm: number;
  tool_wear_min: number;
  post_maintenance_reset: boolean;
  failure_probability: number;
  risk_category: RiskCategory;
  model_run_id: number;
  model_name: string;
  model_version: string;
  contributing_features: FeatureContribution[];
  recommended_action: string;
  applicability_warning: string | null;
  lead_time_hours: number | null;
  source?: string;
  actual_outcome?: number | null;
  outcome_recorded_at?: string | null;
  overridden?: boolean;
  override_risk_category?: RiskCategory | null;
  override_reason?: string | null;
  override_by?: string | null;
  override_at?: string | null;
  alert_id?: number | null;
  is_demo?: boolean;
  created_at: string;
}

export interface AlertItem {
  id: number;
  prediction_id: number | null;
  machine_id: string;
  machine_name: string;
  risk_category: 'Low' | 'Medium' | 'High' | 'Critical';
  failure_probability: number;
  lead_time_hours: number | null;
  confidence_note: string | null;
  key_factors: string | null;
  message: string;
  status: 'Open' | 'Acknowledged' | 'Resolved';
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  is_demo: boolean;
  created_at: string;
}

export interface MaintenanceRecord {
  id: number;
  machine_id: string;
  machine_name: string;
  maintenance_date: string;
  maintenance_type: string;
  technician_name: string;
  notes: string;
  parts_replaced: string;
  reset_wear_counter: boolean;
  status_after: string;
  is_demo: boolean;
  created_at: string;
}

export interface Technician {
  id: number;
  name: string;
  specialty: string;
  available_hours_per_day: number;
  is_available: boolean;
  shift: string;
}

export interface InspectionItem {
  id: number;
  machine_id: string;
  machine_name: string;
  technician_id: number | null;
  technician_name: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  scheduled_date: string;
  scheduled_time: string;
  estimated_hours: number;
  risk_category: string | null;
  failure_probability: number | null;
  status: 'Pending' | 'Scheduled' | 'Completed';
  notes: string;
  is_demo: boolean;
  created_at: string;
  completed_at: string | null;
}

export interface AuditLogItem {
  id: number;
  action: string;
  category: string;
  entity_type: string | null;
  entity_id: string | null;
  machine_id: string | null;
  user_name: string;
  details: string;
  created_at: string;
}

export interface AuthUser {
  id: number;
  full_name: string;
  email: string;
  role: string;
  created_at: string;
  last_login_at?: string | null;
}
