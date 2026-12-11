/**
 * Evaluarea planului: izodoze, indici de calitate, DVH, constrângeri, doză în punct, profil de doză
 * și comparația a două versiuni de plan.
 */
import { useState } from 'react';
import type { Constraint } from '../../core/physics';
import type { Vec3 } from '../../core/volume';
import { doseGyAt, setShots } from '../../state/engine';
import { evaluatePlan, type PlanEval } from '../../state/metrics';
import { saveSnapshot } from '../../state/snapshots';
import { toStereo, useApp } from '../../state/store';
import { Term } from '../Term';

export function DvhChart({ ev, width = 400, height = 230 }: { ev: PlanEval; width?: number; height?: number }) {
  const m = { l: 38, r: 8, t: 8, b: 30 };
  const W = width - m.l - m.r, H = height - m.t - m.b;
  const xmax = ev.dmaxGy * 1.02;
  const X = (d: number) => m.l + (d / xmax) * W, Y = (f: number) => m.t + (1 - f) * H;
  const ticks = niceTicks(xmax);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img" aria-label="Histogramă doză-volum">
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}><line x1={m.l} x2={m.l + W} y1={Y(f)} y2={Y(f)} stroke="#1d2a36" /><text x={m.l - 5} y={Y(f) + 4} fontSize="10" fill="#8aa0b0" textAnchor="end">{f * 100}</text></g>
      ))}
      {ticks.map((t) => (
        <g key={t}><line x1={X(t)} x2={X(t)} y1={m.t} y2={m.t + H} stroke="#1d2a36" /><text x={X(t)} y={m.t + H + 13} fontSize="10" fill="#8aa0b0" textAnchor="middle">{t}</text></g>
      ))}
      <line x1={X(ev.rxGy)} x2={X(ev.rxGy)} y1={m.t} y2={m.t + H} stroke="#ffe14d" strokeDasharray="4 3" />
      <text x={X(ev.rxGy) + 3} y={m.t + 10} fontSize="9.5" fill="#ffe14d">prescripție</text>
      {ev.structs.filter((s) => s.dvh && s.volumeCc > 0).map((s) => {
        const d = s.dvh!;
        let path = '';
        for (let q = 0; q < d.doseGy.length; q++) path += `${q ? 'L' : 'M'}${X(d.doseGy[q]).toFixed(1)},${Y(d.volumeFrac[q]).toFixed(1)}`;
        return <path key={s.id} d={path} fill="none" stroke={s.color} strokeWidth="1.8" strokeDasharray={s.kind === 'referinta' ? '5 3' : undefined} />;
      })}
      <text x={m.l + W / 2} y={height - 3} fontSize="10.5" fill="#8aa0b0" textAnchor="middle">Doză (Gy)</text>
      <text x={11} y={m.t + H / 2} fontSize="10.5" fill="#8aa0b0" textAnchor="middle" transform={`rotate(-90 11 ${m.t + H / 2})`}>Volum (%)</text>
    </svg>
  );
}

function niceTicks(max: number): number[] {
  const step = [0.5, 1, 2, 5, 10, 20, 50].find((s) => max / s <= 8) ?? 100;
  const out: number[] = [];
  for (let t = 0; t <= max; t += step) out.push(+t.toFixed(2));
  return out;
}

export function ProfileChart({ a, b }: { a: Vec3; b: Vec3 }) {
  const n = 120, len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const vals = Array.from({ length: n + 1 }, (_, q) => doseGyAt([a[0] + ((b[0] - a[0]) * q) / n, a[1] + ((b[1] - a[1]) * q) / n, a[2] + ((b[2] - a[2]) * q) / n]));
  const vmax = Math.max(1e-6, ...vals);
  const W = 400, H = 150, m = { l: 34, r: 8, t: 8, b: 26 };
  const X = (q: number) => m.l + (q / n) * (W - m.l - m.r), Y = (v: number) => m.t + (1 - v / vmax) * (H - m.t - m.b);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Profil de doză">
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={m.l} x2={W - m.r} y1={Y(vmax * f)} y2={Y(vmax * f)} stroke="#1d2a36" /><text x={m.l - 4} y={Y(vmax * f) + 4} fontSize="10" fill="#8aa0b0" textAnchor="end">{(vmax * f).toFixed(1)}</text></g>)}
      <path d={vals.map((v, q) => `${q ? 'L' : 'M'}${X(q).toFixed(1)},${Y(v).toFixed(1)}`).join('')} fill="none" stroke="#2ec4b6" strokeWidth="2" />
      <text x={m.l} y={H - 5} fontSize="10" fill="#8aa0b0">0 mm</text>
      <text x={W - m.r} y={H - 5} fontSize="10" fill="#8aa0b0" textAnchor="end">{len.toFixed(1)} mm</text>
      <text x={(W + m.l) / 2} y={H - 5} fontSize="10" fill="#8aa0b0" textAnchor="middle">Doză (Gy) de-a lungul liniei</text>
    </svg>
  );
}

const good = (ok: boolean) => (ok ? 'ok' : 'bad');

export function EvalPanel() {
  const st = useApp();
  const ev = evaluatePlan(st);
  const [snapName, setSnapName] = useState('');
  const [cmp, setCmp] = useState<[number, number]>([0, 1]);
  const [newC, setNewC] = useState({ structura: '', tip: 'max' as 'max' | 'mean', limita: 10 });
  const profile = st.measurements.find((m) => m.kind === 'profil');
  const ix = ev?.indices;
  const setLevels = (levels: typeof st.isoLevels) => st.set({ isoLevels: levels });
  const setConstraint = (n: number, c: Constraint) => st.set({ constraints: st.constraints.map((x, q) => (q === n ? c : x)) });
  const A = st.snapshots[cmp[0]], B = st.snapshots[cmp[1]];

  return (
    <div className="panel">
      <h3>Evaluarea planului</h3>
      {!st.dose && <div className="hint">Nu există încă o doză calculată: plasați cel puțin un shot (panoul „Shot-uri”) sau rulați optimizarea.</div>}

      <fieldset>
        <legend><Term k="izodoza">Izodoze</Term> afișate (% din doza maximă)</legend>
        <div className="row">
          {st.isoLevels.map((l, n) => (
            <span key={n} className="pill">
              <input type="checkbox" checked={l.visible} onChange={(e) => setLevels(st.isoLevels.map((x, q) => (q === n ? { ...x, visible: e.target.checked } : x)))} />
              <input type="number" min="1" max="100" value={l.pct} style={{ width: 48 }} onChange={(e) => setLevels(st.isoLevels.map((x, q) => (q === n ? { ...x, pct: Number(e.target.value) } : x)))} />%
              <input type="color" value={l.color} style={{ width: 22, padding: 0, border: 0 }} onChange={(e) => setLevels(st.isoLevels.map((x, q) => (q === n ? { ...x, color: e.target.value } : x)))} />
              <button onClick={() => setLevels(st.isoLevels.filter((_, q) => q !== n))} title="Elimină izodoza">✕</button>
            </span>
          ))}
          <button onClick={() => setLevels([...st.isoLevels, { pct: 30, color: '#c77dff', visible: true }])}>+ izodoză</button>
        </div>
        <div className="hint">Izodoza de prescripție ({st.rx.isodosePct}% = {st.rx.doseGy} Gy) este desenată îngroșat. În Gy: {st.isoLevels.filter((l) => l.visible).map((l) => `${l.pct}% = ${((l.pct / 100) * (ev?.dmaxGy ?? 0)).toFixed(1)}`).join(' · ')}.</div>
      </fieldset>

      {ix && ev && (
        <fieldset>
          <legend>Indici de calitate (ținta: {ev.targetVolumeCc.toFixed(2)} cm³)</legend>
          <table className="grid-table">
            <tbody>
              <tr><td><Term k="acoperire">Acoperire</Term></td><td className={good(ix.coverage >= 0.95)}>{(ix.coverage * 100).toFixed(1)}%</td><td className="hint">țintă ≥ 95%</td></tr>
              <tr><td><Term k="selectivitate">Selectivitate</Term></td><td className={good(ix.selectivity >= 0.7)}>{(ix.selectivity * 100).toFixed(1)}%</td><td className="hint">cât mai mare</td></tr>
              <tr><td><Term k="paddick">Indice de conformitate Paddick</Term></td><td className={good(ix.paddickCI >= 0.7)}>{ix.paddickCI.toFixed(3)}</td><td className="hint">ideal 1</td></tr>
              <tr><td><Term k="gradient">Indice de gradient</Term></td><td className={good(ix.gradientIndex <= 3)}>{ix.gradientIndex.toFixed(2)}</td><td className="hint">de dorit ≤ 3</td></tr>
              <tr><td><Term k="rtog">Indice de conformitate RTOG</Term></td><td>{ix.rtogCI.toFixed(2)}</td><td className="hint">ideal 1 (1–2 acceptabil)</td></tr>
              <tr><td>Volumul izodozei de prescripție</td><td>{ix.pivCc.toFixed(2)} cm³</td><td className="hint">din care în țintă {ix.tvPivCc.toFixed(2)} cm³</td></tr>
              <tr><td><Term k="v12">V{ev.v12ThresholdGy} Gy</Term> (țesut, incl. ținta)</td><td>{ev.v12Cc.toFixed(2)} cm³</td><td className="hint">doză maximă {ev.dmaxGy.toFixed(1)} Gy</td></tr>
            </tbody>
          </table>
          <div className="hint">Indicii sunt calculați pe grila de doză ({st.doseRes} mm); pentru ținte mici folosiți 0,5 mm.</div>
        </fieldset>
      )}

      {ev && st.dose && (
        <fieldset>
          <legend><Term k="dvh">Histograme doză-volum (DVH)</Term></legend>
          <DvhChart ev={ev} />
          <table className="grid-table">
            <thead><tr><th>Structură</th><th>Volum (cm³)</th><th>Min</th><th>Medie</th><th>Max (Gy)</th></tr></thead>
            <tbody>
              {ev.structs.map((s) => (
                <tr key={s.id}><td><i className="swatch" style={{ background: s.color }} />{s.name}</td><td>{s.volumeCc.toFixed(3)}</td>
                  <td>{s.dvh?.minGy.toFixed(2)}</td><td>{s.dvh?.meanGy.toFixed(2)}</td><td>{s.dvh?.maxGy.toFixed(2)}</td></tr>
              ))}
            </tbody>
          </table>
        </fieldset>
      )}

      <fieldset>
        <legend>Constrângeri pentru <Term k="oar">organele la risc</Term> ({st.rx.fractions} {st.rx.fractions === 1 ? 'fracțiune' : 'fracțiuni'})</legend>
        <table className="grid-table">
          <thead><tr><th>Structură</th><th>Mărime</th><th>Valoare</th><th>Limită</th><th></th></tr></thead>
          <tbody>
            {(ev?.constraints ?? []).map((c, n) => (
              <tr key={n} title={`${c.c.sursa}${c.note ? ` — ${c.note}` : ''}`}>
                <td>{c.structName}</td><td>{c.label}</td>
                <td className={c.ok === null ? '' : good(c.ok)}>{st.dose ? `${c.value.toFixed(2)} ${c.unit}` : '—'}</td>
                <td>{c.limit != null ? `≤ ${c.limit} ${c.unit}` : 'n/a'}</td>
                <td className={c.ok === null ? 'hint' : good(c.ok)}>{c.ok === null ? '—' : c.ok ? '● respectată' : '● DEPĂȘITĂ'}</td>
              </tr>
            ))}
            {!(ev?.constraints.length) && <tr><td colSpan={5} className="hint">Nicio structură asociată unei constrângeri.</td></tr>}
          </tbody>
        </table>
        <details>
          <summary className="hint">Configurează tabelul de constrângeri (valori pentru 1 / 3 / 5 fracțiuni)</summary>
          <table className="grid-table">
            <thead><tr><th>Structură</th><th>Tip</th><th>1 fx</th><th>3 fx</th><th>5 fx</th><th></th></tr></thead>
            <tbody>
              {st.constraints.map((c, n) => (
                <tr key={n} title={c.sursa}>
                  <td>{c.structura}</td><td>{c.tip === 'max' ? 'max (Gy)' : c.tip === 'mean' ? 'medie (Gy)' : 'volum (cm³)'}</td>
                  {[0, 1, 2].map((q) => (
                    <td key={q}><input type="number" step="0.1" style={{ width: 58 }} value={c.limita[q] ?? ''} onChange={(e) => {
                      const limita = [...c.limita] as Constraint['limita'];
                      limita[q] = e.target.value === '' ? null : Number(e.target.value);
                      setConstraint(n, { ...c, limita, sursa: c.sursa.includes('modificat') ? c.sursa : `${c.sursa} (modificat de utilizator)` });
                    }} /></td>
                  ))}
                  <td><button onClick={() => st.set({ constraints: st.constraints.filter((_, q) => q !== n) })}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <input placeholder="Structură (ex. Hipofiză)" value={newC.structura} onChange={(e) => setNewC({ ...newC, structura: e.target.value })} />
            <select value={newC.tip} onChange={(e) => setNewC({ ...newC, tip: e.target.value as 'max' | 'mean' })}><option value="max">doză maximă</option><option value="mean">doză medie</option></select>
            <input type="number" step="0.5" value={newC.limita} onChange={(e) => setNewC({ ...newC, limita: Number(e.target.value) })} />
            <button disabled={!newC.structura.trim()} onClick={() => st.set({ constraints: [...st.constraints, { structura: newC.structura.trim(), tip: newC.tip, limita: [newC.limita, null, null], sursa: 'definită de utilizator' }] })}>Adaugă</button>
          </div>
          <div className="hint">Treceți cu mausul peste un rând pentru a vedea sursa bibliografică a limitei.</div>
        </details>
      </fieldset>

      <fieldset>
        <legend>Doză în punct și profil pe o linie</legend>
        {st.probe ? (
          <div className="kv">
            <span>Punct (X, Y, Z)</span><b>{toStereo(st.probe.p, st.stereo).map((v) => v.toFixed(1)).join(' · ')}</b>
            <span>Doză</span><b>{doseGyAt(st.probe.p).toFixed(2)} Gy ({ev && ev.dmaxGy ? ((doseGyAt(st.probe.p) / ev.dmaxGy) * 100).toFixed(0) : 0}% din maxim)</b>
          </div>
        ) : <div className="hint">Unealta „Doză în punct” din bara de sus: faceți clic pe imagine.</div>}
        {profile && st.dose ? <ProfileChart a={profile.pts[0]} b={profile.pts[1]} /> : <div className="hint">Unealta „Profil de doză”: trasați o linie pe orice vedere.</div>}
      </fieldset>

      <fieldset>
        <legend>Comparația a două versiuni de plan</legend>
        <div className="row">
          <input placeholder="Numele versiunii (ex. Plan manual)" value={snapName} onChange={(e) => setSnapName(e.target.value)} style={{ flex: 1 }} />
          <button disabled={!st.shots.length} onClick={() => { saveSnapshot(snapName.trim() || `Versiunea ${st.snapshots.length + 1}`); setSnapName(''); }}>Salvează versiunea curentă</button>
        </div>
        {st.snapshots.length >= 1 && (
          <div className="row">
            {[0, 1].map((side) => (
              <label key={side}>{side ? 'B' : 'A'}
                <select value={cmp[side]} onChange={(e) => { const c = [...cmp] as [number, number]; c[side] = Number(e.target.value); setCmp(c); }}>
                  {st.snapshots.map((s, n) => <option key={n} value={n}>{s.name} ({s.savedAt})</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
        {A && B && A.metrics && B.metrics && (
          <table className="grid-table">
            <thead><tr><th>Mărime</th><th>A</th><th>B</th><th>B − A</th></tr></thead>
            <tbody>
              {[...new Set([...Object.keys(A.metrics), ...Object.keys(B.metrics)])].map((k) => {
                const a = A.metrics![k], b = B.metrics![k];
                return <tr key={k}><td>{k}</td><td>{a?.toFixed(2) ?? '—'}</td><td>{b?.toFixed(2) ?? '—'}</td><td>{a !== undefined && b !== undefined ? (b - a >= 0 ? '+' : '') + (b - a).toFixed(2) : '—'}</td></tr>;
              })}
            </tbody>
          </table>
        )}
        {st.snapshots.length > 0 && (
          <div className="row">
            {st.snapshots.map((s, n) => (
              <button key={n} title="Readuce această versiune ca plan curent" onClick={() => { setShots(s.shots.map((x) => ({ ...x, pos: [...x.pos] as Vec3, sectors: x.sectors.slice() })), null); st.set({ rx: { ...s.rx } }); }}>Restaurează „{s.name.slice(0, 18)}”</button>
            ))}
          </div>
        )}
        {st.snapshots.length < 2 && <div className="hint">Salvați cel puțin două versiuni (de ex. planul manual și cel optimizat) pentru a le compara.</div>}
      </fieldset>
    </div>
  );
}
