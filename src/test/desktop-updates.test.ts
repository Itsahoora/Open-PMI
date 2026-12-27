/**
 * Desktop provider update-channel integration.
 *
 * The provider's update methods must call the channel-aware Rust
 * commands (check_channel_update / install_channel_update) with the
 * selected channel, map the report onto UpdateCheckResult honestly,
 * and surface Rust's precise error strings verbatim — never a silent
 * "no update" that hides a broken channel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopRuntimeProvider } from '../runtime/desktop';

const invoke = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));

const listen = vi.fn();

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => listen(...args),
}));

vi.mock('@tauri-apps/plugin-process', () => ({
  relaunch: vi.fn(),
}));

const report = (overrides: Record<string, unknown> = {}) => ({
  channel: 'stable',
  current_version: '3.0.0',
  latest_version: '3.1.0',
  update_available: true,
  release_tag: 'v3.1.0-build.42',
  release_url: 'https://github.com/Itsahoora/Open-PMI/releases/tag/v3.1.0-build.42',
  release_name: 'Open-PMI 3.1.0',
  release_notes: 'Signed release notes.',
  published_at: '2026-12-23T08:00:00Z',
  updater_manifest_url:
    'https://github.com/Itsahoora/Open-PMI/releases/download/v3.1.0-build.42/latest-stable.json',
  ...overrides,
});

describe('DesktopRuntimeProvider update channels', () => {
  let provider: DesktopRuntimeProvider;

  beforeEach(() => {
    provider = new DesktopRuntimeProvider();
    invoke.mockReset();
    listen.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('checks the selected channel through the Rust command', async () => {
    invoke.mockResolvedValueOnce(
      report({ channel: 'development', release_tag: 'v3.1.0-dev.7' }),
    );
    const result = await provider.checkApplicationUpdate('development');
    expect(invoke).toHaveBeenCalledWith('check_channel_update', { channel: 'development' });
    expect(result.available).toBe(true);
    expect(result.version).toBe('3.1.0');
    expect(result.notes).toContain('Signed release notes.');
  });

  it('defaults to the stable channel when none is passed', async () => {
    invoke.mockResolvedValueOnce(report({ update_available: false }));
    const result = await provider.checkApplicationUpdate();
    expect(invoke).toHaveBeenCalledWith('check_channel_update', { channel: 'stable' });
    expect(result.available).toBe(false);
    // The channel's latest version is still reported.
    expect(result.version).toBe('3.1.0');
  });

  it('reports channel errors verbatim instead of pretending there is no update', async () => {
    invoke.mockRejectedValueOnce(
      new Error(
        'release v3.1.0-build.42 has no signed updater manifest (404) — the repository\'s update signing keys are not configured yet.',
      ),
    );
    const result = await provider.checkApplicationUpdate('stable');
    expect(result.available).toBe(false);
    expect(result.error).toContain('no signed updater manifest');
    expect(result.error).toContain('signing keys');
  });

  it('installs through the channel command and streams progress events as fractions', async () => {
    let progressHandler: ((event: { payload: unknown }) => void) | undefined;
    listen.mockImplementationOnce(
      async (_channel: string, handler: (event: { payload: unknown }) => void) => {
        progressHandler = handler;
        return () => undefined;
      });
    invoke.mockImplementationOnce(async () => {
      // Progress events arrive while Rust is installing.
      progressHandler?.({ payload: { received: 250, total: 1000 } });
      progressHandler?.({ payload: { received: 1000, total: 1000 } });
      return report();
    });

    const fractions: number[] = [];
    const installed = await provider.installApplicationUpdate(
      (fraction) => fractions.push(fraction),
      'development',
    );

    expect(installed).toBe(true);
    expect(invoke).toHaveBeenCalledWith('install_channel_update', { channel: 'development' });
    expect(fractions).toEqual([0.25, 1]);
  });

  it('propagates install errors (never a silent false) and unsubscribes the progress listener', async () => {
    const stop = vi.fn();
    listen.mockResolvedValueOnce(stop);
    invoke.mockRejectedValueOnce(new Error('the update check failed: network'));

    await expect(provider.installApplicationUpdate(undefined, 'stable')).rejects.toThrow(
      /update check failed/,
    );
    expect(invoke).toHaveBeenCalledWith('install_channel_update', { channel: 'stable' });
    // The listener must be torn down even when the command fails, or a
    // failed install would leak a subscription.
    expect(stop).toHaveBeenCalled();
  });
});
