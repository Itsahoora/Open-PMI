/**
 * Website subpages: Download, Docs (installation, manifest contract,
 * import, updates, platform matrix) and Privacy. Content mirrors the
 * repository documentation honestly.
 */

import React from 'react';
import { Link } from 'react-router-dom';
import { Download, Globe2, MonitorSmartphone, ShieldCheck, FileJson, Upload, RefreshCw, Cpu } from 'lucide-react';
import { useI18n } from '../../i18n';

function SiteSection({ children }: { children: React.ReactNode }) {
  return (
    <main className="site-shell site-section" style={{ paddingTop: '2.5rem' }}>
      {children}
    </main>
  );
}

export function SiteDownload() {
  const { t } = useI18n();
  return (
    <SiteSection>
      <h1 className="display-title mb-2">{t('site.download.title')}</h1>
      <div className="grid gap-4 md:grid-cols-2 mt-5">
        <div className="glass instrument">
          <div className="text-polar-accent-strong mb-2"><Globe2 size={18} /></div>
          <h2 className="font-semibold mb-1">{t('site.download.web')}</h2>
          <p className="text-polar-secondary text-sm mb-3">{t('site.download.webBody')}</p>
          <Link to="/app" className="polar-btn polar-btn-primary">
            {t('site.hero.cta')}
          </Link>
        </div>
        <div className="glass instrument">
          <div className="text-polar-accent-strong mb-2"><MonitorSmartphone size={18} /></div>
          <h2 className="font-semibold mb-1">{t('site.download.desktop')}</h2>
          <p className="text-polar-secondary text-sm mb-3">{t('site.download.desktopBody')}</p>
          <a
            className="polar-btn polar-btn-secondary ltr-embed"
            href="https://github.com/Itsahoora/Open-PMI/releases"
            target="_blank"
            rel="noreferrer"
          >
            {t('site.download.releases')}
          </a>
        </div>
      </div>
      <p className="text-xs text-polar-muted mt-5 max-w-2xl leading-relaxed">
        <span className="text-polar-warning">{t('site.download.untested')}.</span>{' '}
        <Link to="/docs" className="underline">{t('site.docs.sections.platforms')}</Link>.
      </p>
    </SiteSection>
  );
}

export function SiteDocs() {
  const { t } = useI18n();
  return (
    <SiteSection>
      <h1 className="display-title mb-2">{t('site.docs.title')}</h1>
      <div className="grid gap-4 max-w-3xl mt-5">
        <DocCard icon={<Download size={16} />} title={t('site.docs.sections.install')}>
          <DocsInstall />
        </DocCard>
        <DocCard icon={<FileJson size={16} />} title={t('site.docs.sections.manifest')}>
          <p className="text-sm text-polar-secondary leading-relaxed mb-2">
            <span className="mono ltr-embed">manifest.json</span> — schema_version 1: id, name,
            version, format (onnx | polar-lr-json), task (binary_classification |
            multiclass_classification | regression), inputs (integer / float / categorical),
            features (fill → encode → scale), outputs (binary_probability | class_scores |
            regression), metrics, training, artifact (path + sha256), runtime, tags, limitations.
          </p>
          <p className="text-sm text-polar-secondary leading-relaxed">
            Reference implementations: <span className="mono ltr-embed">python/training/polar_manifest.py</span>,
            validation via <span className="mono ltr-embed">python python/tools/validate_manifest.py &lt;manifest&gt;</span>,
            Rust contract in <span className="mono ltr-embed">crates/open-pmi-core/src/manifest.rs</span>.
          </p>
        </DocCard>
        <DocCard icon={<Upload size={16} />} title={t('site.docs.sections.import')}>
          <p className="text-sm text-polar-secondary leading-relaxed">
            Model Studio → Catalog → Import: choose <span className="mono ltr-embed">manifest.json</span> and the
            artifact; the app validates the contract and integrity hash, previews the detected
            model, then installs atomically (staged directory + rename). Imported code is never
            executed — only the ONNX graph or Polar LR weights run inside the runtime.
          </p>
        </DocCard>
        <DocCard icon={<RefreshCw size={16} />} title={t('site.docs.sections.updates')}>
          <p className="text-sm text-polar-secondary leading-relaxed">
            The desktop app uses the Tauri 2 updater with signed artifacts — the signing key is a
            CI secret, only the public key ships in the repository. The web app updates its shell
            through a versioned service worker and activates on your confirmation. Model updates
            are independent: retrain or import a newer artifact; integrity hashes are verified
            before any model becomes active.
          </p>
        </DocCard>
        <DocCard icon={<Cpu size={16} />} title={t('site.docs.sections.platforms')}>
          <div className="overflow-x-auto">
            <table className="polar-table">
              <thead>
                <tr>
                  <th>Platform</th>
                  <th>Inference</th>
                  <th>Training</th>
                  <th>Installer</th>
                </tr>
              </thead>
              <tbody>
                <tr><td className="strong ltr-embed">Windows 10/11 x64</td><td>Bundled onnxruntime.dll</td><td>Python pipeline</td><td>Tested in CI (build)</td></tr>
                <tr><td className="strong ltr-embed">Linux x64</td><td><span className="mono ltr-embed">tools/fetch_ort.py</span></td><td>Python pipeline</td><td>Buildable, not signed</td></tr>
                <tr><td className="strong ltr-embed">macOS ARM64 / x64</td><td><span className="mono ltr-embed">tools/fetch_ort.py</span></td><td>Python pipeline</td><td>Buildable, not signed</td></tr>
                <tr><td className="strong ltr-embed">Any modern browser</td><td>ORT Web (WASM/WebGPU)</td><td>Worker LR trainer</td><td>PWA</td></tr>
              </tbody>
            </table>
          </div>
        </DocCard>
      </div>
    </SiteSection>
  );
}

function DocsInstall() {
  return (
    <div className="grid gap-3">
      <p className="text-sm text-polar-secondary">
        Desktop (requires Rust + Node 20): run the training pipeline once so the built-in models exist.
      </p>
      <pre className="mono text-xs glass-2 p-3 overflow-x-auto ltr-embed" dir="ltr">
{`npm install
pip install -r python/requirements.txt
npm run train:all          # trains Titanic + Diabetes, writes manifests
python tools/fetch_ort.py   # Linux/macOS: fetch the native ONNX Runtime
npm run tauri:dev          # desktop application`}
      </pre>
      <p className="text-sm text-polar-secondary">Web / PWA:</p>
      <pre className="mono text-xs glass-2 p-3 overflow-x-auto ltr-embed" dir="ltr">
{`npm run build              # prepares public/ort + public/models automatically
npm run preview`}
      </pre>
    </div>
  );
}

export function SitePrivacy() {
  const { t } = useI18n();
  return (
    <SiteSection>
      <h1 className="display-title mb-2">
        <span className="inline-flex items-center gap-2">
          <ShieldCheck size={24} className="text-polar-accent-strong" />
          {t('site.privacy.title')}
        </span>
      </h1>
      <div className="max-w-2xl grid gap-3 mt-5">
        <p className="text-polar-secondary text-sm leading-relaxed">{t('site.privacy.body1')}</p>
        <p className="text-polar-secondary text-sm leading-relaxed">{t('site.privacy.body2')}</p>
        <ul className="text-sm text-polar-secondary grid gap-1.5 list-disc ps-5">
          <li>Update checks: only when you press “Check for updates”.</li>
          <li>Model downloads: only for models you explicitly request.</li>
          <li>Web fonts: Vazirmatn / JetBrains Mono loaded from a CDN with system-font fallbacks.</li>
        </ul>
      </div>
    </SiteSection>
  );
}

function DocCard({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="glass instrument">
      <h2 className="font-semibold text-[0.98rem] mb-3 flex items-center gap-2">
        <span className="text-polar-accent-strong">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}
