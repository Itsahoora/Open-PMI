/**
 * Snowfall — the application-wide atmospheric layer.
 *
 * Mounts the two canvas planes (behind content / above the dock) and
 * the physics engine. Reads the user's snowfall preference and motion
 * setting from ThemeContext, and the current route from the hash —
 * so no provider coupling: this component renders outside the router.
 *
 * * off / reduced-motion → engine freezes and clears (CSS also hides).
 * * pointer-events: none on both planes; snow can never block input.
 */

import React, { useEffect, useRef } from 'react';
import { useTheme } from '../context/ThemeContext';
import { SnowEngine } from './engine';
import type { SnowSettingsSnapshot } from './types';

function routeFromHash(): string {
  const hash = typeof window === 'undefined' ? '#/' : window.location.hash || '#/';
  const path = hash.startsWith('#') ? hash.slice(1) : hash;
  return path === '' ? '/' : path;
}

export function Snowfall() {
  const { snowfall, ambientAnimation } = useTheme();
  const backRef = useRef<HTMLCanvasElement | null>(null);
  const frontRef = useRef<HTMLCanvasElement | null>(null);
  const settingsRef = useRef<SnowSettingsSnapshot>({
    level: snowfall,
    route: routeFromHash(),
    reducedMotion: !ambientAnimation,
  });

  settingsRef.current = {
    level: snowfall,
    route: routeFromHash(),
    reducedMotion: !ambientAnimation,
  };

  useEffect(() => {
    const back = backRef.current;
    const front = frontRef.current;
    if (!back || !front) return;
    const engine = new SnowEngine({
      backCanvas: back,
      frontCanvas: front,
      getSettings: () => settingsRef.current,
    });
    engine.start();
    const onHashChange = () => {
      settingsRef.current = { ...settingsRef.current, route: routeFromHash() };
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      engine.destroy();
    };
  }, []);

  const enabled = snowfall !== 'off' && ambientAnimation;

  return (
    <>
      <canvas
        ref={backRef}
        className="snow-layer-back polar-snow"
        data-disabled={(!enabled).toString()}
        aria-hidden="true"
      />
      <canvas
        ref={frontRef}
        className="snow-layer-front"
        data-disabled={(!enabled).toString()}
        aria-hidden="true"
      />
    </>
  );
}
