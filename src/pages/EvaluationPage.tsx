import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest, formatDateTime, formatPct } from '../lib/api';
import { EmptyState, NoticeBanner, Panel, PanelHeader } from '../components/UiPrimitives';
import type { ModelRun, PageId } from '../types';

interface EvaluationResponse {
  run_group_id: string | null;
  groups: Array<{
    run_group_id: string;
    dataset_name: string;
    split_strategy: string;
    test_size: number;
    random_seed: number;
    train_samples: number;
    test_samples: number;
    created_at: string;
  }>;
  models: ModelRun[];
  recommendation: {
    best_model_id: number;
    best_model_name: string;
    best_version: string;
    reason: string;
  } | null;
}

const MODEL_COLORS: Record<string, string> = {
  tool_wear_baseline: '#94a3b8',
  random_forest: '#0284c7',
  gradient_boosting: '#0891b2',
};

export function EvaluationPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const [data, setData] = useState<EvaluationResponse | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string>('');
  const [selectedImportanceKey, setSelectedImportanceKey] = useState<string>('random_forest');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = selectedGroup ? `?run_group_id=${encodeURIComponent(selectedGroup)}` : '';
    apiRequest<EvaluationResponse>(`/api/models/evaluation${qs}`)
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
          if (!selectedGroup && res.run_group_id) {
            setSelectedGroup(res.run_group_id);
          }
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Failed to load model evaluation.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedGroup]);

  if (loading) {
    return <div className="p-8 text-xs text-slate-500">Loading model evaluation metrics...</div>;
  }
  if (error) {
    return <NoticeBanner tone="danger">{error}</NoticeBanner>;
  }
  if (!data || data.models.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="No model evaluation runs available"
          description="Train the three benchmark models on an AI4I dataset first to compare metrics."
          action={
            <button
              type="button"
              onClick={() => onNavigate('training')}
              className="px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md"
            >
              Go to AI Model Training
            </button>
          }
        />
      </Panel>
    );
  }

  const comparisonData = [
    {
      metric: 'Accuracy',
      ...Object.fromEntries(data.models.map((m) => [m.model_key, Number((m.accuracy * 100).toFixed(1))])),
    },
    {
      metric: 'Precision',
      ...Object.fromEntries(data.models.map((m) => [m.model_key, Number((m.precision * 100).toFixed(1))])),
    },
    {
      metric: 'Recall',
      ...Object.fromEntries(data.models.map((m) => [m.model_key, Number((m.recall * 100).toFixed(1))])),
    },
    {
      metric: 'F1-Score',
      ...Object.fromEntries(data.models.map((m) => [m.model_key, Number((m.f1_score * 100).toFixed(1))])),
    },
    {
      metric: 'ROC-AUC',
      ...Object.fromEntries(data.models.map((m) => [m.model_key, m.roc_auc !== null ? Number((m.roc_auc * 100).toFixed(1)) : 0])),
    },
  ];

  // Build unified ROC grid so Recharts can overlay all 3 curves accurately
  const fprGrid = Array.from({ length: 26 }, (_, i) => Number((i / 25).toFixed(2)));
  const interpolateTpr = (curve: Array<{ fpr: number; tpr: number }>, targetFpr: number) => {
    if (!curve || curve.length === 0) return 0;
    let prev = curve[0];
    for (let i = 1; i < curve.length; i++) {
      const curr = curve[i];
      if (targetFpr <= curr.fpr) {
        const span = curr.fpr - prev.fpr;
        if (span <= 1e-6) return curr.tpr;
        const t = (targetFpr - prev.fpr) / span;
        return Number((prev.tpr + t * (curr.tpr - prev.tpr)).toFixed(4));
      }
      prev = curr;
    }
    return curve[curve.length - 1].tpr;
  };

  const rocPlotData = fprGrid.map((fpr) => {
    const pt: Record<string, number> = { fpr, diagonal: fpr };
    for (const m of data.models) {
      pt[m.model_key] = interpolateTpr(m.roc_curve, fpr);
    }
    return pt;
  });

  const importanceModel =
    data.models.find((m) => m.model_key === selectedImportanceKey) ||
    data.models.find((m) => m.model_key !== 'tool_wear_baseline') ||
    data.models[0];

  const currentGroupMeta = data.groups.find((g) => g.run_group_id === data.run_group_id);

  return (
    <div className="space-y-5">
      {/* Run Group Selector */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span className="font-semibold text-slate-900">Evaluation Run:</span>
          <select
            value={selectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value)}
            aria-label="Select training run group"
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
          >
            {data.groups.map((g) => (
              <option key={g.run_group_id} value={g.run_group_id}>
                {formatDateTime(g.created_at)} · {g.split_strategy} ({g.train_samples}/{g.test_samples})
              </option>
            ))}
          </select>
          {currentGroupMeta && (
            <span className="text-slate-500">
              Dataset: {currentGroupMeta.dataset_name} · Seed {currentGroupMeta.random_seed}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onNavigate('training')}
          className="text-xs font-medium text-sky-700 hover:text-sky-800 whitespace-nowrap"
        >
          Run new experiment
        </button>
      </div>

      {/* Best Model Explanation */}
      {data.recommendation && (
        <NoticeBanner tone="success" title={`Recommended Best Model: ${data.recommendation.best_model_name} (${data.recommendation.best_version}).`}>
          {data.recommendation.reason}
        </NoticeBanner>
      )}

      {/* Metrics Comparison Table */}
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Held-Out Test Set Metrics Comparison"
          description="Actual metrics computed strictly on unseen test records after fitting scalers on the training split only"
        />
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                <th className="py-2.5 px-4">Model</th>
                <th className="py-2.5 px-4">Version</th>
                <th className="py-2.5 px-4 text-right">Accuracy</th>
                <th className="py-2.5 px-4 text-right">Precision</th>
                <th className="py-2.5 px-4 text-right">Recall</th>
                <th className="py-2.5 px-4 text-right">F1-Score</th>
                <th className="py-2.5 px-4 text-right">ROC-AUC</th>
                <th className="py-2.5 px-4 text-right">Train Time</th>
                <th className="py-2.5 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.models.map((m) => (
                <tr key={m.id} className={m.id === data.recommendation?.best_model_id ? 'bg-emerald-50/40' : ''}>
                  <td className="py-3 px-4 font-semibold text-slate-900">{m.model_name}</td>
                  <td className="py-3 px-4 font-mono text-slate-600">{m.version}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{formatPct(m.accuracy)}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{formatPct(m.precision)}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{formatPct(m.recall)}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {formatPct(m.f1_score)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {m.roc_auc !== null ? m.roc_auc.toFixed(4) : 'N/A'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                    {m.training_duration_ms} ms
                  </td>
                  <td className="py-3 px-4">
                    {m.is_active ? (
                      <span className="text-emerald-700 font-semibold">Active</span>
                    ) : (
                      <span className="text-slate-500">Archived</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Grouped Bar Comparison & ROC Curve */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel>
          <PanelHeader
            title="Metric Comparison Chart (%)"
            description="Side-by-side performance across all three trained approaches"
          />
          <div className="p-5 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparisonData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip
                  formatter={(v: unknown) => `${v}%`}
                  contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {data.models.map((m) => (
                  <Bar
                    key={m.model_key}
                    dataKey={m.model_key}
                    name={m.model_name}
                    fill={MODEL_COLORS[m.model_key] || '#0284c7'}
                    radius={[3, 3, 0, 0]}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="ROC Curve Comparison"
            description="True Positive Rate vs. False Positive Rate across classification thresholds"
          />
          <div className="p-5 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rocPlotData} margin={{ top: 8, right: 16, left: -12, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="fpr"
                  type="number"
                  domain={[0, 1]}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  label={{ value: 'False Positive Rate', position: 'insideBottom', offset: -4, fontSize: 11, fill: '#64748b' }}
                />
                <YAxis
                  domain={[0, 1]}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  label={{ value: 'TPR', angle: -90, position: 'insideLeft', offset: 18, fontSize: 11, fill: '#64748b' }}
                />
                <Tooltip contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line
                  type="linear"
                  dataKey="diagonal"
                  name="Random (0.50)"
                  stroke="#cbd5e1"
                  strokeDasharray="4 4"
                  dot={false}
                  strokeWidth={1.5}
                />
                {data.models.map((m) => (
                  <Line
                    key={m.model_key}
                    type="monotone"
                    dataKey={m.model_key}
                    name={`${m.model_name} (${m.roc_auc?.toFixed(3) ?? 'N/A'})`}
                    stroke={MODEL_COLORS[m.model_key] || '#0284c7'}
                    strokeWidth={2}
                    dot={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Confusion Matrices */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {data.models.map((m) => {
          const cm = m.confusion_matrix;
          return (
            <Panel key={m.id}>
              <PanelHeader
                title={m.model_name}
                description={`Confusion matrix · ${m.test_samples} test samples (${m.positive_test_samples} actual failures)`}
              />
              <div className="p-5">
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div />
                  <div className="font-medium text-slate-500 pb-1">Pred. Normal</div>
                  <div className="font-medium text-slate-500 pb-1">Pred. Failure</div>

                  <div className="font-medium text-slate-500 flex items-center justify-end pr-1">Actual Normal</div>
                  <div className="py-4 rounded-md bg-emerald-50 border border-emerald-200">
                    <div className="text-lg font-mono font-semibold text-emerald-800 tabular-nums">{cm.tn}</div>
                    <div className="text-[10px] text-emerald-700">True Neg.</div>
                  </div>
                  <div className="py-4 rounded-md bg-amber-50 border border-amber-200">
                    <div className="text-lg font-mono font-semibold text-amber-800 tabular-nums">{cm.fp}</div>
                    <div className="text-[10px] text-amber-700">False Pos.</div>
                  </div>

                  <div className="font-medium text-slate-500 flex items-center justify-end pr-1">Actual Failure</div>
                  <div className="py-4 rounded-md bg-red-50 border border-red-200">
                    <div className="text-lg font-mono font-semibold text-red-800 tabular-nums">{cm.fn}</div>
                    <div className="text-[10px] text-red-700">False Neg.</div>
                  </div>
                  <div className="py-4 rounded-md bg-sky-50 border border-sky-200">
                    <div className="text-lg font-mono font-semibold text-sky-800 tabular-nums">{cm.tp}</div>
                    <div className="text-[10px] text-sky-700">True Pos.</div>
                  </div>
                </div>
              </div>
            </Panel>
          );
        })}
      </div>

      {/* Feature Importance */}
      <Panel>
        <PanelHeader
          title="Feature Importance Breakdown"
          description="Normalized split impurity/gain reduction calculated during model training"
          action={
            <div className="inline-flex p-0.5 bg-slate-100 rounded-md gap-0.5">
              {data.models.map((m) => (
                <button
                  key={m.model_key}
                  type="button"
                  onClick={() => setSelectedImportanceKey(m.model_key)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    importanceModel.model_key === m.model_key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.model_key === 'tool_wear_baseline'
                    ? 'Baseline'
                    : m.model_key === 'random_forest'
                      ? 'Random Forest'
                      : 'Gradient Boost'}
                </button>
              ))}
            </div>
          }
        />
        <div className="p-5 h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={importanceModel.feature_importance.map((fi) => ({
                ...fi,
                pct: Number((fi.importance * 100).toFixed(1)),
              }))}
              layout="vertical"
              margin={{ top: 4, right: 24, left: 10, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
              <XAxis type="number" unit="%" tick={{ fontSize: 11, fill: '#64748b' }} />
              <YAxis type="category" dataKey="label" width={190} tick={{ fontSize: 11, fill: '#334155' }} />
              <Tooltip formatter={(v: unknown) => [`${v}%`, 'Importance']} contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }} />
              <Bar dataKey="pct" fill="#0891b2" radius={[0, 4, 4, 0]} barSize={18} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>
    </div>
  );
}
