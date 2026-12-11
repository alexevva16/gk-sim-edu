/**
 * Simularea tratamentului (animație) și aprobarea simulată a planului.
 */
import { useEffect, useRef, useState } from 'react';
import type { Vec3 } from '../../core/volume';
import { fmtMin, planTimes } from '../../state/engine';
import { evaluatePlan } from '../../state/metrics';
import { toStereo, useApp } from '../../state/store';
import { describeSectors } from './PlanPanel';
import { collisionReport } from './StereoPanel';

const SECTOR_COLORS: Record<number, string> = { 0: '#39424e', 4: '#59a8ff', 8: '#3ddc97', 16: '#ffb703' };
const MOVE_S = 6, SECTOR_S = 3; // durate nominale afișate pentru mișcarea mesei și a sectoarelor (valori ilustrative)

type Phase = 'oprit' | 'masa' | 'sectoare' | 'iradiere' | 'pauza' | 'gata';

export function SimPanel() {
  const st = useApp();
  const t = planTimes();
  const [speed, setSpeed] = useState(30);
  const [state, setState] = useState<{ phase: Phase; shot: number; inPhase: number; beamOn: number; elapsed: number; pauses: number }>({ phase: 'oprit', shot: 0, inPhase: 0, beamOn: 0, elapsed: 0, pauses: 0 });
  const ref = useRef(state);
  ref.current = state;
  const running = state.phase !== 'oprit' && state.phase !== 'gata';
  const ev = evaluatePlan(st);
  const col = collisionReport();

  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => {
      const s = { ...ref.current };
      const dt = 0.1 * speed; // secunde simulate pe pas
      const app = useApp.getState();
      const times = planTimes().perShot;
      s.elapsed += dt;
      s.inPhase += dt;
      if (s.phase === 'masa' && s.inPhase >= MOVE_S) { s.phase = 'sectoare'; s.inPhase = 0; }
      else if (s.phase === 'sectoare' && s.inPhase >= SECTOR_S) { s.phase = 'iradiere'; s.inPhase = 0; }
      else if (s.phase === 'pauza' && s.inPhase >= 8) { s.phase = 'iradiere'; s.inPhase = s.beamOn; }
      else if (s.phase === 'iradiere') {
        s.beamOn = s.inPhase;
        // mod cu mască: mișcare simulată a pacientului peste prag → pauză
        if (app.stereo.mode === 'masca' && Math.random() < 0.0015 * speed * 0.1) { s.phase = 'pauza'; s.inPhase = 0; s.pauses++; }
        else if (s.inPhase >= times[s.shot] * 60) {
          if (s.shot + 1 >= app.shots.length) s.phase = 'gata';
          else {
            s.shot++; s.phase = 'masa'; s.inPhase = 0; s.beamOn = 0;
            const sh = app.shots[s.shot];
            app.set({ selectedShotId: sh.id, cursor: [...sh.pos] as Vec3 });
          }
        }
      }
      setState(s);
    }, 100);
    return () => clearInterval(iv);
  }, [running, speed]);

  const start = () => {
    if (!st.shots.length || !t.valid) { st.set({ message: 'Simularea are nevoie de un plan cu doza calculată.' }); return; }
    const sh = st.shots[0];
    st.set({ selectedShotId: sh.id, cursor: [...sh.pos] as Vec3, recenter: st.recenter + 1 });
    setState({ phase: 'masa', shot: 0, inPhase: 0, beamOn: 0, elapsed: 0, pauses: 0 });
  };
  const cur = st.shots[state.shot];
  const beamTotal = t.perShot.reduce((a, b) => a + b, 0) * 60;
  const beamDone = t.perShot.slice(0, state.shot).reduce((a, b) => a + b, 0) * 60 + (state.phase === 'gata' ? (t.perShot[state.shot] ?? 0) * 60 : state.beamOn);
  const move = (n: number, dir: -1 | 1) => {
    const a = [...st.shots];
    const m = n + dir;
    if (m < 0 || m >= a.length) return;
    [a[n], a[m]] = [a[m], a[n]];
    st.set({ shots: a });
  };

  const checks = [
    { label: 'Doza este calculată pentru planul curent', ok: t.valid },
    { label: 'Acoperirea țintei ≥ 95%', ok: !!ev?.indices && ev.indices.coverage >= 0.95 },
    { label: 'Toate constrângerile organelor la risc sunt respectate', ok: !!ev && ev.constraints.every((c) => c.ok !== false) },
    { label: 'Toate shot-urile sunt în cursa mecanică și în interiorul capului', ok: st.shots.length > 0 && col.ok },
    { label: st.stereo.mode === 'cadru' ? 'Sistemul stereotactic este definit (fiduciale)' : 'Corecția de poziție (CBCT) a fost aplicată', ok: st.stereo.mode === 'cadru' ? st.stereo.defined : !!st.stereo.maskCorrected },
  ];
  const allOk = checks.every((c) => c.ok);
  const phaseText: Record<Phase, string> = {
    oprit: 'Oprit', masa: 'Masa se deplasează la coordonatele shot-ului', sectoare: 'Sectoarele se poziționează pe colimatoare',
    iradiere: 'IRADIERE', pauza: 'PAUZĂ – mișcarea pacientului a depășit pragul de 1,5 mm; sectoarele sunt blocate', gata: 'Tratament încheiat',
  };

  return (
    <div className="panel">
      <h3>Simularea tratamentului</h3>
      <table className="grid-table">
        <thead><tr><th>Ordine</th><th>X · Y · Z</th><th>Colimator</th><th>γ</th><th>Timp</th><th></th></tr></thead>
        <tbody>
          {st.shots.map((s, n) => (
            <tr key={s.id} className={running && n === state.shot ? 'sel' : ''}>
              <td>{n + 1}</td><td>{toStereo(s.pos, st.stereo).map((v) => v.toFixed(1)).join(' · ')}</td><td>{describeSectors(s.sectors)}</td><td>{s.gammaDeg}°</td>
              <td>{t.valid ? fmtMin(t.perShot[n]) : '…'}</td>
              <td><button disabled={running} onClick={() => move(n, -1)} title="Mută mai sus">↑</button><button disabled={running} onClick={() => move(n, 1)} title="Mută mai jos">↓</button></td>
            </tr>
          ))}
          {!st.shots.length && <tr><td colSpan={6} className="hint">Niciun shot.</td></tr>}
        </tbody>
      </table>
      <div className="row">
        <button className="primary" disabled={running} onClick={start}>▶ Pornește simularea</button>
        <button disabled={!running} onClick={() => setState({ ...state, phase: 'oprit' })}>■ Oprește</button>
        <label>Viteză
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            <option value={1}>timp real</option><option value={10}>×10</option><option value={30}>×30</option><option value={120}>×120</option>
          </select>
        </label>
      </div>

      <fieldset>
        <legend>Starea unității (schemă)</legend>
        <div className="row" style={{ alignItems: 'center' }}>
          <svg viewBox="-80 -80 160 160" width="160" height="160">
            {(cur?.sectors ?? Array(8).fill(0)).map((c: number, s: number) => {
              const a0 = (s * 45 * Math.PI) / 180, a1 = ((s + 1) * 45 * Math.PI) / 180;
              const on = state.phase === 'iradiere' && c;
              const pt = (r: number, a: number) => `${(-r * Math.cos(a)).toFixed(1)},${(-r * Math.sin(a)).toFixed(1)}`;
              return (
                <g key={s}>
                  <path d={`M${pt(44, a0)} L${pt(70, a0)} A70,70 0 0 0 ${pt(70, a1)} L${pt(44, a1)} A44,44 0 0 1 ${pt(44, a0)} Z`} fill={running ? SECTOR_COLORS[state.phase === 'masa' ? 0 : c] : '#222c37'} stroke="#0b1016" strokeWidth="2" />
                  {on ? <line x1={-44 * Math.cos((a0 + a1) / 2)} y1={-44 * Math.sin((a0 + a1) / 2)} x2="0" y2="0" stroke="#ffe14d" strokeWidth="1.5" opacity="0.8" /> : null}
                </g>
              );
            })}
            <ellipse rx="26" ry="32" fill="#1a2531" stroke="#3a4a5a" />
            <circle r="4" fill={state.phase === 'iradiere' ? '#ff5d5d' : '#8aa0b0'} />
          </svg>
          <div className="col">
            <div className="kv">
              <span>Fază</span><b className={state.phase === 'iradiere' ? 'bad' : state.phase === 'pauza' ? 'bad' : ''}>{phaseText[state.phase]}</b>
              <span>Shot curent</span><b>{running || state.phase === 'gata' ? `${state.shot + 1} / ${st.shots.length}` : '—'}</b>
              <span>Poziția mesei (X · Y · Z)</span><b>{cur ? toStereo(cur.pos, st.stereo).map((v) => v.toFixed(1)).join(' · ') : '—'}</b>
              <span>Sectoare</span><b>{cur ? describeSectors(cur.sectors) : '—'}</b>
              <span>Cronometru iradiere</span><b>{fmtMin(beamDone / 60)} / {fmtMin(beamTotal / 60)} min</b>
              <span>Timp total scurs</span><b>{fmtMin(state.elapsed / 60)} min</b>
              {st.stereo.mode === 'masca' && (<><span>Întreruperi (mișcare)</span><b>{state.pauses}</b></>)}
            </div>
            <div className="bar"><i style={{ width: `${beamTotal ? Math.min(100, (beamDone / beamTotal) * 100) : 0}%` }} /></div>
          </div>
        </div>
        <div className="hint">Duratele pentru mișcarea mesei ({MOVE_S} s) și a sectoarelor ({SECTOR_S} s) sunt ilustrative, nu date de producător. Vederile urmăresc shot-ul curent.</div>
      </fieldset>

      <fieldset>
        <legend>Aprobarea planului (simulată)</legend>
        <table className="grid-table"><tbody>
          {checks.map((c) => <tr key={c.label}><td className={c.ok ? 'ok' : 'bad'}>{c.ok ? '✔' : '✘'}</td><td>{c.label}</td></tr>)}
        </tbody></table>
        <div className="row">
          <button disabled={st.approval !== 'schita'} onClick={() => st.set({ approval: 'verificat', message: allOk ? 'Plan verificat.' : 'Plan marcat ca verificat, deși unele verificări nu sunt îndeplinite – discutați cu îndrumătorul.' })}>1. Verificare</button>
          <button disabled={st.approval !== 'verificat'} onClick={() => st.set({ approval: 'aprobat', message: 'Plan aprobat (simulare).' })}>2. Aprobare</button>
          <button disabled={st.approval !== 'aprobat'} onClick={() => st.set({ approval: 'trimis', message: 'Planul a fost „trimis la tratament” – acțiune fictivă, fără niciun efect real.' })}>3. Trimite la tratament (fictiv)</button>
        </div>
        <div className="kv"><span>Stare</span><b>{{ schita: 'schiță (neverificat)', verificat: 'verificat', aprobat: 'aprobat', trimis: 'trimis la tratament (fictiv)' }[st.approval]}</b></div>
        <div className="hint">Orice modificare a shot-urilor sau a prescripției readuce planul în starea „schiță”, ca într-un flux clinic real.</div>
      </fieldset>
    </div>
  );
}
