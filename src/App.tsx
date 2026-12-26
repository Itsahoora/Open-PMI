/**
 * Root component: providers + routing for both products.
 *
 * * Website at `/`, `/docs`, `/download`, `/privacy`.
 * * The workstation at `/app/*` behind the instrument shell.
 * * Inside the Tauri desktop shell the startup landing in `main.tsx`
 *   boots straight into `/app`; the website remains reachable there via
 *   the dock's "Back to website" link.
 */

import React, { Suspense, lazy, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { I18nProvider } from './i18n';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './state/toasts';
import { RuntimeScope } from './runtime/context';
import { Snowfall } from './snow/Snowfall';
import { AppShell } from './components/shell/AppShell';
import { isTauriEnvironment } from './runtime/detect';
import { onPwaUpdate, registerServiceWorker, applyAvailableUpdate } from './pwa/register';
import { useToast } from './state/toasts';
import { useI18n } from './i18n';

// Route-level code splitting.
const SiteLayout = lazy(() =>
  import('./pages/site/SiteLayout').then((m) => ({ default: m.SiteLayout })),
);
const SiteHome = lazy(() =>
  import('./pages/site/SiteLayout').then((m) => ({ default: m.SiteHome })),
);
const SiteDocs = lazy(() =>
  import('./pages/site/SitePages').then((m) => ({ default: m.SiteDocs })),
);
const SiteDownload = lazy(() =>
  import('./pages/site/SitePages').then((m) => ({ default: m.SiteDownload })),
);
const SitePrivacy = lazy(() =>
  import('./pages/site/SitePages').then((m) => ({ default: m.SitePrivacy })),
);
const ObservatoryPage = lazy(() =>
  import('./pages/app/Observatory').then((m) => ({ default: m.ObservatoryPage })),
);
const CatalogPage = lazy(() =>
  import('./pages/app/Catalog').then((m) => ({ default: m.CatalogPage })),
);
const ModelStudioPage = lazy(() =>
  import('./pages/app/ModelStudio').then((m) => ({ default: m.ModelStudioPage })),
);
const TrainingPage = lazy(() =>
  import('./pages/app/Training').then((m) => ({ default: m.TrainingPage })),
);
const ExperimentsPage = lazy(() =>
  import('./pages/app/Experiments').then((m) => ({ default: m.ExperimentsPage })),
);
const AnalysisPage = lazy(() =>
  import('./pages/app/Analysis').then((m) => ({ default: m.AnalysisPage })),
);
const DiagnosticsPage = lazy(() =>
  import('./pages/app/Diagnostics').then((m) => ({ default: m.DiagnosticsPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/app/Settings').then((m) => ({ default: m.SettingsPage })),
);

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

/** Small fallback shown while a site chunk loads. */
function RouteLoading() {
  return (
    <div className="route-loading" role="status" aria-label="Loading page">
      <div className="frost-spinner" />
    </div>
  );
}

function AppRoutes() {
  return (
    <Routes>
      {/* Public website */}
      <Route
        element={
          <Suspense fallback={<RouteLoading />}>
            <SiteLayout />
          </Suspense>
        }
      >
        <Route
          path="/"
          element={
            <Suspense fallback={<RouteLoading />}>
              <SiteHome />
            </Suspense>
          }
        />
        <Route
          path="/docs"
          element={
            <Suspense fallback={<RouteLoading />}>
              <SiteDocs />
            </Suspense>
          }
        />
        <Route
          path="/download"
          element={
            <Suspense fallback={<RouteLoading />}>
              <SiteDownload />
            </Suspense>
          }
        />
        <Route
          path="/privacy"
          element={
            <Suspense fallback={<RouteLoading />}>
              <SitePrivacy />
            </Suspense>
          }
        />
      </Route>

      {/* Workstation (shell owns route-level Suspense so nav stays mounted) */}
      <Route
        path="/app"
        element={
          <RuntimeScope>
            <AppShell />
          </RuntimeScope>
        }
      >
        <Route index element={<ObservatoryPage />} />
        <Route path="catalog" element={<CatalogPage />} />
        <Route path="models/:modelId" element={<ModelStudioPage />} />
        <Route path="training" element={<TrainingPage />} />
        <Route path="experiments" element={<ExperimentsPage />} />
        <Route path="analysis" element={<AnalysisPage />} />
        <Route path="diagnostics" element={<DiagnosticsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      {/* Unknown routes */}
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
            <HashRouter>
              <AppRoutes />
            </HashRouter>
          </ToastProvider>
        </ThemeProvider>
      </I18nProvider>
    </React.StrictMode>
  );
}
