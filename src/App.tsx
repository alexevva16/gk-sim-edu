import { useEffect, useState } from 'react';
import './App.css';
import { loadDemoCase } from './state/engine';
import { primarySeries, type Tool, useApp } from './state/store';
import { undo } from './state/undo';
import { PANELS } from './ui/panels';
import { SliceView } from './ui/SliceView';
import { View3D } from './ui/View3D';

import { DISCLAIMER } from './disclaimer';

const TOOLS: { id: Tool; label: string; title: string }[] = [
  { id: 'cursor', label: 'Reticul', title: 'Navigare: clic pentru a muta reticulul în toate vederile' },
  { id: 'pan', label: 'Deplasare', title: 'Trage imaginea (sau butonul din dreapta al mausului)' },
  { id: 'fereastra', label: 'Fereastră/nivel', title: 'Fereastră/nivel: trageți orizontal (lățime) și vertical (nivel)' },
  { id: 'distanta', label: 'Distanță', title: 'Măsoară o distanță (trageți)' },
  { id: 'unghi', label: 'Unghi', title: 'Măsoară un unghi (3 clicuri)' },
  { id: 'roi', label: 'ROI', title: 'Regiune eliptică: arie, intensitate medie, doză medie' },
  { id: 'punct', label: 'Doză în punct', title: 'Afișează doza într-un punct' },
  { id: 'profil', label: 'Profil de doză', title: 'Trasați o linie pentru profilul de doză (vezi panoul Evaluare)' },
];

function Logo() {
  return (
    <svg viewBox="-16 -16 32 32" width="30" height="30" aria-hidden="true">
      {Array.from({ length: 8 }, (_, s) => {
        const a = (s * 45 + 6) * (Math.PI / 180), b = (s * 45 + 39) * (Math.PI / 180);
        return <path key={s} d={`M${13 * Math.cos(a)},${13 * Math.sin(a)} A13,13 0 0 1 ${13 * Math.cos(b)},${13 * Math.sin(b)}`} stroke={s % 2 ? '#2ec4b6' : '#ffb703'} strokeWidth="3.2" fill="none" strokeLinecap="round" />;
      })}
      <circle r="3.2" fill="#f4f7f9" />
    </svg>
  );
}

export default function App() {
  const st = useApp();
  const [accepted, setAccepted] = useState(false);
  const [maxView, setMaxView] = useState<number | null>(null);
  const prim = primarySeries(st);

  useEffect(() => { void loadDemoCase(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { const p = primarySeries(); if (p) undo(p.volume.dims); }
      if (e.key === 'Escape') useApp.getState().set({ tool: 'cursor' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const Panel = PANELS.find((p) => p.id === st.panel)?.component ?? PANELS[0].component;
  const views = [
    <SliceView key="ax" axis={2} />, <SliceView key="co" axis={1} />, <SliceView key="sa" axis={0} />, <View3D key="3d" />,
  ];

  return (
    <div className="app">
      {!accepted && (
        <div className="modal-back">
          <div className="modal" role="dialog" aria-modal="true">
            <div className="modal-title"><Logo /> GK-Sim Edu</div>
            <p className="disclaimer-big">{DISCLAIMER}</p>
            <p>Aplicația este un instrument didactic pentru studenți: modelul de doză este simplificat, iar rezultatele nu au valoare clinică. Toate datele rămân pe acest calculator.</p>
            <button className="primary" onClick={() => setAccepted(true)}>Am înțeles – continuă</button>
          </div>
        </div>
      )}
      <header className="topbar">
        <div className="brand"><Logo /><div><b>GK-Sim Edu</b><small>simulator educațional de planificare radiochirurgicală</small></div></div>
        <div className="case">{st.caseInfo.titlu}{prim ? ` · ${prim.modality}` : ''}</div>
        <div className="disclaimer">{DISCLAIMER}</div>
      </header>
      <div className="toolbar">
        {TOOLS.map((t) => <button key={t.id} title={t.title} className={st.tool === t.id ? 'active' : ''} onClick={() => st.set({ tool: t.id })}>{t.label}</button>)}
        <span className="sep" />
        <button title="Micșorează" onClick={() => st.set({ zoom: Math.max(0.5, st.zoom / 1.25) })}>−</button>
        <span className="zoom">{Math.round(st.zoom * 100)}%</span>
        <button title="Mărește (sau Ctrl + rotița)" onClick={() => st.set({ zoom: Math.min(12, st.zoom * 1.25) })}>+</button>
        <button title="Centrează vederile pe reticul" onClick={() => st.set({ recenter: st.recenter + 1 })}>Centrează</button>
        <button title="Șterge măsurătorile" onClick={() => st.set({ measurements: [], probe: null })}>Șterge măsurătorile</button>
        <label className="check" title="Hartă de culoare a dozei"><input type="checkbox" checked={st.showDoseWash} onChange={(e) => st.set({ showDoseWash: e.target.checked })} /> hartă de doză</label>
      </div>
      <div className="main">
        <nav className="steps">
          {PANELS.map((p, n) => (
            <button key={p.id} className={st.panel === p.id ? 'active' : ''} onClick={() => st.set({ panel: p.id })}>
              <span className="num">{n + 1}</span>{p.label}
            </button>
          ))}
        </nav>
        <div className={`views ${maxView !== null ? 'single' : ''}`}>
          {views.map((v, n) => (maxView === null || maxView === n) && (
            <div key={n} className="view-cell">
              {v}
              <button className="max-btn" title="Mărește/restrânge vederea" onClick={() => setMaxView(maxView === null ? n : null)}>{maxView === null ? 'Mărește' : 'Restrânge'}</button>
            </div>
          ))}
        </div>
        <aside className="side"><Panel /></aside>
      </div>
      <footer className="status">
        <span>{st.message}</span>
        <span className="right">{st.doseBusy ? 'Calcul doză…' : ''}</span>
      </footer>
    </div>
  );
}
