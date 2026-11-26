import React, { useEffect, useRef, useState } from 'react';
import App from './App.jsx';
import { showDashboard, leaveDashboard } from './dashboard/dashboard.js';
import { health } from './utils/engine/sync';

// One app, hash-routed:
//   #/studio[?athlete=<name>]   Analysis Studio (live pose HUD, React)
//   everything else             coach dashboard views (dashboard.js)
function readRoute() {
  const hash = window.location.hash || '#/';
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const first = path.split('/')[0];
  if (first === 'studio') {
    const name = new URLSearchParams(query).get('athlete');
    return { view: 'studio', athlete: name && name.trim() ? name.trim().slice(0, 40) : 'Athlete 1', hash };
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
        <a className="brand" href="#/" aria-label="1:159 Elite — dashboard">
          <img className="brand-logo" src="img/logo.png" alt="1:159 Elite" />
          <span className="brand-tag">AI training assistant<br />for coaches</span>
        </a>
        <nav className="topnav">
          <a href="#/" className={route.view === 'dashboard' ? 'active' : ''}>Dashboard</a>
          <a href="#/studio" className={isStudio ? 'active' : ''}>Studio</a>
          <a href="#/add" className={`nav-add ${route.view === 'add' ? 'active' : ''}`}>+ Athlete</a>
          <span
            className={`backend-dot ${online ? 'on' : ''}`}
            title={online ? 'Coach backend connected' : 'Coach backend offline — the studio still works, saving on this device'}
          />
        </nav>
      </header>

      <div className="app-main">
        {isStudio
          ? <App key={route.athlete} initialAthlete={route.athlete} />
          : <DashboardView hash={route.hash} />}
      </div>

      <div id="toast" className="toast" hidden />

      <footer className="footer">
        <span><b>Coach decides.</b> AI only flags and explains.</span>
        <span>Built for TRAILHack · Eldoret, Kenya</span>
      </footer>
    </div>
  );
}
