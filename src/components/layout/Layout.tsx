import React, { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { cn } from '../../utils/cn';
import { useI18n } from '../../i18n';
import { Sidebar } from './Sidebar';
import { Header } from './Header';

export function Layout() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const { t } = useI18n();

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  // Sidebar is always at logical start (left in LTR, right in RTL).
  // Main content needs margin on the logical start side.
  const sidebarMargin = sidebarCollapsed ? 'lg:ms-16' : 'lg:ms-64';

  return (
    <div className="min-h-screen bg-theme-bg/60">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:z-[10000] focus:start-4 focus:top-4 focus:rounded-lg focus:bg-theme-panel focus:px-4 focus:py-2 focus:text-theme-text"
      >
        {t('a11y.skip')}
      </a>

      <div className="hidden lg:block">
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed((value) => !value)}
        />
      </div>

      {mobileMenuOpen && (
        <>
          <button
            type="button"
            className="fixed inset-0 z-40 bg-black/55 backdrop-blur-sm lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
            aria-label={t('header.closeMenu')}
          />
          <div className="lg:hidden fixed top-20 h-[calc(100vh-80px)] w-full overflow-y-auto border border-theme-border bg-theme-panel/95 backdrop-blur-xl shadow-elevation-lg z-50">
            <Sidebar collapsed={false} onToggle={() => setMobileMenuOpen(false)} />
          </div>
        </>
      )}

      <Header
        onMenuClick={() => setMobileMenuOpen(true)}
        sidebarCollapsed={sidebarCollapsed}
      />

      <main
        className={cn(
          'min-h-screen pt-20 transition-[margin-inline-start] duration-300 ease-out',
          sidebarMargin
        )}
        id="main-content"
        role="main"
      >
        <div className="mx-auto max-w-[1500px] p-5 sm:p-7 xl:p-9">
          <div key={location.pathname} className="animate-page">
            <Outlet />
          </div>
        </div>
      </main>
    </div>
  );
}
