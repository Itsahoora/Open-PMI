import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { desktopLandingTarget, isTauriEnvironment } from './runtime/detect';
import './styles/globals.css';

// Startup landing for the desktop shell. This must happen BEFORE the
// router mounts, exactly once per document:
//
// * The app routes through HashRouter — destinations live in the URL
//   fragment, so the landing is a fragment-only navigation
//   (`window.location.replace('#/app')`) that never reloads the document.
// * It only fires when the URL carries no destination, so deep links
//   (e.g. `index.html#/docs`) and the in-app "Back to website" link keep
//   working.
// * Navigating the document path instead (the old `replace('/app')`
//   approach) reloaded the whole app on every boot: the router then
//   found an empty fragment, treated it as route `/` and fired the
//   redirect again — an endless full-reload loop stuck on the website
//   welcome screen, refetching the banner on every cycle.
const landing = desktopLandingTarget(window.location.hash, isTauriEnvironment());
if (landing !== null) {
  window.location.replace(landing);
}

ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
