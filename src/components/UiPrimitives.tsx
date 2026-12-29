import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, X, type LucideIcon } from 'lucide-react';
import type { RiskCategory } from '../types';

export function Panel({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bg-white border border-slate-200 rounded-2xl shadow-[0_2px_10px_rgba(15,32,64,0.05)] ${className}`}
    >
      {children}
    </div>
  );
}

export function PanelHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
      <div className="min-w-0">
        <h2 className="text-[15px] font-bold text-[#0f2040] leading-snug tracking-tight">{title}</h2>
        {description && <p className="text-xs text-slate-500 mt-0.5 leading-snug">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function PageTabs({
  tabs,
  activeId,
  onChange,
}: {
  tabs: Array<{ id: string; label: string }>;
  activeId: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="inline-flex p-1 bg-[#e8eef7] rounded-xl gap-1 mb-5">
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`px-4 py-1.5 text-xs font-semibold rounded-[9px] transition-all duration-150 whitespace-nowrap ${
              active
                ? 'bg-white text-[#0f2040] shadow-[0_1px_3px_rgba(15,32,64,0.1)]'
                : 'text-slate-600 hover:text-[#0f2040]'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function MetricTile({
  label,
  value,
  subtext,
  tone = 'default',
  icon: Icon,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  tone?: 'default' | 'cyan' | 'green' | 'amber' | 'red';
  icon?: LucideIcon;
}) {
  const valueTone =
    tone === 'cyan'
      ? 'text-cyan-700'
      : tone === 'green'
        ? 'text-emerald-700'
        : tone === 'amber'
          ? 'text-amber-700'
          : tone === 'red'
            ? 'text-red-700'
            : 'text-[#0f2040]';

  const iconBg =
    tone === 'cyan'
      ? 'bg-cyan-50 text-cyan-600'
      : tone === 'green'
        ? 'bg-emerald-50 text-emerald-600'
        : tone === 'amber'
          ? 'bg-amber-50 text-amber-600'
          : tone === 'red'
            ? 'bg-red-50 text-red-600'
            : 'bg-slate-100 text-slate-600';

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-[0_2px_10px_rgba(15,32,64,0.05)] transition-shadow hover:shadow-[0_4px_16px_rgba(15,32,64,0.08)]">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11.5px] font-bold text-slate-500">{label}</p>
        {Icon && (
          <div className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${iconBg}`}>
            <Icon className="w-4 h-4" aria-hidden="true" />
          </div>
        )}
      </div>
      <p className={`text-[28px] font-extrabold tabular-nums font-mono mt-2 leading-none tracking-tight ${valueTone}`}>
        {value}
      </p>
      {subtext && <p className="text-[11.5px] text-slate-500 mt-2 leading-snug">{subtext}</p>}
    </div>
  );
}

// Color + explicit text/icon (never hue-only, zero static pill clutter)
export function RiskLabel({ risk }: { risk: RiskCategory | string }) {
  switch (risk) {
    case 'Critical':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-700 whitespace-nowrap">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Critical
        </span>
      );
    case 'High':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-orange-700 whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          High
        </span>
      );
    case 'Medium':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 whitespace-nowrap">
          <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Medium
        </span>
      );
    case 'Low':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Low
        </span>
      );
    default:
      return <span className="text-xs font-medium text-slate-500 whitespace-nowrap">{risk || 'Unassessed'}</span>;
  }
}

export function StatusText({ status }: { status: string }) {
  const color =
    status === 'Operational' || status === 'Completed' || status === 'Resolved'
      ? 'text-emerald-700'
      : status === 'At Risk' || status === 'Needs Inspection' || status === 'Pending' || status === 'Acknowledged'
        ? 'text-amber-700'
        : status === 'Open' || status === 'Offline'
          ? 'text-red-700'
          : 'text-sky-700';
  return <span className={`text-xs font-semibold whitespace-nowrap ${color}`}>{status}</span>;
}

export function NoticeBanner({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  title?: string;
  children: ReactNode;
}) {
  const styles =
    tone === 'warning'
      ? 'bg-amber-50 border-amber-200 text-amber-900'
      : tone === 'danger'
        ? 'bg-red-50 border-red-200 text-red-900'
        : tone === 'success'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
          : 'bg-[#ecfeff] border-[#a5f3fc] text-[#083344]';
  const Icon =
    tone === 'warning' || tone === 'danger'
      ? AlertTriangle
      : tone === 'success'
        ? CheckCircle2
        : Info;

  return (
    <div className={`border rounded-xl px-4 py-3 text-xs leading-relaxed flex items-start gap-2.5 ${styles}`}>
      <Icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0">
        {title && <span className="font-bold mr-1.5">{title}</span>}
        {children}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center">
      <p className="text-sm font-bold text-[#0f2040]">{title}</p>
      <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#081a3a]/55 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`w-full ${maxWidth} bg-white border border-slate-200 rounded-2xl shadow-xl max-h-[90vh] flex flex-col`}>
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-100 shrink-0">
          <h3 className="text-[15px] font-bold text-[#0f2040]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-[#0f2040] hover:bg-slate-100 rounded-lg transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
