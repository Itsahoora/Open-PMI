/**
 * Route-based snowfall intensity.
 *
 * Snow is atmospheric, never a distraction: workspaces where users
 * read dense output (Studio, Training, Analysis, Settings) run at low
 * intensity; the welcome site and the Observatory run higher. Intensity
 * multiplies the particle budget, never the physics constants.
 */

import type { SnowfallLevel } from './types';

/** Longest-prefix route table (order-independent). */
export const ROUTE_INTENSITY: ReadonlyArray<readonly [string, number]> = [
  ['/', 1.15], // welcome site — medium-high
  ['/app/catalog', 0.8],
  ['/app/models', 0.5], // studio — low
  ['/app/training', 0.5], // training lab — low
  ['/app/experiments', 0.7],
  ['/app/analysis', 0.5], // dataset analysis — low
  ['/app/diagnostics', 0.6],
  ['/app/settings', 0.5], // settings — low
  ['/app', 1.0], // observatory — medium
];

/** Fallback for unmatched routes. */
export const DEFAULT_ROUTE_INTENSITY = 0.7;

export const LEVEL_MULTIPLIER: Readonly<Record<SnowfallLevel, number>> = {
  off: 0,
  low: 0.45,
  medium: 1,
  high: 1.6,
};

export function routeSnowIntensity(pathname: string): number {
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
  let bestPrefix: string | null = null;
  let bestIntensity = DEFAULT_ROUTE_INTENSITY;
  for (const [prefix, intensity] of ROUTE_INTENSITY) {
    // '/' is the site home and matches exactly, otherwise it would
    // shadow every app route (they all start with '/').
    const matches = prefix === '/' ? path === '/' : path.startsWith(prefix);
    if (matches && (bestPrefix === null || prefix.length > bestPrefix.length)) {
      bestPrefix = prefix;
      bestIntensity = intensity;
    }
  }
  return bestIntensity;
}

/**
 * Adaptive particle budget: viewport area × level × route. Phones get
 * naturally smaller budgets; the absolute cap protects long sessions.
 */
export function computeBudget(
  width: number,
  height: number,
  level: SnowfallLevel,
  route: string,
): number {
  const base = (Math.max(0, width) * Math.max(0, height)) / 14000;
  const budget = base * LEVEL_MULTIPLIER[level] * routeSnowIntensity(route);
  return Math.max(0, Math.min(240, Math.floor(budget)));
}
