import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Play, RotateCcw, ShieldAlert } from 'lucide-react';
import { apiRequest, formatDateTime, formatPct } from '../lib/api';
import {
  EmptyState,
  Modal,
  NoticeBanner,
  Panel,
  PanelHeader,
  RiskLabel,
} from '../components/UiPrimitives';
import type { DatasetItem, Machine, ModelRun, PredictionRecord, RiskCategory } from '../types';

interface ReplayResult {
  mode: string;
  dataset_name: string;
  model_name: string;
  model_version: string;
  threshold_used: number;
  offset: number;
  limit: number;
  total_available: number;
  summary: { tp: number; tn: number; fp: number; fn: number; accuracy: number };
  results: Array<{
    record_id: number;
    udi: number | null;
    product_id: string | null;
    product_type: string;
    air_temp_k: number;
    process_temp_k: number;
    rotational_speed_rpm: number;
    torque_nm: number;
    tool_wear_min: number;
    actual_failure: number;
    predicted_probability: number;
    predicted_risk: string;
    predicted_binary: number;
    correct: boolean;
  }>;
}

export function PredictionPage() {
  const [mode, setMode] = useState<'single' | 'replay'>('single');
  const [machines, setMachines] = useState<Machine[]>([]);
  const [models, setModels] = useState<ModelRun[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [history, setHistory] = useState<PredictionRecord[]>([]);
  const [result, setResult] = useState<PredictionRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const [form, setForm] = useState({
    machine_id: '',
    model_run_id: '',
    product_type: 'L' as 'L' | 'M' | 'H',
    air_temp_k: '300.5',
    process_temp_k: '310.2',
    rotational_speed_rpm: '1420',
    torque_nm: '46.5',
    tool_wear_min: '185',
    post_maintenance_reset: false,
  });

  // Override modal state (NFR-03)
  const [overrideTarget, setOverrideTarget] = useState<PredictionRecord | null>(null);
  const [overrideRisk, setOverrideRisk] = useState<RiskCategory>('Low');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);

  // Offline replay state (NFR-03)
  const [replayDatasetId, setReplayDatasetId] = useState('');
  const [replayOffset, setReplayOffset] = useState(0);
  const [replayData, setReplayData] = useState<ReplayResult | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [mList, modelList, dsList, predList] = await Promise.all([
        apiRequest<Machine[]>('/api/machines'),
        apiRequest<ModelRun[]>('/api/models'),
        apiRequest<DatasetItem[]>('/api/datasets'),
        apiRequest<PredictionRecord[]>('/api/predictions?limit=40'),
      ]);
      setMachines(mList);
      setModels(modelList);
      setDatasets(dsList);
      setHistory(predList);

      if (mList.length > 0 && !form.machine_id) {
        setForm((prev) => ({ ...prev, machine_id: mList[0].machine_id }));
      }
      const activeM = modelList.find((x) => x.is_active) || modelList[0];
      if (activeM && !form.model_run_id) {
        setForm((prev) => ({ ...prev, model_run_id: String(activeM.id) }));
      }
      const selDs = dsList.find((d) => d.is_selected) || dsList[0];
      if (selDs && !replayDatasetId) {
        setReplayDatasetId(String(selDs.id));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load predictor context.');
    }
  }, [form.machine_id, form.model_run_id, replayDatasetId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const selectedMachine = machines.find((m) => m.machine_id === form.machine_id);
  const isCustomType = selectedMachine
    ? !['L', 'M', 'H', 'AI4I'].includes(selectedMachine.machine_type.toUpperCase())
    : false;

  const handlePredict = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setRunning(true);
    try {
      const pred = await apiRequest<PredictionRecord>('/api/predictions', {
        method: 'POST',
        body: JSON.stringify({
          machine_id: form.machine_id,
          model_run_id: form.model_run_id ? Number(form.model_run_id) : undefined,
          product_type: form.product_type,
          air_temp_k: Number(form.air_temp_k),
          process_temp_k: Number(form.process_temp_k),
          rotational_speed_rpm: Number(form.rotational_speed_rpm),
          torque_nm: Number(form.torque_nm),
          tool_wear_min: Number(form.tool_wear_min),
          post_maintenance_reset: form.post_maintenance_reset,
        }),
      });
      setResult(pred);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prediction failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleOverrideSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!overrideTarget) return;
    setOverrideError(null);
    try {
      await apiRequest(`/api/predictions/${overrideTarget.id}/override`, {
        method: 'POST',
        body: JSON.stringify({
          override_risk_category: overrideRisk,
          override_reason: overrideReason,
        }),
      });
      setOverrideTarget(null);
      setOverrideReason('');
      await loadAll();
      if (result?.id === overrideTarget.id) {
        setResult({
          ...result,
          overridden: true,
          override_risk_category: overrideRisk,
          override_reason: overrideReason,
        });
      }
    } catch (err) {
      setOverrideError(err instanceof Error ? err.message : 'Override failed.');
    }
  };

  const handleRecordOutcome = async (predId: number, outcome: 0 | 1) => {
    try {
      await apiRequest(`/api/predictions/${predId}/outcome`, {
        method: 'POST',
        body: JSON.stringify({ actual_outcome: outcome }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record outcome.');
    }
  };

  const runOfflineReplay = async (nextOffset = replayOffset) => {
    if (!replayDatasetId) return;
    setReplayLoading(true);
    setError(null);
    try {
      const data = await apiRequest<ReplayResult>('/api/predictions/replay', {
        method: 'POST',
        body: JSON.stringify({
          dataset_id: Number(replayDatasetId),
          model_run_id: form.model_run_id ? Number(form.model_run_id) : undefined,
          offset: nextOffset,
          limit: 20,
        }),
      });
      setReplayOffset(nextOffset);
      setReplayData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Offline replay failed.');
    } finally {
      setReplayLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Mode segmented toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-200/70 rounded-lg gap-1">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'single' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Interactive Prediction
          </button>
          <button
            type="button"
            onClick={() => setMode('replay')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'replay' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Offline Dataset Replay
          </button>
        </div>
        <span className="text-xs text-slate-500">
          Models execute locally against saved artifacts. No live sensor connectivity is claimed.
        </span>
      </div>

      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}

      {mode === 'single' ? (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Input Form */}
            <Panel className="lg:col-span-6">
              <PanelHeader
                title="Sensor Reading Input"
                description="Select a machine, choose the AI4I Product Type (L/M/H) separately, and enter sensor measurements"
              />
              <form onSubmit={handlePredict} className="p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block sm:col-span-2">
                    <span className="text-xs font-medium text-slate-700">Registered Machine *</span>
                    <select
                      required
                      value={form.machine_id}
                      onChange={(e) => setForm({ ...form, machine_id: e.target.value })}
                      className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      {machines.map((m) => (
                        <option key={m.machine_id} value={m.machine_id}>
                          {m.machine_id} — {m.name} ({m.machine_type})
                        </option>
                      ))}
                    </select>
                  </label>

                  {isCustomType && (
                    <div className="sm:col-span-2">
                      <NoticeBanner tone="warning" title="Scope notice:">
                        Experimental AI4I benchmark estimate — not validated for this machine category ({selectedMachine?.machine_type}).
                      </NoticeBanner>
                    </div>
                  )}

                  {selectedMachine && !selectedMachine.has_failure_history && (
                    <div className="sm:col-span-2">
                      <NoticeBanner tone="info" title="New machine (AT-02):">
                        No prior failure history recorded for {selectedMachine.name}. Predictions reflect general benchmark limits only.
                      </NoticeBanner>
                    </div>
                  )}

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">AI4I Product Type (Separate) *</span>
                    <select
                      value={form.product_type}
                      onChange={(e) => setForm({ ...form, product_type: e.target.value as 'L' | 'M' | 'H' })}
                      className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      <option value="L">L — Low quality variant</option>
                      <option value="M">M — Medium quality variant</option>
                      <option value="H">H — High quality variant</option>
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Trained Model Artifact</span>
                    <select
                      value={form.model_run_id}
                      onChange={(e) => setForm({ ...form, model_run_id: e.target.value })}
                      className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.model_name} ({m.version}){m.is_active ? ' — Active' : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Air Temperature (K)</span>
                    <input
                      type="number"
                      step="0.1"
                      min={250}
                      max={360}
                      required
                      value={form.air_temp_k}
                      onChange={(e) => setForm({ ...form, air_temp_k: e.target.value })}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Process Temperature (K)</span>
                    <input
                      type="number"
                      step="0.1"
                      min={250}
                      max={400}
                      required
                      value={form.process_temp_k}
                      onChange={(e) => setForm({ ...form, process_temp_k: e.target.value })}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Rotational Speed (RPM)</span>
                    <input
                      type="number"
                      step="1"
                      min={100}
                      max={6000}
                      required
                      value={form.rotational_speed_rpm}
                      onChange={(e) => setForm({ ...form, rotational_speed_rpm: e.target.value })}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Torque (Nm)</span>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      max={200}
                      required
                      value={form.torque_nm}
                      onChange={(e) => setForm({ ...form, torque_nm: e.target.value })}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </label>

                  <label className="block sm:col-span-2">
                    <span className="text-xs font-medium text-slate-700">Tool Wear (minutes)</span>
                    <input
                      type="number"
                      step="1"
                      min={0}
                      max={600}
                      required
                      disabled={form.post_maintenance_reset}
                      value={form.post_maintenance_reset ? '0' : form.tool_wear_min}
                      onChange={(e) => setForm({ ...form, tool_wear_min: e.target.value })}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:bg-slate-100"
                    />
                  </label>

                  <label className="sm:col-span-2 flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={form.post_maintenance_reset}
                      onChange={(e) => setForm({ ...form, post_maintenance_reset: e.target.checked })}
                      className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <span>
                      Apply post-maintenance reset boundary (AT-01) — evaluates tool wear from 0 min following service replacement.
                    </span>
                  </label>
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={running || models.length === 0}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] btn-primary-gradient disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {running ? 'Running Model...' : 'Run Prediction'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        air_temp_k: '302.9',
                        process_temp_k: '311.0',
                        rotational_speed_rpm: '1310',
                        torque_nm: '58.4',
                        tool_wear_min: '218',
                        post_maintenance_reset: false,
                      }))
                    }
                    className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-md"
                  >
                    Load High-Strain Sample
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        air_temp_k: '298.8',
                        process_temp_k: '309.5',
                        rotational_speed_rpm: '1620',
                        torque_nm: '33.0',
                        tool_wear_min: '24',
                        post_maintenance_reset: false,
                      }))
                    }
                    className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-md"
                  >
                    Load Nominal Sample
                  </button>
                </div>
              </form>
            </Panel>

            {/* Prediction Result */}
            <Panel className="lg:col-span-6">
              <PanelHeader
                title="Forecast Result & Factor Breakdown"
                description="Real inference output computed by the selected serialized ML artifact"
                action={
                  result && (
                    <button
                      type="button"
                      onClick={() => {
                        setOverrideTarget(result);
                        setOverrideRisk(result.overridden && result.override_risk_category ? result.override_risk_category : result.risk_category);
                        setOverrideError(null);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:text-sky-800 whitespace-nowrap"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Override Result
                    </button>
                  )
                }
              />
              {!result ? (
                <EmptyState
                  title="Awaiting sensor readings"
                  description="Enter sensor values on the left and click Run Prediction to compute failure probability and contributing factors."
                />
              ) : (
                <div className="p-5 space-y-5 text-xs">
                  {result.applicability_warning && (
                    <NoticeBanner tone="warning" title="Applicability disclaimer:">
                      {result.applicability_warning}
                    </NoticeBanner>
                  )}

                  <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-200">
                    <div>
                      <p className="text-slate-500">Estimated Failure Probability</p>
                      <p className="text-4xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                        {formatPct(result.failure_probability)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-slate-500 mb-1">Risk Category</p>
                      <RiskLabel risk={result.overridden && result.override_risk_category ? result.override_risk_category : result.risk_category} />
                      {result.overridden && (
                        <p className="text-[11px] text-slate-500 mt-1">
                          AI original: {result.risk_category} · Overridden by engineer
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Gradient risk spectrum bar with exact probability marker */}
                  <div>
                    <div className="relative h-3 w-full rounded-full bg-risk-spectrum">
                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-5 rounded-sm bg-[#0f2040] border-2 border-white shadow-md transition-all duration-300"
                        style={{ left: `${Math.min(98, Math.max(2, result.failure_probability * 100))}%` }}
                        aria-hidden="true"
                      />
                    </div>
                    <div className="flex justify-between text-[10px] font-mono text-slate-500 mt-2">
                      <span>0%</span>
                      <span>Low / Med</span>
                      <span>High</span>
                      <span>Critical</span>
                      <span>100%</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-md border border-slate-200">
                    <div>
                      <p className="text-slate-500">Model Used</p>
                      <p className="font-medium text-slate-900 mt-0.5">
                        {result.model_name} ({result.model_version})
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Timestamp</p>
                      <p className="font-mono text-slate-900 mt-0.5">{formatDateTime(result.created_at)}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Estimated Lead Time</p>
                      <p className="font-mono text-slate-900 mt-0.5">
                        {result.lead_time_hours ? `~${result.lead_time_hours} operating hours` : '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Alert Created</p>
                      <p className="text-slate-900 mt-0.5">
                        {result.alert_id ? `Alert #${result.alert_id}` : 'No alert required (Low risk)'}
                      </p>
                    </div>
                  </div>

                  <div>
                    <p className="font-semibold text-slate-900 mb-2">Important Contributing Features (Local Perturbation)</p>
                    <div className="space-y-2">
                      {result.contributing_features.map((cf) => (
                        <div key={cf.feature} className="flex items-center justify-between gap-3 py-1 border-b border-slate-100 last:border-0">
                          <div className="min-w-0">
                            <span className="font-medium text-slate-800">{cf.label}</span>
                            <span className="text-slate-500 font-mono ml-2">{cf.value}</span>
                          </div>
                          <span
                            className={`font-mono tabular-nums shrink-0 font-medium ${
                              cf.direction === 'increases'
                                ? 'text-red-700'
                                : cf.direction === 'decreases'
                                  ? 'text-emerald-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {cf.impact > 0 ? '+' : ''}
                            {(cf.impact * 100).toFixed(1)} pp
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200">
                    <p className="font-semibold text-slate-900">Recommended Inspection Action</p>
                    <p className="text-slate-600 mt-1 leading-relaxed">{result.recommended_action}</p>
                  </div>
                </div>
              )}
            </Panel>
          </div>

          {/* Prediction History */}
          <Panel className="overflow-hidden">
            <PanelHeader
              title={`Prediction History (${history.length})`}
              description="Record observed outcomes to compute verified false alarms per day, or log a human override with reason"
            />
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Machine</th>
                    <th className="py-2.5 px-4">Product</th>
                    <th className="py-2.5 px-4 text-right">Prob.</th>
                    <th className="py-2.5 px-4">AI / Final Risk</th>
                    <th className="py-2.5 px-4">Observed Outcome</th>
                    <th className="py-2.5 px-4 text-right">Override</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                        {formatDateTime(p.created_at)}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="font-medium text-slate-900">{p.machine_name}</span>
                        <span className="text-slate-400 ml-1.5 font-mono">{p.machine_id}</span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700">Type {p.product_type}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                        {formatPct(p.failure_probability)}
                      </td>
                      <td className="py-2.5 px-4">
                        <RiskLabel risk={p.overridden && p.override_risk_category ? p.override_risk_category : p.risk_category} />
                        {p.overridden && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Original: {p.risk_category} · Reason: {p.override_reason}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        {p.actual_outcome === 1 ? (
                          <span className="text-red-700 font-medium">Failure confirmed</span>
                        ) : p.actual_outcome === 0 ? (
                          <span className="text-emerald-700 font-medium">No failure</span>
                        ) : (
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRecordOutcome(p.id, 0)}
                              className="px-2 py-0.5 text-[11px] border border-slate-300 rounded hover:bg-emerald-50 hover:text-emerald-700"
                            >
                              Normal
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRecordOutcome(p.id, 1)}
                              className="px-2 py-0.5 text-[11px] border border-slate-300 rounded hover:bg-red-50 hover:text-red-700"
                            >
                              Failed
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setOverrideTarget(p);
                            setOverrideRisk(p.overridden && p.override_risk_category ? p.override_risk_category : p.risk_category);
                            setOverrideReason(p.override_reason || '');
                            setOverrideError(null);
                          }}
                          className="text-sky-700 hover:text-sky-800 font-medium whitespace-nowrap"
                        >
                          {p.overridden ? 'Update' : 'Override'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      ) : (
        /* Offline Replay Mode (NFR-03) */
        <Panel className="overflow-hidden">
          <PanelHeader
            title="Offline Sensor Replay Mode"
            description="Process previously uploaded AI4I CSV records through the trained model without live sensor connectivity"
          />
          <div className="p-5 border-b border-slate-200 flex flex-wrap items-end gap-4 bg-slate-50/50">
            <label className="flex-1 min-w-[220px] block">
              <span className="text-xs font-medium text-slate-700">Dataset to Replay</span>
              <select
                value={replayDatasetId}
                onChange={(e) => setReplayDatasetId(e.target.value)}
                className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
              >
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.valid_rows.toLocaleString()} rows)
                  </option>
                ))}
              </select>
            </label>
            <label className="w-64 block">
              <span className="text-xs font-medium text-slate-700">Model Artifact</span>
              <select
                value={form.model_run_id}
                onChange={(e) => setForm({ ...form, model_run_id: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.model_name} ({m.version})
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={replayLoading || !replayDatasetId}
              onClick={() => runOfflineReplay(0)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-md"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {replayLoading ? 'Replaying...' : 'Run Offline Replay'}
            </button>
          </div>

          {!replayData ? (
            <EmptyState
              title="Ready for offline replay"
              description="Click Run Offline Replay to score a batch of stored historical sensor records and compare predictions against ground truth."
            />
          ) : (
            <div>
              <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-slate-600">
                  Batch {replayData.offset + 1}–{replayData.offset + replayData.results.length} of {replayData.total_available.toLocaleString()}
                  <span aria-hidden="true"> · </span>
                  Model: <strong className="text-slate-900">{replayData.model_name}</strong> ({replayData.model_version})
                  <span aria-hidden="true"> · </span>
                  Accuracy: <span className="font-mono font-semibold text-slate-900">{formatPct(replayData.summary.accuracy)}</span>
                  <span aria-hidden="true"> · </span>
                  TP={replayData.summary.tp} FP={replayData.summary.fp} FN={replayData.summary.fn} TN={replayData.summary.tn}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={replayData.offset === 0 || replayLoading}
                    onClick={() => runOfflineReplay(Math.max(0, replayData.offset - 20))}
                    className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40"
                  >
                    Prev 20
                  </button>
                  <button
                    type="button"
                    disabled={replayData.offset + 20 >= replayData.total_available || replayLoading}
                    onClick={() => runOfflineReplay(replayData.offset + 20)}
                    className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40"
                  >
                    Next 20
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead className="bg-slate-50 border-b border-slate-200 font-sans text-slate-500 font-medium">
                    <tr>
                      <th className="py-2 px-3">UDI</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3 text-right">Torque</th>
                      <th className="py-2 px-3 text-right">Speed</th>
                      <th className="py-2 px-3 text-right">Wear</th>
                      <th className="py-2 px-3 text-right">Pred. Prob</th>
                      <th className="py-2 px-3 font-sans">Risk</th>
                      <th className="py-2 px-3 text-center font-sans">Actual</th>
                      <th className="py-2 px-3 font-sans">Match</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {replayData.results.map((r) => (
                      <tr key={r.record_id} className={r.actual_failure === 1 ? 'bg-red-50/40' : ''}>
                        <td className="py-2 px-3 text-slate-600">{r.udi ?? r.record_id}</td>
                        <td className="py-2 px-3">{r.product_type}</td>
                        <td className="py-2 px-3 text-right">{r.torque_nm.toFixed(1)}</td>
                        <td className="py-2 px-3 text-right">{r.rotational_speed_rpm}</td>
                        <td className="py-2 px-3 text-right">{r.tool_wear_min}</td>
                        <td className="py-2 px-3 text-right font-semibold">{formatPct(r.predicted_probability)}</td>
                        <td className="py-2 px-3 font-sans"><RiskLabel risk={r.predicted_risk} /></td>
                        <td className="py-2 px-3 text-center font-sans font-medium">
                          {r.actual_failure === 1 ? <span className="text-red-700">Failure</span> : <span className="text-slate-500">Normal</span>}
                        </td>
                        <td className="py-2 px-3 font-sans font-medium">
                          {r.correct ? <span className="text-emerald-700">Correct</span> : <span className="text-amber-700">Mismatch</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Panel>
      )}

      {/* Human Override Modal */}
      <Modal
        open={Boolean(overrideTarget)}
        title={`Human Override — Prediction #${overrideTarget?.id || ''}`}
        onClose={() => setOverrideTarget(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleOverrideSubmit} className="space-y-4">
          {overrideError && <NoticeBanner tone="danger">{overrideError}</NoticeBanner>}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
            Original AI Result (preserved):{' '}
            <strong className="text-slate-900">
              {overrideTarget?.risk_category} ({formatPct(overrideTarget?.failure_probability)})
            </strong>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Override Risk Classification</span>
            <select
              value={overrideRisk}
              onChange={(e) => setOverrideRisk(e.target.value as RiskCategory)}
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            >
              <option value="Low">Low</option>
              <option value="Medium">Medium</option>
              <option value="High">High</option>
              <option value="Critical">Critical</option>
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Override Reason *</span>
            <textarea
              required
              minLength={5}
              rows={3}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Explain why an engineer is overriding this AI estimate..."
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOverrideTarget(null)}
              className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md"
            >
              Record Override
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
