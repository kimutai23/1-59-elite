import React from 'react';
import ReactDOM from 'react-dom/client';
import Shell from './Shell.jsx';
import TvStageHud from './components/TvStageHud.jsx';
import './styles/base.css';
import './styles/dashboard.css';
import './styles.css';

// ?mode=tv is the second-screen LED HUD opened from the studio.
const params = new URLSearchParams(window.location.search);
const isTvMode = params.get('mode') === 'tv';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>{isTvMode ? <TvStageHud /> : <Shell />}</React.StrictMode>
);
