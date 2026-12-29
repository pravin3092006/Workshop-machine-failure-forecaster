import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Database,
  Server,
  ShieldAlert,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest, formatDateTime, formatPct } from '../lib/api';
import {
  EmptyState,
  MetricTile,
  NoticeBanner,
  Panel,
  PanelHeader,
  RiskLabel,
  StatusText,
} from '../components/UiPrimitives';
import type { AlertItem, PageId, PredictionRecord } from '../types';

interface DashboardData {
  kpis: {
    total_machines: number;
    healthy_machines: number;
    at_risk_machines: number;
    critical_risk_machines: number;
    predicted_failures: number;
    pending_inspections: number;
    open_alerts: number;
  };
  has_demo_data: boolean;
  selected_dataset: {
    id: number;
    name: string;
    total_rows: number;
    valid_rows: number;
    failure_count: number;
    is_demo: number;
  } | null;
  active_model: {
    id: number;
    model_name: string;
    version: string;
    accuracy: number;
    precision: number;
    recall: number;
    f1_score: number;
    roc_auc: number | null;
    dataset_name: string;
  } | null;
  risk_distribution: Array<{ name: string; value: number }>;
  failure_trend: Array<{ batch: string; records: number; failures: number; failure_rate: number }>;
  machine_overview: Array<{
    machine_id: string;
    name: string;
    machine_type: string;
    location: string;
    status: string;
    has_failure_history: boolean;
    is_demo: boolean;
    latest_probability: number | null;
    latest_risk: string;
    last_predicted_at: string | null;
  }>;
  recent_alerts: AlertItem[];
  recent_predictions: PredictionRecord[];
}

const RISK_COLORS: Record<string, string> = {
  Low: '#16a34a',
  Medium: '#eab308',
  High: '#f97316',
  Critical: '#dc2626',
  Unassessed: '#94a3b8',
};

export function DashboardPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<DashboardData>('/api/dashboard')
      .then((d) => {
        if (active) {
          setData(d);
          setError(null);
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Failed to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="h-36 bg-slate-200/70 rounded-[20px]" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-2xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 h-72 bg-white border border-slate-200 rounded-2xl" />
          <div className="h-72 bg-white border border-slate-200 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return <NoticeBanner tone="danger" title="Dashboard unavailable:">{error || 'No data returned.'}</NoticeBanner>;
  }

  const rowCount = data.selected_dataset?.valid_rows ?? 0;
  const rowCountLabel = rowCount > 0 ? `${rowCount.toLocaleString()} rows` : 'No dataset';

  return (
    <div className="space-y-5">
      {/* Signature Hero Banner matching reference */}
      <section className="bg-hero-industrial text-white rounded-[20px] p-6 lg:p-7 shadow-[0_12px_30px_rgba(8,47,94,0.22)]">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="max-w-2xl">
            <h2 className="text-[22px] lg:text-[26px] font-extrabold tracking-tight leading-tight text-balance">
              Workshop Machine Failure Forecaster
            </h2>
            <p className="text-sm text-cyan-100 mt-2 leading-relaxed">
              {data.active_model
                ? `Active model: ${data.active_model.model_name} (${data.active_model.version}) · F1 ${formatPct(data.active_model.f1_score)} · AUC ${data.active_model.roc_auc !== null ? data.active_model.roc_auc.toFixed(3) : 'N/A'}`
                : 'No trained model yet'}
              <span aria-hidden="true"> · </span>
              Dataset: <span className="font-mono font-semibold text-white">{rowCountLabel}</span>
            </p>
            {data.has_demo_data && (
              <p className="text-xs text-cyan-100/85 mt-1.5">
                Includes clearly labeled synthetic AI4I 2020 demo records — all metrics and predictions are calculated live by the trained models.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('prediction')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-[#0b2a5b] bg-white hover:bg-cyan-50 rounded-[10px] transition-colors whitespace-nowrap"
            >
              <Activity className="w-3.5 h-3.5" aria-hidden="true" />
              Run Prediction
            </button>
            <button
              type="button"
              onClick={() => onNavigate('datasets')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-white/15 hover:bg-white/25 border border-white/20 rounded-[10px] transition-colors whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" aria-hidden="true" />
              Browse Dataset
            </button>
          </div>
        </div>
      </section>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <MetricTile
          label="Machines"
          value={data.kpis.total_machines}
          subtext="Registered assets"
          icon={Server}
        />
        <MetricTile
          label="Healthy"
          value={data.kpis.healthy_machines}
          subtext="Low risk / nominal"
          tone="green"
          icon={CheckCircle2}
        />
        <MetricTile
          label="At Risk"
          value={data.kpis.at_risk_machines}
          subtext="Medium or High"
          tone="amber"
          icon={AlertTriangle}
        />
        <MetricTile
          label="Critical"
          value={data.kpis.critical_risk_machines}
          subtext="Needs action"
          tone="red"
          icon={ShieldAlert}
        />
        <MetricTile
          label="Predicted Failures"
          value={data.kpis.predicted_failures}
          subtext="High + Critical"
          tone="cyan"
          icon={Activity}
        />
        <MetricTile
          label="Inspections"
          value={data.kpis.pending_inspections}
          subtext="Pending / scheduled"
          icon={CalendarClock}
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Panel className="lg:col-span-2">
          <PanelHeader
            title="Failure Rate Trend"
            description={`Failure rate across 10 sequential batches (${rowCountLabel})`}
            action={
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="text-xs font-semibold text-cyan-700 hover:text-cyan-800 whitespace-nowrap"
              >
                Open analytics
              </button>
            }
          />
          <div className="p-6 h-72">
            {data.failure_trend.length === 0 ? (
              <EmptyState title="No dataset selected" description="Upload or select an AI4I 2020 CSV dataset to inspect failure trends." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.failure_trend} margin={{ top: 10, right: 16, left: -8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="failRateGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="batch" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(val: unknown, name: unknown) =>
                      name === 'failure_rate' ? [`${val}%`, 'Failure Rate'] : [String(val), 'Failures']
                    }
                    contentStyle={{ borderColor: '#cbd5e1', borderRadius: 10, fontSize: 12 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="failure_rate"
                    stroke="#0284c7"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#failRateGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="Risk Distribution"
            description="Latest predicted tier per machine"
          />
          <div className="p-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.risk_distribution}
                layout="vertical"
                margin={{ top: 8, right: 20, left: 8, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={78} tick={{ fontSize: 11, fill: '#334155' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderColor: '#cbd5e1', borderRadius: 10, fontSize: 12 }} />
                <Bar dataKey="value" radius={[0, 8, 8, 0]} barSize={22}>
                  {data.risk_distribution.map((entry) => (
                    <Cell key={entry.name} fill={RISK_COLORS[entry.name] || '#64748b'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Overview & Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Panel className="lg:col-span-2 overflow-hidden">
          <PanelHeader
            title="Machine Health Overview"
            description="Inventory status paired with latest ML failure probability"
            action={
              <button
                type="button"
                onClick={() => onNavigate('machines')}
                className="text-xs font-semibold text-cyan-700 hover:text-cyan-800 whitespace-nowrap"
              >
                Manage machines
              </button>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-slate-500 font-semibold">
                  <th className="py-3 px-5">ID</th>
                  <th className="py-3 px-5">Machine</th>
                  <th className="py-3 px-5">Category</th>
                  <th className="py-3 px-5">Status</th>
                  <th className="py-3 px-5 text-right">Failure Prob.</th>
                  <th className="py-3 px-5">Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.machine_overview.map((m) => (
                  <tr key={m.machine_id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-5 font-mono text-slate-500 whitespace-nowrap">{m.machine_id}</td>
                    <td className="py-3 px-5">
                      <span className="font-semibold text-[#0f2040]">{m.name}</span>
                      {m.is_demo && <span className="text-slate-400 ml-1.5">· Demo</span>}
                    </td>
                    <td className="py-3 px-5 text-slate-600">{m.machine_type}</td>
                    <td className="py-3 px-5">
                      <StatusText status={m.status} />
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold text-[#0f2040]">
                      {m.latest_probability !== null ? formatPct(m.latest_probability) : '—'}
                    </td>
                    <td className="py-3 px-5">
                      <RiskLabel risk={m.latest_risk} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="Open Alerts"
            description="Items needing technician review"
            action={
              <button
                type="button"
                onClick={() => onNavigate('alerts')}
                className="text-xs font-semibold text-cyan-700 hover:text-cyan-800 whitespace-nowrap"
              >
                All alerts
              </button>
            }
          />
          {data.recent_alerts.length === 0 ? (
            <EmptyState title="No open alerts" description="All alerts have been acknowledged or resolved." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recent_alerts.map((a) => (
                <li key={a.id} className="px-6 py-4 hover:bg-slate-50/80 transition-colors">
                  <div className="flex items-center justify-between gap-2">
                    <RiskLabel risk={a.risk_category} />
                    <span className="font-mono tabular-nums text-xs font-bold text-[#0f2040]">
                      {formatPct(a.failure_probability)}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#0f2040] mt-1.5">{a.machine_name}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {a.machine_id}
                    <span aria-hidden="true"> · </span>
                    {a.lead_time_hours ? `~${a.lead_time_hours}h lead time` : 'Lead time N/A'}
                    <span aria-hidden="true"> · </span>
                    {formatDateTime(a.created_at)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* Recent Prediction History */}
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Recent Predictions"
          description="Live outputs generated by active saved ML artifacts"
          action={
            <button
              type="button"
              onClick={() => onNavigate('evaluation')}
              className="text-xs font-semibold text-cyan-700 hover:text-cyan-800 whitespace-nowrap"
            >
              View evaluation
            </button>
          }
        />
        {data.recent_predictions.length === 0 ? (
          <EmptyState title="No predictions yet" description="Run your first prediction from the Predict page." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-slate-500 font-semibold">
                  <th className="py-3 px-5">Timestamp</th>
                  <th className="py-3 px-5">Machine</th>
                  <th className="py-3 px-5">Product</th>
                  <th className="py-3 px-5 text-right">Wear (min)</th>
                  <th className="py-3 px-5 text-right">Probability</th>
                  <th className="py-3 px-5">Risk</th>
                  <th className="py-3 px-5">Model</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recent_predictions.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-5 font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTime(p.created_at)}
                    </td>
                    <td className="py-3 px-5">
                      <span className="font-semibold text-[#0f2040]">{p.machine_name}</span>
                      <span className="text-slate-400 ml-1.5 font-mono">{p.machine_id}</span>
                    </td>
                    <td className="py-3 px-5 font-mono text-slate-700">Type {p.product_type}</td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700">
                      {p.tool_wear_min}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-[#0f2040] font-bold">
                      {formatPct(p.failure_probability)}
                    </td>
                    <td className="py-3 px-5">
                      <RiskLabel risk={p.overridden && p.override_risk_category ? p.override_risk_category : p.risk_category} />
                      {p.overridden && <span className="text-[11px] text-slate-500 ml-1.5">· Overridden</span>}
                    </td>
                    <td className="py-3 px-5 text-slate-600 whitespace-nowrap">
                      {p.model_name} ({p.model_version})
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
