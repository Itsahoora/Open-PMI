/**
 * Runtime detection. `@tauri-apps/api/core` exposes `isTauri()` from
 * v2.1; a window-property fallback keeps older versions working. The
 * engine companion is selected only when explicitly configured.
 */

import type { RuntimeProvider } from './types';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: Record<string, unknown>;
  }
}

export function isTauriEnvironment(): boolean {
  try {
    // Imported lazily elsewhere; here we only probe the environment.
    return typeof window !== 'undefined' && window.__TAURI_INTERNALS__ !== undefined;
  } catch {
    return false;
  }
}

/**
 * Where the desktop shell should land on startup.
 *
 * The app routes through `HashRouter`, so a destination lives in the URL
 * *fragment* (`…/index.html#/app`), never in the document path. When the
 * desktop window boots without a fragment the shell lands in the
 * workstation; an explicit fragment — including `#/` — is the user's own
 * destination and is always honored (this is what keeps the dock's
 * "Back to website" link working after startup).
 *
 * Returns the fragment to land on, or `null` when no landing is needed.
 * The caller must apply it with `window.location.replace(fragment)` — a
 * fragment-only navigation that reloads nothing.
 */
export function desktopLandingTarget(hash: string, isDesktop: boolean): string | null {
  if (!isDesktop) return null;
  // '' = no fragment at all; '#' = bare fragment. Both carry no destination.
  if (hash === '' || hash === '#') return '#/app';
  return null;
}

export function engineCompanionUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const fromSettings = window.localStorage.getItem('open-pmi-engine-url');
    if (fromSettings && fromSettings.trim()) return fromSettings.trim();
  } catch {
    // Storage disabled: behave as if no engine is configured.
  }
  return null;
}

/** Android detection — the desktop provider links against native ORT
 *  dylibs and a Python bridge that do not exist on Android; inside the
 *  Tauri WebView the supported runtime is the browser provider
 *  (ONNX Runtime Web WASM, worker training, IndexedDB). */
function isAndroidHost(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent);
}

export async function createProvider(): Promise<RuntimeProvider> {
  if (isTauriEnvironment()) {
    if (isAndroidHost()) {
      const { BrowserRuntimeProvider } = await import('./browser');
      return new BrowserRuntimeProvider();
    }
    const { DesktopRuntimeProvider } = await import('./desktop');
    return new DesktopRuntimeProvider();
  }
  if (engineCompanionUrl()) {
    const { EngineRuntimeProvider } = await import('./engine');
    return new EngineRuntimeProvider();
  }
  const { BrowserRuntimeProvider } = await import('./browser');
  return new BrowserRuntimeProvider();
}
