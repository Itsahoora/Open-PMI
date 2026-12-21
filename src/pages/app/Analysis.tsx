/**
 * Dataset Analysis — the Dataset Observatory. Real bundled CSVs,
 * computed locally: summary statistics, feature histograms, correlation
 * heatmap and the interactive 3D PCA explorer.
 */

import React, { useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { BUNDLED_DATASETS, useDataset } from '../../state/datasets';
import {
  CorrelationMatrixChart,
  HistogramChart,
} from '../../components/charts/PolarCharts';
import { PcaExplorer } from '../../components/three/PcaExplorer';
import { ErrorNote, GlassButton, Instrument, PageHeader } from '../../design/primitives';

export function AnalysisPage() {
  const { t, formatNumber } = useI18n();
  const [dataset, setDataset] = useState<(typeof BUNDLED_DATASETS)[number]>('titanic.csv');
  const { bundle, error, loading, reload } = useDataset(dataset);

  const strongestPairs = useMemo(() => {
    if (!bundle) return [];
    const { numericColumns, correlation } = bundle.stats;
    const pairs: Array<{ a: string; b: string; value: number }> = [];
    for (let i = 0; i < numericColumns.length; i += 1) {
      for (let j = i + 1; j < numericColumns.length; j += 1) {
        pairs.push({
          a: numericColumns[i],
          b: numericColumns[j],
          value: correlation[i][j],
        });
      }
    }
    return pairs.sort((x, y) => Math.abs(y.value) - Math.abs(x.value)).slice(0, 5);
  }, [bundle]);

  return (
    <>
      <PageHeader title={t('analysis.title')} subtitle={t('analysis.subtitle')} />

      <div className="flex gap-2 mb-4">
        {BUNDLED_DATASETS.map((name) => (
          <GlassButton
            key={name}
            variant={name === dataset ? 'primary' : 'secondary'}
            onClick={() => setDataset(name)}
          >
            <span className="mono ltr-embed">{name}</span>
          </GlassButton>
        ))}
      </div>

      {loading && (
        <div className="glass instrument flex items-center justify-center py-16">
          <div className="frost-spinner" />
        </div>
      )}
      {!loading && error && <ErrorNote message={error} onRetry={reload} />}
      {!loading && !error && bundle && (
        <div className="grid gap-4 lg:grid-cols-12">
          <Instrument title={t('analysis.summary')} eyebrow="dataset" className="lg:col-span-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="readout">{formatNumber(bundle.stats.rows, 0)}</div>
                <div className="readout-label">{t('common.rows')}</div>
              </div>
              <div>
                <div className="readout">{bundle.stats.columns.length}</div>
                <div className="readout-label">{t('common.features')}</div>
              </div>
              <div>
                <div className="readout">{bundle.stats.numericColumns.length}</div>
                <div className="readout-label">
                  {t('analysis.numericOnly', { count: String(bundle.stats.numericColumns.length) })}
                </div>
              </div>
              <div>
                <div className="readout">
                  {bundle.stats.targetColumn ?? t('common.none')}
                </div>
                <div className="readout-label">{t('analysis.targetColumn')}</div>
              </div>
            </div>
            {Object.entries(bundle.stats.missingValues).some(([, count]) => count > 0) && (
              <div className="mt-3 text-xs text-polar-muted grid gap-1">
                {Object.entries(bundle.stats.missingValues)
                  .filter(([, count]) => count > 0)
                  .map(([column, count]) => (
                    <div key={column} className="flex justify-between gap-2">
                      <span className="truncate">{column}</span>
                      <span className="mono">{formatNumber(count, 0)}</span>
                    </div>
                  ))}
              </div>
            )}
          </Instrument>

          <Instrument
            title={t('analysis.pca')}
            eyebrow="3d"
            className="lg:col-span-8"
          >
            <p className="text-xs text-polar-muted mb-3">{t('analysis.pcaHint')}</p>
            <PcaExplorer
              rows={bundle.rows}
              featureColumns={bundle.pca.featureColumns}
              targetColumn={bundle.stats.targetColumn}
              explained={bundle.pca.explainedVariance}
              projections={bundle.pca.projections}
            />
          </Instrument>

          <Instrument
            title={t('analysis.distributions')}
            eyebrow="distributions"
            className="lg:col-span-7"
          >
            <div className="grid sm:grid-cols-2 gap-4">
              {bundle.stats.numericColumns
                .filter((column) => column !== bundle.stats.targetColumn)
                .slice(0, 6)
                .map((column, index) => (
                  <div key={column}>
                    <div className="eyebrow mb-1 ltr-embed">{column}</div>
                    <HistogramChart
                      values={bundle.stats.values[column] ?? []}
                      label={column}
                      color={index % 2 === 0 ? 'rgb(var(--accent-strong))' : 'rgb(var(--pine-soft))'}
                    />
                  </div>
                ))}
            </div>
          </Instrument>

          <div className="lg:col-span-5 grid gap-4 content-start">
            <Instrument title={t('analysis.correlation')} eyebrow="correlation">
              <CorrelationMatrixChart
                columns={bundle.stats.numericColumns}
                matrix={bundle.stats.correlation}
              />
            </Instrument>

            <Instrument title={t('analysis.strongest')} eyebrow="insights">
              <div className="grid gap-1.5">
                {strongestPairs.map((pair) => (
                  <div key={`${pair.a}-${pair.b}`} className="flex items-center gap-2 text-xs">
                    <span className="mono text-polar-secondary truncate ltr-embed">
                      {pair.a} ↔ {pair.b}
                    </span>
                    <span
                      className="mono ms-auto"
                      style={{
                        color:
                          pair.value >= 0
                            ? 'rgb(var(--pine-soft))'
                            : 'rgb(var(--cranberry-soft))',
                      }}
                    >
                      {pair.value >= 0 ? '+' : ''}
                      {pair.value.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </Instrument>
          </div>
        </div>
      )}
    </>
  );
}
