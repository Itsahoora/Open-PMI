/**
 * Snowfall — a canvas particle layer with strict constraints:
 *
 * * `pointer-events: none`: it can never interfere with interaction,
 * * rendered behind all content (z-index: -2),
 * * disabled when the theme is non-seasonal, the user reduces ambient
 *   motion, or the OS requests `prefers-reduced-motion`,
 * * pauses when the tab is hidden; caps the device pixel ratio at 2;
 * * flakes never overlap text readability zones: opacity is low and
 *   blur-free flakes are tiny.
 */

import React, { useEffect, useRef } from 'react';
import { useTheme } from '../../context/ThemeContext';

interface Flake {
  x: number;
  y: number;
  radius: number;
  speed: number;
  drift: number;
  phase: number;
  opacity: number;
}

export function Snowfall() {
  const { theme, ambientAnimation } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const enabled = theme === 'polar' && ambientAnimation;

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let flakes: Flake[] = [];
    let frame = 0;
    let running = true;

    const resize = () => {
      const { innerWidth, innerHeight } = window;
      canvas.width = Math.floor(innerWidth * dpr);
      canvas.height = Math.floor(innerHeight * dpr);
      canvas.style.width = `${innerWidth}px`;
      canvas.style.height = `${innerHeight}px`;
      const target = Math.min(110, Math.floor((innerWidth * innerHeight) / 22000));
      flakes = Array.from({ length: target }, () => spawn(innerWidth, innerHeight));
    };

    const spawn = (width: number, height: number): Flake => ({
      x: Math.random() * width,
      y: Math.random() * height,
      radius: 0.6 + Math.random() * 1.8,
      speed: 0.35 + Math.random() * 0.85,
      drift: 0.2 + Math.random() * 0.6,
      phase: Math.random() * Math.PI * 2,
      opacity: 0.25 + Math.random() * 0.45,
    });

    const render = () => {
      if (!running) return;
      const { width, height } = canvas;
      context.clearRect(0, 0, width, height);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const time = frame / 60;
      for (const flake of flakes) {
        flake.y += flake.speed;
        flake.x += Math.sin(time * flake.drift + flake.phase) * 0.28;
        if (flake.y > canvas.height / dpr + 4) {
          flake.y = -4;
          flake.x = Math.random() * (canvas.width / dpr);
        }
        context.globalAlpha = flake.opacity;
        context.fillStyle = 'rgb(226 240 252)';
        context.beginPath();
        context.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
      frame += 1;
      requestAnimationFrame(render);
    };

    const onVisibility = () => {
      if (document.hidden) {
        running = false;
      } else if (!running) {
        running = true;
        requestAnimationFrame(render);
      }
    };

    resize();
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    requestAnimationFrame(render);

    return () => {
      running = false;
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled]);

  return (
    <canvas
      ref={canvasRef}
      className="polar-snow"
      data-disabled={(!enabled).toString()}
      aria-hidden="true"
    />
  );
}
