import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarDays, CheckCircle2, Plus } from 'lucide-react';
import { apiRequest, formatDate, formatPct } from '../lib/api';
import {
  EmptyState,
  Modal,
  NoticeBanner,
  Panel,
  PanelHeader,
  RiskLabel,
  StatusText,
} from '../components/UiPrimitives';
import type { InspectionItem, Machine, Technician } from '../types';

interface SimResult {
  capacity_hours: number;
  used_hours: number;
  remaining_hours: number;
  total_at_risk_machines: number;
  scheduled_count: number;
  deferred_count: number;
  expected_risk_covered: number;
  expected_missed_risk: number;
  scheduled: Array<{
    machine_id: string;
    machine_name: string;
    risk_category: string;
    failure_probability: number;
    estimated_hours: number;
    disposition: string;
  }>;
  deferred: Array<{
    machine_id: string;
    machine_name: string;
    risk_category: string;
    failure_probability: number;
    estimated_hours: number;
    disposition: string;
  }>;
}

interface Recommendation {
  machine_id: string;
  machine_name: string;
  risk_category: string;
  failure_probability: number;
  lead_time_hours: number | null;
  recommended_priority: string;
  estimated_hours: number;
}

export function SchedulerPage() {
  const [inspections, setInspections] = useState<InspectionItem[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [capacityHours, setCapacityHours] = useState(6);
  const [sim, setSim] = useState<SimResult | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');

  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [form, setForm] = useState({
    machine_id: '',
    technician_id: '',
    priority: 'High' as InspectionItem['priority'],
    scheduled_date: new Date().toISOString().slice(0, 10),
    scheduled_time: '10:00',
    estimated_hours: '2.0',
    notes: '',
  });

  const loadData = useCallback(async () => {
    try {
      const [inspRes, techRes, mRes] = await Promise.all([
        apiRequest<{ inspections: InspectionItem[]; recommendations: Recommendation[] }>('/api/inspections'),
        apiRequest<Technician[]>('/api/technicians'),
        apiRequest<Machine[]>('/api/machines'),
      ]);
      setInspections(inspRes.inspections);
      setRecommendations(inspRes.recommendations);
      setTechnicians(techRes);
      setMachines(mRes);

      if (mRes.length > 0 && !form.machine_id) {
        setForm((prev) => ({ ...prev, machine_id: mRes[0].machine_id }));
      }
      const availTech = techRes.find((t) => t.is_available);
      if (availTech && !form.technician_id) {
        setForm((prev) => ({ ...prev, technician_id: String(availTech.id) }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load inspection scheduler.');
    }
  }, [form.machine_id, form.technician_id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    apiRequest<SimResult>(`/api/inspections/simulate?capacity_hours=${capacityHours}`)
      .then(setSim)
      .catch(() => setSim(null));
  }, [capacityHours, inspections]);

  const handleSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      await apiRequest('/api/inspections', {
        method: 'POST',
        body: JSON.stringify({
          machine_id: form.machine_id,
          technician_id: Number(form.technician_id),
          priority: form.priority,
          scheduled_date: form.scheduled_date,
          scheduled_time: form.scheduled_time,
          estimated_hours: Number(form.estimated_hours),
          notes: form.notes,
        }),
      });
      setModalOpen(false);
      setForm((prev) => ({ ...prev, notes: '' }));
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not schedule inspection.');
    }
  };

  const handleStatusChange = async (id: number, status: InspectionItem['status']) => {
    try {
      await apiRequest(`/api/inspections/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const toggleTechAvailability = async (tech: Technician) => {
    try {
      await apiRequest(`/api/technicians/${tech.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_available: !tech.is_available }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update technician availability.');
    }
  };

  // Group inspections by date for calendar view
  const byDate = inspections.reduce<Record<string, InspectionItem[]>>((acc, item) => {
    acc[item.scheduled_date] = acc[item.scheduled_date] || [];
    acc[item.scheduled_date].push(item);
    return acc;
  }, {});
  const sortedDates = Object.keys(byDate).sort();

  return (
    <div className="space-y-5">
      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}

      {/* AT-03 Capacity Simulation */}
      <Panel>
        <PanelHeader
          title="Technician Capacity Simulation (FR-04 / AT-03)"
          description="Reduce available inspection hours to see recalculated scheduling priorities and missed-event risk trade-offs"
          action={
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Assign Inspection
            </button>
          }
        />
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex-1 min-w-[240px]">
              <div className="flex justify-between text-xs mb-1.5">
                <span className="font-medium text-slate-700">Available Daily Technician Capacity</span>
                <span className="font-mono font-semibold text-sky-700">{capacityHours} hours</span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={0.5}
                value={capacityHours}
                onChange={(e) => setCapacityHours(Number(e.target.value))}
                className="w-full accent-sky-600"
              />
            </div>
            {sim && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <p className="text-slate-500">Scheduled</p>
                  <p className="font-mono font-semibold text-emerald-700 text-base">{sim.scheduled_count}</p>
                </div>
                <div>
                  <p className="text-slate-500">Deferred</p>
                  <p className={`font-mono font-semibold text-base ${sim.deferred_count > 0 ? 'text-red-700' : 'text-slate-700'}`}>
                    {sim.deferred_count}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Hours Used</p>
                  <p className="font-mono font-semibold text-slate-900 text-base">
                    {sim.used_hours}/{sim.capacity_hours}h
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Missed Risk Sum</p>
                  <p className={`font-mono font-semibold text-base ${sim.expected_missed_risk > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                    {sim.expected_missed_risk.toFixed(2)}
                  </p>
                </div>
              </div>
            )}
          </div>

          {sim && sim.deferred.length > 0 && (
            <NoticeBanner tone="warning" title="Capacity trade-off:">
              With {capacityHours}h capacity, {sim.deferred.length} at-risk machine(s) must be deferred:{' '}
              {sim.deferred.map((d) => `${d.machine_name} (${formatPct(d.failure_probability)}, ${d.estimated_hours}h)`).join(', ')}.
            </NoticeBanner>
          )}
        </div>
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Technician Availability */}
        <Panel className="lg:col-span-4">
          <PanelHeader
            title="Technician Roster"
            description="Unavailable technicians cannot be assigned inspections"
          />
          <ul className="divide-y divide-slate-100">
            {technicians.map((t) => (
              <li key={t.id} className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">{t.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {t.specialty} · {t.shift} · {t.available_hours_per_day}h/day
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleTechAvailability(t)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded border shrink-0 whitespace-nowrap ${
                    t.is_available
                      ? 'text-emerald-700 border-emerald-200 bg-emerald-50 hover:bg-emerald-100'
                      : 'text-slate-600 border-slate-300 bg-slate-100 hover:bg-slate-200'
                  }`}
                >
                  {t.is_available ? 'Available' : 'Unavailable'}
                </button>
              </li>
            ))}
          </ul>
        </Panel>

        {/* Inspection Schedule (List or Calendar) */}
        <Panel className="lg:col-span-8 overflow-hidden">
          <PanelHeader
            title={`Inspection Schedule & History (${inspections.length})`}
            description="Track pending, scheduled, and completed workshop inspections"
            action={
              <div className="inline-flex p-0.5 bg-slate-100 rounded-md gap-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded ${
                    viewMode === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  List View
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('calendar')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded ${
                    viewMode === 'calendar' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Calendar View
                </button>
              </div>
            }
          />

          {inspections.length === 0 ? (
            <EmptyState title="No inspections scheduled" description="Click Assign Inspection to schedule a technician." />
          ) : viewMode === 'list' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                    <th className="py-2.5 px-4">Date & Time</th>
                    <th className="py-2.5 px-4">Machine</th>
                    <th className="py-2.5 px-4">Technician</th>
                    <th className="py-2.5 px-4">Priority</th>
                    <th className="py-2.5 px-4 text-right">Est.</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspections.map((i) => (
                    <tr key={i.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                        {formatDate(i.scheduled_date)} · {i.scheduled_time}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="font-medium text-slate-900">{i.machine_name}</span>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {i.machine_id}
                          {i.is_demo && ' · Demo'}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{i.technician_name}</td>
                      <td className="py-2.5 px-4"><RiskLabel risk={i.priority} /></td>
                      <td className="py-2.5 px-4 text-right font-mono">{i.estimated_hours}h</td>
                      <td className="py-2.5 px-4"><StatusText status={i.status} /></td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {i.status !== 'Completed' ? (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(i.id, 'Completed')}
                            className="inline-flex items-center gap-1 text-sky-700 hover:text-sky-800 font-medium"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Complete
                          </button>
                        ) : (
                          <span className="text-slate-400">Done</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {sortedDates.map((d) => (
                <div key={d} className="border border-slate-200 rounded-md overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <CalendarDays className="w-3.5 h-3.5 text-sky-600" />
                    <span className="font-mono">{formatDate(d)}</span>
                  </div>
                  <ul className="divide-y divide-slate-100">
                    {byDate[d].map((item) => (
                      <li key={item.id} className="p-3 text-xs space-y-1">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium text-slate-900">{item.machine_name}</span>
                          <span className="font-mono text-slate-500">{item.scheduled_time}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span>{item.technician_name} · {item.estimated_hours}h</span>
                          <StatusText status={item.status} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* Priority Recommendations */}
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Risk-Based Priority Recommendations"
          description="Ordered by latest ML failure probability"
        />
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                <th className="py-2.5 px-4">Machine</th>
                <th className="py-2.5 px-4 text-right">Failure Prob.</th>
                <th className="py-2.5 px-4">Recommended Priority</th>
                <th className="py-2.5 px-4 text-right">Est. Lead Time</th>
                <th className="py-2.5 px-4 text-right">Est. Duration</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recommendations.map((rec) => (
                <tr key={rec.machine_id} className="hover:bg-slate-50/80">
                  <td className="py-2.5 px-4">
                    <span className="font-medium text-slate-900">{rec.machine_name}</span>
                    <span className="text-slate-400 font-mono ml-1.5">{rec.machine_id}</span>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatPct(rec.failure_probability)}</td>
                  <td className="py-2.5 px-4"><RiskLabel risk={rec.recommended_priority} /></td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-600">
                    {rec.lead_time_hours ? `~${rec.lead_time_hours}h` : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-600">{rec.estimated_hours}h</td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setForm((prev) => ({
                          ...prev,
                          machine_id: rec.machine_id,
                          priority: rec.recommended_priority as InspectionItem['priority'],
                          estimated_hours: String(rec.estimated_hours),
                        }));
                        setFormError(null);
                        setModalOpen(true);
                      }}
                      className="text-sky-700 hover:text-sky-800 font-medium"
                    >
                      Schedule
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Assign Inspection Modal */}
      <Modal open={modalOpen} title="Assign Machine Inspection" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSchedule} className="space-y-4">
          {formError && <NoticeBanner tone="danger">{formError}</NoticeBanner>}
          <label className="block">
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
            <span className="text-xs font-medium text-slate-700">Technician (Available Only) *</span>
            <select
              required
              value={form.technician_id}
              onChange={(e) => setForm({ ...form, technician_id: e.target.value })}
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            >
              {technicians.map((t) => (
                <option key={t.id} value={t.id} disabled={!t.is_available}>
                  {t.name} — {t.specialty} {!t.is_available ? '(Unavailable)' : `(${t.available_hours_per_day}h/day)`}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="block col-span-2 sm:col-span-1">
              <span className="text-xs font-medium text-slate-700">Priority</span>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value as InspectionItem['priority'] })}
                className="mt-1 w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md"
              >
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </label>
            <label className="block col-span-2 sm:col-span-1">
              <span className="text-xs font-medium text-slate-700">Duration (h)</span>
              <input
                type="number"
                step="0.5"
                min={0.5}
                max={12}
                required
                value={form.estimated_hours}
                onChange={(e) => setForm({ ...form, estimated_hours: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
              />
            </label>
            <label className="block col-span-2 sm:col-span-1">
              <span className="text-xs font-medium text-slate-700">Date *</span>
              <input
                type="date"
                required
                value={form.scheduled_date}
                onChange={(e) => setForm({ ...form, scheduled_date: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md"
              />
            </label>
            <label className="block col-span-2 sm:col-span-1">
              <span className="text-xs font-medium text-slate-700">Time *</span>
              <input
                type="time"
                required
                value={form.scheduled_time}
                onChange={(e) => setForm({ ...form, scheduled_time: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Inspection Notes</span>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Diagnostic focus areas..."
              className="mt-1 w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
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
              className="px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md"
            >
              Schedule Inspection
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
