/**
 * Snow physics — pure particle math.
 *
 * * Gravity is stylized (gentle) and every flake approaches a
 *   size-dependent terminal velocity through an exponential approach,
 *   which is the observable shape of quadratic air drag.
 * * Wind is a gusty random walk: the target changes every few seconds
 *   and the current value eases toward it — never a jump.
 * * Turbulence is a per-flake sine wobble; amplitude scales with size.
 *
 * Every function guards its inputs so the simulation can never emit
 * NaN into rendering.
 */

import type { SnowParticle, WindState } from './types';

/** Stylized gravity acceleration (px/s²) — snow, not stones. */
export const GRAVITY = 26;
/** Absolute fall-speed ceiling (px/s) keeps the scene readable. */
export const MAX_FALL_SPEED = 120;
/** Wind never exceeds this magnitude (px/s). */
export const WIND_LIMIT = 64;
/** Minimum ms between wind retargets. */
export const WIND_MIN_INTERVAL = 2000;
/** Wind retarget window (ms) added to the minimum. */
export const WIND_MAX_JITTER = 4000;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Bigger, denser flakes fall faster; hard-capped for readability. */
export function terminalVelocity(size: number, density: number): number {
  const safeSize = Number.isFinite(size) ? clamp(Math.abs(size), 0.4, 8) : 1;
  const safeDensity = Number.isFinite(density) ? clamp(Math.abs(density), 0.4, 2) : 1;
  return Math.min(MAX_FALL_SPEED, 16 + safeSize * 13 * safeDensity);
}

/**
 * Approach terminal velocity. From rest a flake accelerates; released
 * above terminal speed it decays back. Shape matches quadratic drag.
 */
export function advanceVertical(particle: SnowParticle, dt: number): void {
  const terminal = terminalVelocity(particle.size, particle.density);
  const safeVy = Number.isFinite(particle.vy) ? particle.vy : 0;
  particle.vy = terminal + (safeVy - terminal) * Math.exp(-dt * 2.4);
}

/** Horizontal velocity eases toward the wind field (density-weighted). */
export function advanceHorizontal(particle: SnowParticle, dt: number, wind: WindState): void {
  const windValue = Number.isFinite(wind.value) ? wind.value : 0;
  const target = windValue * (0.35 + 0.5 * particle.density);
  const safeVx = Number.isFinite(particle.vx) ? particle.vx : 0;
  particle.vx = safeVx + (target - safeVx) * Math.min(1, dt * 1.4);
}

/** Per-flake horizontal turbulence contribution (px/s). Bounded by size. */
export function turbulence(particle: SnowParticle, time: number): number {
  const phase = Number.isFinite(particle.wobblePhase) ? particle.wobblePhase : 0;
  const speed = Number.isFinite(particle.wobbleSpeed) ? particle.wobbleSpeed : 1;
  const amplitude = 2.2 + clamp(particle.size, 0.4, 8) * 0.35;
  return Math.sin(time * speed + phase) * amplitude;
}

/**
 * One gusty wind step. `now` is a monotonic timestamp in ms; `random`
 * is injected so tests are deterministic. Changes are gradual and
 * bounded by WIND_LIMIT.
 */
export function updateWind(wind: WindState, dt: number, now: number, random: () => number): void {
  if (now >= wind.nextChange) {
    wind.target = (random() * 2 - 1) * WIND_LIMIT;
    wind.nextChange = now + WIND_MIN_INTERVAL + random() * WIND_MAX_JITTER;
  }
  const safeValue = Number.isFinite(wind.value) ? wind.value : 0;
  const safeTarget = Number.isFinite(wind.target) ? clamp(wind.target, -WIND_LIMIT, WIND_LIMIT) : 0;
  wind.value = clamp(safeValue + (safeTarget - safeValue) * Math.min(1, dt * 0.5), -WIND_LIMIT, WIND_LIMIT);
}

/** Integrate position and rotation for one particle over dt seconds. */
export function integrateParticle(
  particle: SnowParticle,
  dt: number,
  time: number,
  wind: WindState,
): void {
  advanceVertical(particle, dt);
  advanceHorizontal(particle, dt, wind);
  particle.x += (particle.vx + turbulence(particle, time)) * dt;
  particle.y += particle.vy * dt;
  particle.rotation += particle.rotationVelocity * dt;
}

/** A particle is healthy when every field is finite. */
export function isFiniteParticle(particle: SnowParticle): boolean {
  return (
    Number.isFinite(particle.x) &&
    Number.isFinite(particle.y) &&
    Number.isFinite(particle.vx) &&
    Number.isFinite(particle.vy) &&
    Number.isFinite(particle.rotation)
  );
}
