import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../lib/api';
import { MetricTile, NoticeBanner, Panel, PanelHeader } from '../components/UiPrimitives';

interface AnalyticsData {
  machine_risk: Array<{
    machine_id: string;
    name: string;
    machine_type: string;
    failure_probability: number | null;
    risk_category: string | null;
    tool_wear_min: number | null;
  }>;
  model_comparison: Array<{
    model_name: string;
    version: string;
    accuracy: number;
    precision: number;
    recall: number;
    f1_score: number;
    roc_auc: number | null;
  }>;
  failure_modes: Array<{ mode: string; label: string; count: number }>;
  sensor_trends: Array<{
    bin: string;
    avg_air_temp: number;
    avg_process_temp: number;
    avg_torque: number;
    avg_wear: number;
    failures: number;
  }>;
  dataset_name: string | null;
  false_alarms_per_day: {
    available: boolean;
    value: number | null;
    false_alarms: number;
    days_observed: number;
    verified_records: number;
    note: string;
  };
  inspection_stats: Array<{ status: string; count: number }>;
}

const MODE_COLORS = ['#0284c7', '#0891b2', '#d97706', '#dc2626', '#64748b'];

export function AnalyticsPage() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<AnalyticsData>('/api/analytics')
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load analytics.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="p-8 text-xs text-slate-500">Loading analytics...</div>;
  if (error || !data) return <NoticeBanner tone="danger">{error || 'Analytics unavailable.'}</NoticeBanner>;

  const totalInspections = data.inspection_stats.reduce((a, s) => a + s.count, 0);
  const completedInspections = data.inspection_stats.find((s) => s.status === 'Completed')?.count ?? 0;

  return (
    <div className="space-y-5">
      {/* KPI summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricTile
          label="False Alarms / Day"
          value={data.false_alarms_per_day.available && data.false_alarms_per_day.value !== null ? data.false_alarms_per_day.value : 'Insufficient data'}
          subtext={data.false_alarms_per_day.note}
          tone={data.false_alarms_per_day.available ? 'amber' : 'default'}
        />
        <MetricTile
          label="Verified Outcome Records"
          value={data.false_alarms_per_day.verified_records}
          subtext="Predictions with actual outcome logged"
        />
        <MetricTile
          label="Total Inspections"
          value={totalInspections}
          subtext={`${completedInspections} completed`}
          tone="cyan"
        />
        <MetricTile
          label="Dataset Failure Modes"
          value={data.failure_modes.reduce((a, f) => a + f.count, 0)}
          subtext={data.dataset_name ? `From ${data.dataset_name}` : 'No dataset selected'}
        />
      </div>

      {/* Machine-wise Risk & Failure Modes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel>
          <PanelHeader
            title="Machine-Wise Failure Risk (%)"
            description="Latest predicted failure probability per registered workshop machine"
          />
          <div className="p-5 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.machine_risk
                  .filter((m) => m.failure_probability !== null)
                  .map((m) => ({
                    machine: m.machine_id,
                    name: m.name,
                    risk_pct: Number(((m.failure_probability || 0) * 100).toFixed(1)),
                  }))}
                margin={{ top: 8, right: 16, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="machine" tick={{ fontSize: 10, fill: '#475569' }} />
                <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip
                  formatter={(v: unknown) => [`${v}%`, 'Failure Probability']}
                  contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }}
                />
                <Bar dataKey="risk_pct" radius={[3, 3, 0, 0]} barSize={28}>
                  {data.machine_risk
                    .filter((m) => m.failure_probability !== null)
                    .map((m) => (
                      <Cell
                        key={m.machine_id}
                        fill={
                          (m.failure_probability || 0) >= 0.75
                            ? '#dc2626'
                            : (m.failure_probability || 0) >= 0.5
                              ? '#ea580c'
                              : (m.failure_probability || 0) >= 0.25
                                ? '#d97706'
                                : '#059669'
                        }
                      />
                    ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="AI4I Failure Mode Breakdown"
            description="Distribution of TWF, HDF, PWF, OSF, and RNF indicators in the selected dataset (EDA only — excluded from ML inputs)"
          />
          <div className="p-5 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.failure_modes} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="mode" tick={{ fontSize: 11, fill: '#334155' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip
                  formatter={(v: unknown, _n: unknown, item: { payload?: { label?: string } }) => [
                    String(v),
                    item?.payload?.label || 'Count',
                  ]}
                  contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }}
                />
                <Bar dataKey="count" radius={[3, 3, 0, 0]} barSize={36}>
                  {data.failure_modes.map((fm, i) => (
                    <Cell key={fm.mode} fill={MODE_COLORS[i % MODE_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Sensor Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel>
          <PanelHeader
            title="Temperature Sensor Trend (K)"
            description="Average Air vs. Process temperature across 12 sequential dataset segments"
          />
          <div className="p-5 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.sensor_trends} margin={{ top: 8, right: 16, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="bin" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="avg_air_temp" name="Air Temp (K)" stroke="#0891b2" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="avg_process_temp" name="Process Temp (K)" stroke="#dc2626" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="Torque & Tool Wear Trend"
            description="Average torque (Nm) and cumulative tool wear (min) across dataset segments"
          />
          <div className="p-5 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.sensor_trends} margin={{ top: 8, right: 16, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="bin" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="avg_torque" name="Torque (Nm)" stroke="#0284c7" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="avg_wear" name="Tool Wear (min)" stroke="#d97706" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Model & Inspection summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel>
          <PanelHeader title="Latest Model Comparison (F1 vs Recall)" description="From most recent training group" />
          <div className="p-5 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.model_comparison.map((m) => ({
                  name: m.model_name.replace(' Classifier', ''),
                  F1: Number((m.f1_score * 100).toFixed(1)),
                  Recall: Number((m.recall * 100).toFixed(1)),
                  Precision: Number((m.precision * 100).toFixed(1)),
                }))}
                margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip formatter={(v: unknown) => `${v}%`} contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="F1" fill="#0284c7" radius={[3, 3, 0, 0]} />
                <Bar dataKey="Recall" fill="#0891b2" radius={[3, 3, 0, 0]} />
                <Bar dataKey="Precision" fill="#64748b" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Inspection Queue Statistics" description="Breakdown of inspections by status" />
          <div className="p-5 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.inspection_stats} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="status" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip contentStyle={{ borderColor: '#cbd5e1', borderRadius: 6, fontSize: 12 }} />
                <Bar dataKey="count" fill="#0c1b30" radius={[3, 3, 0, 0]} barSize={42} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
    </div>
  );
}
