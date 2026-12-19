/**
 * Regression tests for the desktop startup landing and the welcome banner.
 *
 * Root cause under test: the removed `DesktopRedirect` component treated
 * the HashRouter *route* path as if it were the document path and
 * "redirected" with `window.location.replace('/app')` — a full document
 * navigation. The fragment never received the destination, so after the
 * reboot the router still read route `/`, the guard `location.pathname
 * === '/'` was true again, and the redirect fired again: an endless
 * full-reload loop stuck on the website welcome screen. Every cycle
 * refetched the banner SVG, which was the visible flicker that made the
 * welcome screen unusable, and every packaged release opened the same
 * website homepage instead of the workstation.
 *
 * The startup landing now happens in `main.tsx` through
 * `desktopLandingTarget()`: a fragment-only navigation (`#/app`) applied
 * once, before the router mounts, only when the desktop shell boots
 * without an explicit destination.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { ThemeProvider } from '../context/ThemeContext';
import { ToastProvider } from '../state/toasts';
import { SiteLayout, SiteHome } from '../pages/site/SiteLayout';
import { publicAsset } from '../runtime/public-asset';
import { desktopLandingTarget } from '../runtime/detect';
import App from '../App';

describe('desktopLandingTarget (startup landing decision)', () => {
  it('lands in the workstation when the desktop shell boots without a destination', () => {
    expect(desktopLandingTarget('', true)).toBe('#/app');
    expect(desktopLandingTarget('#', true)).toBe('#/app');
  });

  it('honors explicit destinations instead of overriding them', () => {
    // Deep links and the dock's "Back to website" link set a real
    // fragment; the startup landing must never fight the user.
    expect(desktopLandingTarget('#/docs', true)).toBeNull();
    expect(desktopLandingTarget('#/download', true)).toBeNull();
    expect(desktopLandingTarget('#/', true)).toBeNull();
    expect(desktopLandingTarget('#/app', true)).toBeNull();
  });

  it('never lands in the workstation outside the desktop shell', () => {
    // The public website keeps its own homepage in browsers and PWAs.
    expect(desktopLandingTarget('', false)).toBeNull();
    expect(desktopLandingTarget('#', false)).toBeNull();
    expect(desktopLandingTarget('#/anything', false)).toBeNull();
  });

  it('returns a fragment-only destination that cannot reload the document', () => {
    const target = desktopLandingTarget('', true);
    // A fragment-only URL navigation is same-document by spec; anything
    // that would rewrite the document path (the old `replace('/app')`)
    // reboots the whole app instead of routing it.
    expect(target).toMatch(/^#/);
    const resolved = new URL(target ?? '', 'http://localhost:3000/somewhere/index.html');
    expect(resolved.pathname).toBe('/somewhere/index.html');
  });
});

describe('App routing (welcome screen regression)', () => {
  /**
   * jsdom makes `Location` methods unforgeable, but the `location`
   * property on `window` is configurable: swap it for a recording proxy
   * so a reintroduced full-document navigation is observable (and
   * harmless) instead of a jsdom "not implemented" navigation attempt.
   */
  function interceptDocumentNavigation(): { calls: string[]; restore: () => void } {
    const calls: string[] = [];
    const realLocation = window.location;
    const proxy = new Proxy(realLocation, {
      get(target, prop, receiver) {
        if (prop === 'replace' || prop === 'assign' || prop === 'reload') {
          return (arg?: string) => {
            calls.push(`${String(prop)}(${arg ?? ''})`);
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
      set(target, prop, value) {
        return Reflect.set(target, prop, value, target);
      },
    });
    const original = Object.getOwnPropertyDescriptor(window, 'location');
    Object.defineProperty(window, 'location', {
      value: proxy,
      configurable: true,
      writable: true,
    });
    return {
      calls,
      restore: () => {
        if (original) Object.defineProperty(window, 'location', original);
      },
    };
  }

  beforeEach(() => {
    window.history.replaceState(null, '', '#/app');
  });

  it('renders the workstation for the desktop landing route without full-document navigation', async () => {
    const nav = interceptDocumentNavigation();
    try {
      render(<App />);

      // The workstation shell (instrument rail), not the website welcome
      // screen, is what the desktop release must open.
      await waitFor(() => {
        expect(document.querySelector('.instrument-rail')).not.toBeNull();
      });
      expect(document.querySelector('.site-body')).toBeNull();

      // The regression: the old DesktopRedirect performed a full document
      // navigation (window.location.replace('/app')) on every boot.
      expect(nav.calls).toEqual([]);
    } finally {
      nav.restore();
    }
  });

  it('keeps the website homepage reachable at #/ for the dock link', async () => {
    const nav = interceptDocumentNavigation();
    try {
      window.history.replaceState(null, '', '#/');
      render(<App />);

      await waitFor(() => {
        expect(document.querySelector('.site-body')).not.toBeNull();
      });
      expect(nav.calls).toEqual([]);
    } finally {
      nav.restore();
    }
  });
});

describe('welcome banner stability', () => {
  function renderSiteHome() {
    return render(
      <I18nProvider>
        <ThemeProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={['/']}>
              <Routes>
                <Route element={<SiteLayout />}>
                  <Route index element={<SiteHome />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </ThemeProvider>
      </I18nProvider>,
    );
  }

  it('references the bundled banner through the stable same-origin asset path', () => {
    renderSiteHome();
    const banner = screen.getByAltText(
      'Open-PMI Polar Observatory — A Next-Generation Machine Learning Research Environment',
    );
    expect(banner).toHaveAttribute('src', publicAsset('images/polar-observatory-banner.svg'));
  });

  it('declares intrinsic dimensions so the layout is stable while the banner loads', () => {
    renderSiteHome();
    const banner = screen.getByAltText(
      'Open-PMI Polar Observatory — A Next-Generation Machine Learning Research Environment',
    );
    // Without width/height the image starts at zero height and shifts the
    // whole page once the (490 KB) SVG decodes — repeated layout collapse
    // and re-expansion is perceived as flicker.
    expect(banner).toHaveAttribute('width', '1983');
    expect(banner).toHaveAttribute('height', '793');
  });
});
