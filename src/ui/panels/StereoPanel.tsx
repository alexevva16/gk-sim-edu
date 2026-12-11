/**
 * Definirea stereotactică: cu cadru (fiduciale), fără cadru (mască), conturul craniului și
 * verificările geometrice.
 */
import { useState } from 'react';
import { depthToSurface, type HeadModel } from '../../core/dose';
import { headMaskFromVolume } from '../../core/head';
import { TREATMENT_RANGE_MM } from '../../core/physics';
import { frameMarks, solveFrame } from '../../core/stereo';
import type { Vec3 } from '../../core/volume';
import { scheduleDose, setHead, volumeExtent } from '../../state/engine';
import { primarySeries, toStereo, useApp } from '../../state/store';
import { Term } from '../Term';

/** Generator pseudo-aleator determinist (pentru o eroare de poziționare reproductibilă). */
function rnd(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296 - 0.5; };
}

export function collisionReport(): { rows: { n: number; q: Vec3; inRange: boolean; inside: boolean; maxDepth: number }[]; ok: boolean } {
  const st = useApp.getState();
  const rows = st.shots.map((s, n) => {
    const q = toStereo(s.pos, st.stereo);
    const inRange = q.every((v, a) => Math.abs(v - 100) <= TREATMENT_RANGE_MM[a] / 2);
    let maxDepth = 0;
    for (let a = 0; a < 16; a++) {
      const ang = (a * Math.PI) / 8;
      maxDepth = Math.max(maxDepth, depthToSurface(st.head, s.pos, [Math.cos(ang), Math.sin(ang), 0]));
    }
    const inside = st.head.kind === 'none' || depthToSurface(st.head, s.pos, [0, 0, 1]) > 0 || maxDepth > 0;
    return { n: n + 1, q, inRange, inside, maxDepth };
  });
  return { rows, ok: rows.every((r) => r.inRange && r.inside) };
}

export function StereoPanel() {
  const st = useApp();
  const prim = primarySeries(st);
  const [thr, setThr] = useState(0.5);
  const [manual, setManual] = useState({ lat: 150, ap: 185, si: 170 });
  if (!prim) return <div className="panel"><h3>Stereotaxie</h3><div className="hint">Încărcați mai întâi imagini.</div></div>;
  const vol = prim.volume;
  const setStereo = (p: Partial<typeof st.stereo>) => st.set({ stereo: { ...st.stereo, ...p } });
  const sliceZ = Math.round(st.cursor[2] / vol.spacing[2]) * vol.spacing[2];

  const define = (pts: Vec3[]) => {
    const r = solveFrame(pts);
    if (!r) { st.set({ message: 'Sunt necesare exact 6 fiduciale marcate pe aceeași secțiune axială.' }); return; }
    setStereo({ center: r.center, defined: true, fitErrorMm: r.errorMm });
    st.set({ message: `Sistem stereotactic definit. Eroare medie de potrivire: ${r.errorMm.toFixed(2)} mm.`, tool: 'cursor' });
  };
  const autoDetect = () => {
    const m = st.stereo.trueCenter && frameMarks(st.stereo.trueCenter, sliceZ);
    if (!m) { st.set({ message: 'Secțiunea curentă este în afara cutiei de fiduciale; alegeți o secțiune axială mai centrală.' }); return; }
    st.set({ fiducials: m });
    define(m);
  };
  const newSetup = () => {
    const r = rnd(Date.now() % 100000);
    setStereo({
      maskShift: { t: [+(r() * 5).toFixed(1), +(r() * 5).toFixed(1), +(r() * 5).toFixed(1)], r: [+(r() * 3).toFixed(1), +(r() * 3).toFixed(1), +(r() * 3).toFixed(1)] },
      maskCorrected: false,
    });
    scheduleDose();
  };
  const useManualSkull = () => {
    const ext = volumeExtent(vol);
    const head: HeadModel = { kind: 'ellipsoid', center: [ext[0] / 2, ext[1] / 2, ext[2] / 2], semiAxes: [manual.lat / 2, manual.ap / 2, manual.si / 2] };
    setHead(head, `elipsoid din măsurători manuale (${manual.lat} × ${manual.ap} × ${manual.si} mm)`);
  };
  const col = collisionReport();
  const shiftNorm = st.stereo.maskShift ? Math.hypot(...st.stereo.maskShift.t) : 0;

  return (
    <div className="panel">
      <h3><Term k="stereotaxie">Definirea stereotactică</Term></h3>
      <div className="row">
        <button className={st.stereo.mode === 'cadru' ? 'active' : ''} onClick={() => { setStereo({ mode: 'cadru' }); scheduleDose(); }}>Cu cadru stereotactic</button>
        <button className={st.stereo.mode === 'masca' ? 'active' : ''} onClick={() => { setStereo({ mode: 'masca' }); scheduleDose(); }}>Fără cadru (mască termoplastică)</button>
      </div>

      {st.stereo.mode === 'cadru' && (
        <fieldset>
          <legend>Cutia de fiduciale (simulată)</legend>
          <div className="hint">
            Imaginile publice nu conțin un cadru, așa că simulatorul suprapune o cutie de fiduciale virtuală: pe fiecare secțiune axială apar 6 puncte albe
            (două plăci laterale × două tije verticale și una diagonală). Poziția urmei diagonalei între cele două verticale codifică înălțimea Z a secțiunii.
          </div>
          <label className="check"><input type="checkbox" checked={!!st.stereo.showFrame} onChange={(e) => setStereo({ showFrame: e.target.checked })} /> arată fiducialele pe vederea axială</label>
          <div className="row">
            <button className={st.tool === 'fiducial' ? 'active' : ''} onClick={() => { setStereo({ showFrame: true }); st.set({ tool: 'fiducial', fiducials: [], zoom: 1, recenter: st.recenter + 1 }); }}>Marchează manual cele 6 fiduciale</button>
            <button onClick={() => define(st.fiducials)} disabled={st.fiducials.length !== 6}>Definește din marcaje ({st.fiducials.length}/6)</button>
          </div>
          <div className="row">
            <button onClick={() => { setStereo({ showFrame: true }); autoDetect(); }}>Detectare automată</button>
            <button onClick={() => st.set({ fiducials: [] })}>Șterge marcajele</button>
          </div>
          <div className="kv">
            <span>Stare</span><b>{st.stereo.defined ? <span className="ok">definit</span> : <span className="bad">nedefinit (se folosește centrul imaginii)</span>}</b>
            {st.stereo.fitErrorMm !== undefined && (<><span>Eroare medie de potrivire</span><b className={st.stereo.fitErrorMm < 0.5 ? 'ok' : 'bad'}>{st.stereo.fitErrorMm.toFixed(2)} mm {st.stereo.fitErrorMm < 0.5 ? '' : '(refaceți marcajele)'}</b></>)}
            <span>Reticul (X, Y, Z)</span><b>{toStereo(st.cursor, st.stereo).map((v) => v.toFixed(1)).join(' · ')}</b>
          </div>
        </fieldset>
      )}

      {st.stereo.mode === 'masca' && (
        <fieldset>
          <legend>Poziționare fără cadru (simulare)</legend>
          <div className="hint">
            Cu mască, sistemul de coordonate este definit de o imagine de referință (CBCT) achiziționată pe masa de tratament și înregistrată pe imaginile de planificare.
            Înaintea fiecărei fracțiuni se face un nou CBCT, iar diferența de poziție se corectează prin deplasarea mesei. În timpul iradierii, o cameră în infraroșu
            urmărește un marker de pe nas și oprește fasciculul dacă mișcarea depășește pragul (în practică se folosește frecvent 1,5 mm).
          </div>
          <div className="row">
            <button onClick={newSetup}>Simulează un CBCT de poziționare</button>
            <button disabled={!st.stereo.maskShift || st.stereo.maskCorrected} className="primary" onClick={() => { setStereo({ maskCorrected: true }); scheduleDose(); }}>Aplică corecția de poziție</button>
          </div>
          {st.stereo.maskShift && (
            <div className="kv">
              <span>Deplasare detectată (D–S, P–A, I–S)</span><b>{st.stereo.maskShift.t.map((v) => v.toFixed(1)).join(' / ')} mm (|Δ| = {shiftNorm.toFixed(1)} mm)</b>
              <span>Rotații detectate</span><b>{st.stereo.maskShift.r.map((v) => v.toFixed(1)).join(' / ')}°</b>
              <span>Stare</span><b>{st.stereo.maskCorrected ? <span className="ok">corectat – eroare reziduală 0 mm (simulare ideală)</span> : <span className="bad">necorectat</span>}</b>
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={!!st.stereo.showErrorEffect} onChange={(e) => { setStereo({ showErrorEffect: e.target.checked }); scheduleDose(); }} />
            arată efectul asupra dozei dacă tratamentul s-ar face fără corecție (doar translațiile)
          </label>
          <div className="hint">Urmăriți în panoul „Evaluare” cum scade acoperirea țintei când eroarea nu este corectată.</div>
        </fieldset>
      )}

      <fieldset>
        <legend>Conturul craniului</legend>
        <div className="hint">Conturul capului determină adâncimea fiecărui fascicul până la focar și, implicit, atenuarea și timpii de iradiere.</div>
        <div className="row">
          <label style={{ flex: 1 }}>Prag (fracțiune din pragul automat Otsu): {thr.toFixed(2)}
            <input type="range" min="0.2" max="1.2" step="0.05" value={thr} onChange={(e) => setThr(Number(e.target.value))} />
          </label>
          <button onClick={() => { const r = headMaskFromVolume(vol, 2, thr); setHead(r.head, r.info); }}>Din imagine</button>
        </div>
        <div className="row">
          <label>Lățime D–S (mm)<input type="number" value={manual.lat} onChange={(e) => setManual({ ...manual, lat: Number(e.target.value) })} /></label>
          <label>Lungime A–P (mm)<input type="number" value={manual.ap} onChange={(e) => setManual({ ...manual, ap: Number(e.target.value) })} /></label>
          <label>Înălțime (mm)<input type="number" value={manual.si} onChange={(e) => setManual({ ...manual, si: Number(e.target.value) })} /></label>
          <button onClick={useManualSkull}>Din măsurători manuale</button>
        </div>
        <div className="kv"><span>Model curent</span><b>{st.headInfo}</b></div>
        {st.head.kind === 'mask' && <div className="hint">Atenție: dacă imaginea nu acoperă tot capul (ca în cazul demonstrativ, care nu include vertexul), adâncimile fasciculelor care ies prin marginea imaginii sunt subestimate.</div>}
      </fieldset>

      <fieldset>
        <legend>Verificări geometrice</legend>
        <table className="grid-table">
          <thead><tr><th>Shot</th><th>X · Y · Z</th><th>În cursa mecanică</th><th>În interiorul capului</th><th>Adâncime max. laterală</th></tr></thead>
          <tbody>
            {col.rows.map((r) => (
              <tr key={r.n}>
                <td>{r.n}</td><td>{r.q.map((v) => v.toFixed(0)).join(' · ')}</td>
                <td className={r.inRange ? 'ok' : 'bad'}>{r.inRange ? 'da' : 'NU'}</td>
                <td className={r.inside ? 'ok' : 'bad'}>{r.inside ? 'da' : 'NU'}</td>
                <td>{r.maxDepth.toFixed(0)} mm</td>
              </tr>
            ))}
            {!col.rows.length && <tr><td colSpan={5} className="hint">Niciun shot de verificat.</td></tr>}
          </tbody>
        </table>
        <div className="hint">
          Cursa mecanică publicată a mesei este {TREATMENT_RANGE_MM.join(' / ')} mm pe X / Y / Z; simulatorul o presupune centrată pe (100, 100, 100).
          Un sistem clinic verifică în plus distanța dintre cap/cadru și capacul colimatorului, pe baza unei geometrii care nu este publică – această verificare
          NU este reprodusă aici (aproximare educațională).
        </div>
      </fieldset>
    </div>
  );
}
