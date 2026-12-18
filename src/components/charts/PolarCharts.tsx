/**
 * Visualization Engine — 2D scientific charts.
 *
 * Every chart consumes REAL data: recorded manifest metrics, evaluation
 * rows, or dataset statistics. Where a visualization needs data the
 * runtime does not expose, the component renders an honest empty state
 * instead of inventing values.
 */

import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Bar,
  BarChart,
} from 'recharts';
import { Download } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { ClassificationSummary, EvaluationRow, LineageNode, ModelMetrics } from '../../types';

const ACCENT = 'rgb(var(--accent-strong))';
const PINE = 'rgb(var(--pine-soft))';

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string }>;
  label?: string | number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="chart-tooltip">
      {label !== undefined && <div className="text-polar-muted mb-1">{label}</div>}
      {payload.map((entry, index) => (
        <div key={index} className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full" style={{ background: entry.color }} />
          <span>{entry.name}</span>
          <span className="mono ms-auto">
            {typeof entry.value === 'number' ? entry.value.toFixed(3) : entry.value}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Confusion matrix (custom SVG grid)                                  */
/* ------------------------------------------------------------------ */

export function ConfusionMatrixChart({
  matrix,
  labels = ['0', '1'],
}: {
  matrix: number[][] | null | undefined;
  labels?: string[];
}) {
  const { formatInteger } = useI18n();
  if (!matrix || matrix.length === 0 || !matrix[0]) {
    return <HonestEmpty kind="confusion" />;
  }
  const max = Math.max(...matrix.flat(), 1);
  const rows = matrix.length;
  const columns = matrix[0].length;

  return (
    <div className="flex items-center justify-center">
      <svg
        viewBox={`-60 -34 ${columns * 74 + 90} ${rows * 74 + 66}`}
        className="w-full max-w-md"
        role="img"
        aria-label="confusion matrix"
      >
        {[...Array(columns)].map((_, column) => (
          <text
            key={`c-${column}`}
            x={column * 74 + 37}
            y={-14}
            textAnchor="middle"
            className="chart-axis-text"
          >
            {labels[column] ?? column}
          </text>
        ))}
        {[...Array(rows)].map((_, row) => (
          <text
            key={`r-${row}`}
            x={-12}
            y={row * 74 + 37 + 4}
            textAnchor="end"
            className="chart-axis-text"
          >
            {labels[row] ?? row}
          </text>
        ))}
        {matrix.map((row, rowIndex) =>
          row.map((value, columnIndex) => {
            const intensity = value / max;
            return (
              <g key={`${rowIndex}-${columnIndex}`} className="confusion-cell">
                <rect
                  x={columnIndex * 74}
                  y={rowIndex * 74}
                  width={68}
                  height={68}
                  rx={6}
                  fill={
                    intensity > 0
                      ? `rgb(var(--pine) / ${0.12 + intensity * 0.55})`
                      : 'rgb(var(--glass-border) / 0.1)'
                  }
                  stroke="rgb(var(--glass-border) / 0.25)"
                />
                <text
                  x={columnIndex * 74 + 34}
                  y={rowIndex * 74 + 40}
                  textAnchor="middle"
                  fill="rgb(var(--text-primary))"
                  fontSize={15}
                  fontFamily="var(--font-mono)"
                >
                  {formatInteger(value)}
                </text>
              </g>
            );
          }),
        )}
      </svg>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ROC curve                                                           */
/* ------------------------------------------------------------------ */

export function RocCurveChart({ summary }: { summary: ClassificationSummary }) {
  const data = useMemo(
    () => summary.roc_points.map(([fpr, tpr]) => ({ fpr, tpr })),
    [summary.roc_points],
  );
  if (data.length === 0) return <HonestEmpty kind="roc" />;

  return (
    <div className="flex flex-col gap-2">
      <ResponsiveContainer width="100%" height={230}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -16 }}>
          <CartesianGrid className="chart-grid-line" />
          <XAxis
            dataKey="fpr"
            domain={[0, 1]}
            tickFormatter={(value: number) => Number(value).toFixed(1)}
            tick={{ className: 'chart-axis-text' }}
            stroke="rgb(var(--glass-border) / 0.4)"
          />
          <YAxis
            dataKey="tpr"
            domain={[0, 1]}
            tickFormatter={(value: number) => Number(value).toFixed(1)}
            tick={{ className: 'chart-axis-text' }}
            stroke="rgb(var(--glass-border) / 0.4)"
          />
          <Tooltip content={<ChartTooltip />} />
          <Line type="monotone" dataKey="tpr" name="TPR" dot={false} strokeWidth={2} stroke={ACCENT} />
        </LineChart>
      </ResponsiveContainer>
      <div className="flex justify-between text-xs text-polar-muted">
        <span>FPR →</span>
        <span>
          AUC ={' '}
          <span className="mono text-polar-text">
            {summary.roc_auc != null ? summary.roc_auc.toFixed(3) : '—'}
          </span>
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Precision–recall curve (real threshold sweep over scored rows)       */
/* ------------------------------------------------------------------ */

export function PrCurveChart({ rows }: { rows: EvaluationRow[] }) {
  const pairs = useMemo(() => {
    const usable = rows
      .filter((row) => row.positive_probability != null && row.target != null)
      .map((row) => ({ p: row.positive_probability as number, y: row.target as number }));
    if (usable.length === 0) return [];
    usable.sort((a, b) => b.p - a.p);
    const positives = usable.filter((pair) => pair.y >= 0.5).length;
    const negatives = usable.length - positives;
    if (positives === 0 || negatives === 0) return [];
    const points: Array<{ recall: number; precision: number }> = [{ recall: 0, precision: 1 }];
    let tp = 0;
    let fp = 0;
    for (const pair of usable) {
      if (pair.y >= 0.5) tp += 1;
      else fp += 1;
      points.push({
        recall: tp / positives,
        precision: tp / (tp + fp),
      });
    }
    return points;
  }, [rows]);

  if (pairs.length === 0) return <HonestEmpty kind="pr" />;
  return (
    <ResponsiveContainer width="100%" height={230}>
      <LineChart data={pairs} margin={{ top: 8, right: 12, bottom: 4, left: -16 }}>
        <CartesianGrid className="chart-grid-line" />
        <XAxis dataKey="recall" domain={[0, 1]} tickFormatter={(v: number) => Number(v).toFixed(1)} tick={{ className: 'chart-axis-text' }} stroke="rgb(var(--glass-border) / 0.4)" />
        <YAxis dataKey="precision" domain={[0, 1]} tickFormatter={(v: number) => Number(v).toFixed(1)} tick={{ className: 'chart-axis-text' }} stroke="rgb(var(--glass-border) / 0.4)" />
        <Tooltip content={<ChartTooltip />} />
        <Line type="monotone" dataKey="precision" name="precision" dot={false} strokeWidth={2} stroke={PINE} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/* ------------------------------------------------------------------ */
/* Metric bars — comparison across models or metric sets               */
/* ------------------------------------------------------------------ */

export function MetricBarsChart({
  series,
}: {
  series: Array<{ name: string; metrics: Partial<ModelMetrics> }>;
}) {
  const { t } = useI18n();
  const metricKeys: Array<'accuracy' | 'precision' | 'recall' | 'f1_score'> = [
    'accuracy',
    'precision',
    'recall',
    'f1_score',
  ];
  const palette = [ACCENT, PINE, 'rgb(var(--cranberry-soft))', 'rgb(var(--accent))'];

  const data = metricKeys.map((metric) => {
    const entry: Record<string, number | string> = {
      metric: t(`common.${metric === 'f1_score' ? 'f1' : metric}` as never),
    };
    series.forEach((item, index) => {
      const value = item.metrics?.[metric];
      if (typeof value === 'number') {
        entry[`series-${index}`] = Number(value.toFixed(4));
      }
    });
    return entry;
  });

  return (
    <ResponsiveContainer width="100%" height={230}>
      <BarChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -16 }}>
        <CartesianGrid className="chart-grid-line" vertical={false} />
        <XAxis dataKey="metric" tick={{ className: 'chart-axis-text' }} stroke="rgb(var(--glass-border) / 0.4)" />
        <YAxis domain={[0, 1]} tickFormatter={(v: number) => Number(v).toFixed(1)} tick={{ className: 'chart-axis-text' }} stroke="rgb(var(--glass-border) / 0.4)" />
        <Tooltip content={<ChartTooltip />} />
        {series.map((item, index) => (
          <Bar
            key={item.name}
            dataKey={`series-${index}`}
            name={item.name}
            fill={palette[index % palette.length]}
            radius={[3, 3, 0, 0]}
            maxBarSize={34}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ------------------------------------------------------------------ */
/* Histogram                                                           */
/* ------------------------------------------------------------------ */

export function HistogramChart({
  values,
  bins = 24,
  color = ACCENT,
  label,
}: {
  values: number[];
  bins?: number;
  color?: string;
  label: string;
}) {
  if (values.length === 0) return <HonestEmpty kind="histogram" />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const width = (max - min) / bins || 1;
  const counts = new Array(bins).fill(0);
  for (const value of values) {
    const index = Math.min(bins - 1, Math.floor((value - min) / width));
    counts[index] += 1;
  }
  const data = counts.map((count, index) => ({
    bucket: Number((min + index * width).toPrecision(3)),
    count,
  }));
  return (
    <ResponsiveContainer width="100%" height={190}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 4, left: -20 }}>
        <CartesianGrid className="chart-grid-line" vertical={false} />
        <XAxis dataKey="bucket" tick={false} stroke="rgb(var(--glass-border) / 0.4)" />
        <YAxis tick={{ className: 'chart-axis-text' }} allowDecimals={false} stroke="rgb(var(--glass-border) / 0.4)" />
        <Tooltip content={<ChartTooltip />} />
        <Bar dataKey="count" name={label} fill={color} radius={[2, 2, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ------------------------------------------------------------------ */
/* Correlation matrix (custom SVG heatmap)                             */
/* ------------------------------------------------------------------ */

export function CorrelationMatrixChart({
  columns,
  matrix,
}: {
  columns: string[];
  matrix: number[][];
}) {
  if (columns.length === 0 || matrix.length === 0) return <HonestEmpty kind="correlation" />;
  const size = columns.length;
  const cell = 26;
  const labelWidth = 66;
  const [hover, setHover] = useState<[number, number] | null>(null);

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`${-labelWidth} -${labelWidth} ${size * cell + labelWidth + 6} ${size * cell + labelWidth + 6}`}
        style={{ minWidth: size * cell + labelWidth }}
        role="img"
        aria-label="correlation matrix"
      >
        {columns.map((column, index) => (
          <g key={`h-${column}`}>
            <text
              x={index * cell + cell / 2}
              y={-8}
              textAnchor="start"
              transform={`rotate(-55 ${index * cell + cell / 2} -8)`}
              className="chart-axis-text"
            >
              {column.length > 9 ? `${column.slice(0, 8)}…` : column}
            </text>
            <text x={-8} y={index * cell + cell / 2 + 3} textAnchor="end" className="chart-axis-text">
              {column.length > 9 ? `${column.slice(0, 8)}…` : column}
            </text>
          </g>
        ))}
        {matrix.map((row, rowIndex) =>
          row.map((value, columnIndex) => {
            const magnitude = Math.min(1, Math.abs(value));
            const positive = value >= 0;
            return (
              <rect
                key={`${rowIndex}-${columnIndex}`}
                x={columnIndex * cell}
                y={rowIndex * cell}
                width={cell - 2}
                height={cell - 2}
                rx={3}
                fill={
                  positive
                    ? `rgb(var(--pine) / ${0.06 + magnitude * 0.6})`
                    : `rgb(var(--cranberry) / ${0.06 + magnitude * 0.6})`
                }
                stroke="rgb(var(--glass-border) / 0.2)"
                onMouseEnter={() => setHover([rowIndex, columnIndex])}
                onMouseLeave={() => setHover(null)}
              />
            );
          }),
        )}
        {hover && (
          <text x={(hover[1] + 1) * cell + 2} y={(hover[0] + 1) * cell + 2} className="chart-axis-text">
            {matrix[hover[0]][hover[1]].toFixed(2)}
          </text>
        )}
      </svg>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Prediction distribution                                             */
/* ------------------------------------------------------------------ */

export function DistributionChart({ distribution }: { distribution: Record<string, number> }) {
  const { formatInteger } = useI18n();
  const entries = Object.entries(distribution);
  if (entries.length === 0) return <HonestEmpty kind="distribution" />;
  const total = entries.reduce((sum, [, value]) => sum + value, 0) || 1;
  return (
    <div className="flex flex-col gap-2">
      {entries.map(([key, value]) => (
        <div key={key} className="flex items-center gap-3">
          <span className="mono text-xs w-8 text-polar-secondary">{key}</span>
          <div className="progress-track flex-1">
            <div className="progress-fill" style={{ width: `${(value / total) * 100}%` }} />
          </div>
          <span className="mono text-xs text-polar-muted w-14 text-end">
            {formatInteger(value)}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Lineage graph (SVG DAG)                                             */
/* ------------------------------------------------------------------ */

const NODE_TINTS: Record<LineageNode['kind'], string> = {
  dataset: 'rgb(var(--accent) / 0.16)',
  preprocessing: 'rgb(var(--pine) / 0.16)',
  training_run: 'rgb(var(--accent) / 0.1)',
  artifact: 'rgb(var(--pine) / 0.1)',
  evaluation: 'rgb(var(--warning) / 0.14)',
  registration: 'rgb(var(--cranberry) / 0.12)',
};

export function LineageGraph({
  nodes,
  onSelect,
  selectedId,
}: {
  nodes: LineageNode[];
  onSelect?: (node: LineageNode) => void;
  selectedId?: string | null;
}) {
  const { t } = useI18n();
  if (nodes.length === 0) {
    return <HonestEmpty kind="lineage" />;
  }

  // Layered layout: depth by longest path from a root.
  const depth = new Map<string, number>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const resolveDepth = (node: LineageNode, seen = new Set<string>()): number => {
    const known = depth.get(node.id);
    if (known !== undefined) return known;
    if (seen.has(node.id)) return 0;
    seen.add(node.id);
    const parents = (node as { parents?: string[] }).parents ?? [];
    let value = 0;
    for (const parent of parents) {
      const parentNode = byId.get(parent);
      if (parentNode) value = Math.max(value, resolveDepth(parentNode, seen) + 1);
    }
    depth.set(node.id, value);
    return value;
  };
  nodes.forEach((node) => resolveDepth(node));

  const layerCount = Math.max(...[...depth.values()]) + 1;
  const columnGap = 210;
  const rowHeight = 84;
  const layers: LineageNode[][] = Array.from({ length: layerCount }, () => []);
  const position = new Map<string, { x: number; y: number }>();
  nodes.forEach((node) => {
    const level = depth.get(node.id) ?? 0;
    layers[level].push(node);
  });
  layers.forEach((layer, level) => {
    layer.forEach((node, index) => {
      position.set(node.id, {
        x: level * columnGap,
        y: index * rowHeight,
      });
    });
  });

  const maxRows = Math.max(...layers.map((layer) => layer.length));
  const width = layerCount * columnGap + 40;
  const height = Math.max(1, maxRows) * rowHeight + 40;
  const nodeWidth = 168;
  const nodeHeight = 54;

  return (
    <div className="overflow-x-auto pb-2">
      <svg
        viewBox={`10 8 ${width} ${height}`}
        style={{ minWidth: layerCount * columnGap }}
        role="img"
        aria-label={t('experiments.lineage')}
      >
        <defs>
          <marker id="lineage-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
            <path d="M0,0 L0,6 L6,3 z" fill="rgb(var(--glass-border) / 0.6)" />
          </marker>
        </defs>
        {nodes.flatMap((node) => {
          const parents = (node as { parents?: string[] }).parents ?? [];
          const target = position.get(node.id);
          if (!target) return [];
          return parents.flatMap((parentId) => {
            const source = position.get(parentId);
            if (!source) return [];
            const x1 = source.x + nodeWidth;
            const y1 = source.y + nodeHeight / 2;
            const x2 = target.x;
            const y2 = target.y + nodeHeight / 2;
            return (
              <path
                key={`${parentId}->${node.id}`}
                d={`M ${x1} ${y1} C ${x1 + 40} ${y1}, ${x2 - 40} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="rgb(var(--glass-border) / 0.5)"
                strokeWidth={1.4}
                markerEnd="url(#lineage-arrow)"
              />
            );
          });
        })}
        {nodes.map((node) => {
          const where = position.get(node.id);
          if (!where) return null;
          const isSelected = selectedId === node.id;
          return (
            <g
              key={node.id}
              transform={`translate(${where.x} ${where.y})`}
              style={{ cursor: onSelect ? 'pointer' : 'default' }}
              onClick={() => onSelect?.(node)}
            >
              <rect
                width={nodeWidth}
                height={nodeHeight}
                rx={9}
                fill="rgb(var(--surface-2) / 0.85)"
                stroke={isSelected ? 'rgb(var(--accent) / 0.8)' : 'rgb(var(--glass-border) / 0.3)'}
              />
              <rect width={nodeWidth} height={nodeHeight} rx={9} fill={NODE_TINTS[node.kind]} />
              <text x={10} y={21} fontSize={10} className="chart-axis-text">
                {t(`experiments.node.${node.kind}` as never)}
              </text>
              <text x={10} y={39} fontSize={11.5} fill="rgb(var(--text-primary))">
                {node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Chart data download (exports the underlying numbers as CSV)         */
/* ------------------------------------------------------------------ */

export function ChartDataDownload({ rows, name }: { rows: number[][]; name: string }) {
  const { t } = useI18n();
  const onDownload = () => {
    const csv = rows.map((row) => row.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${name}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return (
    <button type="button" className="polar-btn polar-btn-ghost text-xs" onClick={onDownload}>
      <Download size={12} />
      {t('common.download')}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Honest empty states                                                 */
/* ------------------------------------------------------------------ */

function HonestEmpty({ kind }: { kind: string }) {
  const { t } = useI18n();
  const messages: Record<string, string> = {
    confusion: t('studio.notLoaded'),
    roc: t('common.notAvailableShort'),
    pr: t('common.notAvailableShort'),
    histogram: t('common.empty'),
    correlation: t('common.empty'),
    distribution: t('common.empty'),
    lineage: t('experiments.none'),
  };
  return (
    <div className="empty-state py-8">
      <p className="text-xs text-polar-muted">{messages[kind] ?? t('common.empty')}</p>
    </div>
  );
}
