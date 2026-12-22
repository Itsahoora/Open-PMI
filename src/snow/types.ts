/**
 * Snow physics — shared types.
 *
 * The simulation is deliberately framework-free: particles, physics,
 * accumulation and rendering are plain TypeScript so every calculation
 * is unit-testable without a browser.
 */

/** User-facing intensity preference (persisted by ThemeContext). */
export type SnowfallLevel = 'off' | 'low' | 'medium' | 'high';

/** One snow particle. Sizes in CSS pixels, velocities in px/second. */
export interface SnowParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Visual radius (px). Bigger flakes read as "nearer". */
  size: number;
  /** Relative density 0.6–1.4: denser flakes fall and drift faster. */
  density: number;
  /** Current rotation in radians (front-layer crystals only). */
  rotation: number;
  rotationVelocity: number;
  opacity: number;
  /** Per-flake sine phase for turbulence, so no two flakes wobble alike. */
  wobblePhase: number;
  wobbleSpeed: number;
  /** 0 = back layer (soft dots behind content), 1 = front (crystals). */
  depth: 0 | 1;
}

/** Gusty wind field. `nextChange` is a timestamp in ms. */
export interface WindState {
  value: number;
  target: number;
  nextChange: number;
}

/**
 * A registered accumulation surface. Snow lands on it and piles up.
 * Identity is the DOM element — the registry deliberately reuses
 * accumulation state keyed by element across re-scans so React
 * re-renders never reset the snow.
 */
export interface SnowSurface {
  element: Element;
  left: number;
  top: number;
  width: number;
  height: number;
  /** Surfaces marked warm (near gold accents) melt their snow faster. */
  warm: boolean;
}

/** Snapshot the engine asks the host for on every frame. */
export interface SnowSettingsSnapshot {
  level: SnowfallLevel;
  /** Current route path, e.g. "/app/catalog". */
  route: string;
  reducedMotion: boolean;
}
