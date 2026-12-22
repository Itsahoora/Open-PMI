/**
 * Snow accumulation — a per-surface height map.
 *
 * Landed flakes deposit a little height into the column they hit.
 * A diffusion pass then lets neighbor columns settle, which turns
 * point deposits into a naturally uneven, believable surface while
 * preventing unrealistic spikes. Heights are hard-capped and melt
 * continuously (faster near warm accents), so the layer can never
 * grow uncontrollably.
 */

import { clamp } from './physics';

/** Column width in CSS px — the horizontal resolution of the surface. */
export const DEFAULT_COLUMN_WIDTH = 6;
/** Hard cap (px): the deepest the snow layer may ever get. */
export const MAX_ACCUMULATION_HEIGHT = 26;
/** Slope (px between neighbors) below which snow does not flow. */
export const SETTLE_SLOPE_THRESHOLD = 1.6;
/** Fraction of over-threshold slope that flows per settle pass. */
export const SETTLE_FLOW = 0.24;
/** Max height that may flow between two columns in one pass (px). */
export const SETTLE_MAX_FLOW = 2.5;
/** Baseline melt rate (px/s) at normal surfaces. */
export const BASE_MELT_RATE = 0.28;
/** Warm surfaces (near gold accents) melt this many times faster. */
export const WARM_MELT_MULTIPLIER = 4.2;

export interface AccumulationOptions {
  columnWidth?: number;
  maxHeight?: number;
  warm?: boolean;
}

export class SnowAccumulation {
  readonly columnWidth: number;
  readonly maxHeight: number;
  readonly warm: boolean;
  private heights: Float32Array;
  private delta: Float32Array;

  constructor(width: number, options: AccumulationOptions = {}) {
    this.columnWidth = Math.max(2, options.columnWidth ?? DEFAULT_COLUMN_WIDTH);
    this.maxHeight = Math.max(1, options.maxHeight ?? MAX_ACCUMULATION_HEIGHT);
    this.warm = options.warm ?? false;
    const columns = Math.max(2, Math.ceil(Math.max(1, width) / this.columnWidth));
    this.heights = new Float32Array(columns);
    this.delta = new Float32Array(columns);
  }

  get columnCount(): number {
    return this.heights.length;
  }

  /** Deposit `amount` px of snow at `localX` (surface-local coordinate). */
  add(localX: number, amount: number): void {
    const index = clamp(Math.round(localX / this.columnWidth), 0, this.columnCount - 1);
    const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 0;
    this.heights[index] = Math.min(this.maxHeight, this.heights[index] + safeAmount);
    this.settle();
  }

  /**
   * One diffusion pass: over-steep neighbors exchange height so point
   * deposits spread into soft drifts. Runs after every landing — cheap
   * (two linear passes) and keeps the surface spike-free.
   */
  settle(): void {
    const heights = this.heights;
    const delta = this.delta;
    delta.fill(0);
    for (let i = 0; i + 1 < heights.length; i += 1) {
      const slope = heights[i] - heights[i + 1];
      const magnitude = Math.abs(slope);
      if (magnitude <= SETTLE_SLOPE_THRESHOLD) continue;
      const flow = Math.sign(slope) * Math.min((magnitude - SETTLE_SLOPE_THRESHOLD) * SETTLE_FLOW, SETTLE_MAX_FLOW);
      delta[i] -= flow;
      delta[i + 1] += flow;
    }
    for (let i = 0; i < heights.length; i += 1) {
      heights[i] = clamp(heights[i] + delta[i], 0, this.maxHeight);
    }
  }

  /**
   * Melt for dt seconds. Decay is proportional to local depth so the
   * surface flattens naturally instead of sinking uniformly; warm
   * surfaces (near gold accents) melt several times faster.
   */
  melt(dt: number, speed = 1): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    if (safeDt === 0) return;
    const rate = (this.warm ? WARM_MELT_MULTIPLIER : 1) * BASE_MELT_RATE * Math.max(0, speed);
    const decay = rate * safeDt;
    const heights = this.heights;
    for (let i = 0; i < heights.length; i += 1) {
      const depth = heights[i];
      if (depth <= 0) continue;
      const proportional = decay * (0.55 + 0.45 * (depth / this.maxHeight));
      heights[i] = Math.max(0, (Number.isFinite(depth) ? depth : 0) - proportional);
    }
  }

  /** Surface height at `localX`, linearly interpolated between columns. */
  heightAt(localX: number): number {
    const position =
      clamp(localX, 0, (this.columnCount - 1) * this.columnWidth) / this.columnWidth;
    const low = Math.floor(position);
    const high = Math.min(this.columnCount - 1, low + 1);
    const t = position - low;
    return this.heights[low] * (1 - t) + this.heights[high] * t;
  }

  /** Sum of all heights — used for melt/empty checks. */
  total(): number {
    let sum = 0;
    for (let i = 0; i < this.heights.length; i += 1) sum += this.heights[i];
    return sum;
  }

  max(): number {
    let peak = 0;
    for (let i = 0; i < this.heights.length; i += 1) if (this.heights[i] > peak) peak = this.heights[i];
    return peak;
  }

  clear(): void {
    this.heights.fill(0);
  }
}
