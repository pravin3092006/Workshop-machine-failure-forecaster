import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Cpu, ShieldCheck } from 'lucide-react';
import { apiRequest, formatDateTime, formatPct } from '../lib/api';
import { NoticeBanner, Panel, PanelHeader } from '../components/UiPrimitives';
import type { DatasetItem, ModelRun, PageId } from '../types';

export function TrainingPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [models, setModels] = useState<ModelRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [training, setTraining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [config, setConfig] = useState({
    dataset_id: '',
    split_strategy: 'stratified' as 'stratified' | 'time_ordered',
    test_size: 0.2,
    random_seed: 42,
    rf_trees: 35,
    rf_max_depth: 7,
    gb_estimators: 45,
    gb_learning_rate: 0.12,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ds, m] = await Promise.all([
        apiRequest<DatasetItem[]>('/api/datasets'),
        apiRequest<ModelRun[]>('/api/models'),
      ]);
      setDatasets(ds);
      setModels(m);
      const sel = ds.find((d) => d.is_selected) || ds[0];
      if (sel && !config.dataset_id) {
        setConfig((prev) => ({ ...prev, dataset_id: String(sel.id) }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load training resources.');
    } finally {
      setLoading(false);
    }
  }, [config.dataset_id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleTrain = async (e: FormEvent) => {
    e.preventDefault();
    if (!config.dataset_id) return;
    setTraining(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{
        run_group_id: string;
        version_tag: string;
        train_samples: number;
        test_samples: number;
        best_model_key: string;
      }>('/api/models/train', {
        method: 'POST',
        body: JSON.stringify({
          dataset_id: Number(config.dataset_id),
          split_strategy: config.split_strategy,
          test_size: Number(config.test_size),
          random_seed: Number(config.random_seed),
          rf_trees: Number(config.rf_trees),
          rf_max_depth: Number(config.rf_max_depth),
          gb_estimators: Number(config.gb_estimators),
          gb_learning_rate: Number(config.gb_learning_rate),
        }),
      });
      setSuccessMsg(
        `Training completed (${res.version_tag}): ${res.train_samples} train / ${res.test_samples} held-out test samples. Artifacts saved to disk. Best active model: ${res.best_model_key}.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Training failed.');
    } finally {
      setTraining(false);
    }
  };

  const handleActivate = async (modelId: number) => {
    try {
      await apiRequest(`/api/models/${modelId}/activate`, { method: 'POST' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not activate model.');
    }
  };

  return (
    <div className="space-y-5">
      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}
      {successMsg && (
        <NoticeBanner tone="success" title="Training complete:">
          {successMsg}{' '}
          <button
            type="button"
            onClick={() => onNavigate('evaluation')}
            className="underline font-semibold ml-1"
          >
            Open Model Evaluation
          </button>
        </NoticeBanner>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Panel className="lg:col-span-7">
          <PanelHeader
            title="Train & Compare All Three Models"
            description="Executes genuine training of Tool-Wear Baseline, Random Forest, and Gradient Boosting classifiers with artifact persistence"
          />
          <form onSubmit={handleTrain} className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-700">Training Dataset</span>
                <select
                  required
                  value={config.dataset_id}
                  onChange={(e) => setConfig({ ...config, dataset_id: e.target.value })}
                  className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.valid_rows.toLocaleString()} valid rows, {d.failure_count} failures)
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Split Strategy (FR-03)</span>
                <select
                  value={config.split_strategy}
                  onChange={(e) =>
                    setConfig({ ...config, split_strategy: e.target.value as 'stratified' | 'time_ordered' })
                  }
                  className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                >
                  <option value="stratified">Stratified Random Split</option>
                  <option value="time_ordered">Time-Ordered Holdout Split</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Test Set Fraction</span>
                <select
                  value={config.test_size}
                  onChange={(e) => setConfig({ ...config, test_size: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                >
                  <option value={0.15}>15% test / 85% train</option>
                  <option value={0.2}>20% test / 80% train</option>
                  <option value={0.25}>25% test / 75% train</option>
                  <option value={0.3}>30% test / 70% train</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Random Seed (Reproducible)</span>
                <input
                  type="number"
                  min={0}
                  max={999999}
                  value={config.random_seed}
                  onChange={(e) => setConfig({ ...config, random_seed: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Random Forest Trees</span>
                <input
                  type="number"
                  min={10}
                  max={80}
                  value={config.rf_trees}
                  onChange={(e) => setConfig({ ...config, rf_trees: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Random Forest Max Depth</span>
                <input
                  type="number"
                  min={3}
                  max={12}
                  value={config.rf_max_depth}
                  onChange={(e) => setConfig({ ...config, rf_max_depth: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Gradient Boosting Estimators</span>
                <input
                  type="number"
                  min={15}
                  max={80}
                  value={config.gb_estimators}
                  onChange={(e) => setConfig({ ...config, gb_estimators: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-700">
                  Gradient Boosting Learning Rate ({config.gb_learning_rate})
                </span>
                <input
                  type="range"
                  min={0.03}
                  max={0.35}
                  step={0.01}
                  value={config.gb_learning_rate}
                  onChange={(e) => setConfig({ ...config, gb_learning_rate: Number(e.target.value) })}
                  className="mt-2 w-full accent-sky-600"
                />
              </label>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={training || datasets.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-md transition-colors"
              >
                <Cpu className="w-4 h-4" />
                {training ? 'Training 3 Models...' : 'Train All 3 Models'}
              </button>
            </div>
          </form>
        </Panel>

        <Panel className="lg:col-span-5">
          <PanelHeader
            title="Data Leakage Safeguards (NFR-01)"
            description="Enforced automatically before every training run"
          />
          <div className="p-5 space-y-4 text-xs">
            <div>
              <p className="font-semibold text-emerald-700 flex items-center gap-1.5 mb-1.5">
                <ShieldCheck className="w-4 h-4" />
                Allowed Input Features (6 raw / 8 encoded)
              </p>
              <ul className="space-y-1 text-slate-700 pl-5 list-disc">
                <li>Product Type — one-hot encoded (L, M, H)</li>
                <li>Air temperature [K]</li>
                <li>Process temperature [K]</li>
                <li>Rotational speed [rpm]</li>
                <li>Torque [Nm]</li>
                <li>Tool wear [min] (used alone by Baseline)</li>
              </ul>
            </div>

            <div className="pt-3 border-t border-slate-200">
              <p className="font-semibold text-red-700 mb-1.5">Strictly Excluded (Leakage & IDs)</p>
              <ul className="space-y-1 text-slate-700 pl-5 list-disc">
                <li><span className="font-mono">UDI, Product ID</span> — row identifiers</li>
                <li><span className="font-mono">TWF, HDF, PWF, OSF, RNF</span> — post-failure mode indicators that reveal the target label</li>
              </ul>
            </div>

            <div className="pt-3 border-t border-slate-200 text-slate-600 leading-relaxed">
              Standard scaling statistics (mean, std) are fitted solely on the training fold and persisted inside each model artifact JSON for leak-free inference.
              A standalone Scikit-learn equivalent (<span className="font-mono">backend/ml_engine.py</span>) is also included for Python academic runs.
            </div>
          </div>
        </Panel>
      </div>

      {/* Model Version History */}
      <Panel className="overflow-hidden">
        <PanelHeader
          title={`Saved Model Versions (${models.length})`}
          description="Select which serialized model artifact is active for failure predictions"
        />
        {loading ? (
          <div className="p-6 text-xs text-slate-500">Loading model history...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                  <th className="py-2.5 px-4">Version</th>
                  <th className="py-2.5 px-4">Model</th>
                  <th className="py-2.5 px-4">Split</th>
                  <th className="py-2.5 px-4 text-right">Accuracy</th>
                  <th className="py-2.5 px-4 text-right">Precision</th>
                  <th className="py-2.5 px-4 text-right">Recall</th>
                  <th className="py-2.5 px-4 text-right">F1</th>
                  <th className="py-2.5 px-4 text-right">ROC-AUC</th>
                  <th className="py-2.5 px-4">Trained</th>
                  <th className="py-2.5 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {models.map((m) => (
                  <tr key={m.id} className={`hover:bg-slate-50/80 ${m.is_active ? 'bg-sky-50/40' : ''}`}>
                    <td className="py-2.5 px-4 font-mono text-slate-700">{m.version}</td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900">{m.model_name}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[200px]">{m.dataset_name}</div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                      {m.split_strategy} · {m.train_samples}/{m.test_samples}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatPct(m.accuracy)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatPct(m.precision)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatPct(m.recall)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatPct(m.f1_score)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {m.roc_auc !== null ? m.roc_auc.toFixed(3) : 'N/A'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTime(m.created_at)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {m.is_active ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleActivate(m.id)}
                          className="text-sky-700 hover:text-sky-800 font-medium"
                        >
                          Set Active
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
