import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import Papa from 'papaparse';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import {
  getDb,
  getSetting,
  setSetting,
  logAudit,
  generateNextMachineId,
  seedDatabaseIfEmpty,
  MODELS_DIR,
} from './db.ts';
import {
  ALLOWED_FEATURES,
  EXCLUDED_LEAKAGE_FEATURES,
  trainAllThreeModels,
  saveModelArtifact,
  loadModelArtifact,
  predictProbabilityFromArtifact,
  computeLocalContributions,
  type TrainingSample,
} from './ml.ts';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB max CSV upload
});

const REQUIRED_AI4I_COLUMNS = [
  'Type',
  'Air temperature [K]',
  'Process temperature [K]',
  'Rotational speed [rpm]',
  'Torque [Nm]',
  'Tool wear [min]',
  'Machine failure',
];

const OPTIONAL_AI4I_COLUMNS = ['UDI', 'Product ID', 'TWF', 'HDF', 'PWF', 'OSF', 'RNF'];

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getRiskThresholds() {
  const med = Number(getSetting('threshold_medium', '0.25'));
  const high = Number(getSetting('threshold_high', '0.50'));
  const crit = Number(getSetting('threshold_critical', '0.75'));
  return {
    medium: Number.isFinite(med) ? med : 0.25,
    high: Number.isFinite(high) ? high : 0.5,
    critical: Number.isFinite(crit) ? crit : 0.75,
  };
}

function classifyRisk(probability: number): 'Low' | 'Medium' | 'High' | 'Critical' {
  const t = getRiskThresholds();
  if (probability >= t.critical) return 'Critical';
  if (probability >= t.high) return 'High';
  if (probability >= t.medium) return 'Medium';
  return 'Low';
}

function estimateLeadTimeHours(probability: number, toolWear: number): number {
  const horizon = Number(getSetting('event_horizon_hours', '24')) || 24;
  if (probability >= 0.75) return Math.max(2, Math.round(horizon * 0.2));
  if (probability >= 0.5) return Math.max(6, Math.round(horizon * 0.45));
  if (probability >= 0.25) return Math.max(12, Math.round(horizon * 0.85));
  const remainingWearRatio = Math.max(0.2, (240 - Math.min(240, toolWear)) / 240);
  return Math.round(horizon * (1.2 + remainingWearRatio));
}

function recommendAction(risk: string, isCustomType: boolean): string {
  const qualifier = isCustomType ? ' Treat as advisory benchmark guidance only.' : '';
  switch (risk) {
    case 'Critical':
      return `Schedule immediate technician inspection within next shift window and verify thermal/torque load limits. Do not rely on automated shutdown.${qualifier}`;
    case 'High':
      return `Assign priority inspection within 24 hours; check tool wear boundary, cooling efficiency, and spindle load.${qualifier}`;
    case 'Medium':
      return `Add to upcoming preventive inspection queue and monitor tool wear and temperature delta closely.${qualifier}`;
    default:
      return `Continue standard scheduled monitoring; no urgent fault pattern detected by this benchmark model.${qualifier}`;
  }
}

// Helper to run training and persist all 3 models + metadata
export function runTrainingPipeline(params: {
  datasetId: number;
  splitStrategy: 'stratified' | 'time_ordered';
  testSize: number;
  randomSeed: number;
  rfTrees: number;
  rfMaxDepth: number;
  gbEstimators: number;
  gbLearningRate: number;
  userName: string;
}) {
  const db = getDb();
  const dataset = db.prepare('SELECT * FROM datasets WHERE id = ?').get(params.datasetId) as
    | { id: number; name: string; valid_rows: number; failure_count: number }
    | undefined;
  if (!dataset) {
    throw new Error('Selected dataset not found.');
  }

  const rows = db
    .prepare(
      `SELECT product_type, air_temp_k, process_temp_k, rotational_speed_rpm, torque_nm, tool_wear_min, machine_failure
       FROM dataset_records WHERE dataset_id = ? ORDER BY id ASC`
    )
    .all(params.datasetId) as unknown as TrainingSample[];

  if (rows.length < 30) {
    throw new Error('At least 30 valid rows are required to train and evaluate models.');
  }
  const failures = rows.reduce((a, r) => a + (r.machine_failure === 1 ? 1 : 0), 0);
  if (failures < 3 || failures >= rows.length - 3) {
    throw new Error('Dataset needs both failure and non-failure examples (at least 3 of each) for classification.');
  }

  const existingGroups = (
    db.prepare('SELECT COUNT(DISTINCT run_group_id) AS cnt FROM model_runs').get() as { cnt: number }
  ).cnt;
  const versionTag = `v${existingGroups + 1}.0`;
  const runGroupId = `run-${Date.now()}`;

  const trained = trainAllThreeModels({
    samples: rows,
    testSize: params.testSize,
    randomSeed: params.randomSeed,
    splitStrategy: params.splitStrategy,
    rfTrees: params.rfTrees,
    rfMaxDepth: params.rfMaxDepth,
    gbEstimators: params.gbEstimators,
    gbLearningRate: params.gbLearningRate,
    versionTag,
  });

  // Determine best model strictly by F1-score, tie-broken by ROC-AUC
  let bestKey = trained.results[0].model_key;
  let bestScore = -1;
  for (const r of trained.results) {
    const score = r.f1_score + (r.roc_auc ?? 0) * 0.05;
    if (score > bestScore) {
      bestScore = score;
      bestKey = r.model_key;
    }
  }

  // Mark previous active runs inactive
  db.prepare('UPDATE model_runs SET is_active = 0').run();

  const insertRun = db.prepare(`
    INSERT INTO model_runs (
      run_group_id, model_key, model_name, version, dataset_id, dataset_name,
      split_strategy, test_size, random_seed, train_samples, test_samples, positive_test_samples,
      hyperparams_json, features_used_json, excluded_features_json,
      accuracy, precision, recall, f1_score, roc_auc,
      confusion_matrix_json, roc_curve_json, feature_importance_json,
      artifact_path, is_active, status, training_duration_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)
  `);

  const now = new Date().toISOString();
  const inserted: Array<Record<string, unknown>> = [];

  for (const r of trained.results) {
    const artifactPath = saveModelArtifact(r.artifact);
    const isActive = r.model_key === bestKey ? 1 : 0;
    const res = insertRun.run(
      runGroupId,
      r.model_key,
      r.model_name,
      r.version,
      dataset.id,
      dataset.name,
      params.splitStrategy,
      params.testSize,
      params.randomSeed,
      trained.trainSamples,
      trained.testSamples,
      trained.positiveTestSamples,
      JSON.stringify(r.hyperparams),
      JSON.stringify(ALLOWED_FEATURES),
      JSON.stringify(EXCLUDED_LEAKAGE_FEATURES),
      r.accuracy,
      r.precision,
      r.recall,
      r.f1_score,
      r.roc_auc,
      JSON.stringify(r.confusion_matrix),
      JSON.stringify(r.roc_curve),
      JSON.stringify(r.feature_importance),
      artifactPath,
      isActive,
      r.training_duration_ms,
      now
    );

    inserted.push({
      id: Number(res.lastInsertRowid),
      run_group_id: runGroupId,
      model_key: r.model_key,
      model_name: r.model_name,
      version: r.version,
      accuracy: r.accuracy,
      precision: r.precision,
      recall: r.recall,
      f1_score: r.f1_score,
      roc_auc: r.roc_auc,
      is_active: Boolean(isActive),
      training_duration_ms: r.training_duration_ms,
    });
  }

  logAudit({
    action: 'Models trained and evaluated',
    category: 'ML Pipeline',
    entity_type: 'model_run_group',
    entity_id: runGroupId,
    user_name: params.userName,
    details: `Trained 3 models (${versionTag}) on "${dataset.name}" using ${params.splitStrategy} split (test=${Math.round(params.testSize * 100)}%, seed=${params.randomSeed}). Active best model: ${bestKey}. Excluded leakage cols: ${EXCLUDED_LEAKAGE_FEATURES.join(', ')}.`,
  });

  return {
    run_group_id: runGroupId,
    version_tag: versionTag,
    dataset_name: dataset.name,
    train_samples: trained.trainSamples,
    test_samples: trained.testSamples,
    positive_test_samples: trained.positiveTestSamples,
    best_model_key: bestKey,
    models: inserted,
  };
}

// Bootstrap an initial real trained model + real sample predictions on first run
export function ensureInitialModelsAndPredictions() {
  const db = getDb();
  const modelCount = (db.prepare('SELECT COUNT(*) AS cnt FROM model_runs').get() as { cnt: number }).cnt;
  if (modelCount > 0) return;

  const selectedDataset = db.prepare('SELECT id FROM datasets WHERE is_selected = 1 ORDER BY id DESC LIMIT 1').get() as
    | { id: number }
    | undefined;
  if (!selectedDataset) return;

  const trained = runTrainingPipeline({
    datasetId: selectedDataset.id,
    splitStrategy: 'stratified',
    testSize: 0.2,
    randomSeed: 42,
    rfTrees: 35,
    rfMaxDepth: 7,
    gbEstimators: 45,
    gbLearningRate: 0.12,
    userName: 'System Initializer',
  });

  // Generate real initial predictions (marked clearly as demo readings run through the REAL trained model)
  const activeRun = db.prepare('SELECT * FROM model_runs WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get() as
    | {
        id: number;
        model_name: string;
        version: string;
        artifact_path: string;
      }
    | undefined;
  if (!activeRun) return;

  const artifact = loadModelArtifact(activeRun.artifact_path);
  const sampleReadings: Array<{
    machine_id: string;
    product_type: 'L' | 'M' | 'H';
    air_temp_k: number;
    process_temp_k: number;
    rotational_speed_rpm: number;
    torque_nm: number;
    tool_wear_min: number;
    daysAgo: number;
    actual_outcome: number | null;
  }> = [
    { machine_id: 'MCH-0001', product_type: 'M', air_temp_k: 298.6, process_temp_k: 309.4, rotational_speed_rpm: 1580, torque_nm: 36.2, tool_wear_min: 42, daysAgo: 1, actual_outcome: 0 },
    { machine_id: 'MCH-0002', product_type: 'L', air_temp_k: 302.4, process_temp_k: 310.7, rotational_speed_rpm: 1320, torque_nm: 54.8, tool_wear_min: 214, daysAgo: 0, actual_outcome: null },
    { machine_id: 'MCH-0003', product_type: 'H', air_temp_k: 299.1, process_temp_k: 309.2, rotational_speed_rpm: 1650, torque_nm: 32.5, tool_wear_min: 68, daysAgo: 3, actual_outcome: 0 },
    { machine_id: 'MCH-0004', product_type: 'L', air_temp_k: 301.8, process_temp_k: 310.2, rotational_speed_rpm: 1345, torque_nm: 52.1, tool_wear_min: 206, daysAgo: 1, actual_outcome: 1 },
    { machine_id: 'MCH-0005', product_type: 'M', air_temp_k: 299.5, process_temp_k: 309.9, rotational_speed_rpm: 1510, torque_nm: 41.0, tool_wear_min: 55, daysAgo: 4, actual_outcome: 0 },
    { machine_id: 'MCH-0006', product_type: 'H', air_temp_k: 298.9, process_temp_k: 309.1, rotational_speed_rpm: 1690, torque_nm: 31.0, tool_wear_min: 18, daysAgo: 2, actual_outcome: null },
    { machine_id: 'MCH-0007', product_type: 'L', air_temp_k: 300.9, process_temp_k: 311.1, rotational_speed_rpm: 1385, torque_nm: 58.6, tool_wear_min: 182, daysAgo: 2, actual_outcome: 0 },
    { machine_id: 'MCH-0008', product_type: 'M', air_temp_k: 299.4, process_temp_k: 309.8, rotational_speed_rpm: 1560, torque_nm: 38.4, tool_wear_min: 109, daysAgo: 5, actual_outcome: 0 },
  ];

  const insertPred = db.prepare(`
    INSERT INTO predictions (
      machine_id, machine_name, machine_type, product_type,
      air_temp_k, process_temp_k, rotational_speed_rpm, torque_nm, tool_wear_min,
      post_maintenance_reset, failure_probability, risk_category,
      model_run_id, model_name, model_version, contributing_features_json,
      recommended_action, applicability_warning, lead_time_hours,
      source, actual_outcome, outcome_recorded_at, is_demo, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo_initial', ?, ?, 1, ?)
  `);

  const insertAlert = db.prepare(`
    INSERT INTO alerts (
      prediction_id, machine_id, machine_name, risk_category, failure_probability,
      lead_time_hours, confidence_note, key_factors, message, status, is_demo, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', 1, ?)
  `);

  for (const s of sampleReadings) {
    const machine = db.prepare('SELECT * FROM machines WHERE machine_id = ?').get(s.machine_id) as
      | { machine_id: string; name: string; machine_type: string; has_failure_history: number }
      | undefined;
    if (!machine) continue;

    const prob = predictProbabilityFromArtifact(artifact, s);
    const risk = classifyRisk(prob);
    const contrib = computeLocalContributions(artifact, s);
    const lead = estimateLeadTimeHours(prob, s.tool_wear_min);
    const isCustom = !['L', 'M', 'H', 'AI4I'].includes(machine.machine_type.toUpperCase());
    const warning = isCustom
      ? 'Experimental AI4I benchmark estimate — not validated for this machine category.'
      : null;
    const action = recommendAction(risk, isCustom);
    const createdAt = new Date(Date.now() - s.daysAgo * 86400000).toISOString();

    const pRes = insertPred.run(
      machine.machine_id,
      machine.name,
      machine.machine_type,
      s.product_type,
      s.air_temp_k,
      s.process_temp_k,
      s.rotational_speed_rpm,
      s.torque_nm,
      s.tool_wear_min,
      s.tool_wear_min < 25 ? 1 : 0,
      Number(prob.toFixed(4)),
      risk,
      activeRun.id,
      activeRun.model_name,
      activeRun.version,
      JSON.stringify(contrib),
      action,
      warning,
      lead,
      s.actual_outcome,
      s.actual_outcome !== null ? createdAt : null,
      createdAt
    );

    if (risk === 'High' || risk === 'Critical' || risk === 'Medium') {
      const topFactors = contrib
        .slice(0, 3)
        .map((c) => `${c.label} (${c.value})`)
        .join(', ');
      insertAlert.run(
        Number(pRes.lastInsertRowid),
        machine.machine_id,
        machine.name,
        risk,
        Number(prob.toFixed(4)),
        lead,
        machine.has_failure_history === 0
          ? 'Limited confidence: new machine with no prior failure history (AT-02).'
          : `Benchmark model confidence based on ${trained.train_samples} AI4I training samples.`,
        topFactors,
        `${risk} risk (${(prob * 100).toFixed(1)}%) forecast on ${machine.name} using ${activeRun.model_name} (${activeRun.version}).`,
        createdAt
      );
    }
  }
}

// ======================= HEALTH & DASHBOARD =======================
router.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', database: 'sqlite', timestamp: new Date().toISOString() });
});

router.get('/dashboard', (_req: Request, res: Response) => {
  const db = getDb();
  const machines = db.prepare('SELECT * FROM machines ORDER BY machine_id ASC').all() as Array<{
    id: number;
    machine_id: string;
    name: string;
    machine_type: string;
    location: string;
    status: string;
    is_demo: number;
    has_failure_history: number;
  }>;

  const latestPreds = db
    .prepare(
      `SELECT p.* FROM predictions p
       INNER JOIN (
         SELECT machine_id, MAX(id) AS max_id FROM predictions GROUP BY machine_id
       ) latest ON p.id = latest.max_id`
    )
    .all() as Array<{
      id: number;
      machine_id: string;
      machine_name: string;
      failure_probability: number;
      risk_category: string;
      created_at: string;
      is_demo: number;
    }>;

  const predByMachine = new Map(latestPreds.map((p) => [p.machine_id, p]));

  let healthyCount = 0;
  let atRiskCount = 0;
  let criticalCount = 0;
  let predictedFailures = 0;
  const riskDist: Record<string, number> = { Low: 0, Medium: 0, High: 0, Critical: 0, Unassessed: 0 };

  const machineOverview = machines.map((m) => {
    const p = predByMachine.get(m.machine_id);
    if (!p) {
      riskDist.Unassessed++;
      if (m.status === 'Operational') healthyCount++;
      else atRiskCount++;
    } else {
      riskDist[p.risk_category] = (riskDist[p.risk_category] || 0) + 1;
      if (p.risk_category === 'Low') healthyCount++;
      else if (p.risk_category === 'Critical') {
        criticalCount++;
        predictedFailures++;
      } else {
        atRiskCount++;
        if (p.risk_category === 'High') predictedFailures++;
      }
    }
    return {
      machine_id: m.machine_id,
      name: m.name,
      machine_type: m.machine_type,
      location: m.location,
      status: m.status,
      has_failure_history: Boolean(m.has_failure_history),
      is_demo: Boolean(m.is_demo),
      latest_probability: p ? p.failure_probability : null,
      latest_risk: p ? p.risk_category : 'Unassessed',
      last_predicted_at: p ? p.created_at : null,
    };
  });

  const pendingInspections = (
    db.prepare("SELECT COUNT(*) AS cnt FROM inspections WHERE status IN ('Pending', 'Scheduled')").get() as {
      cnt: number;
    }
  ).cnt;

  const openAlerts = db
    .prepare("SELECT * FROM alerts WHERE status = 'Open' ORDER BY failure_probability DESC, id DESC LIMIT 6")
    .all();

  const recentPredictions = db
    .prepare('SELECT * FROM predictions ORDER BY id DESC LIMIT 8')
    .all()
    .map((row) => ({
      ...(row as Record<string, unknown>),
      contributing_features: safeParseJson((row as { contributing_features_json?: string }).contributing_features_json, []),
    }));

  // Failure trend from selected dataset binned into 10 chronological segments (actual dataset values)
  const selectedDataset = db.prepare('SELECT * FROM datasets WHERE is_selected = 1 ORDER BY id DESC LIMIT 1').get() as
    | { id: number; name: string; total_rows: number; valid_rows: number; failure_count: number; is_demo: number }
    | undefined;

  let failureTrend: Array<{ batch: string; records: number; failures: number; failure_rate: number }> = [];
  if (selectedDataset) {
    const recRows = db
      .prepare('SELECT machine_failure FROM dataset_records WHERE dataset_id = ? ORDER BY id ASC')
      .all(selectedDataset.id) as Array<{ machine_failure: number }>;
    const bins = 10;
    const binSize = Math.max(1, Math.ceil(recRows.length / bins));
    for (let b = 0; b < bins; b++) {
      const slice = recRows.slice(b * binSize, (b + 1) * binSize);
      if (slice.length === 0) break;
      const fails = slice.reduce((acc, r) => acc + (r.machine_failure === 1 ? 1 : 0), 0);
      failureTrend.push({
        batch: `B${b + 1}`,
        records: slice.length,
        failures: fails,
        failure_rate: Number(((fails / slice.length) * 100).toFixed(2)),
      });
    }
  }

  const activeModel = db
    .prepare('SELECT id, model_key, model_name, version, accuracy, precision, recall, f1_score, roc_auc, dataset_name, created_at FROM model_runs WHERE is_active = 1 ORDER BY id DESC LIMIT 1')
    .get();

  res.json({
    kpis: {
      total_machines: machines.length,
      healthy_machines: healthyCount,
      at_risk_machines: atRiskCount,
      critical_risk_machines: criticalCount,
      predicted_failures: predictedFailures,
      pending_inspections: pendingInspections,
      open_alerts: openAlerts.length,
    },
    has_demo_data: machines.some((m) => m.is_demo === 1) || Boolean(selectedDataset?.is_demo),
    selected_dataset: selectedDataset || null,
    active_model: activeModel || null,
    risk_distribution: Object.entries(riskDist).map(([name, value]) => ({ name, value })),
    failure_trend: failureTrend,
    machine_overview: machineOverview,
    recent_alerts: openAlerts,
    recent_predictions: recentPredictions,
  });
});

// ======================= MACHINES CRUD =======================
const machineSchema = z.object({
  name: z.string().trim().min(2, 'Machine name must be at least 2 characters').max(120),
  machine_type: z.string().trim().min(2, 'Machine type is required').max(60),
  location: z.string().trim().min(2, 'Location is required').max(120),
  installation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format'),
  status: z.enum(['Operational', 'At Risk', 'Needs Inspection', 'Maintenance', 'Offline']),
  description: z.string().max(600).optional().default(''),
});

router.get('/machines', (req: Request, res: Response) => {
  const db = getDb();
  const search = String(req.query.search || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim();
  const type = String(req.query.type || '').trim();

  const all = db.prepare('SELECT * FROM machines ORDER BY machine_id ASC').all() as Array<Record<string, unknown>>;
  const preds = db
    .prepare(
      `SELECT p.machine_id, p.failure_probability, p.risk_category, p.created_at
       FROM predictions p
       INNER JOIN (SELECT machine_id, MAX(id) AS max_id FROM predictions GROUP BY machine_id) l
       ON p.id = l.max_id`
    )
    .all() as Array<{ machine_id: string; failure_probability: number; risk_category: string; created_at: string }>;
  const predMap = new Map(preds.map((p) => [p.machine_id, p]));

  const filtered = all
    .map((m) => {
      const p = predMap.get(String(m.machine_id));
      return {
        ...m,
        has_failure_history: Boolean(m.has_failure_history),
        is_demo: Boolean(m.is_demo),
        latest_probability: p?.failure_probability ?? null,
        latest_risk: p?.risk_category ?? 'Unassessed',
        last_predicted_at: p?.created_at ?? null,
      };
    })
    .filter((m) => {
      const row = m as Record<string, unknown>;
      if (status && status !== 'All' && row.status !== status) return false;
      if (type && type !== 'All' && row.machine_type !== type) return false;
      if (search) {
        const hay = `${row.machine_id} ${row.name} ${row.machine_type} ${row.location}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

  res.json(filtered);
});

router.get('/machines/:id', (req: Request, res: Response) => {
  const db = getDb();
  const param = req.params.id;
  const machine = db
    .prepare('SELECT * FROM machines WHERE id = ? OR machine_id = ?')
    .get(Number.isFinite(Number(param)) ? Number(param) : -1, param) as Record<string, unknown> | undefined;

  if (!machine) return res.status(404).json({ error: 'Machine not found.' });

  const machineId = String(machine.machine_id);
  const predictions = db
    .prepare('SELECT * FROM predictions WHERE machine_id = ? ORDER BY id DESC LIMIT 15')
    .all(machineId)
    .map((row) => ({
      ...(row as Record<string, unknown>),
      contributing_features: safeParseJson((row as { contributing_features_json?: string }).contributing_features_json, []),
    }));
  const maintenance = db
    .prepare('SELECT * FROM maintenance_records WHERE machine_id = ? ORDER BY maintenance_date DESC, id DESC')
    .all(machineId);
  const inspections = db
    .prepare('SELECT * FROM inspections WHERE machine_id = ? ORDER BY scheduled_date DESC, id DESC')
    .all(machineId);
  const alerts = db
    .prepare('SELECT * FROM alerts WHERE machine_id = ? ORDER BY id DESC LIMIT 10')
    .all(machineId);

  res.json({
    ...machine,
    has_failure_history: Boolean(machine.has_failure_history),
    is_demo: Boolean(machine.is_demo),
    predictions,
    maintenance,
    inspections,
    alerts,
  });
});

router.post('/machines', (req: Request, res: Response) => {
  const parsed = machineSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid machine details.' });
  }
  const db = getDb();
  const machineId = generateNextMachineId();
  const now = new Date().toISOString();
  const d = parsed.data;

  const result = db
    .prepare(
      `INSERT INTO machines (machine_id, name, machine_type, location, installation_date, status, description, has_failure_history, last_maintenance_date, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, 0, ?, ?)`
    )
    .run(machineId, d.name, d.machine_type, d.location, d.installation_date, d.status, d.description, now, now);

  logAudit({
    action: 'Machine added',
    category: 'Inventory',
    entity_type: 'machine',
    entity_id: machineId,
    machine_id: machineId,
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Registered "${d.name}" (${d.machine_type}) at ${d.location}. Status: ${d.status}.`,
  });

  const created = db.prepare('SELECT * FROM machines WHERE id = ?').get(Number(result.lastInsertRowid));
  res.status(201).json(created);
});

router.put('/machines/:machineId', (req: Request, res: Response) => {
  const parsed = machineSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid machine details.' });
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM machines WHERE machine_id = ?').get(req.params.machineId) as
    | { machine_id: string; name: string }
    | undefined;
  if (!existing) return res.status(404).json({ error: 'Machine not found.' });

  const d = parsed.data;
  db.prepare(
    `UPDATE machines SET name = ?, machine_type = ?, location = ?, installation_date = ?, status = ?, description = ?, updated_at = ?
     WHERE machine_id = ?`
  ).run(d.name, d.machine_type, d.location, d.installation_date, d.status, d.description, new Date().toISOString(), existing.machine_id);

  logAudit({
    action: 'Machine edited',
    category: 'Inventory',
    entity_type: 'machine',
    entity_id: existing.machine_id,
    machine_id: existing.machine_id,
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Updated "${d.name}" (${d.machine_type}), location: ${d.location}, status: ${d.status}.`,
  });

  const updated = db.prepare('SELECT * FROM machines WHERE machine_id = ?').get(existing.machine_id);
  res.json(updated);
});

router.delete('/machines/:machineId', (req: Request, res: Response) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM machines WHERE machine_id = ?').get(req.params.machineId) as
    | { machine_id: string; name: string }
    | undefined;
  if (!existing) return res.status(404).json({ error: 'Machine not found.' });

  db.prepare('DELETE FROM machines WHERE machine_id = ?').run(existing.machine_id);
  logAudit({
    action: 'Machine deleted',
    category: 'Inventory',
    entity_type: 'machine',
    entity_id: existing.machine_id,
    machine_id: existing.machine_id,
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Removed machine "${existing.name}" (${existing.machine_id}) from workshop inventory.`,
  });

  res.json({ deleted: true, machine_id: existing.machine_id });
});

// ======================= DATASETS =======================
router.get('/datasets', (_req: Request, res: Response) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM datasets ORDER BY is_selected DESC, id DESC').all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      ...r,
      validation_errors: safeParseJson(String(r.validation_errors_json || '[]'), []),
      columns: safeParseJson(String(r.columns_json || '[]'), []),
      is_selected: Boolean(r.is_selected),
      is_demo: Boolean(r.is_demo),
    }))
  );
});

router.get('/datasets/:id/preview', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const failureOnly = req.query.failureOnly === 'true';

  const ds = db.prepare('SELECT * FROM datasets WHERE id = ?').get(id);
  if (!ds) return res.status(404).json({ error: 'Dataset not found.' });

  const whereClause = failureOnly ? 'WHERE dataset_id = ? AND machine_failure = 1' : 'WHERE dataset_id = ?';
  const total = (db.prepare(`SELECT COUNT(*) AS cnt FROM dataset_records ${whereClause}`).get(id) as { cnt: number }).cnt;
  const rows = db
    .prepare(`SELECT * FROM dataset_records ${whereClause} ORDER BY id ASC LIMIT ? OFFSET ?`)
    .all(id, limit, offset);

  res.json({ total, limit, offset, rows });
});

router.get('/datasets/:id/export', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const ds = db.prepare('SELECT * FROM datasets WHERE id = ?').get(id) as { filename: string } | undefined;
  if (!ds) return res.status(404).json({ error: 'Dataset not found.' });

  const rows = db.prepare('SELECT * FROM dataset_records WHERE dataset_id = ? ORDER BY id ASC').all(id) as Array<{
    udi: number | null;
    product_id: string | null;
    product_type: string;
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
  }>;

  const formatted = rows.map((r) => ({
    UDI: r.udi ?? '',
    'Product ID': r.product_id ?? '',
    Type: r.product_type,
    'Air temperature [K]': r.air_temp_k,
    'Process temperature [K]': r.process_temp_k,
    'Rotational speed [rpm]': r.rotational_speed_rpm,
    'Torque [Nm]': r.torque_nm,
    'Tool wear [min]': r.tool_wear_min,
    'Machine failure': r.machine_failure,
    TWF: r.twf,
    HDF: r.hdf,
    PWF: r.pwf,
    OSF: r.osf,
    RNF: r.rnf,
  }));

  const csv = Papa.unparse(formatted);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${ds.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
  res.send(csv);
});

router.post('/datasets/upload', upload.single('file'), (req: Request, res: Response) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Please upload a CSV file.' });
  }
  const origName = req.file.originalname || 'dataset.csv';
  if (!origName.toLowerCase().endsWith('.csv')) {
    return res.status(400).json({ error: 'Only .csv files are supported.' });
  }

  const datasetName = String(req.body.name || origName.replace(/\.csv$/i, '')).trim();
  const csvText = req.file.buffer.toString('utf-8');
  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  });

  const headers = parsed.meta.fields || [];
  const missingCols = REQUIRED_AI4I_COLUMNS.filter((c) => !headers.includes(c));
  if (missingCols.length > 0) {
    return res.status(400).json({
      error: `Missing required AI4I 2020 columns: ${missingCols.join(', ')}`,
      missing_columns: missingCols,
      found_columns: headers,
    });
  }

  const validationErrors: Array<{ row: number; reason: string }> = [];
  const seenKeys = new Set<string>();
  let missingValuesCount = 0;
  let duplicateRowsCount = 0;
  let failedRowsCount = 0;
  const validRecords: Array<{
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
  }> = [];

  for (let i = 0; i < parsed.data.length; i++) {
    const r = parsed.data[i];
    const rowNum = i + 2; // 1-indexed + header

    let rowHasMissing = false;
    for (const col of REQUIRED_AI4I_COLUMNS) {
      if (r[col] === undefined || r[col] === null || String(r[col]).trim() === '') {
        missingValuesCount++;
        rowHasMissing = true;
      }
    }
    if (rowHasMissing) {
      failedRowsCount++;
      if (validationErrors.length < 100) {
        validationErrors.push({ row: rowNum, reason: 'Missing required sensor or target value (not silently imputed).' });
      }
      continue;
    }

    const pType = String(r['Type']).trim().toUpperCase();
    if (!['L', 'M', 'H'].includes(pType)) {
      failedRowsCount++;
      if (validationErrors.length < 100) {
        validationErrors.push({ row: rowNum, reason: `Invalid AI4I Product Type "${r['Type']}". Expected L, M, or H.` });
      }
      continue;
    }

    const air = Number(r['Air temperature [K]']);
    const proc = Number(r['Process temperature [K]']);
    const speed = Number(r['Rotational speed [rpm]']);
    const torque = Number(r['Torque [Nm]']);
    const wear = Number(r['Tool wear [min]']);
    const fail = Number(r['Machine failure']);

    if (
      !Number.isFinite(air) ||
      !Number.isFinite(proc) ||
      !Number.isFinite(speed) ||
      !Number.isFinite(torque) ||
      !Number.isFinite(wear) ||
      !(fail === 0 || fail === 1)
    ) {
      failedRowsCount++;
      if (validationErrors.length < 100) {
        validationErrors.push({ row: rowNum, reason: 'Invalid numeric type in sensor columns or target (expected 0/1).' });
      }
      continue;
    }

    // Duplicate detection by full sensor tuple + product id
    const dupKey = `${r['Product ID'] || ''}|${pType}|${air}|${proc}|${speed}|${torque}|${wear}|${fail}`;
    if (seenKeys.has(dupKey)) {
      duplicateRowsCount++;
    } else {
      seenKeys.add(dupKey);
    }

    const toBin = (val?: string) => (Number(val) === 1 ? 1 : 0);
    const udiVal = r['UDI'] !== undefined && r['UDI'] !== '' && Number.isFinite(Number(r['UDI'])) ? Number(r['UDI']) : null;

    validRecords.push({
      udi: udiVal,
      product_id: r['Product ID'] ? String(r['Product ID']).trim() : null,
      product_type: pType as 'L' | 'M' | 'H',
      air_temp_k: air,
      process_temp_k: proc,
      rotational_speed_rpm: speed,
      torque_nm: torque,
      tool_wear_min: wear,
      machine_failure: fail,
      twf: toBin(r['TWF']),
      hdf: toBin(r['HDF']),
      pwf: toBin(r['PWF']),
      osf: toBin(r['OSF']),
      rnf: toBin(r['RNF']),
    });
  }

  if (validRecords.length === 0) {
    return res.status(400).json({
      error: 'No valid rows found after validation. Check errors and CSV format.',
      validation_errors: validationErrors,
    });
  }

  const db = getDb();
  const failureCount = validRecords.reduce((acc, r) => acc + r.machine_failure, 0);
  const now = new Date().toISOString();

  db.prepare('UPDATE datasets SET is_selected = 0').run();
  const dsRes = db
    .prepare(
      `INSERT INTO datasets (name, filename, source_type, total_rows, valid_rows, missing_values_count, duplicate_rows_count, failed_rows_count, failure_count, validation_errors_json, columns_json, is_selected, is_demo, created_at)
       VALUES (?, ?, 'uploaded', ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
    )
    .run(
      datasetName,
      origName,
      parsed.data.length,
      validRecords.length,
      missingValuesCount,
      duplicateRowsCount,
      failedRowsCount,
      failureCount,
      JSON.stringify(validationErrors),
      JSON.stringify(headers),
      now
    );

  const datasetId = Number(dsRes.lastInsertRowid);
  const insertRec = db.prepare(`
    INSERT INTO dataset_records (dataset_id, udi, product_id, product_type, air_temp_k, process_temp_k, rotational_speed_rpm, torque_nm, tool_wear_min, machine_failure, twf, hdf, pwf, osf, rnf)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Batch insert in transaction for large CSV files
  db.exec('BEGIN TRANSACTION;');
  try {
    for (const r of validRecords) {
      insertRec.run(
        datasetId,
        r.udi,
        r.product_id,
        r.product_type,
        r.air_temp_k,
        r.process_temp_k,
        r.rotational_speed_rpm,
        r.torque_nm,
        r.tool_wear_min,
        r.machine_failure,
        r.twf,
        r.hdf,
        r.pwf,
        r.osf,
        r.rnf
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    action: 'Dataset uploaded',
    category: 'Dataset',
    entity_type: 'dataset',
    entity_id: String(datasetId),
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Uploaded "${origName}": ${validRecords.length}/${parsed.data.length} valid rows (${failedRowsCount} failed, ${missingValuesCount} missing values, ${duplicateRowsCount} duplicates, ${failureCount} failures). Optional columns present: ${OPTIONAL_AI4I_COLUMNS.filter((c) => headers.includes(c)).join(', ') || 'none'}.`,
  });

  res.status(201).json({
    id: datasetId,
    name: datasetName,
    filename: origName,
    total_rows: parsed.data.length,
    valid_rows: validRecords.length,
    missing_values_count: missingValuesCount,
    duplicate_rows_count: duplicateRowsCount,
    failed_rows_count: failedRowsCount,
    failure_count: failureCount,
    validation_errors: validationErrors,
    columns: headers,
  });
});

router.post('/datasets/:id/select', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const ds = db.prepare('SELECT id, name FROM datasets WHERE id = ?').get(id) as { id: number; name: string } | undefined;
  if (!ds) return res.status(404).json({ error: 'Dataset not found.' });

  db.prepare('UPDATE datasets SET is_selected = 0').run();
  db.prepare('UPDATE datasets SET is_selected = 1 WHERE id = ?').run(id);
  res.json({ selected: true, id: ds.id, name: ds.name });
});

router.delete('/datasets/:id', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const ds = db.prepare('SELECT id, name FROM datasets WHERE id = ?').get(id) as { id: number; name: string } | undefined;
  if (!ds) return res.status(404).json({ error: 'Dataset not found.' });

  db.prepare('DELETE FROM datasets WHERE id = ?').run(id);
  const remaining = db.prepare('SELECT id FROM datasets ORDER BY id DESC LIMIT 1').get() as { id: number } | undefined;
  if (remaining) {
    db.prepare('UPDATE datasets SET is_selected = 1 WHERE id = ?').run(remaining.id);
  }

  logAudit({
    action: 'Dataset removed',
    category: 'Dataset',
    entity_type: 'dataset',
    entity_id: String(id),
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Removed dataset "${ds.name}" and its associated records/model runs.`,
  });

  res.json({ deleted: true, id });
});

// ======================= MODEL TRAINING & EVALUATION =======================
const trainSchema = z.object({
  dataset_id: z.number().int().positive(),
  split_strategy: z.enum(['stratified', 'time_ordered']).default('stratified'),
  test_size: z.number().min(0.1).max(0.4).default(0.2),
  random_seed: z.number().int().min(0).max(999999).default(42),
  rf_trees: z.number().int().min(10).max(80).default(35),
  rf_max_depth: z.number().int().min(3).max(12).default(7),
  gb_estimators: z.number().int().min(15).max(80).default(45),
  gb_learning_rate: z.number().min(0.03).max(0.4).default(0.12),
});

router.post('/models/train', (req: Request, res: Response) => {
  const parsed = trainSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid training parameters.' });
  }
  try {
    const p = parsed.data;
    const outcome = runTrainingPipeline({
      datasetId: p.dataset_id,
      splitStrategy: p.split_strategy,
      testSize: p.test_size,
      randomSeed: p.random_seed,
      rfTrees: p.rf_trees,
      rfMaxDepth: p.rf_max_depth,
      gbEstimators: p.gb_estimators,
      gbLearningRate: p.gb_learning_rate,
      userName: getSetting('default_user_name', 'Workshop Engineer'),
    });
    res.status(201).json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Training failed.' });
  }
});

router.get('/models', (_req: Request, res: Response) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM model_runs ORDER BY id DESC').all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      ...r,
      hyperparams: safeParseJson(String(r.hyperparams_json || '{}'), {}),
      features_used: safeParseJson(String(r.features_used_json || '[]'), []),
      excluded_features: safeParseJson(String(r.excluded_features_json || '[]'), []),
      confusion_matrix: safeParseJson(String(r.confusion_matrix_json || '{}'), { tn: 0, fp: 0, fn: 0, tp: 0 }),
      roc_curve: safeParseJson(String(r.roc_curve_json || '[]'), []),
      feature_importance: safeParseJson(String(r.feature_importance_json || '[]'), []),
      is_active: Boolean(r.is_active),
    }))
  );
});

router.post('/models/:id/activate', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const model = db.prepare('SELECT id, model_name, version FROM model_runs WHERE id = ?').get(id) as
    | { id: number; model_name: string; version: string }
    | undefined;
  if (!model) return res.status(404).json({ error: 'Model run not found.' });

  db.prepare('UPDATE model_runs SET is_active = 0').run();
  db.prepare('UPDATE model_runs SET is_active = 1 WHERE id = ?').run(id);

  logAudit({
    action: 'Active model changed',
    category: 'ML Pipeline',
    entity_type: 'model_run',
    entity_id: String(id),
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Set ${model.model_name} (${model.version}) as active prediction model.`,
  });

  res.json({ activated: true, id: model.id, model_name: model.model_name, version: model.version });
});

router.get('/models/evaluation', (req: Request, res: Response) => {
  const db = getDb();
  const groupId = String(req.query.run_group_id || '').trim();
  let targetGroup = groupId;
  if (!targetGroup) {
    const latest = db.prepare('SELECT run_group_id FROM model_runs ORDER BY id DESC LIMIT 1').get() as
      | { run_group_id: string }
      | undefined;
    targetGroup = latest?.run_group_id || '';
  }

  if (!targetGroup) {
    return res.json({ run_group_id: null, groups: [], models: [], recommendation: null });
  }

  const groups = db
    .prepare(
      `SELECT run_group_id, dataset_name, split_strategy, test_size, random_seed, train_samples, test_samples, MAX(created_at) AS created_at
       FROM model_runs GROUP BY run_group_id ORDER BY MAX(id) DESC`
    )
    .all();

  const models: Array<Record<string, unknown>> = (
    db.prepare('SELECT * FROM model_runs WHERE run_group_id = ? ORDER BY id ASC').all(targetGroup) as Array<
      Record<string, unknown>
    >
  ).map((r) => ({
    ...r,
    hyperparams: safeParseJson(String(r.hyperparams_json || '{}'), {}),
    features_used: safeParseJson(String(r.features_used_json || '[]'), []),
    excluded_features: safeParseJson(String(r.excluded_features_json || '[]'), []),
    confusion_matrix: safeParseJson(String(r.confusion_matrix_json || '{}'), { tn: 0, fp: 0, fn: 0, tp: 0 }),
    roc_curve: safeParseJson(String(r.roc_curve_json || '[]'), []),
    feature_importance: safeParseJson(String(r.feature_importance_json || '[]'), []),
    is_active: Boolean(r.is_active),
  }));

  let recommendation: Record<string, unknown> | null = null;
  if (models.length > 0) {
    const sorted = [...models].sort((a, b) => {
      const scoreA = Number(a.f1_score) + Number(a.roc_auc ?? 0) * 0.05;
      const scoreB = Number(b.f1_score) + Number(b.roc_auc ?? 0) * 0.05;
      return scoreB - scoreA;
    });
    const best = sorted[0];
    const baseline = models.find((m) => m.model_key === 'tool_wear_baseline');
    const f1Lift = baseline ? (Number(best.f1_score) - Number(baseline.f1_score)) * 100 : null;
    recommendation = {
      best_model_id: best.id,
      best_model_name: best.model_name,
      best_version: best.version,
      reason:
        `${best.model_name} achieves the strongest balanced failure-detection performance on this held-out test set ` +
        `with F1-score ${(Number(best.f1_score) * 100).toFixed(1)}%, Recall ${(Number(best.recall) * 100).toFixed(1)}%, ` +
        `Precision ${(Number(best.precision) * 100).toFixed(1)}%` +
        (best.roc_auc !== null ? `, and ROC-AUC ${Number(best.roc_auc).toFixed(3)}.` : '.') +
        (f1Lift !== null
          ? ` Compared to the Tool-Wear Baseline, it delivers ${f1Lift >= 0 ? '+' : ''}${f1Lift.toFixed(1)} percentage points in F1-score because it jointly models thermal delta, mechanical power (torque × speed), overstrain, and tool wear.`
          : ''),
    };
  }

  res.json({ run_group_id: targetGroup, groups, models, recommendation });
});

// ======================= FAILURE PREDICTION, OVERRIDE & OFFLINE REPLAY =======================
const predictSchema = z.object({
  machine_id: z.string().min(1),
  product_type: z.enum(['L', 'M', 'H']),
  air_temp_k: z.number().min(250).max(360),
  process_temp_k: z.number().min(250).max(400),
  rotational_speed_rpm: z.number().min(100).max(6000),
  torque_nm: z.number().min(0).max(200),
  tool_wear_min: z.number().min(0).max(600),
  model_run_id: z.number().int().positive().optional(),
  post_maintenance_reset: z.boolean().optional().default(false),
});

router.post('/predictions', (req: Request, res: Response) => {
  const parsed = predictSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid sensor inputs.' });
  }
  const db = getDb();
  const d = parsed.data;
  const machine = db.prepare('SELECT * FROM machines WHERE machine_id = ?').get(d.machine_id) as
    | { machine_id: string; name: string; machine_type: string; has_failure_history: number; last_maintenance_date: string | null }
    | undefined;
  if (!machine) return res.status(404).json({ error: 'Selected machine not found.' });

  const modelRun = d.model_run_id
    ? (db.prepare('SELECT * FROM model_runs WHERE id = ?').get(d.model_run_id) as
        | { id: number; model_name: string; version: string; artifact_path: string; train_samples: number }
        | undefined)
    : (db.prepare('SELECT * FROM model_runs WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get() as
        | { id: number; model_name: string; version: string; artifact_path: string; train_samples: number }
        | undefined);

  if (!modelRun) {
    return res.status(400).json({ error: 'No trained ML model available. Please train models first.' });
  }

  let artifact;
  try {
    artifact = loadModelArtifact(modelRun.artifact_path);
  } catch {
    return res.status(500).json({ error: 'Failed to load trained model artifact from disk.' });
  }

  const inputSample = {
    product_type: d.product_type,
    air_temp_k: d.air_temp_k,
    process_temp_k: d.process_temp_k,
    rotational_speed_rpm: d.rotational_speed_rpm,
    torque_nm: d.torque_nm,
    tool_wear_min: d.post_maintenance_reset ? 0 : d.tool_wear_min,
  };

  const prob = predictProbabilityFromArtifact(artifact, inputSample);
  const risk = classifyRisk(prob);
  const contributions = computeLocalContributions(artifact, inputSample);
  const leadTime = estimateLeadTimeHours(prob, inputSample.tool_wear_min);
  const isCustomType = !['L', 'M', 'H', 'AI4I'].includes(machine.machine_type.toUpperCase());
  const warnings: string[] = [];
  if (isCustomType) {
    warnings.push('Experimental AI4I benchmark estimate — not validated for this machine category.');
  }
  if (machine.has_failure_history === 0) {
    warnings.push('Applicability limit (AT-02): This machine has no prior recorded failure history; confidence is reduced.');
  }
  if (d.post_maintenance_reset) {
    warnings.push('Post-maintenance reset applied (AT-01): Tool wear counter evaluated from 0 min reset boundary.');
  }
  const warningText = warnings.length > 0 ? warnings.join(' ') : null;
  const action = recommendAction(risk, isCustomType);
  const now = new Date().toISOString();

  const pRes = db
    .prepare(
      `INSERT INTO predictions (
        machine_id, machine_name, machine_type, product_type,
        air_temp_k, process_temp_k, rotational_speed_rpm, torque_nm, tool_wear_min,
        post_maintenance_reset, failure_probability, risk_category,
        model_run_id, model_name, model_version, contributing_features_json,
        recommended_action, applicability_warning, lead_time_hours,
        source, is_demo, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 0, ?)`
    )
    .run(
      machine.machine_id,
      machine.name,
      machine.machine_type,
      d.product_type,
      d.air_temp_k,
      d.process_temp_k,
      d.rotational_speed_rpm,
      d.torque_nm,
      inputSample.tool_wear_min,
      d.post_maintenance_reset ? 1 : 0,
      Number(prob.toFixed(4)),
      risk,
      modelRun.id,
      modelRun.model_name,
      modelRun.version,
      JSON.stringify(contributions),
      action,
      warningText,
      leadTime,
      now
    );

  const predictionId = Number(pRes.lastInsertRowid);

  // Create actionable Risk Alert for Medium/High/Critical predictions
  let createdAlertId: number | null = null;
  if (risk === 'Medium' || risk === 'High' || risk === 'Critical') {
    const topFactors = contributions
      .slice(0, 3)
      .map((c) => `${c.label} (${c.value})`)
      .join(', ');
    const aRes = db
      .prepare(
        `INSERT INTO alerts (
          prediction_id, machine_id, machine_name, risk_category, failure_probability,
          lead_time_hours, confidence_note, key_factors, message, status, is_demo, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', 0, ?)`
      )
      .run(
        predictionId,
        machine.machine_id,
        machine.name,
        risk,
        Number(prob.toFixed(4)),
        leadTime,
        machine.has_failure_history === 0
          ? 'Low historical calibration: newly commissioned machine without recorded failures.'
          : `Derived from ${modelRun.model_name} trained on ${modelRun.train_samples} AI4I benchmark samples.`,
        topFactors,
        `${risk} risk (${(prob * 100).toFixed(1)}%) predicted for ${machine.name} (${machine.machine_id}).`,
        now
      );
    createdAlertId = Number(aRes.lastInsertRowid);
  }

  logAudit({
    action: 'Prediction generated',
    category: 'Prediction',
    entity_type: 'prediction',
    entity_id: String(predictionId),
    machine_id: machine.machine_id,
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `${risk} risk (${(prob * 100).toFixed(1)}%) on ${machine.name} using ${modelRun.model_name} (${modelRun.version}), Product Type=${d.product_type}${d.post_maintenance_reset ? ' [Post-maintenance reset applied]' : ''}.`,
  });

  res.status(201).json({
    id: predictionId,
    machine_id: machine.machine_id,
    machine_name: machine.name,
    machine_type: machine.machine_type,
    product_type: d.product_type,
    air_temp_k: d.air_temp_k,
    process_temp_k: d.process_temp_k,
    rotational_speed_rpm: d.rotational_speed_rpm,
    torque_nm: d.torque_nm,
    tool_wear_min: inputSample.tool_wear_min,
    post_maintenance_reset: d.post_maintenance_reset,
    failure_probability: Number(prob.toFixed(4)),
    risk_category: risk,
    model_run_id: modelRun.id,
    model_name: modelRun.model_name,
    model_version: modelRun.version,
    contributing_features: contributions,
    recommended_action: action,
    applicability_warning: warningText,
    lead_time_hours: leadTime,
    alert_id: createdAlertId,
    created_at: now,
  });
});

router.get('/predictions', (req: Request, res: Response) => {
  const db = getDb();
  const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
  const machineId = String(req.query.machine_id || '').trim();

  const rows = machineId
    ? db.prepare('SELECT * FROM predictions WHERE machine_id = ? ORDER BY id DESC LIMIT ?').all(machineId, limit)
    : db.prepare('SELECT * FROM predictions ORDER BY id DESC LIMIT ?').all(limit);

  res.json(
    (rows as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      post_maintenance_reset: Boolean(r.post_maintenance_reset),
      overridden: Boolean(r.overridden),
      is_demo: Boolean(r.is_demo),
      contributing_features: safeParseJson(String(r.contributing_features_json || '[]'), []),
    }))
  );
});

const overrideSchema = z.object({
  override_risk_category: z.enum(['Low', 'Medium', 'High', 'Critical']),
  override_reason: z.string().trim().min(5, 'Please provide a clear reason (at least 5 characters).').max(500),
  override_by: z.string().trim().min(2).max(100).optional(),
});

router.post('/predictions/:id/override', (req: Request, res: Response) => {
  const parsed = overrideSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid override request.' });
  }
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM predictions WHERE id = ?').get(id) as
    | { id: number; machine_id: string; machine_name: string; risk_category: string; failure_probability: number }
    | undefined;
  if (!existing) return res.status(404).json({ error: 'Prediction not found.' });

  const user = parsed.data.override_by || getSetting('default_user_name', 'Workshop Engineer');
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE predictions SET overridden = 1, override_risk_category = ?, override_reason = ?, override_by = ?, override_at = ? WHERE id = ?`
  ).run(parsed.data.override_risk_category, parsed.data.override_reason, user, now, id);

  logAudit({
    action: 'Human override recorded',
    category: 'Override',
    entity_type: 'prediction',
    entity_id: String(id),
    machine_id: existing.machine_id,
    user_name: user,
    details: `Overrode AI result ${existing.risk_category} (${(existing.failure_probability * 100).toFixed(1)}%) → ${parsed.data.override_risk_category}. Reason: ${parsed.data.override_reason}. Original AI prediction preserved.`,
  });

  res.json({
    id,
    original_risk_category: existing.risk_category,
    override_risk_category: parsed.data.override_risk_category,
    override_reason: parsed.data.override_reason,
    override_by: user,
    override_at: now,
  });
});

// Record actual outcome on a prediction so False Alarms/Day can be calculated honestly
router.post('/predictions/:id/outcome', (req: Request, res: Response) => {
  const schema = z.object({ actual_outcome: z.union([z.literal(0), z.literal(1)]) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Outcome must be 0 (No failure) or 1 (Failure occurred).' });

  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id, machine_id FROM predictions WHERE id = ?').get(id) as
    | { id: number; machine_id: string }
    | undefined;
  if (!existing) return res.status(404).json({ error: 'Prediction not found.' });

  const now = new Date().toISOString();
  db.prepare('UPDATE predictions SET actual_outcome = ?, outcome_recorded_at = ? WHERE id = ?').run(
    parsed.data.actual_outcome,
    now,
    id
  );
  if (parsed.data.actual_outcome === 1) {
    db.prepare('UPDATE machines SET has_failure_history = 1 WHERE machine_id = ?').run(existing.machine_id);
  }
  logAudit({
    action: 'Prediction outcome verified',
    category: 'Prediction',
    entity_type: 'prediction',
    entity_id: String(id),
    machine_id: existing.machine_id,
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Recorded observed outcome: ${parsed.data.actual_outcome === 1 ? 'Failure Confirmed' : 'No Failure (Normal)'}.`,
  });

  res.json({ id, actual_outcome: parsed.data.actual_outcome, outcome_recorded_at: now });
});

// Offline Replay mode (SRS NFR-03): processes previously uploaded CSV records without live sensor connectivity
router.post('/predictions/replay', (req: Request, res: Response) => {
  const schema = z.object({
    dataset_id: z.number().int().positive(),
    model_run_id: z.number().int().positive().optional(),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(100).default(25),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid replay parameters.' });

  const db = getDb();
  const modelRun = parsed.data.model_run_id
    ? (db.prepare('SELECT * FROM model_runs WHERE id = ?').get(parsed.data.model_run_id) as
        | { id: number; model_name: string; version: string; artifact_path: string }
        | undefined)
    : (db.prepare('SELECT * FROM model_runs WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get() as
        | { id: number; model_name: string; version: string; artifact_path: string }
        | undefined);

  if (!modelRun) return res.status(400).json({ error: 'No trained model available for replay.' });

  const artifact = loadModelArtifact(modelRun.artifact_path);
  const ds = db.prepare('SELECT id, name, valid_rows FROM datasets WHERE id = ?').get(parsed.data.dataset_id) as
    | { id: number; name: string; valid_rows: number }
    | undefined;
  if (!ds) return res.status(404).json({ error: 'Dataset not found.' });

  const records = db
    .prepare('SELECT * FROM dataset_records WHERE dataset_id = ? ORDER BY id ASC LIMIT ? OFFSET ?')
    .all(ds.id, parsed.data.limit, parsed.data.offset) as Array<{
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
  }>;

  const threshold = getRiskThresholds().high;
  let tp = 0, tn = 0, fp = 0, fn = 0;

  const results = records.map((r) => {
    const prob = predictProbabilityFromArtifact(artifact, r);
    const predBinary = prob >= threshold ? 1 : 0;
    if (r.machine_failure === 1 && predBinary === 1) tp++;
    else if (r.machine_failure === 0 && predBinary === 0) tn++;
    else if (r.machine_failure === 0 && predBinary === 1) fp++;
    else fn++;

    return {
      record_id: r.id,
      udi: r.udi,
      product_id: r.product_id,
      product_type: r.product_type,
      air_temp_k: r.air_temp_k,
      process_temp_k: r.process_temp_k,
      rotational_speed_rpm: r.rotational_speed_rpm,
      torque_nm: r.torque_nm,
      tool_wear_min: r.tool_wear_min,
      actual_failure: r.machine_failure,
      predicted_probability: Number(prob.toFixed(4)),
      predicted_risk: classifyRisk(prob),
      predicted_binary: predBinary,
      correct: predBinary === r.machine_failure,
    };
  });

  res.json({
    mode: 'offline_replay',
    dataset_name: ds.name,
    model_name: modelRun.model_name,
    model_version: modelRun.version,
    threshold_used: threshold,
    offset: parsed.data.offset,
    limit: parsed.data.limit,
    total_available: ds.valid_rows,
    summary: { tp, tn, fp, fn, accuracy: results.length ? Number(((tp + tn) / results.length).toFixed(4)) : 0 },
    results,
  });
});

// ======================= RISK ALERTS =======================
router.get('/alerts', (req: Request, res: Response) => {
  const db = getDb();
  const status = String(req.query.status || '').trim();
  const risk = String(req.query.risk || '').trim();
  const rows = db.prepare('SELECT * FROM alerts ORDER BY id DESC').all() as Array<Record<string, unknown>>;
  const filtered = rows
    .map((r) => ({ ...r, is_demo: Boolean(r.is_demo) }))
    .filter((r) => {
      const row = r as Record<string, unknown>;
      if (status && status !== 'All' && row.status !== status) return false;
      if (risk && risk !== 'All' && row.risk_category !== risk) return false;
      return true;
    });
  res.json(filtered);
});

router.post('/alerts/:id/acknowledge', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) as
    | { id: number; machine_id: string; risk_category: string }
    | undefined;
  if (!alert) return res.status(404).json({ error: 'Alert not found.' });

  const user = String(req.body?.user_name || getSetting('default_user_name', 'Workshop Engineer')).trim();
  const now = new Date().toISOString();
  db.prepare("UPDATE alerts SET status = 'Acknowledged', acknowledged_by = ?, acknowledged_at = ? WHERE id = ?").run(
    user,
    now,
    id
  );
  logAudit({
    action: 'Alert acknowledged',
    category: 'Alerts',
    entity_type: 'alert',
    entity_id: String(id),
    machine_id: alert.machine_id,
    user_name: user,
    details: `Acknowledged ${alert.risk_category} risk alert #${id} for ${alert.machine_id}.`,
  });
  res.json({ id, status: 'Acknowledged', acknowledged_by: user, acknowledged_at: now });
});

router.post('/alerts/:id/resolve', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) as
    | { id: number; machine_id: string; risk_category: string }
    | undefined;
  if (!alert) return res.status(404).json({ error: 'Alert not found.' });

  const user = String(req.body?.user_name || getSetting('default_user_name', 'Workshop Engineer')).trim();
  const note = String(req.body?.resolution_note || 'Inspected and cleared by workshop team.').trim();
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE alerts SET status = 'Resolved', resolved_by = ?, resolved_at = ?, resolution_note = ? WHERE id = ?"
  ).run(user, now, note, id);
  logAudit({
    action: 'Alert resolved',
    category: 'Alerts',
    entity_type: 'alert',
    entity_id: String(id),
    machine_id: alert.machine_id,
    user_name: user,
    details: `Resolved ${alert.risk_category} risk alert #${id} for ${alert.machine_id}. Note: ${note}`,
  });
  res.json({ id, status: 'Resolved', resolved_by: user, resolved_at: now, resolution_note: note });
});

// ======================= MAINTENANCE RECORDS =======================
const maintSchema = z.object({
  machine_id: z.string().min(1),
  maintenance_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  maintenance_type: z.string().trim().min(2).max(80),
  technician_name: z.string().trim().min(2).max(100),
  notes: z.string().trim().min(3).max(1000),
  parts_replaced: z.string().max(400).optional().default(''),
  reset_wear_counter: z.boolean().optional().default(true),
  status_after: z.enum(['Operational', 'At Risk', 'Needs Inspection', 'Maintenance', 'Offline']).default('Operational'),
});

router.get('/maintenance', (req: Request, res: Response) => {
  const db = getDb();
  const machineId = String(req.query.machine_id || '').trim();
  const rows = machineId
    ? db.prepare('SELECT * FROM maintenance_records WHERE machine_id = ? ORDER BY maintenance_date DESC, id DESC').all(machineId)
    : db.prepare('SELECT * FROM maintenance_records ORDER BY maintenance_date DESC, id DESC').all();
  res.json(
    (rows as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      reset_wear_counter: Boolean(r.reset_wear_counter),
      is_demo: Boolean(r.is_demo),
    }))
  );
});

router.post('/maintenance', (req: Request, res: Response) => {
  const parsed = maintSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid maintenance record.' });
  }
  const db = getDb();
  const d = parsed.data;
  const machine = db.prepare('SELECT * FROM machines WHERE machine_id = ?').get(d.machine_id) as
    | { machine_id: string; name: string }
    | undefined;
  if (!machine) return res.status(404).json({ error: 'Machine not found.' });

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO maintenance_records (machine_id, machine_name, maintenance_date, maintenance_type, technician_name, notes, parts_replaced, reset_wear_counter, status_after, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .run(
      machine.machine_id,
      machine.name,
      d.maintenance_date,
      d.maintenance_type,
      d.technician_name,
      d.notes,
      d.parts_replaced,
      d.reset_wear_counter ? 1 : 0,
      d.status_after,
      now
    );

  db.prepare('UPDATE machines SET status = ?, last_maintenance_date = ?, updated_at = ? WHERE machine_id = ?').run(
    d.status_after,
    d.maintenance_date,
    now,
    machine.machine_id
  );

  logAudit({
    action: 'Maintenance completed',
    category: 'Maintenance',
    entity_type: 'maintenance',
    entity_id: String(result.lastInsertRowid),
    machine_id: machine.machine_id,
    user_name: d.technician_name,
    details: `${d.maintenance_type} logged for ${machine.name}. Parts: ${d.parts_replaced || 'None'}. Wear counter reset: ${d.reset_wear_counter ? 'Yes (AT-01)' : 'No'}. Status updated to ${d.status_after}.`,
  });

  res.status(201).json(db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(Number(result.lastInsertRowid)));
});

// ======================= TECHNICIANS & INSPECTIONS =======================
router.get('/technicians', (_req: Request, res: Response) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM technicians ORDER BY name ASC').all() as Array<Record<string, unknown>>;
  res.json(rows.map((r) => ({ ...r, is_available: Boolean(r.is_available) })));
});

router.post('/technicians', (req: Request, res: Response) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(100),
    specialty: z.string().trim().min(2).max(120),
    available_hours_per_day: z.number().min(1).max(12),
    is_available: z.boolean().default(true),
    shift: z.string().trim().min(2).max(40).default('Day Shift'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid technician.' });
  const db = getDb();
  const d = parsed.data;
  const r = db
    .prepare('INSERT INTO technicians (name, specialty, available_hours_per_day, is_available, shift) VALUES (?, ?, ?, ?, ?)')
    .run(d.name, d.specialty, d.available_hours_per_day, d.is_available ? 1 : 0, d.shift);
  res.status(201).json(db.prepare('SELECT * FROM technicians WHERE id = ?').get(Number(r.lastInsertRowid)));
});

router.patch('/technicians/:id', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM technicians WHERE id = ?').get(id) as
    | { id: number; is_available: number; available_hours_per_day: number }
    | undefined;
  if (!existing) return res.status(404).json({ error: 'Technician not found.' });

  const isAvail = req.body.is_available !== undefined ? (req.body.is_available ? 1 : 0) : existing.is_available;
  const hours =
    req.body.available_hours_per_day !== undefined
      ? Math.min(12, Math.max(0, Number(req.body.available_hours_per_day)))
      : existing.available_hours_per_day;
  db.prepare('UPDATE technicians SET is_available = ?, available_hours_per_day = ? WHERE id = ?').run(isAvail, hours, id);
  res.json(db.prepare('SELECT * FROM technicians WHERE id = ?').get(id));
});

const inspectionSchema = z.object({
  machine_id: z.string().min(1),
  technician_id: z.number().int().positive(),
  priority: z.enum(['Low', 'Medium', 'High', 'Critical']),
  scheduled_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  scheduled_time: z.string().regex(/^\d{2}:\d{2}$/),
  estimated_hours: z.number().min(0.5).max(12).default(2),
  notes: z.string().max(600).optional().default(''),
});

router.get('/inspections', (_req: Request, res: Response) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM inspections ORDER BY scheduled_date ASC, scheduled_time ASC').all() as Array<
    Record<string, unknown>
  >;

  // Recommend inspection priorities from latest predictions per machine
  const latestPreds = db
    .prepare(
      `SELECT p.machine_id, p.machine_name, p.risk_category, p.failure_probability, p.lead_time_hours
       FROM predictions p
       INNER JOIN (SELECT machine_id, MAX(id) AS max_id FROM predictions GROUP BY machine_id) l
       ON p.id = l.max_id
       ORDER BY p.failure_probability DESC`
    )
    .all() as Array<{
    machine_id: string;
    machine_name: string;
    risk_category: string;
    failure_probability: number;
    lead_time_hours: number | null;
  }>;

  res.json({
    inspections: rows.map((r) => ({ ...r, is_demo: Boolean(r.is_demo) })),
    recommendations: latestPreds.map((p) => ({
      ...p,
      recommended_priority: p.risk_category,
      estimated_hours: p.risk_category === 'Critical' ? 3 : p.risk_category === 'High' ? 2.5 : p.risk_category === 'Medium' ? 2 : 1.5,
    })),
  });
});

// AT-03: Capacity-constrained inspection scheduling simulation
router.get('/inspections/simulate', (req: Request, res: Response) => {
  const db = getDb();
  const capacityHours = Math.max(0, Math.min(48, Number(req.query.capacity_hours ?? 6)));

  const queue = db
    .prepare(
      `SELECT p.machine_id, p.machine_name, p.risk_category, p.failure_probability, p.lead_time_hours
       FROM predictions p
       INNER JOIN (SELECT machine_id, MAX(id) AS max_id FROM predictions GROUP BY machine_id) l
       ON p.id = l.max_id
       WHERE p.risk_category IN ('Critical', 'High', 'Medium')
       ORDER BY p.failure_probability DESC`
    )
    .all() as Array<{
    machine_id: string;
    machine_name: string;
    risk_category: string;
    failure_probability: number;
    lead_time_hours: number | null;
  }>;

  let usedHours = 0;
  const scheduled: Array<Record<string, unknown>> = [];
  const deferred: Array<Record<string, unknown>> = [];

  for (const item of queue) {
    const est = item.risk_category === 'Critical' ? 3 : item.risk_category === 'High' ? 2.5 : 2;
    if (usedHours + est <= capacityHours) {
      usedHours += est;
      scheduled.push({ ...item, estimated_hours: est, disposition: 'Scheduled' });
    } else {
      deferred.push({ ...item, estimated_hours: est, disposition: 'Deferred (Over Capacity)' });
    }
  }

  const expectedRiskCovered = scheduled.reduce((s, i) => s + Number(i.failure_probability), 0);
  const expectedRiskMissed = deferred.reduce((s, i) => s + Number(i.failure_probability), 0);

  res.json({
    capacity_hours: capacityHours,
    used_hours: Number(usedHours.toFixed(1)),
    remaining_hours: Number(Math.max(0, capacityHours - usedHours).toFixed(1)),
    total_at_risk_machines: queue.length,
    scheduled_count: scheduled.length,
    deferred_count: deferred.length,
    expected_risk_covered: Number(expectedRiskCovered.toFixed(3)),
    expected_missed_risk: Number(expectedRiskMissed.toFixed(3)),
    scheduled,
    deferred,
  });
});

router.post('/inspections', (req: Request, res: Response) => {
  const parsed = inspectionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid inspection schedule.' });
  }
  const db = getDb();
  const d = parsed.data;
  const tech = db.prepare('SELECT * FROM technicians WHERE id = ?').get(d.technician_id) as
    | { id: number; name: string; is_available: number }
    | undefined;
  if (!tech) return res.status(404).json({ error: 'Selected technician not found.' });
  if (tech.is_available === 0) {
    return res.status(400).json({ error: `${tech.name} is currently unavailable and cannot be assigned inspections.` });
  }

  const machine = db.prepare('SELECT * FROM machines WHERE machine_id = ?').get(d.machine_id) as
    | { machine_id: string; name: string }
    | undefined;
  if (!machine) return res.status(404).json({ error: 'Machine not found.' });

  const latestPred = db
    .prepare('SELECT risk_category, failure_probability FROM predictions WHERE machine_id = ? ORDER BY id DESC LIMIT 1')
    .get(d.machine_id) as { risk_category: string; failure_probability: number } | undefined;

  const now = new Date().toISOString();
  const r = db
    .prepare(
      `INSERT INTO inspections (machine_id, machine_name, technician_id, technician_name, priority, scheduled_date, scheduled_time, estimated_hours, risk_category, failure_probability, status, notes, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', ?, 0, ?)`
    )
    .run(
      machine.machine_id,
      machine.name,
      tech.id,
      tech.name,
      d.priority,
      d.scheduled_date,
      d.scheduled_time,
      d.estimated_hours,
      latestPred?.risk_category ?? null,
      latestPred?.failure_probability ?? null,
      d.notes,
      now
    );

  logAudit({
    action: 'Inspection scheduled',
    category: 'Inspection',
    entity_type: 'inspection',
    entity_id: String(r.lastInsertRowid),
    machine_id: machine.machine_id,
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Scheduled ${d.priority} inspection for ${machine.name} with ${tech.name} on ${d.scheduled_date} at ${d.scheduled_time} (${d.estimated_hours}h).`,
  });

  res.status(201).json(db.prepare('SELECT * FROM inspections WHERE id = ?').get(Number(r.lastInsertRowid)));
});

router.patch('/inspections/:id/status', (req: Request, res: Response) => {
  const schema = z.object({ status: z.enum(['Pending', 'Scheduled', 'Completed']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid status.' });

  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM inspections WHERE id = ?').get(id) as
    | { id: number; machine_id: string; machine_name: string }
    | undefined;
  if (!existing) return res.status(404).json({ error: 'Inspection not found.' });

  const completedAt = parsed.data.status === 'Completed' ? new Date().toISOString() : null;
  db.prepare('UPDATE inspections SET status = ?, completed_at = ? WHERE id = ?').run(parsed.data.status, completedAt, id);

  logAudit({
    action: parsed.data.status === 'Completed' ? 'Inspection completed' : 'Inspection updated',
    category: 'Inspection',
    entity_type: 'inspection',
    entity_id: String(id),
    machine_id: existing.machine_id,
    user_name: getSetting('default_user_name', 'Workshop Engineer'),
    details: `Updated inspection #${id} (${existing.machine_name}) status to ${parsed.data.status}.`,
  });

  res.json(db.prepare('SELECT * FROM inspections WHERE id = ?').get(id));
});

// ======================= ANALYTICS =======================
router.get('/analytics', (_req: Request, res: Response) => {
  const db = getDb();

  // Machine-wise risk comparison
  const machineRisk = db
    .prepare(
      `SELECT m.machine_id, m.name, m.machine_type, p.failure_probability, p.risk_category, p.tool_wear_min
       FROM machines m
       LEFT JOIN (
         SELECT p1.* FROM predictions p1
         INNER JOIN (SELECT machine_id, MAX(id) AS max_id FROM predictions GROUP BY machine_id) l
         ON p1.id = l.max_id
       ) p ON m.machine_id = p.machine_id
       ORDER BY COALESCE(p.failure_probability, -1) DESC`
    )
    .all();

  // Model comparison (latest run group)
  const latestGroup = db.prepare('SELECT run_group_id FROM model_runs ORDER BY id DESC LIMIT 1').get() as
    | { run_group_id: string }
    | undefined;
  const modelComparison = latestGroup
    ? db
        .prepare('SELECT model_name, version, accuracy, precision, recall, f1_score, roc_auc FROM model_runs WHERE run_group_id = ? ORDER BY id ASC')
        .all(latestGroup.run_group_id)
    : [];

  // Dataset failure modes & sensor trends
  const selectedDataset = db.prepare('SELECT id, name, total_rows, failure_count FROM datasets WHERE is_selected = 1 ORDER BY id DESC LIMIT 1').get() as
    | { id: number; name: string; total_rows: number; failure_count: number }
    | undefined;

  let failureModes: Array<{ mode: string; label: string; count: number }> = [];
  let sensorTrends: Array<{ bin: string; avg_air_temp: number; avg_process_temp: number; avg_torque: number; avg_wear: number; failures: number }> = [];

  if (selectedDataset) {
    const modeRow = db
      .prepare(
        `SELECT SUM(twf) AS twf, SUM(hdf) AS hdf, SUM(pwf) AS pwf, SUM(osf) AS osf, SUM(rnf) AS rnf
         FROM dataset_records WHERE dataset_id = ?`
      )
      .get(selectedDataset.id) as { twf: number; hdf: number; pwf: number; osf: number; rnf: number };
    failureModes = [
      { mode: 'TWF', label: 'Tool Wear Failure', count: Number(modeRow.twf || 0) },
      { mode: 'HDF', label: 'Heat Dissipation Failure', count: Number(modeRow.hdf || 0) },
      { mode: 'PWF', label: 'Power Failure', count: Number(modeRow.pwf || 0) },
      { mode: 'OSF', label: 'Overstrain Failure', count: Number(modeRow.osf || 0) },
      { mode: 'RNF', label: 'Random Failure', count: Number(modeRow.rnf || 0) },
    ];

    const records = db
      .prepare('SELECT air_temp_k, process_temp_k, torque_nm, tool_wear_min, machine_failure FROM dataset_records WHERE dataset_id = ? ORDER BY id ASC')
      .all(selectedDataset.id) as Array<{
      air_temp_k: number;
      process_temp_k: number;
      torque_nm: number;
      tool_wear_min: number;
      machine_failure: number;
    }>;

    const bins = 12;
    const size = Math.max(1, Math.ceil(records.length / bins));
    for (let i = 0; i < bins; i++) {
      const slice = records.slice(i * size, (i + 1) * size);
      if (slice.length === 0) break;
      sensorTrends.push({
        bin: `S${i + 1}`,
        avg_air_temp: Number((slice.reduce((a, r) => a + r.air_temp_k, 0) / slice.length).toFixed(1)),
        avg_process_temp: Number((slice.reduce((a, r) => a + r.process_temp_k, 0) / slice.length).toFixed(1)),
        avg_torque: Number((slice.reduce((a, r) => a + r.torque_nm, 0) / slice.length).toFixed(1)),
        avg_wear: Number((slice.reduce((a, r) => a + r.tool_wear_min, 0) / slice.length).toFixed(0)),
        failures: slice.reduce((a, r) => a + r.machine_failure, 0),
      });
    }
  }

  // Honest False Alarms/Day calculation from actual prediction + verified outcome records
  const verifiedPreds = db
    .prepare('SELECT risk_category, actual_outcome, created_at FROM predictions WHERE actual_outcome IS NOT NULL')
    .all() as Array<{ risk_category: string; actual_outcome: number; created_at: string }>;

  let falseAlarmsPerDay: { available: boolean; value: number | null; false_alarms: number; days_observed: number; verified_records: number; note: string };
  if (verifiedPreds.length < 3) {
    falseAlarmsPerDay = {
      available: false,
      value: null,
      false_alarms: 0,
      days_observed: 0,
      verified_records: verifiedPreds.length,
      note: 'Insufficient data — record at least 3 actual prediction outcomes to calculate false alarms/day.',
    };
  } else {
    const falseAlarms = verifiedPreds.filter(
      (p) => (p.risk_category === 'High' || p.risk_category === 'Critical') && p.actual_outcome === 0
    ).length;
    const uniqueDays = new Set(verifiedPreds.map((p) => p.created_at.slice(0, 10))).size || 1;
    falseAlarmsPerDay = {
      available: true,
      value: Number((falseAlarms / uniqueDays).toFixed(2)),
      false_alarms: falseAlarms,
      days_observed: uniqueDays,
      verified_records: verifiedPreds.length,
      note: `Calculated from ${verifiedPreds.length} outcome-verified predictions across ${uniqueDays} observed day(s).`,
    };
  }

  // Inspection statistics
  const inspStats = db
    .prepare('SELECT status, COUNT(*) AS count FROM inspections GROUP BY status')
    .all() as Array<{ status: string; count: number }>;

  res.json({
    machine_risk: machineRisk,
    model_comparison: modelComparison,
    failure_modes: failureModes,
    sensor_trends: sensorTrends,
    dataset_name: selectedDataset?.name ?? null,
    false_alarms_per_day: falseAlarmsPerDay,
    inspection_stats: inspStats,
  });
});

// ======================= AUDIT LOGS =======================
router.get('/audit-logs', (req: Request, res: Response) => {
  const db = getDb();
  const category = String(req.query.category || '').trim();
  const search = String(req.query.search || '').trim().toLowerCase();
  const rows = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 300').all() as Array<Record<string, unknown>>;
  const filtered = rows.filter((r) => {
    if (category && category !== 'All' && r.category !== category) return false;
    if (search) {
      const hay = `${r.action} ${r.category} ${r.machine_id || ''} ${r.user_name} ${r.details}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
  res.json(filtered);
});

// ======================= SETTINGS =======================
router.get('/settings', (_req: Request, res: Response) => {
  const db = getDb();
  const rows = db.prepare('SELECT key, value, updated_at FROM settings').all() as Array<{
    key: string;
    value: string;
    updated_at: string;
  }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  res.json(map);
});

router.put('/settings', (req: Request, res: Response) => {
  const schema = z.object({
    threshold_medium: z.number().min(0.05).max(0.9),
    threshold_high: z.number().min(0.1).max(0.95),
    threshold_critical: z.number().min(0.2).max(0.99),
    event_horizon_hours: z.number().int().min(4).max(168),
    default_user_name: z.string().trim().min(2).max(80),
    default_technician_capacity_hours: z.number().min(1).max(48),
    organization_name: z.string().trim().min(2).max(120),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings.' });
  }
  const d = parsed.data;
  if (!(d.threshold_medium < d.threshold_high && d.threshold_high < d.threshold_critical)) {
    return res.status(400).json({ error: 'Risk thresholds must satisfy: Medium < High < Critical.' });
  }

  for (const [k, v] of Object.entries(d)) {
    setSetting(k, String(v));
  }

  logAudit({
    action: 'Settings updated',
    category: 'Settings',
    user_name: d.default_user_name,
    details: `Updated risk thresholds (Med=${d.threshold_medium}, High=${d.threshold_high}, Crit=${d.threshold_critical}), horizon=${d.event_horizon_hours}h, daily capacity=${d.default_technician_capacity_hours}h.`,
  });

  res.json({ saved: true, settings: d });
});

router.post('/settings/reset-demo', (_req: Request, res: Response) => {
  seedDatabaseIfEmpty(true);
  ensureInitialModelsAndPredictions();
  res.json({ reset: true });
});

// ======================= REPORT DATA ENDPOINT =======================
router.get('/reports/:type', (req: Request, res: Response) => {
  const db = getDb();
  const type = req.params.type;
  switch (type) {
    case 'machines':
      return res.json({
        title: 'Workshop Machine Health Report',
        generated_at: new Date().toISOString(),
        rows: db.prepare('SELECT machine_id, name, machine_type, location, installation_date, status, has_failure_history, last_maintenance_date, is_demo FROM machines ORDER BY machine_id ASC').all(),
      });
    case 'predictions':
      return res.json({
        title: 'Failure Prediction History Report',
        generated_at: new Date().toISOString(),
        rows: db.prepare('SELECT id, machine_id, machine_name, machine_type, product_type, air_temp_k, process_temp_k, rotational_speed_rpm, torque_nm, tool_wear_min, failure_probability, risk_category, model_name, model_version, actual_outcome, overridden, override_risk_category, override_reason, created_at FROM predictions ORDER BY id DESC').all(),
      });
    case 'evaluation':
      return res.json({
        title: 'ML Model Evaluation Report',
        generated_at: new Date().toISOString(),
        rows: db.prepare('SELECT version, model_name, dataset_name, split_strategy, train_samples, test_samples, accuracy, precision, recall, f1_score, roc_auc, is_active, created_at FROM model_runs ORDER BY id DESC').all(),
      });
    case 'maintenance':
      return res.json({
        title: 'Workshop Maintenance History Report',
        generated_at: new Date().toISOString(),
        rows: db.prepare('SELECT id, machine_id, machine_name, maintenance_date, maintenance_type, technician_name, parts_replaced, reset_wear_counter, status_after, notes FROM maintenance_records ORDER BY maintenance_date DESC').all(),
      });
    case 'inspections':
      return res.json({
        title: 'Inspection Schedule & History Report',
        generated_at: new Date().toISOString(),
        rows: db.prepare('SELECT id, machine_id, machine_name, technician_name, priority, scheduled_date, scheduled_time, estimated_hours, risk_category, failure_probability, status, notes, completed_at FROM inspections ORDER BY scheduled_date DESC').all(),
      });
    case 'datasets':
      return res.json({
        title: 'Dataset Validation Report',
        generated_at: new Date().toISOString(),
        rows: db.prepare('SELECT id, name, filename, source_type, total_rows, valid_rows, missing_values_count, duplicate_rows_count, failed_rows_count, failure_count, is_demo, created_at FROM datasets ORDER BY id DESC').all(),
      });
    default:
      return res.status(404).json({ error: 'Unknown report type.' });
  }
});

// Ensure model dir exists reference used
if (!fs.existsSync(MODELS_DIR)) {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
}
export default router;
