/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { Layout } from './components/Layout';
import { PageTabs } from './components/UiPrimitives';
import { apiRequest, setAuthToken, setUnauthorizedHandler } from './lib/api';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { MachinesPage } from './pages/MachinesPage';
import { DatasetsPage } from './pages/DatasetsPage';
import { PredictionPage } from './pages/PredictionPage';
import { TrainingPage } from './pages/TrainingPage';
import { EvaluationPage } from './pages/EvaluationPage';
import { AlertsPage } from './pages/AlertsPage';
import { MaintenancePage } from './pages/MaintenancePage';
import { SchedulerPage } from './pages/SchedulerPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { ReportsPage } from './pages/ReportsPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { SettingsPage } from './pages/SettingsPage';
import type { AlertItem, AuthUser, PageId } from './types';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [openAlertsCount, setOpenAlertsCount] = useState(0);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
      setOpenAlertsCount(0);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const refreshAlertsCount = useCallback(() => {
    if (!user) return;
    apiRequest<AlertItem[]>('/api/alerts?status=Open')
      .then((rows) => setOpenAlertsCount(rows.length))
      .catch(() => {
        // leave current count unchanged on transient failure
      });
  }, [user]);

  useEffect(() => {
    if (user) {
      refreshAlertsCount();
    }
  }, [activePage, refreshAlertsCount, user]);

  const handleAuthenticated = useCallback(({ token, user: signedInUser }: { token: string; user: AuthUser }) => {
    setAuthToken(token);
    setUser(signedInUser);
    setActivePage('dashboard');
  }, []);

  const handleLogout = useCallback(() => {
    apiRequest('/api/auth/logout', { method: 'POST' })
      .catch(() => {
        // clear local session state even if network call fails
      })
      .finally(() => {
        setAuthToken(null);
        setUser(null);
        setOpenAlertsCount(0);
        setActivePage('dashboard');
      });
  }, []);

  if (!user) {
    return <AuthPage onAuthenticated={handleAuthenticated} />;
  }

  const renderPage = () => {
    switch (activePage) {
      case 'dashboard':
      case 'analytics':
        return (
          <div>
            <PageTabs
              tabs={[
                { id: 'dashboard', label: 'Overview' },
                { id: 'analytics', label: 'Analytics' },
              ]}
              activeId={activePage}
              onChange={(id) => setActivePage(id as PageId)}
            />
            {activePage === 'dashboard' ? <DashboardPage onNavigate={setActivePage} /> : <AnalyticsPage />}
          </div>
        );

      case 'machines':
        return <MachinesPage />;

      case 'datasets':
        return <DatasetsPage />;

      case 'prediction':
        return <PredictionPage />;

      case 'evaluation':
      case 'training':
        return (
          <div>
            <PageTabs
              tabs={[
                { id: 'evaluation', label: 'Model Evaluation' },
                { id: 'training', label: 'Train Models' },
              ]}
              activeId={activePage}
              onChange={(id) => setActivePage(id as PageId)}
            />
            {activePage === 'evaluation' ? (
              <EvaluationPage onNavigate={setActivePage} />
            ) : (
              <TrainingPage onNavigate={setActivePage} />
            )}
          </div>
        );

      case 'alerts':
        return <AlertsPage onAlertsChanged={refreshAlertsCount} />;

      case 'maintenance':
      case 'scheduler':
        return (
          <div>
            <PageTabs
              tabs={[
                { id: 'maintenance', label: 'Service Logs' },
                { id: 'scheduler', label: 'Inspection Schedule' },
              ]}
              activeId={activePage}
              onChange={(id) => setActivePage(id as PageId)}
            />
            {activePage === 'maintenance' ? <MaintenancePage /> : <SchedulerPage />}
          </div>
        );

      case 'reports':
        return <ReportsPage />;

      case 'settings':
      case 'audit':
        return (
          <div>
            <PageTabs
              tabs={[
                { id: 'settings', label: 'Preferences' },
                { id: 'audit', label: 'Audit Logs' },
              ]}
              activeId={activePage}
              onChange={(id) => setActivePage(id as PageId)}
            />
            {activePage === 'settings' ? <SettingsPage /> : <AuditLogsPage />}
          </div>
        );

      default:
        return <DashboardPage onNavigate={setActivePage} />;
    }
  };

  return (
    <Layout
      activePage={activePage}
      onNavigate={setActivePage}
      openAlertsCount={openAlertsCount}
      user={user}
      onLogout={handleLogout}
    >
      {renderPage()}
    </Layout>
  );
}
