/**
 * Root component: providers + routing for both products.
 *
 * * Website at `/`, `/docs`, `/download`, `/privacy`.
 * * The workstation at `/app/*` behind the instrument shell.
 * * Inside the Tauri desktop shell the startup landing in `main.tsx`
 *   boots straight into `/app`; the website remains reachable there via
 *   the dock's "Back to website" link.
 */

import React, { Suspense, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { I18nProvider } from './i18n';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './state/toasts';
import { RuntimeScope } from './runtime/context';
import { Snowfall } from './components/ambient/Snowfall';
import { AppShell } from './components/shell/AppShell';
import { SiteLayout, SiteHome } from './pages/site/SiteLayout';
import { SiteDownload, SiteDocs, SitePrivacy } from './pages/site/SitePages';
import { ObservatoryPage } from './pages/app/Observatory';
import { CatalogPage } from './pages/app/Catalog';
import { ModelStudioPage } from './pages/app/ModelStudio';
import { TrainingPage } from './pages/app/Training';
import { ExperimentsPage } from './pages/app/Experiments';
import { AnalysisPage } from './pages/app/Analysis';
import { DiagnosticsPage } from './pages/app/Diagnostics';
import { SettingsPage } from './pages/app/Settings';
import { isTauriEnvironment } from './runtime/detect';
import { onPwaUpdate, registerServiceWorker, applyAvailableUpdate } from './pwa/register';
import { useToast } from './state/toasts';
import { useI18n } from './i18n';


/**
 * Browser-only: when the service worker has a new application shell
 * waiting, announce it with a user-controlled toast — never reload
 * silently. (The desktop runtime updates through its own plugin.)
 */
function PwaUpdateToast() {
  const { t } = useI18n();
  const { toast } = useToast();
  useEffect(() => {
    onPwaUpdate(() => {
      toast({
        title: t('update.pwa.title'),
        body: t('update.pwa.body'),
        variant: 'info',
        action: {
          label: t('update.pwa.refresh'),
          onClick: () => {
            void applyAvailableUpdate();
          },
        },
      });
    });
  }, [t, toast]);
  return null;
}

function AppRoutes() {
  return (
    <Routes>
      {/* Public website */}
      <Route element={<SiteLayout />}>
        <Route path="/" element={<SiteHome />} />
        <Route path="/docs" element={<SiteDocs />} />
        <Route path="/download" element={<SiteDownload />} />
        <Route path="/privacy" element={<SitePrivacy />} />
      </Route>

      {/* Workstation */}
      <Route path="/app" element={<AppShell />}>
        <Route index element={<ObservatoryPage />} />
        <Route path="catalog" element={<CatalogPage />} />
        <Route path="models/:modelId" element={<ModelStudioPage />} />
        <Route path="training" element={<TrainingPage />} />
        <Route path="experiments" element={<ExperimentsPage />} />
        <Route path="analysis" element={<AnalysisPage />} />
        <Route path="diagnostics" element={<DiagnosticsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  useEffect(() => {
    // Service worker only in a real browser (never inside Tauri).
    if (!isTauriEnvironment() && 'serviceWorker' in navigator) {
      void registerServiceWorker();
    }
  }, []);

  return (
    <React.StrictMode>
      <I18nProvider>
        <ThemeProvider>
          <ToastProvider>
            <PwaUpdateToast />
            <div className="polar-canvas" aria-hidden="true" />
            <Snowfall />
            <RuntimeScope>
              <Suspense fallback={<div className="polar-canvas" />}>
                <HashRouter>
                  <AppRoutes />
                </HashRouter>
              </Suspense>
            </RuntimeScope>
          </ToastProvider>
        </ThemeProvider>
      </I18nProvider>
    </React.StrictMode>
  );
}
