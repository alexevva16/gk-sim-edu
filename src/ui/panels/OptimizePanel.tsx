/**
 * Planificare inversă: optimizatorul propune shot-uri (poziție, colimator, pondere).
 */
import { useState } from 'react';
import { makeDoseGrid } from '../../core/dose';
import { boundingBox } from '../../core/masks';
import type { OptimizeRequest, OptimizeResult } from '../../core/optimize';
import type { Collimator } from '../../core/physics';
import type { Vec3 } from '../../core/volume';
import { runOptimizer, setShots, unionTargetMask } from '../../state/engine';
import { maskOnGrid, oarPointSets } from '../../state/metrics';
import { saveSnapshot } from '../../state/snapshots';
import { primarySeries, useApp } from '../../state/store';
import { Term } from '../Term';

export function buildOptimizeRequest(opts: {
  weights: OptimizeRequest['weights']; maxShots: number; collimators: Collimator[]; refine: boolean; autoBlock: number; sweeps: number;
}): OptimizeRequest | string {
  const st = useApp.getState();
  const prim = primarySeries(st);
  const tm = unionTargetMask();
  if (!prim || !tm) return 'Nu există o țintă: conturați un GTV sau folosiți tumora de referință.';
  const bb = boundingBox(tm, prim.volume.dims);
  if (!bb) return 'Ținta este goală.';
  const sp = prim.volume.spacing;
  const margin = 14;
  const lo: Vec3 = [bb.min[0] * sp[0] - margin, bb.min[1] * sp[1] - margin, bb.min[2] * sp[2] - margin];
  const hi: Vec3 = [bb.max[0] * sp[0] + margin, bb.max[1] * sp[1] + margin, bb.max[2] * sp[2] + margin];
  let res = 1;
  const count = (r: number) => ((hi[0] - lo[0]) / r) * ((hi[1] - lo[1]) / r) * ((hi[2] - lo[2]) / r);
  while (count(res) > 160000) res += 0.25;
  const grid = makeDoseGrid(lo, hi, res);
  return {
    grid, target: maskOnGrid(tm, prim.volume.dims, sp, grid), oars: oarPointSets(400), weights: opts.weights,
    rxDoseGy: st.rx.doseGy, isodosePct: st.rx.isodosePct, maxShots: opts.maxShots, collimators: opts.collimators,
    gammaDeg: st.newShot.gammaDeg, startShots: opts.refine ? st.shots : undefined, autoBlockSectors: opts.autoBlock, sweeps: opts.sweeps,
  };
}

export function OptimizePanel() {
  const st = useApp();
  const [w, setW] = useState({ coverage: 1, selectivity: 1, gradient: 0.5, time: 0.3, oar: 1 });
  const [maxShots, setMaxShots] = useState(12);
  const [cols, setCols] = useState<Record<number, boolean>>({ 4: true, 8: true, 16: true });
  const [autoBlock, setAutoBlock] = useState(0);
  const [busy, setBusy] = useState<{ p: number; text: string } | null>(null);
  const [result, setResult] = useState<OptimizeResult | null>(null);

  const run = async (refine: boolean) => {
    const collimators = ([4, 8, 16] as Collimator[]).filter((c) => cols[c]);
    if (!collimators.length) { st.set({ message: 'Alegeți cel puțin un colimator.' }); return; }
    const req = buildOptimizeRequest({ weights: w, maxShots, collimators, refine, autoBlock, sweeps: 6 });
    if (typeof req === 'string') { st.set({ message: req }); return; }
    if (st.shots.length && !st.snapshots.some((s) => s.name.startsWith('Înainte de optimizare'))) saveSnapshot(`Înainte de optimizare (${st.shots.length} shot-uri)`);
    setBusy({ p: 0, text: 'Pornesc…' });
    const t0 = performance.now();
    const res = await runOptimizer(req, (p, text) => setBusy({ p, text }));
    setBusy(null);
    setResult(res);
    setShots(res.shots, res.shots[0]?.id ?? null);
    useApp.getState().set({ message: `Optimizare încheiată în ${((performance.now() - t0) / 1000).toFixed(1)} s: ${res.shots.length} shot-uri. Verificați planul în „Evaluare”.` });
  };
  const slider = (key: keyof typeof w, label: React.ReactNode) => (
    <label>{label}: {w[key].toFixed(1)}
      <input type="range" min="0" max="2" step="0.1" value={w[key]} onChange={(e) => setW({ ...w, [key]: Number(e.target.value) })} />
    </label>
  );
  const fmt = (m: OptimizeResult['after']) => (
    <>
      <td>{(m.coverage * 100).toFixed(1)}%</td><td>{(m.selectivity * 100).toFixed(1)}%</td><td>{m.paddick.toFixed(2)}</td><td>{m.gradient.toFixed(2)}</td>
    </>
  );

  return (
    <div className="panel">
      <h3>Planificare inversă (optimizare)</h3>
      <div className="hint">
        Algoritmul propune poziția, numărul, colimatoarele și ponderile shot-urilor: mai întâi umple ținta cu „sfere” de doză (colimatorul cel mai mare care încape),
        apoi rafinează prin căutare locală. Ponderile de mai jos stabilesc compromisul dintre obiective.
      </div>
      <fieldset>
        <legend>Ponderile obiectivelor</legend>
        {slider('coverage', <Term k="acoperire">Acoperire</Term>)}
        {slider('selectivity', <Term k="selectivitate">Selectivitate</Term>)}
        {slider('gradient', <Term k="gradient">Gradient</Term>)}
        {slider('time', 'Timp de iradiere')}
        {slider('oar', <Term k="oar">Constrângeri pentru organele la risc</Term>)}
      </fieldset>
      <fieldset>
        <legend>Opțiuni</legend>
        <div className="row">
          <label>Număr maxim de shot-uri<input type="number" min="1" max="30" value={maxShots} onChange={(e) => setMaxShots(Math.max(1, Math.min(30, Number(e.target.value))))} /></label>
          {[4, 8, 16].map((c) => <label key={c} className="check"><input type="checkbox" checked={cols[c]} onChange={(e) => setCols({ ...cols, [c]: e.target.checked })} /> {c} mm</label>)}
        </div>
        <label><Term k="blocare">Blocare automată a sectoarelor</Term> lângă organele la risc
          <select value={autoBlock} onChange={(e) => setAutoBlock(Number(e.target.value))}>
            <option value={0}>dezactivată</option><option value={1}>1 sector / shot</option><option value={2}>2 sectoare / shot</option>
          </select>
        </label>
        <div className="hint">Organe la risc luate în calcul: {oarPointSets(50).map((o) => `${o.name} ≤ ${o.limitGy} Gy`).join('; ') || 'niciunul (conturați OAR-uri sau folosiți cohleea de referință)'}.</div>
      </fieldset>
      <div className="row">
        <button className="primary" disabled={!!busy} onClick={() => void run(false)}>Generează un plan nou</button>
        <button disabled={!!busy || !st.shots.length} onClick={() => void run(true)}>Rafinează planul curent</button>
      </div>
      {busy && (<><div className="bar"><i style={{ width: `${Math.round(busy.p * 100)}%` }} /></div><div className="hint">{busy.text}</div></>)}
      {result && (
        <fieldset>
          <legend>Rezultatul optimizării (pe grila de evaluare)</legend>
          <table className="grid-table">
            <thead><tr><th></th><th>Acoperire</th><th>Selectivitate</th><th>Paddick</th><th>Gradient</th></tr></thead>
            <tbody>
              {result.before && <tr><td>Înainte</td>{fmt(result.before)}</tr>}
              <tr className="sel"><td>După</td>{fmt(result.after)}</tr>
            </tbody>
          </table>
          {result.after.oar.map((o) => (
            <div key={o.name} className="kv"><span>{o.name}</span><b className={o.valueGy <= o.limitGy ? 'ok' : 'bad'}>{o.valueGy.toFixed(2)} Gy (limită {o.limitGy} Gy)</b></div>
          ))}
          <ul className="plain hint">{result.log.map((l, n) => <li key={n}>{l}</li>)}</ul>
          <div className="hint">Planul dinaintea optimizării a fost salvat automat ca versiune; comparați-le în panoul „Evaluare”.</div>
        </fieldset>
      )}
    </div>
  );
}
