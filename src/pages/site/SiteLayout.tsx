/**
 * Public website — visually distinct from the workstation: editorial
 * layout, no instrument rail, a real live preview of the application.
 */

import React from 'react';
import { versionInfo } from '../../pwa/version';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Snowflake, Github, ArrowRight, ShieldCheck, Cpu, Layers, Boxes, FlaskConical, Download, Globe2, FileText } from 'lucide-react';
import { useI18n } from '../../i18n';
import { isTauriEnvironment } from '../../runtime/detect';
import { publicAsset } from '../../runtime/public-asset';
import { GradientButton, GradientText } from '../../design/gradient';

export function SiteLayout() {
  const { t } = useI18n();
  const version = versionInfo.version;
  return (
    <div className="site-body">
      {/* The ambient canvas is rendered globally by App.tsx; a second
          one here would stack two aurora layers (double GPU compositing). */}
      <nav className="site-nav">
        <div className="site-nav-inner">
          <Link to="/" className="flex items-center gap-2 font-semibold">
            <Snowflake size={18} className="text-polar-accent-strong" />
            <span>
              Open-PMI <span className="text-polar-muted font-normal">{t('app.tagline')}</span>
            </span>
          </Link>
          <span className="ms-auto" />
          <div className="hidden md:flex items-center gap-1">
            <SiteNavLink to="/docs">{t('site.nav.docs')}</SiteNavLink>
            <SiteNavLink to="/download">{t('site.nav.download')}</SiteNavLink>
            <SiteNavLink to="/privacy">{t('site.nav.privacy')}</SiteNavLink>
          </div>
          <Link to="/app" className="polar-btn polar-btn-primary text-sm">
            {t('nav.enterApp')}
            <ArrowRight size={14} className="rtl:rotate-180" />
          </Link>
        </div>
      </nav>

      <div className="px-[clamp(1.2rem,5vw,4rem)] pt-6">
        <div className="max-w-[1120px] mx-auto">
          <img
            src={publicAsset('images/polar-observatory-banner.svg')}
            alt="Open-PMI Polar Observatory — A Next-Generation Machine Learning Research Environment"
            width={1983}
            height={793}
            decoding="async"
            className="w-full h-auto block rounded-panel border border-polar-border shadow-2xl"
          />
        </div>
      </div>

      <Outlet />

      {/* Registered snow accumulation surface — the welcome screen's
          demonstration of the physics engine. */}
      <footer className="site-footer" data-snow-surface="accumulate">
        <div className="max-w-[1120px] mx-auto flex flex-wrap items-center gap-4">
          <Snowflake size={14} className="text-polar-accent" />
          <span>
            Open-PMI {t('app.subtitle')} — <span className="mono ltr-embed">v{version}</span> · {t('site.footer.license')}
          </span>
          <a
            className="flex items-center gap-1.5 hover:text-polar-text transition-colors ltr-embed"
            href="https://github.com/Itsahoora/Open-PMI"
            target="_blank"
            rel="noreferrer"
          >
            <Github size={13} />
            {t('site.footer.contribute')}
          </a>
        </div>
      </footer>
    </div>
  );
}

function SiteNavLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `px-2.5 py-1 text-sm rounded-control transition-colors ${
          isActive ? 'text-polar-text bg-polar-surface2/50' : 'text-polar-secondary hover:text-polar-text'
        }`
      }
    >
      {children}
    </NavLink>
  );
}

export function SiteHome() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const inTauri = isTauriEnvironment();
  return (
    <main className="site-shell">
      <section className="site-hero">
        <p className="eyebrow mb-3 flex items-center gap-1.5">
          <Snowflake size={11} aria-hidden="true" />
          {t('app.subtitle')} · {t('site.tagline')}
        </p>
        <h1 className="text-[clamp(1.9rem,4.6vw,3.2rem)] font-bold leading-[1.15] tracking-tight max-w-3xl">
          <GradientText>{t('site.hero.title')}</GradientText>
        </h1>
        <p className="text-polar-secondary mt-4 max-w-2xl text-[0.95rem] leading-relaxed">
          {t('site.hero.body')}
        </p>
        <div className="flex flex-wrap gap-3 mt-7">
          <GradientButton onClick={() => navigate('/app')}>
            {t('site.hero.cta')}
            <ArrowRight size={15} className="rtl:rotate-180" />
          </GradientButton>
          <Link to="/download" className="polar-btn polar-btn-secondary">
            <Download size={15} />
            {t('site.hero.desktop')}
          </Link>
        </div>
      </section>

      <section className="site-section pt-0">
        <div className="mb-5">
          <h2 className="section-title">{t('site.preview.title')}</h2>
          <p className="text-polar-secondary text-sm mt-1">{t('site.preview.subtitle')}</p>
        </div>
        <div className="browser-chrome">
          <div className="browser-chrome-bar">
            <span className="browser-chrome-dot" />
            <span className="browser-chrome-dot" />
            <span className="browser-chrome-dot" />
            <span className="browser-chrome-url">
              {typeof window !== 'undefined'
                ? `${window.location.origin}${publicAsset('')}#/app`
                : `${publicAsset('')}#/app`}
            </span>
            <Link
              to="/app"
              className="polar-btn polar-btn-ghost text-xs px-2 py-0.5"
              title={t('site.preview.open')}
            >
              {t('site.preview.open')}
            </Link>
          </div>
          <iframe
            src={`${publicAsset('')}#/app`}
            title={t('site.preview.title')}
            className="w-full h-[560px] block border-0 bg-transparent"
            loading="lazy"
          />
        </div>
        {inTauri && (
          <p className="text-xs text-polar-muted mt-2">
            {t('nav.enterApp')}: <Link to="/app" className="underline">{t('nav.enterApp')}</Link>
          </p>
        )}
      </section>

      <section className="site-section">
        <h2 className="section-title mb-1">{t('site.features.title')}</h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 mt-5">
          <FeatureCard icon={<ShieldCheck size={17} />} title={t('site.features.local.title')} body={t('site.features.local.body')} />
          <FeatureCard icon={<Boxes size={17} />} title={t('site.features.multi.title')} body={t('site.features.multi.body')} />
          <FeatureCard icon={<Cpu size={17} />} title={t('site.features.viz.title')} body={t('site.features.viz.body')} />
          <FeatureCard icon={<Globe2 size={17} />} title={t('site.features.web.title')} body={t('site.features.web.body')} />
          <FeatureCard icon={<Download size={17} />} title={t('site.features.updates.title')} body={t('site.features.updates.body')} />
          <FeatureCard icon={<FileText size={17} />} title={t('site.features.i18n.title')} body={t('site.features.i18n.body')} />
        </div>
      </section>

      <section className="site-section">
        <h2 className="section-title">{t('site.architecture.title')}</h2>
        <p className="text-polar-secondary text-sm mt-1">{t('site.architecture.subtitle')}</p>
        <div className="grid gap-2.5 mt-5 md:grid-cols-2">
          <ArchRow icon={<Boxes size={15} />} text={t('site.architecture.fabric')} />
          <ArchRow icon={<Cpu size={15} />} text={t('site.architecture.kernel')} />
          <ArchRow icon={<FlaskConical size={15} />} text={t('site.architecture.experiments')} />
          <ArchRow icon={<Layers size={15} />} text={t('site.architecture.observatory')} />
          <ArchRow icon={<Cpu size={15} />} text={t('site.architecture.viz')} />
          <ArchRow icon={<Download size={15} />} text={t('site.architecture.updates')} />
        </div>
        <div className="mt-6">
          <Link to="/docs" className="polar-btn polar-btn-secondary">
            {t('site.nav.docs')}
            <ArrowRight size={14} className="rtl:rotate-180" />
          </Link>
        </div>
      </section>
    </main>
  );
}

function FeatureCard({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="glass instrument h-full">
      <div className="text-polar-accent-strong mb-2">{icon}</div>
      <h3 className="font-semibold text-[0.95rem] mb-1.5">{title}</h3>
      <p className="text-polar-secondary text-sm leading-relaxed">{body}</p>
    </div>
  );
}

function ArchRow({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="glass-2 px-3.5 py-2.5 flex items-center gap-3 text-sm text-polar-secondary">
      <span className="text-polar-accent-strong shrink-0">{icon}</span>
      {text}
    </div>
  );
}
