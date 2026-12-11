/**
 * Planificare directă: shot-uri, sectoare, ponderi, unghi gamma, prescripție, calibrare și timpi.
 */
import { maxDoseGy, type SectorSetting, type Shot } from '../../core/dose';
import { autoBlockSectors } from '../../core/optimize';
import { type Collimator, GAMMA_ANGLES, N_SECTORS } from '../../core/physics';
import type { Vec3 } from '../../core/volume';
import { computeDoseNow, currentDoseRate, fmtMin, planTimes, scheduleDose, setShots } from '../../state/engine';
import { fromStereo, toStereo, uid, useApp } from '../../state/store';
import { Term } from '../Term';
import { oarPointSets } from '../../state/metrics';
import { buildKernels, type KernelSet } from '../../core/dose';

let kernelsMain: KernelSet | null = null;
/** Nucleele pe firul principal – folosite doar pentru operații punctuale (blocare automată). */
export function mainKernels(): KernelSet {
  if (!kernelsMain) kernelsMain = buildKernels();
  return kernelsMain;
}

const SECTOR_COLORS: Record<number, string> = { 0: '#39424e', 4: '#59a8ff', 8: '#3ddc97', 16: '#ffb703' };

function SectorWheel({ shot, onChange }: { shot: Shot; onChange: (s: SectorSetting[]) => void }) {
  const cycle = (c: SectorSetting): SectorSetting => (c === 4 ? 8 : c === 8 ? 16 : c === 16 ? 0 : 4);
  const R = 62, r = 30;
  return (
    <svg viewBox="-80 -80 160 160" width="170" height="170" className="sector-wheel" role="group" aria-label="Sectoare">
      {shot.sectors.map((c, s) => {
        // sectorul 0 începe la azimut 0° (spre dreapta pacientului) și crește spre anterior; pe ecran dreapta pacientului e în stânga
        const a0 = (s * 45 * Math.PI) / 180, a1 = ((s + 1) * 45 * Math.PI) / 180;
        const pt = (rad: number, a: number) => `${(-rad * Math.cos(a)).toFixed(2)},${(-rad * Math.sin(a)).toFixed(2)}`;
        const d = `M${pt(r, a0)} L${pt(R, a0)} A${R},${R} 0 0 0 ${pt(R, a1)} L${pt(r, a1)} A${r},${r} 0 0 1 ${pt(r, a0)} Z`;
        const am = (a0 + a1) / 2;
        return (
          <g key={s} onClick={() => onChange(shot.sectors.map((x, q) => (q === s ? cycle(x) : x)))} style={{ cursor: 'pointer' }}>
            <path d={d} fill={SECTOR_COLORS[c]} stroke="#0b1016" strokeWidth="2"><title>{`Sectorul ${s + 1}: ${c ? `${c} mm` : 'blocat'} (clic pentru a schimba)`}</title></path>
            <text x={-46 * Math.cos(am)} y={-46 * Math.sin(am) + 4} textAnchor="middle" fontSize="11" fill={c ? '#06131c' : '#9fb3c1'} pointerEvents="none">{c || '✕'}</text>
            <text x={-72 * Math.cos(am)} y={-72 * Math.sin(am) + 3} textAnchor="middle" fontSize="8" fill="#7d93a3" pointerEvents="none">{s + 1}</text>
          </g>
        );
      })}
      <text x="0" y="-4" textAnchor="middle" fontSize="8" fill="#9fb3c1">A ↑</text>
      <text x="0" y="8" textAnchor="middle" fontSize="8" fill="#9fb3c1">D ← → S</text>
    </svg>
  );
}

export function describeSectors(sec: SectorSetting[]): string {
  const set = new Set(sec);
  if (set.size === 1) return sec[0] ? `${sec[0]} mm` : 'blocat';
  return `compozit (${sec.map((c) => c || '✕').join('·')})`;
}

export function PlanPanel() {
  const st = useApp();
  const times = planTimes();
  const sel = st.shots.find((s) => s.id === st.selectedShotId) ?? null;
  const update = (id: string, patch: Partial<Shot>) => setShots(st.shots.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const rate = currentDoseRate();
  const setRx = (patch: Partial<typeof st.rx>) => { st.set({ rx: { ...st.rx, ...patch }, approval: 'schita' }); };

  const applyAutoBlock = (n: number) => {
    const oars = oarPointSets();
    if (!oars.length) { st.set({ message: 'Blocarea automată are nevoie de cel puțin un organ la risc conturat (sau cohleea de referință).' }); return; }
    const blocked = autoBlockSectors(st.shots, oars, st.head, mainKernels(), n);
    setShots(blocked);
    st.set({ message: `Blocare automată aplicată: până la ${n} sectoare pe shot-urile aflate la mai puțin de 20 mm de un organ la risc.` });
  };

  return (
    <div className="panel">
      <h3>Shot-uri <span className="hint">(<Term k="shot">ce este un shot?</Term>)</span></h3>
      <div className="row">
        <label><Term k="colimator">Colimator</Term>
          <select value={st.newShot.collimator} onChange={(e) => st.set({ newShot: { ...st.newShot, collimator: Number(e.target.value) as Collimator } })}>
            <option value={4}>4 mm</option><option value={8}>8 mm</option><option value={16}>16 mm</option>
          </select>
        </label>
        <label><Term k="gamma">Unghi gamma</Term>
          <select value={st.newShot.gammaDeg} onChange={(e) => st.set({ newShot: { ...st.newShot, gammaDeg: Number(e.target.value) } })}>
            {GAMMA_ANGLES.map((g) => <option key={g} value={g}>{g}°</option>)}
          </select>
        </label>
      </div>
      <div className="row">
        <button className={st.tool === 'shot' ? 'active' : ''} onClick={() => st.set({ tool: 'shot' })}>+ Plasează shot (clic pe imagine)</button>
        <button onClick={() => {
          const id = uid('shot');
          setShots([...st.shots, { id, pos: [...st.cursor] as Vec3, sectors: Array(N_SECTORS).fill(st.newShot.collimator), weight: 1, gammaDeg: st.newShot.gammaDeg }], id);
        }}>La reticul</button>
      </div>

      <table className="grid-table">
        <thead><tr><th>#</th><th>X</th><th>Y</th><th>Z</th><th>Colimator</th><th><Term k="pondere">Pond.</Term></th><th>Timp</th><th></th></tr></thead>
        <tbody>
          {st.shots.map((s, n) => {
            const q = toStereo(s.pos, st.stereo);
            return (
              <tr key={s.id} className={s.id === st.selectedShotId ? 'sel' : ''} onClick={() => st.set({ selectedShotId: s.id, cursor: [...s.pos] as Vec3 })}>
                <td>{n + 1}</td><td>{q[0].toFixed(1)}</td><td>{q[1].toFixed(1)}</td><td>{q[2].toFixed(1)}</td>
                <td>{describeSectors(s.sectors)}</td><td>{s.weight.toFixed(2)}</td>
                <td>{times.valid ? fmtMin(times.perShot[n]) : '…'}</td>
                <td>
                  <button title="Copiază shot-ul" onClick={(e) => { e.stopPropagation(); const id = uid('shot'); setShots([...st.shots, { ...s, id, pos: [s.pos[0] + 2, s.pos[1], s.pos[2]], sectors: s.sectors.slice() }], id); }}>Copie</button>
                  <button title="Șterge shot-ul" onClick={(e) => { e.stopPropagation(); setShots(st.shots.filter((x) => x.id !== s.id), null); }}>✕</button>
                </td>
              </tr>
            );
          })}
          {!st.shots.length && <tr><td colSpan={8} className="hint">Niciun shot. Alegeți „Plasează shot” și faceți clic în tumoră.</td></tr>}
        </tbody>
      </table>

      {sel && (
        <fieldset>
          <legend>Shot-ul {st.shots.indexOf(sel) + 1}</legend>
          <div className="row">
            {(['X', 'Y', 'Z'] as const).map((ax, a) => (
              <label key={ax}>{ax}
                <input type="number" step="0.1" value={+toStereo(sel.pos, st.stereo)[a].toFixed(1)}
                  onChange={(e) => { const q = toStereo(sel.pos, st.stereo); q[a] = Number(e.target.value); update(sel.id, { pos: fromStereo(q, st.stereo) }); }} />
              </label>
            ))}
          </div>
          <div className="row">
            <label style={{ flex: 1 }}><Term k="pondere">Pondere</Term> {sel.weight.toFixed(2)}
              <input type="range" min="0.05" max="2" step="0.05" value={sel.weight} onChange={(e) => update(sel.id, { weight: Number(e.target.value) })} />
            </label>
            <label><Term k="gamma">Gamma</Term>
              <select value={sel.gammaDeg} onChange={(e) => update(sel.id, { gammaDeg: Number(e.target.value) })}>
                {GAMMA_ANGLES.map((g) => <option key={g} value={g}>{g}°</option>)}
              </select>
            </label>
          </div>
          <div className="row" style={{ alignItems: 'center' }}>
            <SectorWheel shot={sel} onChange={(sectors) => update(sel.id, { sectors })} />
            <div className="col">
              <span className="hint"><Term k="sector">Sectoare</Term>: clic pe un sector pentru 4 → 8 → 16 → <Term k="blocare">blocat</Term>.</span>
              <div className="row">
                {[4, 8, 16].map((c) => <button key={c} onClick={() => update(sel.id, { sectors: Array(N_SECTORS).fill(c) })}>Toate {c}</button>)}
              </div>
              <div className="legend">
                {[4, 8, 16, 0].map((c) => <span key={c}><i style={{ background: SECTOR_COLORS[c] }} />{c ? `${c} mm` : 'blocat'}</span>)}
              </div>
            </div>
          </div>
        </fieldset>
      )}

      <fieldset>
        <legend><Term k="blocare">Blocare automată a sectoarelor</Term></legend>
        <label className="check"><input type="checkbox" checked={st.autoBlock} onChange={(e) => st.set({ autoBlock: e.target.checked })} /> activă (protejează organele la risc)</label>
        {st.autoBlock && (
          <div className="row">
            <button onClick={() => applyAutoBlock(1)}>Blochează 1 sector</button>
            <button onClick={() => applyAutoBlock(2)}>2 sectoare</button>
            <button onClick={() => setShots(st.shots.map((s) => { const c = (Math.max(...s.sectors) || 8) as Collimator; return { ...s, sectors: s.sectors.map((x) => x || c) }; }))}>Deblochează tot</button>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend><Term k="prescriptie">Prescripție</Term></legend>
        <div className="row">
          <label>Doză (Gy)<input type="number" min="1" max="150" step="0.5" value={st.rx.doseGy} onChange={(e) => setRx({ doseGy: Number(e.target.value) || 1 })} /></label>
          <label>la <Term k="izodoza">izodoza</Term> (%)<input type="number" min="20" max="100" step="1" value={st.rx.isodosePct} onChange={(e) => setRx({ isodosePct: Math.min(100, Math.max(20, Number(e.target.value) || 50)) })} /></label>
          <label><Term k="fractionare">Fracțiuni</Term><input type="number" min="1" max="5" step="1" value={st.rx.fractions} onChange={(e) => setRx({ fractions: Math.min(5, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} /></label>
        </div>
        <div className="kv">
          <span>Doza maximă (100%)</span><b>{maxDoseGy(st.rx).toFixed(2)} Gy</b>
          <span>Doză pe fracțiune</span><b>{(st.rx.doseGy / st.rx.fractions).toFixed(2)} Gy × {st.rx.fractions}</b>
          <span>Normalizare</span><b>100% = punctul de doză maximă din grilă</b>
        </div>
      </fieldset>

      <fieldset>
        <legend><Term k="dezintegrare">Sursele de Co-60 și timpii</Term></legend>
        <div className="row">
          <label>Data calibrării<input type="date" value={st.calibration.date} onChange={(e) => st.set({ calibration: { ...st.calibration, date: e.target.value } })} /></label>
          <label>Rată la calibrare (Gy/min)<input type="number" step="0.001" min="0.1" value={st.calibration.doseRateGyMin} onChange={(e) => st.set({ calibration: { ...st.calibration, doseRateGyMin: Number(e.target.value) || 0.1 } })} /></label>
        </div>
        <div className="row">
          <label>Data tratamentului<input type="date" value={st.calibration.treatmentDate} onChange={(e) => st.set({ calibration: { ...st.calibration, treatmentDate: e.target.value } })} /></label>
        </div>
        <div className="kv">
          <span>Rata de doză la data tratamentului</span><b>{rate.toFixed(3)} Gy/min</b>
          <span>Timp total de iradiere / fracțiune</span><b>{times.valid ? `${fmtMin(times.total)} min` : '—'}</b>
          <span>Conturul capului</span><b>{st.headInfo}</b>
        </div>
      </fieldset>

      <fieldset>
        <legend>Calculul dozei (<Term k="tmr">model de tip TMR</Term>)</legend>
        <div className="row">
          <label>Rezoluția grilei
            <select value={st.doseRes} onChange={(e) => { st.set({ doseRes: Number(e.target.value) }); scheduleDose(0); }}>
              <option value={0.5}>0,5 mm (fin, lent)</option><option value={1}>1 mm</option><option value={2}>2 mm (rapid)</option>
            </select>
          </label>
          <button onClick={() => computeDoseNow()}>Recalculează</button>
        </div>
        <div className="hint">
          {st.doseBusy ? 'Se calculează în Web Worker…' : st.dose ? `Grilă ${st.dose.grid.dims.join(' × ')} voxeli, calculată în ${st.dose.ms.toFixed(0)} ms.` : 'Nicio doză calculată.'}
        </div>
      </fieldset>
    </div>
  );
}
