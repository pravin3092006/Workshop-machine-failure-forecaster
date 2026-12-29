import { useEffect, useState, type FormEvent } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Modal, NoticeBanner, Panel, PanelHeader } from '../components/UiPrimitives';

export function SettingsPage() {
  const [form, setForm] = useState({
    threshold_medium: '0.25',
    threshold_high: '0.50',
    threshold_critical: '0.75',
    event_horizon_hours: '24',
    default_user_name: 'Workshop Engineer',
    default_technician_capacity_hours: '16',
    organization_name: 'Cybernaut Training Workshop — Lab ML-10',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    apiRequest<Record<string, string>>('/api/settings')
      .then((s) => {
        setForm((prev) => ({
          ...prev,
          ...s,
        }));
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load settings.'))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMsg(null);
    try {
      await apiRequest('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          threshold_medium: Number(form.threshold_medium),
          threshold_high: Number(form.threshold_high),
          threshold_critical: Number(form.threshold_critical),
          event_horizon_hours: Number(form.event_horizon_hours),
          default_user_name: form.default_user_name,
          default_technician_capacity_hours: Number(form.default_technician_capacity_hours),
          organization_name: form.organization_name,
        }),
      });
      setMsg('Settings saved to SQLite database and logged in Audit Logs.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    setError(null);
    try {
      await apiRequest('/api/settings/reset-demo', { method: 'POST' });
      setResetModalOpen(false);
      setMsg('Demo database restored and all 3 ML models retrained on the synthetic AI4I benchmark.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setResetting(false);
    }
  };

  if (loading) return <div className="p-8 text-xs text-slate-500">Loading settings...</div>;

  return (
    <div className="space-y-5 max-w-4xl">
      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}
      {msg && <NoticeBanner tone="success">{msg}</NoticeBanner>}

      <Panel>
        <PanelHeader
          title="Forecasting Thresholds & Workshop Defaults"
          description="Configure risk categorization boundaries, event horizon (FR-01), and default operator identity"
        />
        <form onSubmit={handleSave} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-slate-700">Organization / Lab Name</span>
              <input
                type="text"
                required
                value={form.organization_name}
                onChange={(e) => setForm({ ...form, organization_name: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Default Audit User Name</span>
              <input
                type="text"
                required
                value={form.default_user_name}
                onChange={(e) => setForm({ ...form, default_user_name: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Event Horizon (Operating Hours)</span>
              <input
                type="number"
                min={4}
                max={168}
                required
                value={form.event_horizon_hours}
                onChange={(e) => setForm({ ...form, event_horizon_hours: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Medium Risk Threshold (0–1)</span>
              <input
                type="number"
                step="0.01"
                min={0.05}
                max={0.9}
                required
                value={form.threshold_medium}
                onChange={(e) => setForm({ ...form, threshold_medium: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">High Risk Threshold (0–1)</span>
              <input
                type="number"
                step="0.01"
                min={0.1}
                max={0.95}
                required
                value={form.threshold_high}
                onChange={(e) => setForm({ ...form, threshold_high: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Critical Risk Threshold (0–1)</span>
              <input
                type="number"
                step="0.01"
                min={0.2}
                max={0.99}
                required
                value={form.threshold_critical}
                onChange={(e) => setForm({ ...form, threshold_critical: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Default Technician Capacity (h/day)</span>
              <input
                type="number"
                min={1}
                max={48}
                required
                value={form.default_technician_capacity_hours}
                onChange={(e) => setForm({ ...form, default_technician_capacity_hours: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
              />
            </label>
          </div>
          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-md"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </Panel>

      <Panel>
        <PanelHeader
          title="System Architecture & Demo Data Management"
          description="SQLite persistence with PostgreSQL-ready Python FastAPI layer (backend/)"
        />
        <div className="p-5 space-y-4 text-xs text-slate-600 leading-relaxed">
          <p>
            Active runtime database: <span className="font-mono text-slate-900">data/workshop.sqlite</span> (SQLite).
            Serialized model artifacts are saved under <span className="font-mono text-slate-900">data/models/</span>.
            A matching standalone Python FastAPI + SQLAlchemy + Scikit-learn backend is located in{' '}
            <span className="font-mono text-slate-900">backend/</span> with setup commands in{' '}
            <span className="font-mono text-slate-900">README.md</span>.
          </p>
          <p>
            Safety boundary (NFR-02): This system recommends inspections only. It never performs automatic shutdown or claims guaranteed prevention of physical machinery failures.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setResetModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-md"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Demo Database & Retrain Models
            </button>
          </div>
        </div>
      </Panel>

      <Modal
        open={resetModalOpen}
        title="Reset Demo Database"
        onClose={() => setResetModalOpen(false)}
        maxWidth="max-w-md"
      >
        <p className="text-xs text-slate-600 leading-relaxed">
          This will clear all current machines, uploaded datasets, predictions, alerts, maintenance records, inspections, and audit logs, then restore the initial clearly labeled demo records and retrain the 3 baseline ML models.
        </p>
        <div className="flex justify-end gap-2 mt-5">
          <button
            type="button"
            onClick={() => setResetModalOpen(false)}
            className="px-3.5 py-2 text-xs border border-slate-300 rounded-md"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={resetting}
            onClick={handleResetDemo}
            className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-md"
          >
            {resetting ? 'Resetting...' : 'Confirm Reset'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
