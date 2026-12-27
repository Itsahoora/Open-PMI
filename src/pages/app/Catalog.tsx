/**
 * Model Catalog — search, filtering and the model import workflow.
 * The import dialog validates the manifest contract and integrity hash
 * through the runtime provider BEFORE installing anything.
 */

import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Upload, X, FileJson, FileBox, FilePlus2 } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useRuntime } from '../../runtime/context';
import { useToast } from '../../state/toasts';
import type { ImportPayload } from '../../runtime/types';
import {
  EmptyState,
  GlassButton,
  Instrument,
  LoadingPlate,
  PageHeader,
  StatusBadge,
  TaskBadge,
} from '../../design/primitives';
import { formatBytes, type ImportPreview, type RegistryEntry } from '../../types';
import type { ImportReport } from '../../types';

export function CatalogPage() {
  const { t, formatDate } = useI18n();
  const navigate = useNavigate();
  const { registry, provider, ready, refreshRegistry } = useRuntime();
  const [query, setQuery] = useState('');
  const [taskFilter, setTaskFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [importOpen, setImportOpen] = useState(false);
  const [searchParams] = useSearchParams();

  React.useEffect(() => {
    if (searchParams.get('import') === '1') {
      setImportOpen(true);
    }
  }, [searchParams]);

  const entries = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return registry.filter((entry) => {
      if (taskFilter !== 'all' && entry.manifest.task !== taskFilter) return false;
      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
      if (!needle) return true;
      const haystack = [
        entry.manifest.name,
        entry.manifest.id,
        entry.manifest.description,
        entry.manifest.dataset?.name ?? '',
        entry.manifest.tags.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [registry, query, taskFilter, statusFilter]);

  if (!ready) return <LoadingPlate />;

  const tasks = ['all', ...new Set(registry.map((entry) => entry.manifest.task))];
  const statuses = ['all', ...new Set(registry.map((entry) => entry.status))];

  return (
    <>
      <PageHeader
        title={t('catalog.title')}
        subtitle={t('catalog.subtitle')}
        actions={
          <GlassButton variant="primary" onClick={() => setImportOpen(true)}>
            <Upload size={14} />
            {t('catalog.import')}
          </GlassButton>
        }
      />

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={14} className="absolute top-1/2 -translate-y-1/2 start-2.5 text-polar-muted" />
          <input
            className="polar-input ps-8"
            placeholder={t('catalog.search')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('catalog.search')}
          />
        </div>
        <select
          className="polar-input w-auto"
          value={taskFilter}
          onChange={(event) => setTaskFilter(event.target.value)}
          aria-label={t('catalog.filterTask')}
        >
          {tasks.map((task) => (
            <option key={task} value={task}>
              {task === 'all' ? t('common.all') : t(`catalog.task.${task.split('_')[0]}` as never)}
            </option>
          ))}
        </select>
        <select
          className="polar-input w-auto"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          aria-label={t('catalog.filterStatus')}
        >
          {statuses.map((status) => (
            <option key={status} value={status}>
              {status === 'all' ? t('common.all') : t(`catalog.status.${status}` as never)}
            </option>
          ))}
        </select>
        <span className="text-xs text-polar-muted ms-auto">
          {t('catalog.count', { count: String(entries.length) })}
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="glass instrument">
          <EmptyState
            title={registry.length === 0 ? t('catalog.none') : t('catalog.noResults')}
            action={
              <GlassButton variant="secondary" onClick={() => setImportOpen(true)}>
                <Upload size={14} />
                {t('catalog.import')}
              </GlassButton>
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {entries.map((entry) => (
            <CatalogCard
              key={entry.manifest.id}
              entry={entry}
              onOpen={() => navigate(`/app/models/${entry.manifest.id}`)}
            />
          ))}
        </div>
      )}

      {importOpen && (
        <ImportDialog
          onClose={() => {
            setImportOpen(false);
            navigate('/app/catalog', { replace: true });
          }}
          onImported={async (report) => {
            await refreshRegistry();
            navigate(`/app/models/${report.model_id}`);
          }}
        />
      )}
    </>
  );
}

function CatalogCard({ entry, onOpen }: { entry: RegistryEntry; onOpen: () => void }) {
  const { t, formatDate: formatted } = useI18n();
  const { provider, refreshRegistry } = useRuntime();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const toggleLoad = async () => {
    if (!provider) return;
    setBusy(true);
    try {
      if (entry.status === 'loaded') {
        await provider.unloadModel(entry.manifest.id);
        toast({ title: t('toast.modelUnloaded', { name: entry.manifest.name }), variant: 'info' });
      } else {
        await provider.loadModel(entry.manifest.id);
        toast({ title: t('toast.modelLoaded', { name: entry.manifest.name }), variant: 'success' });
      }
      await refreshRegistry();
    } catch (error) {
      toast({ title: t('toast.modelLoadFailed'), body: String(error), variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="glass instrument flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold truncate">{entry.manifest.name}</h3>
          <div className="flex items-center gap-1.5 mt-1 text-xs text-polar-muted">
            <span className="mono ltr-embed">{entry.manifest.id}</span>
            <span>·</span>
            <span className="mono ltr-embed">v{entry.manifest.version}</span>
          </div>
        </div>
        <StatusBadge status={entry.status} />
      </div>

      <p className="text-xs text-polar-secondary line-clamp-2">{entry.manifest.description}</p>

      <div className="flex flex-wrap gap-1.5">
        <TaskBadge task={entry.manifest.task} />
        <span className="polar-badge mono ltr-embed">{entry.manifest.format === 'onnx' ? 'ONNX' : 'Polar LR'}</span>
        {entry.legacy && <span className="polar-badge">{t('catalog.legacy')}</span>}
        {entry.origin === 'trained-in-browser' && (
          <span className="polar-badge polar-badge-pine">{t('catalog.browserTrained')}</span>
        )}
        {entry.origin === 'imported' && <span className="polar-badge">{t('catalog.imported')}</span>}
        {entry.origin === 'builtin' && <span className="polar-badge">{t('catalog.builtin')}</span>}
      </div>

      <div className="text-xs text-polar-muted grid gap-1 mt-auto">
        <div className="flex justify-between gap-2">
          <span>{t('catalog.dataset')}</span>
          <span className="truncate max-w-[60%] text-polar-secondary">
            {entry.manifest.dataset?.name ?? t('common.none')}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span>{t('catalog.artifact')}</span>
          <span className="mono ltr-embed">
            {entry.artifact_size != null ? formatBytes(entry.artifact_size) : '—'}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span>{t('catalog.trainedOn')}</span>
          <span>{entry.manifest.training_date ? formatted(entry.manifest.training_date) : '—'}</span>
        </div>
      </div>

      <div className="flex gap-2">
        <GlassButton variant="secondary" className="flex-1" onClick={onOpen}>
          {t('catalog.open')}
        </GlassButton>
        <GlassButton
          variant={entry.status === 'loaded' ? 'ghost' : 'primary'}
          disabled={busy || entry.status === 'broken' || entry.status === 'missing_artifact'}
          onClick={() => void toggleLoad()}
        >
          {entry.status === 'loaded' ? t('catalog.unload') : t('catalog.load')}
        </GlassButton>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Import dialog — staged validation                                   */
/* ------------------------------------------------------------------ */

function ImportDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (report: ImportReport) => Promise<void> | void;
}) {
  const { t, formatNumber } = useI18n();
  const { provider } = useRuntime();
  const { toast } = useToast();
  const [manifest, setManifest] = useState<File | null>(null);
  const [artifact, setArtifact] = useState<File | null>(null);
  const [sidecars, setSidecars] = useState<File[]>([]);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [installing, setInstalling] = useState(false);

  const runPreview = async () => {
    if (!provider || !manifest || !artifact) return;
    try {
      const payload: ImportPayload = {
        manifest: new Uint8Array(await manifest.arrayBuffer()),
        artifact: new Uint8Array(await artifact.arrayBuffer()),
        sidecars: await Promise.all(
          sidecars.map(async (file) => ({
            name: file.name,
            bytes: new Uint8Array(await file.arrayBuffer()),
          })),
        ),
      };
      setPreview(await provider.importPreview(payload));
    } catch (error) {
      // The companion-engine and desktop providers rethrow transport
      // errors here (unlike the browser provider, which reports them in
      // the preview object). Surface them instead of silently leaving
      // the review step empty.
      toast({ title: t('toast.importFailed'), body: String(error), variant: 'error' });
    }
  };

  const install = async () => {
    if (!provider || !manifest || !artifact || !preview?.ok) return;
    setInstalling(true);
    try {
      const payload: ImportPayload = {
        manifest: new Uint8Array(await manifest.arrayBuffer()),
        artifact: new Uint8Array(await artifact.arrayBuffer()),
        sidecars: await Promise.all(
          sidecars.map(async (file) => ({
            name: file.name,
            bytes: new Uint8Array(await file.arrayBuffer()),
          })),
        ),
      };
      const report = await provider.importModel(payload);
      toast({
        title: t('toast.imported'),
        body: t('import.done', {
          name: report.model_id,
          version: report.version,
        }),
        variant: 'success',
      });
      await onImported(report);
    } catch (error) {
      toast({ title: t('toast.importFailed'), body: String(error), variant: 'error' });
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div
      className="palette-backdrop"
      data-state="open"
      role="dialog"
      aria-modal="true"
      aria-label={t('import.title')}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="glass-3 glass-fx w-[min(680px,94vw)] max-h-[86vh] overflow-y-auto dialog-enter">
        <div className="flex items-center justify-between px-5 py-4 border-b border-polar-border/20">
          <div>
            <h2 className="section-title">{t('import.title')}</h2>
            <p className="text-xs text-polar-muted mt-0.5">{t('import.subtitle')}</p>
          </div>
          <button type="button" className="polar-btn polar-btn-ghost" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 grid gap-4">
          {/* Step 1: files */}
          <section>
            <div className="eyebrow mb-2">1 · {t('import.step.select')}</div>
            <div className="grid sm:grid-cols-2 gap-2">
              <FileDrop
                icon={<FileJson size={18} />}
                label={t('import.pickManifest')}
                hint={t('import.manifestFile')}
                file={manifest}
                accept=".json,application/json"
                onSelect={(files) => {
                  setManifest(files[0] ?? null);
                  setPreview(null);
                }}
              />
              <FileDrop
                icon={<FileBox size={18} />}
                label={t('import.pickArtifact')}
                hint={t('import.artifactFile')}
                file={artifact}
                accept=".onnx,.json,application/octet-stream,application/json"
                onSelect={(files) => {
                  setArtifact(files[0] ?? null);
                  setPreview(null);
                }}
              />
            </div>
            <div className="mt-2">
              <FileDrop
                icon={<FilePlus2 size={18} />}
                label={t('import.pickSidecars')}
                hint={t('import.sidecars')}
                file={sidecars[0] ?? null}
                multiple
                accept=".joblib,.txt,.md"
                onSelect={(files) => {
                  setSidecars(files);
                  setPreview(null);
                }}
              />
            </div>
            <div className="mt-3 flex justify-end">
              <GlassButton
                variant="secondary"
                disabled={!manifest || !artifact}
                onClick={() => void runPreview()}
              >
                {t('import.step.review')}
              </GlassButton>
            </div>
          </section>

          {/* Step 2: review */}
          {preview && (
            <section className="border-t border-polar-border/20 pt-4">
              <div className="eyebrow mb-2">2 · {t('import.detected')}</div>
              {preview.ok && preview.manifest ? (
                <div className="grid gap-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="text-polar-muted">{t('common.name')}</span>
                    <span className="text-polar-text">{preview.manifest.name}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-polar-muted">{t('common.version')}</span>
                    <span className="mono ltr-embed text-polar-text">{preview.manifest.version}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-polar-muted">{t('import.hash')}</span>
                    <span className="mono text-xs ltr-embed break-all max-w-[60%]">
                      {preview.computed_sha256}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-polar-muted">{t('common.size')}</span>
                    <span className="mono ltr-embed">
                      {formatNumber((preview.artifact_size ?? 0) / 1024, 1)} KB
                    </span>
                  </div>
                  {(preview.warnings ?? []).length > 0 && (
                    <ul className="text-xs text-polar-warning grid gap-1">
                      {(preview.warnings ?? []).map((warning: string, index: number) => (
                        <li key={index}>· {warning}</li>
                      ))}
                    </ul>
                  )}
                  <p className="text-xs text-polar-muted">{t('import.replaces')}</p>
                </div>
              ) : (
                <div className="glass-2 p-3 text-xs text-polar-danger">
                  {preview.error ?? t('import.invalid')}
                </div>
              )}
            </section>
          )}

          {/* Step 3: install */}
          {preview?.ok && (
            <section className="border-t border-polar-border/20 pt-4 flex items-center justify-between gap-3">
              <span className="text-xs text-polar-muted">3 · {t('import.step.install')}</span>
              <GlassButton variant="primary" disabled={installing} onClick={() => void install()}>
                {installing ? t('common.loading') : t('catalog.installNow')}
              </GlassButton>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function FileDrop({
  icon,
  label,
  hint,
  file,
  accept,
  multiple,
  onSelect,
}: {
  icon: React.ReactNode;
  label: string;
  hint: string;
  file: File | null;
  accept?: string;
  multiple?: boolean;
  onSelect: (files: File[]) => void;
}) {
  const { t } = useI18n();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  return (
    <button
      type="button"
      onClick={() => inputRef.current?.click()}
      className="glass-2 p-3 text-start flex items-center gap-3 hover:border-polar-accent/40 transition-colors"
    >
      <span className="text-polar-accent-strong">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm truncate">{file ? file.name : label}</span>
        <span className="block text-xs text-polar-muted truncate">{hint}</span>
      </span>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        aria-label={label}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (files.length > 0) onSelect(files);
          // Reset the input so picking the same file again (after the
          // user removed it or edited it on disk) still fires `change`:
          // browsers suppress the event when the value is unchanged.
          event.target.value = '';
        }}
      />
      {file && (
        <span
          className="polar-badge ms-auto"
          onClick={(event) => {
            event.stopPropagation();
            onSelect([]);
          }}
          title={t('common.close')}
        >
          {t('common.close')}
        </span>
      )}
    </button>
  );
}
