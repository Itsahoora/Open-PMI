/**
 * Update-channel preference — the small, honest persistence layer
 * behind the desktop channel selector.
 *
 * The preference only decides WHICH channel the Rust-side update
 * commands resolve; the updater endpoint itself is always derived
 * server-side from the selected channel's release (see
 * src-tauri/src/updater.rs), so this stored string can never redirect
 * an install onto another channel's bits.
 */

import type { UpdateChannel } from './types';

export const UPDATE_CHANNEL_KEY = 'open-pmi-update-channel';

/** Read the persisted channel; anything invalid falls back to stable. */
export function readUpdateChannel(storage: Pick<Storage, 'getItem'> = localStorage): UpdateChannel {
  try {
    const stored = storage.getItem(UPDATE_CHANNEL_KEY);
    return stored === 'development' ? 'development' : 'stable';
  } catch {
    // Storage unavailable (privacy mode, blocked): default channel.
    return 'stable';
  }
}

/** Persist the channel selection; failures are non-fatal (the choice
 * still applies for the current session). */
export function writeUpdateChannel(
  channel: UpdateChannel,
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  try {
    storage.setItem(UPDATE_CHANNEL_KEY, channel);
  } catch {
    // Storage unavailable: keep the in-memory selection only.
  }
}
