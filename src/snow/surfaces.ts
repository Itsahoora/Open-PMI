/**
 * Accumulation surfaces — discovery and identity-safe registry.
 *
 * Surfaces opt in with `data-snow-surface="accumulate"` and may mark
 * `data-snow-warm="true"` to melt faster (near gold accents).
 *
 * Identity contract: the registry keys every surface by its DOM
 * element. A re-scan that finds the same element reuses its existing
 * accumulation — React re-renders, dock re-mounts and route changes
 * therefore never reset the snow. Elements that disappear (or whose
 * width changed so the column grid is invalid) get a fresh map.
 */

import { SnowAccumulation } from './accumulation';
import type { SnowSurface } from './types';

export const SURFACE_SELECTOR = '[data-snow-surface="accumulate"]';

export interface RegistrySurface extends SnowSurface {
  accumulation: SnowAccumulation;
}

export function scanSurfaces(root: ParentNode): RegistrySurface[] {
  const nodes = Array.from(root.querySelectorAll(SURFACE_SELECTOR));
  return nodes.flatMap((element) => {
    const rect = element.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const warm = element.getAttribute('data-snow-warm') === 'true';
    const surface: RegistrySurface = {
      element,
      left: rect.left,
      top: rect.top,
      width,
      height: Math.max(1, rect.height),
      warm,
      accumulation: new SnowAccumulation(width, { warm }),
    };
    return [surface];
  });
}

export class SurfaceRegistry {
  private surfaces = new Map<Element, RegistrySurface>();

  /**
   * Re-scan the DOM. Existing elements keep their accumulated snow
   * (position refreshed); new elements start empty; removed elements
   * are dropped.
   */
  refresh(root: ParentNode): RegistrySurface[] {
    const next = new Map<Element, RegistrySurface>();
    for (const surface of scanSurfaces(root)) {
      const existing = this.surfaces.get(surface.element);
      if (existing && Math.abs(existing.width - surface.width) < 1) {
        existing.left = surface.left;
        existing.top = surface.top;
        next.set(surface.element, existing);
      } else {
        next.set(surface.element, surface);
      }
    }
    this.surfaces = next;
    return this.list();
  }

  list(): RegistrySurface[] {
    return Array.from(this.surfaces.values());
  }

  clear(): void {
    this.surfaces.clear();
  }
}
