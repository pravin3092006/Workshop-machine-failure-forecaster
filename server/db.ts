import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { generateDemoAI4IRows } from './sampleData.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const MODELS_DIR = path.join(DATA_DIR, 'models');
const DB_PATH = path.join(DATA_DIR, 'workshop.sqlite');

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(MODELS_DIR)) {
    fs.mkdirSync(MODELS_DIR, { recursive: true });
  }

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  dbInstance = db;
  return db;
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS machines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      machine_type TEXT NOT NULL,
      location TEXT NOT NULL,
      installation_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Operational',
      description TEXT DEFAULT '',
      has_failure_history INTEGER NOT NULL DEFAULT 0,
      last_maintenance_date TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS datasets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      filename TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'uploaded',
      total_rows INTEGER NOT NULL,
      valid_rows INTEGER NOT NULL,
      missing_values_count INTEGER NOT NULL DEFAULT 0,
      duplicate_rows_count INTEGER NOT NULL DEFAULT 0,
      failed_rows_count INTEGER NOT NULL DEFAULT 0,
      failure_count INTEGER NOT NULL DEFAULT 0,
      validation_errors_json TEXT NOT NULL DEFAULT '[]',
      columns_json TEXT NOT NULL DEFAULT '[]',
      is_selected INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dataset_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dataset_id INTEGER NOT NULL,
      udi INTEGER,
      product_id TEXT,
      product_type TEXT NOT NULL,
      air_temp_k REAL NOT NULL,
      process_temp_k REAL NOT NULL,
      rotational_speed_rpm REAL NOT NULL,
      torque_nm REAL NOT NULL,
      tool_wear_min REAL NOT NULL,
      machine_failure INTEGER NOT NULL,
      twf INTEGER DEFAULT 0,
      hdf INTEGER DEFAULT 0,
      pwf INTEGER DEFAULT 0,
      osf INTEGER DEFAULT 0,
      rnf INTEGER DEFAULT 0,
      FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_dataset_records_dataset_id ON dataset_records(dataset_id);

    CREATE TABLE IF NOT EXISTS model_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_group_id TEXT NOT NULL,
      model_key TEXT NOT NULL,
      model_name TEXT NOT NULL,
      version TEXT NOT NULL,
      dataset_id INTEGER NOT NULL,
      dataset_name TEXT NOT NULL,
      split_strategy TEXT NOT NULL,
      test_size REAL NOT NULL,
      random_seed INTEGER NOT NULL,
      train_samples INTEGER NOT NULL,
      test_samples INTEGER NOT NULL,
      positive_test_samples INTEGER NOT NULL,
      hyperparams_json TEXT NOT NULL,
      features_used_json TEXT NOT NULL,
      excluded_features_json TEXT NOT NULL,
      accuracy REAL NOT NULL,
      precision REAL NOT NULL,
      recall REAL NOT NULL,
      f1_score REAL NOT NULL,
      roc_auc REAL,
      confusion_matrix_json TEXT NOT NULL,
      roc_curve_json TEXT NOT NULL,
      feature_importance_json TEXT NOT NULL,
      artifact_path TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      training_duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id TEXT NOT NULL,
      machine_name TEXT NOT NULL,
      machine_type TEXT NOT NULL,
      product_type TEXT NOT NULL,
      air_temp_k REAL NOT NULL,
      process_temp_k REAL NOT NULL,
      rotational_speed_rpm REAL NOT NULL,
      torque_nm REAL NOT NULL,
      tool_wear_min REAL NOT NULL,
      post_maintenance_reset INTEGER NOT NULL DEFAULT 0,
      failure_probability REAL NOT NULL,
      risk_category TEXT NOT NULL,
      model_run_id INTEGER,
      model_name TEXT NOT NULL,
      model_version TEXT NOT NULL,
      contributing_features_json TEXT NOT NULL,
      recommended_action TEXT NOT NULL,
      applicability_warning TEXT,
      lead_time_hours INTEGER,
      source TEXT NOT NULL DEFAULT 'manual',
      actual_outcome INTEGER,
      outcome_recorded_at TEXT,
      overridden INTEGER NOT NULL DEFAULT 0,
      override_risk_category TEXT,
      override_reason TEXT,
      override_by TEXT,
      override_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prediction_id INTEGER,
      machine_id TEXT NOT NULL,
      machine_name TEXT NOT NULL,
      risk_category TEXT NOT NULL,
      failure_probability REAL NOT NULL,
      lead_time_hours INTEGER,
      confidence_note TEXT,
      key_factors TEXT,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Open',
      acknowledged_by TEXT,
      acknowledged_at TEXT,
      resolved_by TEXT,
      resolved_at TEXT,
      resolution_note TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS maintenance_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id TEXT NOT NULL,
      machine_name TEXT NOT NULL,
      maintenance_date TEXT NOT NULL,
      maintenance_type TEXT NOT NULL,
      technician_name TEXT NOT NULL,
      notes TEXT NOT NULL,
      parts_replaced TEXT DEFAULT '',
      reset_wear_counter INTEGER NOT NULL DEFAULT 1,
      status_after TEXT NOT NULL DEFAULT 'Operational',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS technicians (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      specialty TEXT NOT NULL,
      available_hours_per_day REAL NOT NULL DEFAULT 8,
      is_available INTEGER NOT NULL DEFAULT 1,
      shift TEXT NOT NULL DEFAULT 'Day Shift'
    );

    CREATE TABLE IF NOT EXISTS inspections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id TEXT NOT NULL,
      machine_name TEXT NOT NULL,
      technician_id INTEGER,
      technician_name TEXT NOT NULL,
      priority TEXT NOT NULL,
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      estimated_hours REAL NOT NULL DEFAULT 2.0,
      risk_category TEXT,
      failure_probability REAL,
      status TEXT NOT NULL DEFAULT 'Scheduled',
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      category TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      machine_id TEXT,
      user_name TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Engineer',
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
  `);
}

export function getSetting(key: string, fallback: string): string {
  const db = getDb();
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run(key, value, now);
}

export function logAudit(params: {
  action: string;
  category: string;
  entity_type?: string;
  entity_id?: string;
  machine_id?: string;
  user_name?: string;
  details: string;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_logs (action, category, entity_type, entity_id, machine_id, user_name, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.action,
    params.category,
    params.entity_type ?? null,
    params.entity_id ?? null,
    params.machine_id ?? null,
    params.user_name ?? 'Workshop Engineer',
    params.details,
    new Date().toISOString()
  );
}

export function generateNextMachineId(): string {
  const db = getDb();
  const rows = db.prepare('SELECT machine_id FROM machines').all() as Array<{ machine_id: string }>;
  let maxNum = 0;
  for (const r of rows) {
    const match = /^MCH-(\d+)$/.exec(r.machine_id);
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `MCH-${String(maxNum + 1).padStart(4, '0')}`;
}

export function seedDatabaseIfEmpty(forceReset = false) {
  const db = getDb();
  if (forceReset) {
    db.exec(`
      DELETE FROM alerts;
      DELETE FROM inspections;
      DELETE FROM maintenance_records;
      DELETE FROM predictions;
      DELETE FROM model_runs;
      DELETE FROM dataset_records;
      DELETE FROM datasets;
      DELETE FROM machines;
      DELETE FROM technicians;
      DELETE FROM audit_logs;
    `);
    // Clear old model artifact files
    if (fs.existsSync(MODELS_DIR)) {
      for (const file of fs.readdirSync(MODELS_DIR)) {
        if (file.endsWith('.json')) {
          try {
            fs.unlinkSync(path.join(MODELS_DIR, file));
          } catch {
            // ignore unlink errors
          }
        }
      }
    }
  }

  const machineCount = (db.prepare('SELECT COUNT(*) AS cnt FROM machines').get() as { cnt: number }).cnt;
  const datasetCount = (db.prepare('SELECT COUNT(*) AS cnt FROM datasets').get() as { cnt: number }).cnt;
  const now = new Date();
  const iso = (daysOffset: number, hour = 9) => {
    const d = new Date(now.getTime() + daysOffset * 86400000);
    d.setHours(hour, 15, 0, 0);
    return d.toISOString();
  };
  const dateStr = (daysOffset: number) => {
    const d = new Date(now.getTime() + daysOffset * 86400000);
    return d.toISOString().slice(0, 10);
  };

  // Seed default settings if absent
  const defaultSettings: Record<string, string> = {
    threshold_medium: '0.25',
    threshold_high: '0.50',
    threshold_critical: '0.75',
    event_horizon_hours: '24',
    default_user_name: 'Workshop Engineer',
    default_technician_capacity_hours: '16',
    organization_name: 'Cybernaut Training Workshop — Lab ML-10',
  };
  for (const [k, v] of Object.entries(defaultSettings)) {
    const existing = db.prepare('SELECT key FROM settings WHERE key = ?').get(k);
    if (!existing) setSetting(k, v);
  }

  if (machineCount === 0) {
    const insertMachine = db.prepare(`
      INSERT INTO machines (machine_id, name, machine_type, location, installation_date, status, description, has_failure_history, last_maintenance_date, is_demo, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const demoMachines = [
      ['MCH-0001', 'Chain Machine Alpha', 'Chain', 'Bay A — Line 1', '2022-03-14', 'Operational', 'Heavy-duty roller chain assembly drive unit with variable torque load. (Demo record)', 1, dateStr(-12)],
      ['MCH-0002', 'CNC Milling Center M2', 'Milling', 'Bay A — Line 2', '2021-08-22', 'At Risk', '3-axis vertical milling center used for alloy bracket machining. (Demo record)', 1, dateStr(-38)],
      ['MCH-0003', 'Wood Router Unit W1', 'Wood', 'Bay B — Timber Cell', '2023-01-19', 'Operational', 'High-speed wood shaping router with dust extraction manifold. (Demo record)', 0, dateStr(-19)],
      ['MCH-0004', 'Radial Drilling Press D4', 'Drilling', 'Bay B — Line 3', '2020-11-05', 'Needs Inspection', 'Industrial radial drilling column with coolant circulation pump. (Demo record)', 1, dateStr(-54)],
      ['MCH-0005', 'Precision Lathe L7', 'Lathe', 'Bay C — Turning Cell', '2022-06-30', 'Operational', 'CNC chuck lathe handling steel and brass turning runs. (Demo record)', 1, dateStr(-8)],
      ['MCH-0006', 'Surface Grinder G2', 'Grinding', 'Bay C — Finishing', '2025-11-02', 'Operational', 'Newly commissioned surface grinder with no prior failure history (AT-02 example). (Demo record)', 0, null],
      ['MCH-0007', 'Hydraulic Press H3', 'Stamping', 'Bay D — Forming', '2019-09-10', 'Maintenance', '60-ton forming press currently scheduled for seal inspection. (Demo record)', 1, dateStr(-2)],
      ['MCH-0008', 'Industrial Band Saw B1', 'Cutting', 'Bay B — Timber Cell', '2023-05-12', 'Operational', 'Automated billet and timber band saw with tension sensor. (Demo record)', 0, dateStr(-27)],
    ] as const;

    for (const m of demoMachines) {
      insertMachine.run(...m, iso(-90), iso(-2));
    }

    const insertTech = db.prepare(`
      INSERT INTO technicians (name, specialty, available_hours_per_day, is_available, shift)
      VALUES (?, ?, ?, ?, ?)
    `);
    insertTech.run('Arjun Mehta', 'CNC & Rotating Machinery', 8, 1, 'Day Shift');
    insertTech.run('Priya Nair', 'Thermal & Electrical Diagnostics', 6, 1, 'Day Shift');
    insertTech.run('Karthik Subramanian', 'Hydraulics & Structural Drive', 8, 1, 'Evening Shift');
    insertTech.run('Divya Krishnan', 'Tooling & Preventive Maintenance', 4, 0, 'On Leave');

    const insertMaint = db.prepare(`
      INSERT INTO maintenance_records (machine_id, machine_name, maintenance_date, maintenance_type, technician_name, notes, parts_replaced, reset_wear_counter, status_after, is_demo, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    insertMaint.run('MCH-0001', 'Chain Machine Alpha', dateStr(-12), 'Preventive Service', 'Arjun Mehta', 'Lubricated chain drive, verified bearing alignment, replaced worn tensioner pin. Wear baseline reset.', 'Tensioner Pin Kit TP-22', 1, 'Operational', iso(-12));
    insertMaint.run('MCH-0005', 'Precision Lathe L7', dateStr(-8), 'Tool Replacement', 'Priya Nair', 'Replaced carbide insert set after approaching 205 min tool wear window.', 'Carbide Inserts CNMG-432 (x4)', 1, 'Operational', iso(-8));
    insertMaint.run('MCH-0007', 'Hydraulic Press H3', dateStr(-2), 'Corrective Repair', 'Karthik Subramanian', 'Pressure drop detected on secondary valve. Replaced seal assembly and scheduled load test.', 'Hydraulic Seal Pack HS-60', 1, 'Maintenance', iso(-2));
    insertMaint.run('MCH-0002', 'CNC Milling Center M2', dateStr(-38), 'Calibration', 'Arjun Mehta', 'Spindle runout calibrated to 0.008 mm; thermal drift logged for follow-up.', 'None', 0, 'At Risk', iso(-38));

    const insertInsp = db.prepare(`
      INSERT INTO inspections (machine_id, machine_name, technician_id, technician_name, priority, scheduled_date, scheduled_time, estimated_hours, risk_category, failure_probability, status, notes, is_demo, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    insertInsp.run('MCH-0004', 'Radial Drilling Press D4', 1, 'Arjun Mehta', 'High', dateStr(1), '10:00', 2.5, 'High', 0.68, 'Scheduled', 'Verify coolant flow, spindle torque draw, and tool wear boundary.', iso(-1), null);
    insertInsp.run('MCH-0002', 'CNC Milling Center M2', 2, 'Priya Nair', 'Critical', dateStr(0), '14:30', 3.0, 'Critical', 0.81, 'Pending', 'Immediate thermal & overstrain diagnostic recommended before next batch.', iso(0), null);
    insertInsp.run('MCH-0007', 'Hydraulic Press H3', 3, 'Karthik Subramanian', 'Medium', dateStr(2), '09:30', 2.0, 'Medium', 0.39, 'Scheduled', 'Post-repair pressure verification check.', iso(-1), null);
    insertInsp.run('MCH-0001', 'Chain Machine Alpha', 1, 'Arjun Mehta', 'Low', dateStr(-10), '11:00', 1.5, 'Low', 0.08, 'Completed', 'Routine post-service clearance passed within normal limits.', iso(-11), iso(-10));
    insertInsp.run('MCH-0005', 'Precision Lathe L7', 2, 'Priya Nair', 'Low', dateStr(-6), '15:00', 1.5, 'Low', 0.11, 'Completed', 'Verified carbide insert seating and baseline vibration.', iso(-7), iso(-6));
  }

  const smallDemo = db
    .prepare("SELECT id FROM datasets WHERE source_type = 'demo_synthetic' AND total_rows < 10000")
    .get() as { id: number } | undefined;

  if (datasetCount === 0 || smallDemo) {
    if (smallDemo) {
      db.prepare('DELETE FROM datasets WHERE id = ?').run(smallDemo.id);
      // Clear initial demo predictions/alerts tied to the superseded 1,600-row demo model so they regenerate from 10k model
      db.prepare('DELETE FROM alerts WHERE is_demo = 1').run();
      db.prepare('DELETE FROM predictions WHERE is_demo = 1').run();
    }
    const demoRows = generateDemoAI4IRows(10000, 42026);
    const failureCount = demoRows.filter((r) => r.machine_failure === 1).length;
    const cols = [
      'UDI',
      'Product ID',
      'Type',
      'Air temperature [K]',
      'Process temperature [K]',
      'Rotational speed [rpm]',
      'Torque [Nm]',
      'Tool wear [min]',
      'Machine failure',
      'TWF',
      'HDF',
      'PWF',
      'OSF',
      'RNF',
    ];

    const res = db
      .prepare(
        `INSERT INTO datasets (name, filename, source_type, total_rows, valid_rows, missing_values_count, duplicate_rows_count, failed_rows_count, failure_count, validation_errors_json, columns_json, is_selected, is_demo, created_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, '[]', ?, 1, 1, ?)`
      )
      .run(
        'AI4I 2020 Synthetic Benchmark (Full 10,000 Rows — Demo)',
        'ai4i2020_demo_benchmark_10000.csv',
        'demo_synthetic',
        demoRows.length,
        demoRows.length,
        failureCount,
        JSON.stringify(cols),
        iso(-5)
      );

    const datasetId = Number(res.lastInsertRowid);
    const insertRec = db.prepare(`
      INSERT INTO dataset_records (dataset_id, udi, product_id, product_type, air_temp_k, process_temp_k, rotational_speed_rpm, torque_nm, tool_wear_min, machine_failure, twf, hdf, pwf, osf, rnf)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.exec('BEGIN TRANSACTION;');
    try {
      for (const r of demoRows) {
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
      action: 'Demo dataset loaded (10,000 rows)',
      category: 'System',
      entity_type: 'dataset',
      entity_id: String(datasetId),
      user_name: 'System Seeder',
      details: `Loaded ${demoRows.length.toLocaleString()} synthetic AI4I 2020 benchmark rows (${failureCount.toLocaleString()} failures) into SQLite.`,
    });
  }
}
