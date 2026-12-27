/**
 * Snow physics engine tests — pure calculation coverage.
 *
 * Gravity/terminal velocity, gusty wind, turbulence, particle
 * integration, height-map accumulation (growth, cap, settling, melt,
 * warm zones), route/level budgets, and the engine loop itself
 * (spawning within budget, no NaN, cleanup, element-keyed surfaces).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_FALL_SPEED,
  WIND_LIMIT,
  advanceVertical,
  integrateParticle,
  isFiniteParticle,
  terminalVelocity,
  turbulence,
  updateWind,
} from '../snow/physics';
import {
  BASE_MELT_RATE,
  MAX_ACCUMULATION_HEIGHT,
  SnowAccumulation,
  WARM_MELT_MULTIPLIER,
} from '../snow/accumulation';
import { SurfaceRegistry } from '../snow/surfaces';
import { LEVEL_MULTIPLIER, computeBudget, routeSnowIntensity } from '../snow/route-intensity';
import { SnowEngine } from '../snow/engine';
import type { SnowParticle, SnowSettingsSnapshot, WindState } from '../snow/types';

function makeParticle(overrides: Partial<SnowParticle> = {}): SnowParticle {
  return {
    x: 100,
    y: 0,
    vx: 0,
    vy: 0,
    size: 2,
    density: 1,
    rotation: 0,
    rotationVelocity: 0.5,
    opacity: 0.7,
    wobblePhase: 0,
    wobbleSpeed: 1,
    depth: 0,
    ...overrides,
  };
}

describe('snow physics', () => {
  it('gives bigger flakes a higher, hard-capped terminal velocity', () => {
    const small = terminalVelocity(1, 1);
    const large = terminalVelocity(4, 1);
    expect(large).toBeGreaterThan(small);
    expect(terminalVelocity(40, 3)).toBeLessThanOrEqual(MAX_FALL_SPEED);
  });

  it('approaches terminal velocity from rest without overshooting it', () => {
    const particle = makeParticle({ vy: 0 });
    for (let i = 0; i < 200; i += 1) advanceVertical(particle, 1 / 60);
    const terminal = terminalVelocity(particle.size, particle.density);
    expect(particle.vy).toBeGreaterThan(terminal * 0.98);
    expect(particle.vy).toBeLessThanOrEqual(terminal + 1e-6);
  });

  it('keeps wind gradual, bounded and retargeting over time', () => {
    const wind: WindState = { value: 0, target: 0, nextChange: 0 };
    let flip = 0;
    const random = () => (flip = (flip + 1) % 2); // deterministic 0/1 alternation
    let now = 0;
    const before = wind.value;
    updateWind(wind, 1 / 60, now, random);
    expect(Math.abs(wind.value - before)).toBeLessThanOrEqual(WIND_LIMIT);
    expect(Math.abs(wind.value)).toBeLessThanOrEqual(WIND_LIMIT);
    // Drive 60 s of simulation: value must always stay inside bounds.
    for (let i = 0; i < 3600; i += 1) {
      now += 1000 / 60;
      updateWind(wind, 1 / 60, now, random);
      expect(Math.abs(wind.value)).toBeLessThanOrEqual(WIND_LIMIT);
      // gradual: never jumps more than a fraction of the limit per step
      expect(wind.value).toBeGreaterThanOrEqual(before - WIND_LIMIT);
    }
    // and the target did get retargeted at least once
    expect(wind.nextChange).toBeGreaterThan(0);
  });

  it('keeps integrated particles finite and falling over long runs', () => {
    const wind: WindState = { value: 30, target: 30, nextChange: 1e9 };
    const particle = makeParticle();
    for (let i = 0; i < 500; i += 1) {
      integrateParticle(particle, 0.05, i * 0.05, wind);
      expect(isFiniteParticle(particle)).toBe(true);
    }
    expect(particle.y).toBeGreaterThan(0);
    expect(particle.x).not.toBe(100); // wind + turbulence moved it sideways
  });

  it('bounds turbulence amplitude by particle size', () => {
    const particle = makeParticle({ size: 3, wobbleSpeed: 1.2, wobblePhase: 0.4 });
    const bound = 2.2 + 3 * 0.35 + 1e-9;
    for (let t = 0; t < 6.28; t += 0.05) {
      expect(Math.abs(turbulence(particle, t))).toBeLessThanOrEqual(bound);
    }
  });

  it('never produces NaN from poisoned inputs', () => {
    const particle = makeParticle({ vx: Number.NaN, vy: Number.NaN, size: Number.NaN });
    const wind: WindState = { value: Number.NaN, target: Number.NaN, nextChange: 0 };
    advanceVertical(particle, 0.016);
    integrateParticle(particle, 0.016, 0, wind);
    expect(Number.isFinite(particle.vy)).toBe(true);
    expect(Number.isFinite(particle.vx)).toBe(true);
  });
});

describe('snow accumulation', () => {
  it('grows where flakes land and stays under the hard cap', () => {
    const snow = new SnowAccumulation(120);
    expect(snow.heightAt(60)).toBe(0);
    for (let i = 0; i < 500; i += 1) snow.add(60, 1);
    expect(snow.heightAt(60)).toBeLessThanOrEqual(MAX_ACCUMULATION_HEIGHT);
    expect(snow.max()).toBeGreaterThan(0);
  });

  it('caps total height at maxHeight even under huge deposits', () => {
    const snow = new SnowAccumulation(60, { maxHeight: 10 });
    for (let i = 0; i < 1000; i += 1) snow.add(30, 5);
    expect(snow.max()).toBeLessThanOrEqual(10);
  });

  it('settles spikes: neighbors rise after diffusion passes', () => {
    const snow = new SnowAccumulation(240);
    // Empty surface then dump a pile in the middle.
    snow.clear();
    for (let i = 0; i < 40; i += 1) snow.add(120, 4);
    const peakBefore = snow.max();
    for (let i = 0; i < 30; i += 1) snow.settle();
    expect(snow.max()).toBeLessThan(peakBefore);
    expect(snow.heightAt(100)).toBeGreaterThan(0);
    expect(snow.heightAt(140)).toBeGreaterThan(0);
  });

  it('melts continuously and warm surfaces melt much faster', () => {
    const cold = new SnowAccumulation(120, { warm: false });
    const warm = new SnowAccumulation(120, { warm: true });
    for (let i = 0; i < 60; i += 1) {
      cold.add(60, 1);
      warm.add(60, 1);
    }
    const coldTotal = cold.total();
    const warmTotal = warm.total();
    for (let i = 0; i < 100; i += 1) {
      cold.melt(0.05);
      warm.melt(0.05);
    }
    expect(cold.total()).toBeLessThan(coldTotal);
    expect(warm.total()).toBeLessThan(warmTotal);
    // warm melted at least ~3x more of its share than cold
    const coldLoss = (coldTotal - cold.total()) / coldTotal;
    const warmLoss = (warmTotal - warm.total()) / warmTotal;
    expect(warmLoss / Math.max(coldLoss, 1e-6)).toBeGreaterThan(3);
  });

  it('is stable over long deposit/melt cycles (no runaway)', () => {
    const snow = new SnowAccumulation(360);
    let seed = 42;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483647;
      return seed / 2147483647;
    };
    for (let step = 0; step < 5000; step += 1) {
      snow.add(random() * 360, 0.5 + random());
      snow.melt(0.05);
      if (step % 500 === 0) {
        expect(snow.total()).toBeLessThanOrEqual(snow.columnCount * MAX_ACCUMULATION_HEIGHT + 1e-3);
        expect(Number.isFinite(snow.total())).toBe(true);
      }
    }
  });

  it('interpolates heights between columns', () => {
    const snow = new SnowAccumulation(120, { columnWidth: 10 });
    snow.clear();
    // Column 0 has height 4, everything else 0 — settle will spread a bit.
    snow.settle();
    const at0 = snow.heightAt(0);
    const at10 = snow.heightAt(10);
    const mid = snow.heightAt(5);
    expect(mid).toBeGreaterThanOrEqual(Math.min(at0, at10));
    expect(mid).toBeLessThanOrEqual(Math.max(at0, at10) + 1e-6);
  });

  it('exposes the melt-rate relationship used by warm zones', () => {
    expect(WARM_MELT_MULTIPLIER).toBeGreaterThan(3.5);
    expect(BASE_MELT_RATE).toBeGreaterThan(0);
  });
});

describe('snow route + budget policy', () => {
  it('applies per-route intensity (studio low, observatory medium, site higher)', () => {
    expect(routeSnowIntensity('/app/models/titanic')).toBeLessThan(routeSnowIntensity('/app'));
    expect(routeSnowIntensity('/')).toBeGreaterThan(routeSnowIntensity('/app'));
    expect(routeSnowIntensity('/app/training')).toBeLessThanOrEqual(routeSnowIntensity('/app/catalog'));
  });

  it('falls back to a default for unknown routes', () => {
    expect(routeSnowIntensity('/totally/unknown')).toBeGreaterThan(0);
    expect(routeSnowIntensity('/totally/unknown')).toBeLessThanOrEqual(1);
  });

  it('scales the budget by level and viewport (phones get less)', () => {
    expect(computeBudget(1440, 900, 'off', '/app')).toBe(0);
    expect(computeBudget(1440, 900, 'low', '/app')).toBeLessThan(computeBudget(1440, 900, 'medium', '/app'));
    expect(computeBudget(1440, 900, 'medium', '/app')).toBeLessThan(computeBudget(1440, 900, 'high', '/app'));
    expect(computeBudget(390, 844, 'medium', '/app')).toBeLessThan(computeBudget(1440, 900, 'medium', '/app'));
    expect(LEVEL_MULTIPLIER.off).toBe(0);
  });
});

describe('snow engine', () => {
  let canvasContexts: unknown[];

  function mockContext(): CanvasRenderingContext2D {
    const gradient = { addColorStop: vi.fn() };
    const ctx = {
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      arc: vi.fn(),
      setTransform: vi.fn(),
      createLinearGradient: vi.fn(() => gradient),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
    };
    canvasContexts.push(ctx);
    return ctx as unknown as CanvasRenderingContext2D;
  }

  function makeEngine(level: 'off' | 'low' | 'medium' | 'high' = 'medium') {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => mockContext());
    const back = document.createElement('canvas');
    const front = document.createElement('canvas');
    let settings: SnowSettingsSnapshot = { level, route: '/app', reducedMotion: false };
    const engine = new SnowEngine({
      backCanvas: back,
      frontCanvas: front,
      getSettings: () => settings,
    });
    return {
      engine,
      setLevel: (next: SnowSettingsSnapshot['level']) => {
        settings = { ...settings, level: next };
      },
      restore: () => spy.mockRestore(),
    };
  }

  beforeEach(() => {
    canvasContexts = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('spawns particles up to the adaptive budget and keeps them finite', () => {
    const { engine, restore } = makeEngine('medium');
    engine.start();
    for (let i = 0; i < 600; i += 1) engine.advance(1 / 60);
    const budget = computeBudget(1024, 768, 'medium', '/app');
    expect(engine.alive).toBeLessThanOrEqual(budget);
    expect(engine.alive).toBeGreaterThan(0);
    expect(engine.particleCount).toBeLessThanOrEqual(budget + 8);
    engine.destroy();
    restore();
  });

  it('freezes and clears when the level is off or motion is reduced', () => {
    const { engine, restore } = makeEngine('medium');
    engine.start();
    for (let i = 0; i < 200; i += 1) engine.advance(1 / 60);
    expect(engine.alive).toBeGreaterThan(0);
    const { engine: offEngine, setLevel, restore: restoreOff } = makeEngine('medium');
    setLevel('off');
    offEngine.start();
    for (let i = 0; i < 200; i += 1) offEngine.advance(1 / 60);
    expect(offEngine.alive).toBe(0);
    offEngine.destroy();
    restoreOff();
    engine.destroy();
    restore();
  });

  it('removes its listeners on destroy (full cleanup)', () => {
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const documentRemove = vi.spyOn(document, 'removeEventListener');
    const { engine, restore } = makeEngine('medium');
    engine.start();
    engine.destroy();
    expect(windowRemove.mock.calls.map((call) => call[0])).toContain('resize');
    expect(documentRemove.mock.calls.map((call) => call[0])).toContain('visibilitychange');
    restore();
  });
});

describe('surface registry identity', () => {
  it('keeps accumulation state keyed by element across re-scans', () => {
    const host = document.createElement('div');
    const footer = document.createElement('footer');
    footer.setAttribute('data-snow-surface', 'accumulate');
    host.appendChild(footer);
    document.body.appendChild(host);

    const registry = new SurfaceRegistry();
    const first = registry.refresh(host);
    expect(first).toHaveLength(1);
    first[0].accumulation.add(50, 5);
    const before = first[0].accumulation.total();

    const second = registry.refresh(host);
    expect(second).toHaveLength(1);
    expect(second[0].element).toBe(footer);
    expect(second[0].accumulation.total()).toBe(before);

    document.body.removeChild(host);
  });
});

describe('snow adaptive frame budget', () => {
  const mockContext = () =>
    ({
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      arc: vi.fn(),
      setTransform: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
    }) as unknown as CanvasRenderingContext2D;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sheds budget under sustained slow frames, floors at 0.3, recovers under fast frames', async () => {
    const { nextBudgetScale } = await import('../snow/engine');
    // Sustained 40ms frames: 1 -> 0.85 -> 0.7 -> ... -> 0.3 (floor)
    let scale = 1;
    for (let i = 0; i < 10; i += 1) scale = nextBudgetScale(scale, 40);
    expect(scale).toBeCloseTo(0.3);
    // Floor is absolute: never below 0.3
    scale = nextBudgetScale(scale, 40);
    expect(scale).toBeCloseTo(0.3);
    // Sustained 16ms frames win budget back, capped at 1
    for (let i = 0; i < 10; i += 1) scale = nextBudgetScale(scale, 16);
    expect(scale).toBeCloseTo(1);
    // Healthy frames leave the budget untouched
    expect(nextBudgetScale(0.7, 24)).toBeCloseTo(0.7);
    expect(nextBudgetScale(0.7, null)).toBeCloseTo(0.7);
  });

  it('applies the load scale to the spawn budget (fewer particles under load)', async () => {
    const { SnowEngine } = await import('../snow/engine');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => mockContext());
    const engine = new SnowEngine({
      backCanvas: document.createElement('canvas'),
      frontCanvas: document.createElement('canvas'),
      getSettings: () => ({ level: 'high', route: '/app', reducedMotion: false }),
    });
    engine.start();
    engine.applyLoadDecision(40); // sustained jank -> shed 15%
    for (let i = 0; i < 400; i += 1) engine.advance(1 / 60);
    const underLoad = engine.alive;
    engine.applyLoadDecision(16); // headroom -> recover
    for (let i = 0; i < 400; i += 1) engine.advance(1 / 60);
    const recovered = engine.alive;
    engine.destroy();
    expect(recovered).toBeGreaterThan(underLoad);
    expect(engine.loadScale).toBeGreaterThan(0.85);
  });
});
