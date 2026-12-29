import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Eye, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { apiRequest, formatDate, formatDateTime, formatPct } from '../lib/api';
import {
  EmptyState,
  Modal,
  NoticeBanner,
  Panel,
  PanelHeader,
  RiskLabel,
  StatusText,
} from '../components/UiPrimitives';
import type { Machine, MaintenanceRecord, InspectionItem, PredictionRecord, AlertItem } from '../types';

interface MachineDetail extends Machine {
  predictions: PredictionRecord[];
  maintenance: MaintenanceRecord[];
  inspections: InspectionItem[];
  alerts: AlertItem[];
}

const STATUS_OPTIONS: Machine['status'][] = ['Operational', 'At Risk', 'Needs Inspection', 'Maintenance', 'Offline'];
const SUGGESTED_TYPES = ['Chain', 'Milling', 'Drilling', 'Lathe', 'Wood', 'Grinding', 'Stamping', 'Cutting'];

export function MachinesPage() {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Machine | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [formState, setFormState] = useState({
    name: '',
    machine_type: 'Milling',
    location: '',
    installation_date: new Date().toISOString().slice(0, 10),
    status: 'Operational' as Machine['status'],
    description: '',
  });

  const [detail, setDetail] = useState<MachineDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Machine | null>(null);

  const loadMachines = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (typeFilter !== 'All') params.set('type', typeFilter);
      const data = await apiRequest<Machine[]>(`/api/machines?${params.toString()}`);
      setMachines(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load machines.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, typeFilter]);

  useEffect(() => {
    loadMachines();
  }, [loadMachines]);

  const uniqueTypes = Array.from(new Set([...machines.map((m) => m.machine_type)])).sort();

  const openAdd = () => {
    setEditing(null);
    setFormError(null);
    setFormState({
      name: '',
      machine_type: 'Chain',
      location: '',
      installation_date: new Date().toISOString().slice(0, 10),
      status: 'Operational',
      description: '',
    });
    setFormOpen(true);
  };

  const openEdit = (m: Machine) => {
    setEditing(m);
    setFormError(null);
    setFormState({
      name: m.name,
      machine_type: m.machine_type,
      location: m.location,
      installation_date: m.installation_date,
      status: m.status,
      description: m.description || '',
    });
    setFormOpen(true);
  };

  const openDetail = async (m: Machine) => {
    setDetailOpen(true);
    setDetail(null);
    try {
      const data = await apiRequest<MachineDetail>(`/api/machines/${m.machine_id}`);
      setDetail(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load machine details.');
      setDetailOpen(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      if (editing) {
        await apiRequest(`/api/machines/${editing.machine_id}`, {
          method: 'PUT',
          body: JSON.stringify(formState),
        });
      } else {
        await apiRequest('/api/machines', {
          method: 'POST',
          body: JSON.stringify(formState),
        });
      }
      setFormOpen(false);
      await loadMachines();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save machine.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    try {
      await apiRequest(`/api/machines/${confirmDelete.machine_id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      await loadMachines();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete machine.');
      setConfirmDelete(null);
    }
  };

  return (
    <div className="space-y-5">
      <NoticeBanner tone="info" title="Inventory separation note.">
        Machine Name and Machine Type (e.g. Chain, Wood, Milling, Drilling) are workshop inventory attributes. They are intentionally never mapped to the AI4I 2020 dataset&apos;s Product Type field (L, M, H), which denotes product quality variants.
      </NoticeBanner>

      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}

      <Panel>
        <PanelHeader
          title={`Workshop Machine Inventory (${machines.length})`}
          description="Add, search, edit, inspect, or remove machines with auto-generated IDs"
          action={
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Machine
            </button>
          }
        />

        {/* Toolbar */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center gap-3 bg-slate-50/50">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by ID, name, type, or location..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
          >
            <option value="All">All Statuses</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by machine type"
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
          >
            <option value="All">All Types</option>
            {uniqueTypes.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="p-8 text-xs text-slate-500">Loading machines...</div>
        ) : machines.length === 0 ? (
          <EmptyState
            title="No machines matched"
            description="Adjust your search filters or register a new workshop machine."
            action={
              <button
                type="button"
                onClick={openAdd}
                className="px-3.5 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md"
              >
                Register First Machine
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                  <th className="py-2.5 px-4">Machine ID</th>
                  <th className="py-2.5 px-4">Name</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Location</th>
                  <th className="py-2.5 px-4">Installed</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Latest Risk</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {machines.map((m) => (
                  <tr key={m.machine_id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">{m.machine_id}</td>
                    <td className="py-2.5 px-4">
                      <span className="font-medium text-slate-900">{m.name}</span>
                      <div className="text-[11px] text-slate-500">
                        {m.is_demo ? 'Demo record' : 'User record'}
                        {!m.has_failure_history && <span> · No failure history (AT-02)</span>}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{m.machine_type}</td>
                    <td className="py-2.5 px-4 text-slate-600">{m.location}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {formatDate(m.installation_date)}
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusText status={m.status} />
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <RiskLabel risk={m.latest_risk || 'Unassessed'} />
                        {m.latest_probability !== null && m.latest_probability !== undefined && (
                          <span className="font-mono tabular-nums text-slate-500">
                            {formatPct(m.latest_probability)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openDetail(m)}
                          className="p-1.5 text-slate-500 hover:text-sky-700 rounded-md"
                          title="View machine details"
                          aria-label={`View ${m.name}`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(m)}
                          className="p-1.5 text-slate-500 hover:text-sky-700 rounded-md"
                          title="Edit machine"
                          aria-label={`Edit ${m.name}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(m)}
                          className="p-1.5 text-slate-500 hover:text-red-700 rounded-md"
                          title="Delete machine"
                          aria-label={`Delete ${m.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Add / Edit Modal */}
      <Modal
        open={formOpen}
        title={editing ? `Edit Machine (${editing.machine_id})` : 'Register New Workshop Machine'}
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && <NoticeBanner tone="danger">{formError}</NoticeBanner>}
          {!editing && (
            <p className="text-xs text-slate-500">
              Machine ID will be automatically assigned (e.g. MCH-0009).
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Machine Name *</span>
              <input
                type="text"
                required
                minLength={2}
                value={formState.name}
                onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                placeholder="e.g. Chain Machine Beta"
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Machine Type (Custom Allowed) *</span>
              <input
                type="text"
                required
                list="machine-type-suggestions"
                value={formState.machine_type}
                onChange={(e) => setFormState({ ...formState, machine_type: e.target.value })}
                placeholder="Wood, Milling, Drilling, Chain..."
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <datalist id="machine-type-suggestions">
                {SUGGESTED_TYPES.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Location *</span>
              <input
                type="text"
                required
                value={formState.location}
                onChange={(e) => setFormState({ ...formState, location: e.target.value })}
                placeholder="e.g. Bay A — Line 3"
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Installation Date *</span>
              <input
                type="date"
                required
                value={formState.installation_date}
                onChange={(e) => setFormState({ ...formState, installation_date: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Operating Status</span>
            <select
              value={formState.status}
              onChange={(e) => setFormState({ ...formState, status: e.target.value as Machine['status'] })}
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Description</span>
            <textarea
              rows={3}
              value={formState.description}
              onChange={(e) => setFormState({ ...formState, description: e.target.value })}
              placeholder="Equipment specs, operating envelope, or maintenance notes..."
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-60 rounded-md"
            >
              {submitting ? 'Saving...' : editing ? 'Save Changes' : 'Register Machine'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Machine Detail Modal */}
      <Modal
        open={detailOpen}
        title={detail ? `${detail.name} (${detail.machine_id})` : 'Loading machine details...'}
        onClose={() => setDetailOpen(false)}
        maxWidth="max-w-3xl"
      >
        {!detail ? (
          <p className="text-xs text-slate-500">Loading history...</p>
        ) : (
          <div className="space-y-5 text-xs">
            {!detail.has_failure_history && (
              <NoticeBanner tone="warning" title="Applicability limit (AT-02):">
                This machine has no recorded failure history. Predictive estimates from the AI4I benchmark must not be treated as machine-specific certainty.
              </NoticeBanner>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-200">
              <div>
                <p className="text-slate-500">Type</p>
                <p className="font-semibold text-slate-900 mt-0.5">{detail.machine_type}</p>
              </div>
              <div>
                <p className="text-slate-500">Location</p>
                <p className="font-semibold text-slate-900 mt-0.5">{detail.location}</p>
              </div>
              <div>
                <p className="text-slate-500">Status</p>
                <div className="mt-0.5"><StatusText status={detail.status} /></div>
              </div>
              <div>
                <p className="text-slate-500">Last Maintenance</p>
                <p className="font-mono text-slate-900 mt-0.5">{formatDate(detail.last_maintenance_date)}</p>
              </div>
            </div>
            {detail.description && <p className="text-slate-600 leading-relaxed">{detail.description}</p>}

            <div>
              <h4 className="font-semibold text-slate-900 mb-2">Prediction History ({detail.predictions.length})</h4>
              {detail.predictions.length === 0 ? (
                <p className="text-slate-500">No predictions run for this machine yet.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">Product</th>
                        <th className="py-2 px-3 text-right">Wear</th>
                        <th className="py-2 px-3 text-right">Prob.</th>
                        <th className="py-2 px-3">Risk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.predictions.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2 px-3 font-mono text-slate-600">{formatDateTime(p.created_at)}</td>
                          <td className="py-2 px-3 font-mono">Type {p.product_type}</td>
                          <td className="py-2 px-3 text-right font-mono">{p.tool_wear_min} min</td>
                          <td className="py-2 px-3 text-right font-mono">{formatPct(p.failure_probability)}</td>
                          <td className="py-2 px-3"><RiskLabel risk={p.risk_category} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 mb-2">Maintenance History ({detail.maintenance.length})</h4>
              {detail.maintenance.length === 0 ? (
                <p className="text-slate-500">No maintenance logs recorded.</p>
              ) : (
                <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                  {detail.maintenance.map((m) => (
                    <li key={m.id} className="p-3">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium text-slate-900">{m.maintenance_type}</span>
                        <span className="font-mono text-slate-500">{formatDate(m.maintenance_date)}</span>
                      </div>
                      <p className="text-slate-600 mt-1">{m.notes}</p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Tech: {m.technician_name} · Parts: {m.parts_replaced || 'None'} · Wear Reset: {m.reset_wear_counter ? 'Yes' : 'No'}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Delete confirmation modal */}
      <Modal
        open={Boolean(confirmDelete)}
        title="Confirm Machine Deletion"
        onClose={() => setConfirmDelete(null)}
        maxWidth="max-w-md"
      >
        <p className="text-xs text-slate-600 leading-relaxed">
          Remove <span className="font-semibold text-slate-900">{confirmDelete?.name}</span> ({confirmDelete?.machine_id}) from the workshop inventory? This action is recorded in the Audit Log.
        </p>
        <div className="flex justify-end gap-2 mt-5">
          <button
            type="button"
            onClick={() => setConfirmDelete(null)}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="px-3.5 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md"
          >
            Delete Machine
          </button>
        </div>
      </Modal>
    </div>
  );
}
