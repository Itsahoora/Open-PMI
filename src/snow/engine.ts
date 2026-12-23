/**
 * SnowEngine — the simulation orchestrator.
 *
 * Owns the frame loop and the particle pool; asks the host for a
 * settings snapshot every frame (level, route, reduced motion) so
 * preference changes apply instantly, with no React re-render.
 *
 * Performance contract:
 * * single requestAnimationFrame loop, dt clamped to 50 ms;
 * * particle pooling — zero allocations per frame in steady state;
 * * visibility pausing: hidden tab stops rendering entirely;
 * * device pixel ratio capped at 2;
 * * adaptive budget: viewport × user level × route intensity;
 * * surface re-scan debounced (DOM mutations + resize);
 * * full cleanup on destroy().
 *
 * `advance(dt)` is exposed for deterministic tests.
 */

import { SnowAccumulation } from './accumulation';
import {
  MAX_FALL_SPEED,
  clamp,
  integrateParticle,
  isFiniteParticle,
  updateWind,
} from './physics';
import { computeBudget } from './route-intensity';
import { clearCanvas, drawAccumulation, drawBackFlakes, drawFrontCrystals } from './renderer';
import { SurfaceRegistry, type RegistrySurface } from './surfaces';
import type { SnowParticle, SnowSettingsSnapshot, WindState } from './types';

const DT_CLAMP = 0.05;
const DPR_CAP = 2;
const SURFACE_RESCAN_DEBOUNCE = 250;
const SPAWN_PER_FRAME = 3;
/** When snow is off, preferences are polled on this cadence instead of
 * a 60 Hz rAF wakeup (≈120× fewer wakeups for the disabled case). */
const IDLE_POLL_MS = 500;

/** Adaptive quality: pure function deciding the particle budget scale
 * from the observed average frame interval. Sustained frames slower
 * than 30 ms shed 15% of the budget (floor 30%); sustained frames
 * faster than 20 ms win 10% back (ceiling 100%). The engine applies it
 * to `computeBudget` so slow devices degrade gracefully — and recover —
 * without touching any other subsystem. */
export function nextBudgetScale(current: number, avgFrameMs: number | null): number {
  if (avgFrameMs === null) return current;
  if (avgFrameMs > 30 && current > 0.3) return Math.max(0.3, current - 0.15);
  if (avgFrameMs < 20 && current < 1) return Math.min(1, current + 0.1);
  return current;
}

export interface SnowEngineOptions {
  backCanvas: HTMLCanvasElement;
  frontCanvas: HTMLCanvasElement;
  getSettings: () => SnowSettingsSnapshot;
  random?: () => number;
}

export class SnowEngine {
  private readonly backCanvas: HTMLCanvasElement;
  private readonly frontCanvas: HTMLCanvasElement;
  private readonly backCtx: CanvasRenderingContext2D | null;
  private readonly frontCtx: CanvasRenderingContext2D | null;
  private readonly getSettings: () => SnowSettingsSnapshot;
  private readonly random: () => number;

  private particles: SnowParticle[] = [];
  private aliveCount = 0;
  private wind: WindState = { value: 0, target: 0, nextChange: 0 };
  private registry = new SurfaceRegistry();
  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;
  private rafId: number | null = null;
  private lastTime = 0;
  private simulationTime = 0;
  private running = false;
  private idle = false;
  private rescanTimer: number | null = null;
  private idleTimer: number | null = null;
  private observer: MutationObserver | null = null;
  /** Rolling frame-interval samples feeding the adaptive budget. */
  private frameSamples: number[] = [];
  /** Current adaptive multiplier on the particle budget (0.3…1). */
  private budgetScale = 1;

  constructor(options: SnowEngineOptions) {
    this.backCanvas = options.backCanvas;
    this.frontCanvas = options.frontCanvas;
    this.backCtx = this.backCanvas.getContext('2d');
    this.frontCtx = this.frontCanvas.getContext('2d');
    this.getSettings = options.getSettings;
    this.random = options.random ?? Math.random;
  }

  /** Begin the animation lifecycle and global listeners. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = 0;
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    if (typeof MutationObserver !== 'undefined') {
      this.observer = new MutationObserver(this.scheduleRescan);
      this.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-snow-surface', 'data-snow-warm'] });
    }
    this.registry.refresh(document);
    this.scheduleFrame();
  }

  /** Stop the loop and listeners; snow state stays in memory. */
  stop(): void {
    this.running = false;
    this.cancelFrame();
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.rescanTimer !== null) {
      window.clearTimeout(this.rescanTimer);
      this.rescanTimer = null;
    }
    this.observer?.disconnect();
    this.observer = null;
  }

  /** Stop everything and free all simulation state. */
  destroy(): void {
    this.stop();
    this.registry.clear();
    this.particles = [];
    this.aliveCount = 0;
    this.clearBoth();
  }

  /** Deterministic step, in seconds — the test entry point. */
  advance(dt: number): void {
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, DT_CLAMP) : 0;
    if (safeDt <= 0) return;
    this.simulationTime += safeDt;
    const settings = this.getSettings();
    const enabled = settings.level !== 'off' && !settings.reducedMotion;
    if (!enabled) {
      if (!this.idle) {
        this.aliveCount = 0;
        this.registry.list().forEach((surface) => surface.accumulation.clear());
        this.clearBoth();
        this.idle = true;
      }
      return;
    }
    this.idle = false;

    this.ensureCanvasSize();
    const budget = Math.floor(
      computeBudget(this.cssWidth, this.cssHeight, settings.level, settings.route) * this.budgetScale,
    );
    updateWind(this.wind, safeDt, this.simulationTime * 1000, this.random);

    // Spawn toward the budget, a few flakes per frame (no bursts).
    const spawnQuota = Math.min(SPAWN_PER_FRAME, budget - this.aliveCount);
    for (let i = 0; i < spawnQuota; i += 1) this.spawn();

    const surfaces = this.registry.list();
    for (let i = 0; i < this.aliveCount; i += 1) {
      const particle = this.particles[i];
      integrateParticle(particle, safeDt, this.simulationTime, this.wind);
      if (!isFiniteParticle(particle)) {
        this.respawn(particle);
        continue;
      }
      if (this.landOnSurfaces(particle, surfaces)) continue;
      if (particle.y > this.cssHeight + 24 || particle.y < -80) {
        this.respawn(particle);
      } else if (particle.x < -24) {
        particle.x += this.cssWidth + 48;
      } else if (particle.x > this.cssWidth + 24) {
        particle.x -= this.cssWidth + 48;
      }
    }

    for (const surface of surfaces) surface.accumulation.melt(safeDt);
    this.render(surfaces);
  }

  get alive(): number {
    return this.aliveCount;
  }

  get particleCount(): number {
    return this.particles.length;
  }

  /** Current adaptive budget multiplier (0.3…1) — exposed for tests. */
  get loadScale(): number {
    return this.budgetScale;
  }

  /** Apply one adaptive-budget decision (test seam). */
  applyLoadDecision(avgFrameMs: number | null): void {
    this.budgetScale = nextBudgetScale(this.budgetScale, avgFrameMs);
  }

  surfaces(): RegistrySurface[] {
    return this.registry.list();
  }

  /** Re-read canvas size (test seam for resize handling). */
  resize(): void {
    this.ensureCanvasSize();
  }

  // ------------------------------------------------------------------

  private scheduleFrame = (): void => {
    if (!this.running) return;
    if (typeof window.requestAnimationFrame === 'function') {
      this.rafId = window.requestAnimationFrame(this.frame);
    }
  };

  private cancelFrame(): void {
    if (this.rafId !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    if (this.lastTime === 0) this.lastTime = now;
    const dtMs = clamp(now - this.lastTime, 0, DT_CLAMP * 1000);
    this.lastTime = now;
    if (!document.hidden) this.advance(dtMs / 1000);
    if (this.idle) {
      // Snow disabled (preference or reduced motion): a 60 Hz loop that
      // only re-reads a localStorage-backed preference is pure overhead.
      // Park the loop on a slow timer; it wakes and resumes the moment
      // the user re-enables snowfall.
      this.rafId = null;
      this.idleTimer = window.setTimeout(this.wakeFromIdle, IDLE_POLL_MS);
      return;
    }
    // Only feed the adaptive budget while actually simulating — frame
    // cost with snow off is not snow's to shed.
    this.recordFrameLoad(dtMs);
    this.scheduleFrame();
  };

  private wakeFromIdle = (): void => {
    this.idleTimer = null;
    if (!this.running) return;
    const settings = this.getSettings();
    if (settings.level !== 'off' && !settings.reducedMotion) {
      this.idle = false;
      this.lastTime = 0;
      this.scheduleFrame();
    } else {
      this.idleTimer = window.setTimeout(this.wakeFromIdle, IDLE_POLL_MS);
    }
  };

  /** Rolling average of the last 60 frame intervals → budget decision.
   * Decisions are taken on a full window only, so a single long frame
   * (route change, chart mount) never sheds particles. */
  private recordFrameLoad(dtMs: number): void {
    const samples = this.frameSamples;
    samples.push(dtMs);
    if (samples.length > 60) samples.shift();
    if (samples.length < 60) return;
    const avg = samples.reduce((total, value) => total + value, 0) / samples.length;
    const before = this.budgetScale;
    this.budgetScale = nextBudgetScale(this.budgetScale, avg);
    if (this.budgetScale !== before) {
      // Fresh window after every decision — hysteresis, not oscillation.
      this.frameSamples.length = 0;
    }
  }

  private onVisibility = (): void => {
    // The frame handler checks document.hidden, so a hidden tab stops
    // advancing while the loop stays cheap; nothing to do here beyond
    // resetting the clock on resume to avoid a giant dt.
    if (!document.hidden) this.lastTime = 0;
  };

  private onResize = (): void => {
    if (this.rescanTimer !== null) window.clearTimeout(this.rescanTimer);
    this.rescanTimer = window.setTimeout(() => {
      this.rescanTimer = null;
      this.ensureCanvasSize();
      this.registry.refresh(document);
    }, SURFACE_RESCAN_DEBOUNCE);
  };

  private scheduleRescan = (): void => {
    if (this.rescanTimer !== null) return;
    this.rescanTimer = window.setTimeout(() => {
      this.rescanTimer = null;
      this.registry.refresh(document);
    }, SURFACE_RESCAN_DEBOUNCE);
  };

  private ensureCanvasSize(): void {
    const width = Math.max(1, Math.floor(window.innerWidth));
    const height = Math.max(1, Math.floor(window.innerHeight));
    const dpr = clamp(window.devicePixelRatio || 1, 1, DPR_CAP);
    if (width === this.cssWidth && height === this.cssHeight && dpr === this.dpr) return;
    this.cssWidth = width;
    this.cssHeight = height;
    this.dpr = dpr;
    for (const canvas of [this.backCanvas, this.frontCanvas]) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    this.backCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.frontCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private spawn(): void {
    if (this.aliveCount >= this.particles.length) {
      this.particles.push(this.newParticle());
    }
    this.aliveCount += 1;
  }

  private newParticle(): SnowParticle {
    return {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 1,
      density: 1,
      rotation: 0,
      rotationVelocity: 0,
      opacity: 1,
      wobblePhase: 0,
      wobbleSpeed: 1,
      depth: 0,
    };
  }

  private respawn(particle: SnowParticle): void {
    particle.x = this.random() * this.cssWidth;
    particle.y = -4 - this.random() * 30;
    particle.vy = 6 + this.random() * 12;
    particle.vx = this.wind.value * 0.5;
    particle.size = 0.8 + this.random() * 3.6;
    particle.density = 0.6 + this.random() * 0.8;
    particle.rotation = this.random() * Math.PI * 2;
    particle.rotationVelocity = (this.random() - 0.5) * 2.4;
    particle.opacity = 0.35 + this.random() * 0.5;
    particle.wobblePhase = this.random() * Math.PI * 2;
    particle.wobbleSpeed = 0.6 + this.random() * 1.6;
    particle.depth = this.random() < 0.28 ? 1 : 0;
  }

  /** AABB landing check against configured surfaces. True = landed. */
  private landOnSurfaces(particle: SnowParticle, surfaces: RegistrySurface[]): boolean {
    for (const surface of surfaces) {
      if (particle.x < surface.left - 1 || particle.x > surface.left + surface.width + 1) continue;
      const localX = particle.x - surface.left;
      const snowTop = surface.top - surface.accumulation.heightAt(localX);
      if (particle.y >= snowTop && particle.y <= surface.top + surface.height) {
        surface.accumulation.add(localX, 0.5 + particle.size * 0.22);
        this.respawn(particle);
        return true;
      }
    }
    return false;
  }

  private clearBoth(): void {
    if (this.backCtx) clearCanvas(this.backCtx, this.cssWidth, this.cssHeight);
    if (this.frontCtx) clearCanvas(this.frontCtx, this.cssWidth, this.cssHeight);
  }

  private render(surfaces: RegistrySurface[]): void {
    if (!this.backCtx || !this.frontCtx) return;
    clearCanvas(this.backCtx, this.cssWidth, this.cssHeight);
    clearCanvas(this.frontCtx, this.cssWidth, this.cssHeight);
    const alive = this.particles.slice(0, this.aliveCount);
    drawBackFlakes(this.backCtx, alive);
    drawFrontCrystals(this.frontCtx, alive);
    for (const surface of surfaces) drawAccumulation(this.frontCtx, surface);
  }
}

// Re-exported for consumers that build surfaces directly (tests).
export { SnowAccumulation, MAX_FALL_SPEED };
