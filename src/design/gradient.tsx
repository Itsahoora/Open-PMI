/**
 * Solaris Noir — animated gradient primitives.
 *
 * One signature sweep (obsidian → deep amber → signal gold → obsidian)
 * drives every gradient in the product: hero panels, primary actions,
 * processing states and active accents. The animation is CSS-only
 * (`background-position` sweeps — GPU compositing, no layout work) and
 * freezes automatically under `[data-motion='reduced']` and the OS
 * `prefers-reduced-motion` setting (both handled in globals.css).
 *
 * Usage discipline: gradients are accents on quiet surfaces. They never
 * sit behind body text without a solid surface layer (`.gradient-hero`
 * paints its sweep at 14% opacity on a dark surface) and they are never
 * used for charts, tables or reading-intensive areas.
 */

import React from 'react';
import { cn } from '../utils/cn';

export function GradientText({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cn('gradient-text', className)}>{children}</span>;
}

/**
 * Hero panel: a solid glass panel with the signature sweep drifting
 * slowly behind its content. Content stays fully readable because the
 * sweep renders at low opacity under a solid-text layer.
 */
export function GradientHero({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn('glass gradient-hero', className)}>{children}</div>;
}

/** Soft warm halo behind primary content. Purely decorative. */
export function AmbientGlow({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn('ambient-glow', className)}>{children}</div>;
}

/**
 * Indeterminate processing indicator — a gold comet sweeping a thin
 * track. Used while models load, inference runs or training streams.
 */
export function ProcessingBar({
  label,
  className,
}: {
  /** Accessible label announced to screen readers. */
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn('processing-bar', className)}
      role="status"
      aria-label={label ?? 'processing'}
    />
  );
}

/** The primary gradient action — the one loud element on a quiet surface. */
export function GradientButton({
  children,
  className,
  disabled,
  onClick,
  type = 'button',
}: {
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  onClick?: () => void;
  type?: 'button' | 'submit';
}) {
  return (
    <button
      type={type}
      className={cn('gradient-btn', className)}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
