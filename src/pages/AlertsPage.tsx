import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, CheckCheck } from 'lucide-react';
import { apiRequest, formatDateTime, formatPct } from '../lib/api';
import {
  EmptyState,
  Modal,
  NoticeBanner,
  Panel,
  PanelHeader,
  RiskLabel,
  StatusText,
} from '../components/UiPrimitives';
import type { AlertItem } from '../types';

export function AlertsPage({ onAlertsChanged }: { onAlertsChanged?: () => void }) {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('All');
  const [riskFilter, setRiskFilter] = useState('All');

  const [resolveTarget, setResolveTarget] = useState<AlertItem | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'All') qs.set('status', statusFilter);
      if (riskFilter !== 'All') qs.set('risk', riskFilter);
      const data = await apiRequest<AlertItem[]>(`/api/alerts?${qs.toString()}`);
      setAlerts(data);
      setError(null);
      onAlertsChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load alerts.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, riskFilter, onAlertsChanged]);

  useEffect(() => {
    loadAlerts();
  }, [loadAlerts]);

  const handleAcknowledge = async (alert: AlertItem) => {
    try {
      await apiRequest(`/api/alerts/${alert.id}/acknowledge`, { method: 'POST', body: JSON.stringify({}) });
      await loadAlerts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to acknowledge alert.');
    }
  };

  const handleResolveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolveTarget) return;
    try {
      await apiRequest(`/api/alerts/${resolveTarget.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ resolution_note: resolutionNote }),
      });
      setResolveTarget(null);
      setResolutionNote('');
      await loadAlerts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve alert.');
    }
  };

  return (
    <div className="space-y-5">
      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}

      <Panel>
        <PanelHeader
          title={`Risk Alerts & History (${alerts.length})`}
          description="Actionable alerts with lead time, confidence note, and key contributing factors (FR-05)"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter alerts by status"
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="All">All Statuses</option>
                <option value="Open">Open</option>
                <option value="Acknowledged">Acknowledged</option>
                <option value="Resolved">Resolved</option>
              </select>
              <select
                value={riskFilter}
                onChange={(e) => setRiskFilter(e.target.value)}
                aria-label="Filter alerts by risk"
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="All">All Risk Levels</option>
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
          }
        />

        {loading ? (
          <div className="p-6 text-xs text-slate-500">Loading alerts...</div>
        ) : alerts.length === 0 ? (
          <EmptyState title="No alerts found" description="Try clearing filters or run a prediction to generate new alerts." />
        ) : (
          <ul className="divide-y divide-slate-200">
            {alerts.map((a) => (
              <li key={a.id} className="p-5 hover:bg-slate-50/60 transition-colors">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <RiskLabel risk={a.risk_category} />
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-semibold text-slate-900">{a.machine_name}</span>
                      <span className="font-mono text-slate-500">{a.machine_id}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {formatPct(a.failure_probability)} probability
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <StatusText status={a.status} />
                      {a.is_demo && <span className="text-slate-400">· Demo</span>}
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">{a.message}</p>
                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                      <span>Alert #{a.id}</span>
                      <span>Created: {formatDateTime(a.created_at)}</span>
                      {a.lead_time_hours && <span>Est. lead time: ~{a.lead_time_hours}h</span>}
                      {a.key_factors && <span>Factors: {a.key_factors}</span>}
                    </div>
                    {a.confidence_note && (
                      <p className="text-[11px] text-slate-500 italic">{a.confidence_note}</p>
                    )}
                    {a.status === 'Resolved' && a.resolution_note && (
                      <p className="text-[11px] text-emerald-700">
                        Resolved by {a.resolved_by} ({formatDateTime(a.resolved_at)}): {a.resolution_note}
                      </p>
                    )}
                    {a.status === 'Acknowledged' && a.acknowledged_by && (
                      <p className="text-[11px] text-amber-700">
                        Acknowledged by {a.acknowledged_by} ({formatDateTime(a.acknowledged_at)})
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {a.status === 'Open' && (
                      <button
                        type="button"
                        onClick={() => handleAcknowledge(a)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-amber-800 border border-amber-300 bg-white hover:bg-amber-50 rounded-md whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Acknowledge
                      </button>
                    )}
                    {a.status !== 'Resolved' && (
                      <button
                        type="button"
                        onClick={() => {
                          setResolveTarget(a);
                          setResolutionNote('Technician inspection completed; equipment cleared for scheduled run.');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md whitespace-nowrap"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Modal
        open={Boolean(resolveTarget)}
        title={`Resolve Alert #${resolveTarget?.id || ''}`}
        onClose={() => setResolveTarget(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleResolveSubmit} className="space-y-4">
          <p className="text-xs text-slate-600">
            Resolving <strong className="text-slate-900">{resolveTarget?.risk_category}</strong> alert for{' '}
            <strong className="text-slate-900">{resolveTarget?.machine_name}</strong>.
          </p>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Resolution Note *</span>
            <textarea
              required
              rows={3}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResolveTarget(null)}
              className="px-3.5 py-2 text-xs border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md"
            >
              Confirm Resolution
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
