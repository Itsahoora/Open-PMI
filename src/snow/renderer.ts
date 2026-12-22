/**
 * Snow rendering — Canvas 2D drawing for both depth planes.
 *
 * Back plane (behind all content): small soft dots, low opacity.
 * Front plane (above the dock / bottom nav, below dialogs): slightly
 * larger rotating crystal sprites plus the accumulated snow layers.
 *
 * Rendering is deliberately cheap: no shadows on particles, no
 * per-frame gradient allocation, batched paths per layer.
 */

import type { RegistrySurface } from './surfaces';
import type { SnowParticle } from './types';

const BACK_FILL = 'rgba(244, 246, 250, 0.92)';
const CRYSTAL_STROKE = 'rgba(250, 251, 255, 0.95)';
const SNOW_TOP = 'rgba(255, 255, 255, 0.92)';
const SNOW_BASE = 'rgba(208, 214, 226, 0.55)';

export function clearCanvas(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
}

/** Back layer: soft round dots, one arc per particle. */
export function drawBackFlakes(ctx: CanvasRenderingContext2D, particles: SnowParticle[]): void {
  ctx.fillStyle = BACK_FILL;
  for (const particle of particles) {
    if (particle.depth !== 0) continue;
    ctx.globalAlpha = particle.opacity * 0.6;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawCrystal(ctx: CanvasRenderingContext2D, particle: SnowParticle): void {
  ctx.save();
  ctx.translate(particle.x, particle.y);
  ctx.rotate(particle.rotation);
  ctx.globalAlpha = particle.opacity;
  ctx.strokeStyle = CRYSTAL_STROKE;
  ctx.lineWidth = 1;
  const arm = particle.size * 1.9;
  ctx.beginPath();
  ctx.moveTo(-arm, 0);
  ctx.lineTo(arm, 0);
  ctx.moveTo(0, -arm);
  ctx.lineTo(0, arm);
  ctx.moveTo(-arm * 0.6, -arm * 0.6);
  ctx.lineTo(arm * 0.6, arm * 0.6);
  ctx.moveTo(-arm * 0.6, arm * 0.6);
  ctx.lineTo(arm * 0.6, -arm * 0.6);
  ctx.stroke();
  ctx.restore();
}

/** Front layer: rotating crystal sprites (near-plane particles). */
export function drawFrontCrystals(ctx: CanvasRenderingContext2D, particles: SnowParticle[]): void {
  for (const particle of particles) {
    if (particle.depth !== 1) continue;
    drawCrystal(ctx, particle);
  }
  ctx.globalAlpha = 1;
}

/**
 * Accumulated snow on one surface: a soft, uneven band following the
 * height map, with a subtle vertical gradient (bright crest, cooler
 * base) for depth. Nothing is drawn for an empty surface.
 */
export function drawAccumulation(ctx: CanvasRenderingContext2D, surface: RegistrySurface): void {
  const accumulation = surface.accumulation;
  if (accumulation.total() <= 0) return;
  const { left, top, width } = surface;
  const steps = Math.max(2, Math.min(140, Math.floor(width / accumulation.columnWidth)));

  ctx.beginPath();
  ctx.moveTo(left, top - accumulation.heightAt(0));
  for (let i = 1; i <= steps; i += 1) {
    const x = (width * i) / steps;
    ctx.lineTo(left + x, top - accumulation.heightAt(x));
  }
  ctx.lineTo(left + width, top + 0.5);
  ctx.lineTo(left, top + 0.5);
  ctx.closePath();

  const gradient = ctx.createLinearGradient(0, top - accumulation.max(), 0, top);
  gradient.addColorStop(0, SNOW_TOP);
  gradient.addColorStop(1, SNOW_BASE);
  ctx.fillStyle = gradient;
  ctx.globalAlpha = 0.9;
  ctx.fill();
  ctx.globalAlpha = 1;
}
