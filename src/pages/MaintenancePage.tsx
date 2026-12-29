import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest, formatDate } from '../lib/api';
import {
  EmptyState,
  Modal,
  NoticeBanner,
  Panel,
  PanelHeader,
  StatusText,
} from '../components/UiPrimitives';
import type { Machine, MaintenanceRecord } from '../types';

export function MaintenancePage() {
  const [records, setRecords] = useState<MaintenanceRecord[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [machineFilter, setMachineFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    machine_id: '',
    maintenance_date: new Date().toISOString().slice(0, 10),
    maintenance_type: 'Preventive Service',
    technician_name: '',
    parts_replaced: '',
    notes: '',
    reset_wear_counter: true,
    status_after: 'Operational' as Machine['status'],
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = machineFilter !== 'All' ? `?machine_id=${encodeURIComponent(machineFilter)}` : '';
      const [recs, mList] = await Promise.all([
        apiRequest<MaintenanceRecord[]>(`/api/maintenance${qs}`),
        apiRequest<Machine[]>('/api/machines'),
      ]);
      setRecords(recs);
      setMachines(mList);
      if (mList.length > 0 && !form.machine_id) {
        setForm((prev) => ({ ...prev, machine_id: mList[0].machine_id }));
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load maintenance history.');
    } finally {
      setLoading(false);
    }
  }, [machineFilter, form.machine_id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest('/api/maintenance', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setModalOpen(false);
      setForm((prev) => ({ ...prev, parts_replaced: '', notes: '' }));
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save maintenance record.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <NoticeBanner tone="info" title="Separate operational records.">
        The UCI AI4I 2020 dataset does not contain real maintenance logs. All service events, parts replaced, and post-maintenance wear/vibration reset boundaries (AT-01) are stored separately in SQLite.
      </NoticeBanner>

      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}

      <Panel className="overflow-hidden">
        <PanelHeader
          title={`Maintenance History (${records.length})`}
          description="Log service events, replacement parts, technician notes, and updated machine operating status"
          action={
            <div className="flex items-center gap-2">
              <select
                value={machineFilter}
                onChange={(e) => setMachineFilter(e.target.value)}
                aria-label="Filter by machine"
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="All">All Machines</option>
                {machines.map((m) => (
                  <option key={m.machine_id} value={m.machine_id}>
                    {m.machine_id} — {m.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Maintenance
              </button>
            </div>
          }
        />

        {loading ? (
          <div className="p-6 text-xs text-slate-500">Loading maintenance records...</div>
        ) : records.length === 0 ? (
          <EmptyState
            title="No maintenance records"
            description="Record preventive servicing, repairs, or tool replacements to track reset boundaries."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Machine</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Technician</th>
                  <th className="py-2.5 px-4">Parts Replaced</th>
                  <th className="py-2.5 px-4">Reset (AT-01)</th>
                  <th className="py-2.5 px-4">Status After</th>
                  <th className="py-2.5 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {formatDate(r.maintenance_date)}
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-medium text-slate-900">{r.machine_name}</span>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {r.machine_id}
                        {r.is_demo && ' · Demo'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{r.maintenance_type}</td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{r.technician_name}</td>
                    <td className="py-3 px-4 text-slate-600">{r.parts_replaced || 'None'}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {r.reset_wear_counter ? (
                        <span className="text-sky-700 font-medium">Wear reset</span>
                      ) : (
                        <span className="text-slate-400">No reset</span>
                      )}
                    </td>
                    <td className="py-3 px-4"><StatusText status={r.status_after} /></td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs">{r.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Modal open={modalOpen} title="Log Maintenance Record" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-slate-700">Machine *</span>
              <select
                required
                value={form.machine_id}
                onChange={(e) => setForm({ ...form, machine_id: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              >
                {machines.map((m) => (
                  <option key={m.machine_id} value={m.machine_id}>
                    {m.machine_id} — {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Maintenance Date *</span>
              <input
                type="date"
                required
                value={form.maintenance_date}
                onChange={(e) => setForm({ ...form, maintenance_date: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Maintenance Type *</span>
              <select
                value={form.maintenance_type}
                onChange={(e) => setForm({ ...form, maintenance_type: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              >
                <option value="Preventive Service">Preventive Service</option>
                <option value="Tool Replacement">Tool Replacement</option>
                <option value="Corrective Repair">Corrective Repair</option>
                <option value="Calibration">Calibration</option>
                <option value="Lubrication & Alignment">Lubrication & Alignment</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Technician Name *</span>
              <input
                type="text"
                required
                minLength={2}
                value={form.technician_name}
                onChange={(e) => setForm({ ...form, technician_name: e.target.value })}
                placeholder="e.g. Arjun Mehta"
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Updated Machine Status</span>
              <select
                value={form.status_after}
                onChange={(e) => setForm({ ...form, status_after: e.target.value as Machine['status'] })}
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              >
                <option value="Operational">Operational</option>
                <option value="At Risk">At Risk</option>
                <option value="Needs Inspection">Needs Inspection</option>
                <option value="Maintenance">Maintenance</option>
                <option value="Offline">Offline</option>
              </select>
            </label>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Parts Replaced</span>
            <input
              type="text"
              value={form.parts_replaced}
              onChange={(e) => setForm({ ...form, parts_replaced: e.target.value })}
              placeholder="e.g. Carbide Inserts CNMG-432 (x4), Seal Kit"
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Maintenance Notes *</span>
            <textarea
              required
              minLength={3}
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Describe service actions taken and observations..."
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.reset_wear_counter}
              onChange={(e) => setForm({ ...form, reset_wear_counter: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
            />
            <span>Mark post-maintenance reset boundary (AT-01) for tool wear & vibration baselines.</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-3.5 py-2 text-xs border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-60 rounded-md"
            >
              {submitting ? 'Saving...' : 'Save Record'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
