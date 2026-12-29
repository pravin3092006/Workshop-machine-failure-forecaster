import { useCallback, useEffect, useState } from 'react';
import { FileDown, Search } from 'lucide-react';
import { apiRequest, formatDateTime } from '../lib/api';
import { downloadCsv } from '../lib/exports';
import { EmptyState, NoticeBanner, Panel, PanelHeader } from '../components/UiPrimitives';
import type { AuditLogItem } from '../types';

const CATEGORIES = ['All', 'Inventory', 'Dataset', 'ML Pipeline', 'Prediction', 'Override', 'Alerts', 'Maintenance', 'Inspection', 'Settings', 'System'];

export function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (category !== 'All') qs.set('category', category);
      if (search.trim()) qs.set('search', search.trim());
      const data = await apiRequest<AuditLogItem[]>(`/api/audit-logs?${qs.toString()}`);
      setLogs(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [category, search]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-5">
      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}

      <Panel className="overflow-hidden">
        <PanelHeader
          title={`Event Audit Trail (${logs.length})`}
          description="Immutable log of inventory edits, dataset imports, model runs, alerts, maintenance, inspections, and human overrides (NFR-03)"
          action={
            <button
              type="button"
              disabled={logs.length === 0}
              onClick={() =>
                downloadCsv(
                  `ml10_audit_logs_${new Date().toISOString().slice(0, 10)}.csv`,
                  logs.map((l) => ({
                    timestamp: l.created_at,
                    category: l.category,
                    action: l.action,
                    machine_id: l.machine_id || '',
                    user: l.user_name,
                    details: l.details,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              Export CSV
            </button>
          }
        />

        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/50 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search action, machine ID, user, or details..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter audit logs by category"
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="p-6 text-xs text-slate-500">Loading audit logs...</div>
        ) : logs.length === 0 ? (
          <EmptyState title="No audit events match" description="Adjust filters to inspect earlier actions." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Machine</th>
                  <th className="py-2.5 px-4">User</th>
                  <th className="py-2.5 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id} className={l.category === 'Override' ? 'bg-amber-50/40' : 'hover:bg-slate-50/70'}>
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {formatDateTime(l.created_at)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{l.category}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">{l.action}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">{l.machine_id || '—'}</td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{l.user_name}</td>
                    <td className="py-2.5 px-4 text-slate-600 max-w-md leading-relaxed">{l.details}</td>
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
