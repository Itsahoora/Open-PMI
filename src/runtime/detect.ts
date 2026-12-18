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

export function engineCompanionUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const fromSettings = window.localStorage.getItem('open-pmi-engine-url');
  if (fromSettings && fromSettings.trim()) return fromSettings.trim();
  return null;
}

export async function createProvider(): Promise<RuntimeProvider> {
  if (isTauriEnvironment()) {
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
