/**
 * 3D PCA explorer — a real scientific visualization, not decoration.
 *
 * * The projections come from `computePca` (deterministic power
 *   iteration) over the dataset's standardized numeric features,
 * * the scene renders with Three.js + OrbitControls: rotate, zoom,
 *   pan; hover raycasts points, click selects and reports the row,
 * * colors encode the ground-truth target; the legend is interactive,
 * * on devices without WebGL the component degrades to a 2D scatter of
 *   the first two components and says so.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import type { DatasetRow } from '../../state/datasets';

interface PcaPoint {
  x: number;
  y: number;
  z: number;
  target: number | null;
  values: Record<string, number>;
}

export function PcaExplorer({
  rows,
  featureColumns,
  targetColumn,
  explained,
  projections,
}: {
  rows: DatasetRow[];
  featureColumns: string[];
  targetColumn: string | null;
  explained: number[];
  projections: number[][];
}) {
  const { t, formatNumber } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [webgl, setWebgl] = useState<boolean | null>(null);
  const [visibleTargets, setVisibleTargets] = useState<Record<string, boolean>>({});

  const points = useMemo<PcaPoint[]>(() => {
    return projections.map((projection, index) => {
      const row = rows[index] ?? {};
      const values: Record<string, number> = {};
      for (const column of featureColumns) {
        values[column] = Number(row[column] ?? 0);
      }
      const target = targetColumn ? Number(row[targetColumn] ?? 0) : null;
      return {
        x: projection[0] ?? 0,
        y: projection[1] ?? 0,
        z: projection[2] ?? 0,
        target: Number.isFinite(target) ? target : null,
        values,
      };
    });
  }, [projections, rows, featureColumns, targetColumn]);

  // Distinct target classes for the legend.
  const classes = useMemo(() => {
    const set = new Set<number>();
    points.forEach((point) => {
      if (point.target !== null) set.add(point.target);
    });
    return [...set].sort((a, b) => a - b);
  }, [points]);

  // Seed the legend when classes appear and reset it when the dataset
  // changes: otherwise a class hidden on one dataset stays hidden on the
  // next one, where it means a different thing.
  const datasetKey = featureColumns.join('|') + '::' + (targetColumn ?? '');
  useEffect(() => {
    if (classes.length > 0) {
      setVisibleTargets((current) => {
        const currentKey = Object.keys(current).join('|');
        const nextKey = classes.map(String).join('|');
        if (currentKey === nextKey) return current; // same dataset layout
        const initial: Record<string, boolean> = {};
        classes.forEach((value) => {
          initial[String(value)] = true;
        });
        return initial;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetKey, classes.length]);

  const classColor = useMemo<(value: number | null) => number>(() => {
    // Solaris Noir chart palette — signal gold leads, then distinguishable
    // semantic hues for the remaining classes; null stays neutral.
    const palette = [0xf5c542, 0x5ea87a, 0xd6546a, 0x7a94b8, 0x9a6cc8];
    return (value: number | null) => {
      if (value === null) return 0x7f8ba3;
      const index = classes.indexOf(value);
      return palette[index >= 0 ? index % palette.length : 0];
    };
  }, [classes]);

  // WebGL capability + scene bootstrap.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let canvas: HTMLCanvasElement;
    try {
      canvas = document.createElement('canvas');
      const test = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (!test) {
        setWebgl(false);
        return;
      }
      // Release the probe context immediately: browsers cap the number
      // of live WebGL contexts, and one leaked per mount eventually
      // evicts the real renderer.
      const loseContext = test.getExtension('WEBGL_lose_context');
      loseContext?.loseContext();
      setWebgl(true);
    } catch {
      setWebgl(false);
      return;
    }

    let disposed = false;
    let cleanup: (() => void) | undefined;
    let picker: ((x: number, y: number) => number | null) | undefined;

    (async () => {
      try {
        const THREE = await import('three');
        const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
        if (disposed || !container) return;

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
        renderer.setSize(container.clientWidth, container.clientHeight);
        container.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(
          46,
          container.clientWidth / Math.max(1, container.clientHeight),
          0.1,
          100,
        );
        camera.position.set(5.2, 4.1, 6.4);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.minDistance = 2.6;
        controls.maxDistance = 16;

        // Scene chrome: a subtle axis triad, not a decorative grid.
        const axesGroup = new THREE.Group();
        const axis = (color: number, to: [number, number, number]) => {
          const geometry = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(...to),
          ]);
          const material = new THREE.LineBasicMaterial({
            color,
            transparent: true,
            opacity: 0.42,
          });
          return new THREE.Line(geometry, material);
        };
        const bounds = 3.2;
        axesGroup.add(axis(0xc99420, [bounds, 0, 0]));
        axesGroup.add(axis(0x5ea87a, [0, bounds, 0]));
        axesGroup.add(axis(0xd6546a, [0, 0, bounds]));
        scene.add(axesGroup);

        // Points — only the visible ones. Scaling hidden points to the
        // origin kept them raycastable (clicking the axis origin could
        // select an invisible point), so they are excluded instead.
        const visiblePoints = points.filter(
          (point) =>
            point.target === null || visibleTargets[String(point.target)] !== false,
        );
        const positions = new Float32Array(visiblePoints.length * 3);
        const colors = new Float32Array(visiblePoints.length * 3);
        visiblePoints.forEach((point, index) => {
          positions[index * 3] = point.x;
          positions[index * 3 + 1] = point.y;
          positions[index * 3 + 2] = point.z;
          const color = new THREE.Color(classColor(point.target));
          colors[index * 3] = color.r;
          colors[index * 3 + 1] = color.g;
          colors[index * 3 + 2] = color.b;
        });
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const material = new THREE.PointsMaterial({
          size: 0.11,
          vertexColors: true,
          transparent: true,
          opacity: 0.92,
          sizeAttenuation: true,
        });
        const cloud = new THREE.Points(geometry, material);
        scene.add(cloud);

        // Raycasting for hover + click.
        const raycaster = new THREE.Raycaster();
        raycaster.params.Points = { threshold: 0.08 };
        const pointer = new THREE.Vector2();
        const toPointer = (event: PointerEvent) => {
          const rect = renderer.domElement.getBoundingClientRect();
          pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
          pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        };
        const intersect = (): number | null => {
          raycaster.setFromCamera(pointer, camera);
          const hits = raycaster.intersectObject(cloud);
          return hits.length > 0 ? hits[0].index ?? null : null;
        };
        renderer.domElement.addEventListener('pointermove', (event) => {
          toPointer(event);
          const hit = intersect();
          renderer.domElement.style.cursor = hit !== null ? 'pointer' : 'grab';
        });
        renderer.domElement.addEventListener('click', (event) => {
          toPointer(event);
          const hit = intersect();
          if (hit !== null) setSelected(hit);
        });

        picker = (x: number, y: number) => {
          const rect = renderer.domElement.getBoundingClientRect();
          pointer.x = ((x - rect.left) / rect.width) * 2 - 1;
          pointer.y = -((y - rect.top) / rect.height) * 2 + 1;
          return intersect();
        };

        let running = true;
        const render = () => {
          if (!running) return;
          controls.update();
          renderer.render(scene, camera);
          requestAnimationFrame(render);
        };
        requestAnimationFrame(render);

        const resize = () => {
          if (!container) return;
          camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
          camera.updateProjectionMatrix();
          renderer.setSize(container.clientWidth, container.clientHeight);
        };
        const observer = new ResizeObserver(resize);
        observer.observe(container);

        cleanup = () => {
          running = false;
          observer.disconnect();
          controls.dispose();
          geometry.dispose();
          material.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        };
      } catch (error) {
        console.error('3D scene failed', error);
        setWebgl(false);
      }
    })();

    return () => {
      disposed = true;
      cleanup?.();
    };
    // Rebuild when the data, class visibility or class palette changes.
  }, [points, classColor, visibleTargets]);

  const totalExplained = explained.slice(0, 3).reduce((sum, value) => sum + value, 0);

  if (webgl === false) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-polar-warning">{t('analysis.noWebgl')}</p>
        <TwoDFallback points={points} formatNumber={formatNumber} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-polar-muted">{t('analysis.rotate')}</p>
        <div className="flex items-center gap-3 text-xs">
          {classes.map((value) => (
            <button
              key={value}
              type="button"
              className="polar-btn polar-btn-ghost text-xs"
              onClick={() =>
                setVisibleTargets((previous) => ({
                  ...previous,
                  [String(value)]: previous[String(value)] === false,
                }))
              }
              aria-pressed={visibleTargets[String(value)] !== false}
            >
              <span
                className="inline-block w-2.5 h-2.5 rounded-full"
                style={{
                  background: `#${classColor(value).toString(16).padStart(6, '0')}`,
                  opacity: visibleTargets[String(value)] === false ? 0.25 : 1,
                }}
              />
              {value}
            </button>
          ))}
        </div>
      </div>

      <div
        ref={containerRef}
        className="glass rounded-panel relative h-[420px] overflow-hidden"
        role="img"
        aria-label={t('analysis.pca')}
      >
        {webgl === null && (
          <div className="absolute inset-0 grid place-items-center">
            <div className="frost-spinner" />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-polar-muted">
        <span>
          {t('analysis.explainedVariance')}:{' '}
          <span className="mono text-polar-text">
            {explained
              .slice(0, 3)
              .map((value) => formatNumber(value * 100, 1))
              .join(' · ')}
          </span>
        </span>
        <span>{t('analysis.componentTotal', { percent: formatNumber(totalExplained * 100, 1) })}</span>
      </div>

      {selected !== null && points[selected] && (
        <div className="glass-2 p-3">
          <div className="eyebrow mb-2">
            {t('analysis.point')} #{selected + 1}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 text-xs">
            {Object.entries(points[selected].values).map(([column, value]) => (
              <div key={column} className="flex justify-between gap-2">
                <span className="text-polar-muted truncate">{column}</span>
                <span className="mono">{formatNumber(value)}</span>
              </div>
            ))}
            {targetColumn && (
              <div className="flex justify-between gap-2">
                <span className="text-polar-muted">{targetColumn}</span>
                <span className="mono">{points[selected].target}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TwoDFallback({
  points,
  formatNumber,
}: {
  points: PcaPoint[];
  formatNumber: (value: number, digits?: number) => string;
}) {
  if (points.length === 0) return null;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const scaleX = (value: number) => ((value - minX) / (maxX - minX || 1)) * 100;
  const scaleY = (value: number) => 100 - ((value - minY) / (maxY - minY || 1)) * 100;
  return (
    <div className="glass rounded-panel relative h-[320px]">
      {points.map((point, index) => (
        <span
          key={index}
          className="absolute w-[5px] h-[5px] rounded-full"
          style={{
            left: `${scaleX(point.x)}%`,
            top: `${scaleY(point.y)}%`,
            background:
              point.target === 1 ? 'rgb(var(--cranberry-soft) / 0.85)' : 'rgb(var(--accent) / 0.7)',
          }}
          title="PC1-PC2"
        />
      ))}
      <span className="absolute bottom-2 end-3 text-xs text-polar-muted mono ltr-embed">
        PC1 [{formatNumber(minX, 2)} … {formatNumber(maxX, 2)}]
      </span>
    </div>
  );
}
