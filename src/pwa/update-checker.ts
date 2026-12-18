/**
 * Shell update detection: compares the served `build-info.json` against
 * the version the running page was built with. The build-info file is
 * regenerated with a new content hash on every build, so any deployed
 * change is detectable even if the semver number stays the same.
 */

import { versionInfo } from './version';
import { publicAsset } from '../runtime/public-asset';

export interface UpdateInfo {
  available: boolean;
  version?: string;
  builtAt?: string;
}

export async function checkUpdate(): Promise<UpdateInfo> {
  try {
    const response = await fetch(publicAsset('build-info.json'), { cache: 'no-store' });
    if (!response.ok) return { available: false };
    const info = (await response.json()) as { version: string; hash: string; built_at: string };
    if (info.hash && info.hash !== versionInfo.hash) {
      return { available: true, version: info.version, builtAt: info.built_at };
    }
    return { available: false, version: info.version };
  } catch {
    return { available: false };
  }
}
