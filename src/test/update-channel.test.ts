/**
 * Update-channel preference persistence.
 *
 * The desktop channel selector must persist across restarts, default
 * to stable, and reject stored garbage — never crash on it.
 */
import { describe, expect, it, vi } from 'vitest';
import { readUpdateChannel, writeUpdateChannel } from '../runtime/update-channel';

function fakeStorage(): Pick<Storage, 'getItem' | 'setItem'> & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
}

describe('update channel preference', () => {
  it('defaults to stable when nothing is stored', () => {
    expect(readUpdateChannel(fakeStorage())).toBe('stable');
  });

  it('round-trips a development selection across restarts', () => {
    const storage = fakeStorage();
    writeUpdateChannel('development', storage);
    expect(storage.store.get('open-pmi-update-channel')).toBe('development');
    expect(readUpdateChannel(storage)).toBe('development');
  });

  it('falls back to stable on corrupted stored values', () => {
    const storage = fakeStorage();
    storage.store.set('open-pmi-update-channel', 'nightly');
    expect(readUpdateChannel(storage)).toBe('stable');
  });

  it('survives unavailable storage (privacy modes) on both read and write', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readUpdateChannel(blocked)).toBe('stable');
    expect(() => writeUpdateChannel('development', blocked)).not.toThrow();
  });

  it('stability check: the preference is only ever stable|development', () => {
    const storage = fakeStorage();
    for (const value of ['stable', 'development', '', 'null', '[]']) {
      storage.store.set('open-pmi-update-channel', value);
      const read = readUpdateChannel(storage);
      expect(read === 'stable' || read === 'development').toBe(true);
    }
    expect(vi.fn()).not.toHaveBeenCalled();
  });
});
