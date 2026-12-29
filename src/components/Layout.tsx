import { useState, type ReactNode } from 'react';
import {
  Activity,
  BellRing,
  Cpu,
  Database,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Server,
  Settings,
  Wrench,
  X,
} from 'lucide-react';
import type { AuthUser, PageId } from '../types';

export interface PrimaryNavItem {
  id: PageId;
  label: string;
  matchIds: PageId[];
  icon: typeof LayoutDashboard;
}

// Streamlined to only the core workshop workflows (7 main + 2 utility links).
// Analytics, Train Models, Inspection Schedule, and Audit Logs live as clean
// segmented tabs inside their parent views so every function stays accessible.
export const PRIMARY_NAV_ITEMS: PrimaryNavItem[] = [
  { id: 'dashboard', label: 'Overview', matchIds: ['dashboard', 'analytics'], icon: LayoutDashboard },
  { id: 'machines', label: 'Machines', matchIds: ['machines'], icon: Server },
  { id: 'datasets', label: 'Datasets', matchIds: ['datasets'], icon: Database },
  { id: 'prediction', label: 'Predict', matchIds: ['prediction'], icon: Activity },
  { id: 'evaluation', label: 'Models', matchIds: ['evaluation', 'training'], icon: Cpu },
  { id: 'alerts', label: 'Alerts', matchIds: ['alerts'], icon: BellRing },
  { id: 'maintenance', label: 'Maintenance', matchIds: ['maintenance', 'scheduler'], icon: Wrench },
];

const UTILITY_NAV_ITEMS: PrimaryNavItem[] = [
  { id: 'reports', label: 'Reports', matchIds: ['reports'], icon: FileSpreadsheet },
  { id: 'settings', label: 'Settings', matchIds: ['settings', 'audit'], icon: Settings },
];

const MOBILE_BOTTOM_ITEMS: PrimaryNavItem[] = [
  PRIMARY_NAV_ITEMS[0],
  PRIMARY_NAV_ITEMS[1],
  PRIMARY_NAV_ITEMS[3],
  PRIMARY_NAV_ITEMS[4],
  PRIMARY_NAV_ITEMS[5],
];

const PAGE_TITLES: Record<PageId, string> = {
  dashboard: 'Overview',
  analytics: 'Overview',
  machines: 'Machines',
  datasets: 'Datasets',
  prediction: 'Failure Prediction',
  evaluation: 'Models',
  training: 'Models',
  alerts: 'Risk Alerts',
  maintenance: 'Maintenance',
  scheduler: 'Maintenance',
  reports: 'Reports',
  settings: 'Settings',
  audit: 'Settings',
};

export function Layout({
  activePage,
  onNavigate,
  openAlertsCount,
  user,
  onLogout,
  children,
}: {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  openAlertsCount: number;
  user?: AuthUser | null;
  onLogout?: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const renderNavButton = (item: PrimaryNavItem, compact = false) => {
    const Icon = item.icon;
    const active = item.matchIds.includes(activePage);
    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => {
            onNavigate(item.id);
            setMobileOpen(false);
          }}
          className={`w-full flex items-center gap-3 px-3.5 ${
            compact ? 'py-2.5' : 'py-2.5'
          } rounded-[11px] text-[13.5px] font-medium transition-all duration-150 whitespace-nowrap ${
            active
              ? 'bg-nav-active text-white'
              : 'text-blue-100/90 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          <Icon
            className={`w-[18px] h-[18px] shrink-0 transition-colors ${
              active ? 'text-cyan-300' : 'text-blue-200/75'
            }`}
            aria-hidden="true"
          />
          <span className="truncate flex-1 text-left">{item.label}</span>
          {item.id === 'alerts' && openAlertsCount > 0 && (
            <span className="text-[11px] font-mono tabular-nums font-bold px-2 py-0.5 rounded-full bg-cyan-400/20 text-cyan-200">
              {openAlertsCount}
            </span>
          )}
        </button>
      </li>
    );
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-sidebar-industrial text-blue-100 select-none">
      {/* Brand Lockup matching reference */}
      <div className="px-5 pt-6 pb-5 flex items-start justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            setMobileOpen(false);
          }}
          className="text-left min-w-0"
        >
          <p className="text-[19px] font-extrabold text-white leading-tight tracking-tight">
            Workshop <span className="text-cyan-300">ML-10</span>
          </p>
          <p className="text-[11px] text-blue-300/90 mt-1.5 leading-snug">
            Predictive Maintenance Suite
          </p>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-blue-200 hover:text-white rounded-lg"
          aria-label="Close navigation menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Main Core Navigation (7 items) */}
      <nav className="flex-1 overflow-y-auto sidebar-scroll px-3.5 py-2" aria-label="Main Navigation">
        <ul className="space-y-1">{PRIMARY_NAV_ITEMS.map((item) => renderNavButton(item))}</ul>
      </nav>

      {/* Quiet Utility Footer (Reports & Settings) + User Sign Out */}
      <div className="px-3.5 py-4 border-t border-white/10 space-y-3">
        <ul className="space-y-1">{UTILITY_NAV_ITEMS.map((item) => renderNavButton(item, true))}</ul>
        {user && onLogout && (
          <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2 px-2">
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-white truncate">{user.full_name}</p>
              <p className="text-[10.5px] text-blue-200/80 truncate">{user.role}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onLogout();
              }}
              className="p-2 text-blue-200/80 hover:text-white hover:bg-white/10 rounded-lg transition-colors shrink-0"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f4f7fb] text-[#0f2040]">
      {/* Desktop sticky navy-to-teal gradient sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 fixed inset-y-0 left-0 z-30 no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-[#081a3a]/60 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-[256px] max-w-[84vw] h-full z-10">{renderSidebarContent()}</aside>
        </div>
      )}

      {/* Main viewport column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[248px]">
        <header className="sticky top-0 z-20 h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200/80 px-4 lg:px-7 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-[#0f2040] hover:bg-slate-100 rounded-lg"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-[18px] font-bold tracking-tight text-[#0f2040] truncate whitespace-nowrap">
              {PAGE_TITLES[activePage]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('prediction')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] btn-primary-gradient shadow-[0_4px_12px_rgba(37,99,235,0.22)] whitespace-nowrap shrink-0"
            >
              <Activity className="w-3.5 h-3.5" aria-hidden="true" />
              Run Prediction
            </button>
            {user && onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="lg:hidden p-2 text-slate-600 hover:text-[#0f2040] hover:bg-slate-100 rounded-lg"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 pb-24 lg:p-7 lg:pb-8 max-w-[1320px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation bar matching reference responsive UX */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-slate-200 px-2 py-1.5 flex items-center justify-around no-print shadow-[0_-2px_10px_rgba(15,32,64,0.06)]"
        aria-label="Quick Mobile Navigation"
      >
        {MOBILE_BOTTOM_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.matchIds.includes(activePage);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                active ? 'text-sky-700' : 'text-slate-500'
              }`}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span className="whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
