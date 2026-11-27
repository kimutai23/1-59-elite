import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { showDashboard, leaveDashboard } from './dashboard/dashboard.js';
import { health } from './utils/engine/sync';

// The studio pulls in MediaPipe + SciChart (~1 MB). Load it only when a coach
// opens #/studio, so the dashboard stays light on a phone.
const App = lazy(() => import('./App.jsx'));

function StudioLoading() {
  return <div className="dash"><div className="loading">Loading the Analysis Studio…</div></div>;
}

// One app, hash-routed:
//   #/studio[?athlete=<name>]   Analysis Studio (live pose HUD, React)
//   everything else             coach dashboard views (dashboard.js)
function readRoute() {
  const hash = window.location.hash || '#/';
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const first = path.split('/')[0];
  if (first === 'studio') {
    const name = new URLSearchParams(query).get('athlete');
    // null = no athlete in the link (top-bar "Studio"): the studio keeps its current one
    return { view: 'studio', athlete: name && name.trim() ? name.trim().slice(0, 40) : null, hash };
  }
  return { view: first === 'add' ? 'add' : 'dashboard', hash };
}

function DashboardView({ hash }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) showDashboard(ref.current);
  }, [hash]);
  useEffect(() => () => leaveDashboard(), []);
  return <main ref={ref} className="dash" />;
}

export default function Shell() {
  const [route, setRoute] = useState(readRoute);
  const [online, setOnline] = useState(false);

  useEffect(() => {
    const onHash = () => {
      const next = readRoute();
      setRoute((prev) => {
        // a new page (not a tab or query change inside the same view) starts at the top
        if (prev.view !== next.view || next.view !== 'studio') window.scrollTo(0, 0);
        return next;
      });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let alive = true;
    const check = () => health({ force: true }).then((h) => alive && setOnline(h.online));
    check();
    const id = setInterval(check, 20000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const isStudio = route.view === 'studio';
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#/" aria-label="1:159 Elite, squad">
          <img className="brand-logo" src="img/logo.png" alt="1:159 Elite" />
        </a>
        <nav className="topnav">
          <a href="#/" className={route.view === 'dashboard' ? 'active' : ''}>Squad</a>
          <a href="#/studio" className={isStudio ? 'active' : ''}>Studio</a>
          <a href="#/add" className={`nav-add ${route.view === 'add' ? 'active' : ''}`}>Add athlete</a>
          <span
            className={`backend-dot ${online ? 'on' : ''}`}
            title={online ? 'Coach backend connected' : 'Coach backend offline — the studio still works, saving on this device'}
          />
        </nav>
      </header>

      <div className="app-main">
        {isStudio
          ? (
            <Suspense fallback={<StudioLoading />}>
              <App initialAthlete={route.athlete} />
            </Suspense>
          )
          : <DashboardView hash={route.hash} />}
      </div>

      <div id="toast" className="toast" hidden />

      <footer className="footer">
        <span>1:159 Elite · flags are prompts for the coach, not diagnoses</span>
        <span>Eldoret, Kenya</span>
      </footer>
    </div>
  );
}
