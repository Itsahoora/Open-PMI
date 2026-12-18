/**
 * PWA update flow (browser runtime only).
 *
 * The service worker is generated at build time by the Vite plugin in
 * `vite.config.ts`: it precaches the hashed application shell and keeps
 * a `build-info.json` fingerprint. This module:
 *
 * * registers the worker on load,
 * * detects a new version waiting to activate,
 * * shows a user-controlled refresh toast — never reloads silently,
 * * exposes a manual refresh for the Settings page.
 */

import { checkUpdate, type UpdateInfo } from './update-checker';
import { publicAsset } from '../runtime/public-asset';

export interface PwaController {
  checkForUpdate: () => Promise<UpdateInfo>;
  applyUpdate: () => void;
}

let controller: PwaController | null = null;
let onUpdateReady: ((info: UpdateInfo) => void) | null = null;

/** Hook the UI uses to learn about an available shell update. */
export function onPwaUpdate(listener: (info: UpdateInfo) => void): void {
  onUpdateReady = listener;
}

export async function registerServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') {
    return;
  }
  try {
    const registration = await navigator.serviceWorker.register(publicAsset('sw.js'), {
      scope: import.meta.env.BASE_URL,
    });

    const announceIfWaiting = () => {
      const waiting = registration.waiting;
      if (waiting) {
        controller = {
          checkForUpdate: checkUpdate,
          applyUpdate: () => {
            waiting.postMessage({ type: 'SKIP_WAITING' });
          },
        };
        void checkUpdate().then((info) => onUpdateReady?.(info));
      }
    };

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed') {
          announceIfWaiting();
        }
      });
    });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // A new worker took control after the user confirmed the refresh.
      window.location.reload();
    });

    announceIfWaiting();

    // Poll modestly for new deployments while the tab stays open.
    window.setInterval(() => {
      void registration.update();
    }, 1000 * 60 * 30);
  } catch (error) {
    console.warn('service worker registration failed', error);
  }
}

export async function applyAvailableUpdate(): Promise<boolean> {
  if (!controller) return false;
  controller.applyUpdate();
  return true;
}
