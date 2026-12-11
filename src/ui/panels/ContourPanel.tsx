/**
 * Conturare: ținte (GTV/PTV) și organe la risc; pensulă, gumă, poligon, prag, interpolare,
 * operații booleene, margini 3D, copiere între secțiuni, volum și coeficient Dice.
 */
import { useState } from 'react';
import { dice } from '../../core/indices';
import {
  type Axis, type BoolOp, booleanOp, getSlice, interpolateSlices, margin3D, maskVolumeCc, regionGrow3D, setSlice,
} from '../../core/masks';
import type { Vec3 } from '../../core/volume';
import { addStructure, cachedVolumeCc, intensityAt, scheduleDose } from '../../state/engine';
import { primarySeries, type Structure, type Tool, useApp } from '../../state/store';
import { pushUndoSlice, pushUndoWhole, undo } from '../../state/undo';
import { Term } from '../Term';

const PRESETS: { name: string; kind: Structure['kind']; constraint?: string }[] = [
  { name: 'GTV', kind: 'tinta' },
  { name: 'Trunchi cerebral', kind: 'oar', constraint: 'Trunchi cerebral' },
  { name: 'Cohlee', kind: 'oar', constraint: 'Cohlee' },
  { name: 'Chiasmă optică', kind: 'oar', constraint: 'Chiasmă optică' },
  { name: 'Nerv optic stâng', kind: 'oar', constraint: 'Nerv optic' },
  { name: 'Nerv optic drept', kind: 'oar', constraint: 'Nerv optic' },
  { name: 'Ochi / cristalin', kind: 'oar' },
  { name: 'Hipofiză', kind: 'oar' },
];
const KIND_LABEL: Record<Structure['kind'], string> = { tinta: 'țintă', oar: 'organ la risc', referinta: 'referință', altele: 'altele' };
const DRAW_TOOLS: { id: Tool; label: string; title: string }[] = [
  { id: 'pensula', label: 'Pensulă', title: 'Desenează cu o pensulă circulară' },
  { id: 'guma', label: 'Gumă', title: 'Șterge cu pensula' },
  { id: 'poligon', label: 'Poligon', title: 'Clic pentru vârfuri, dublu clic pentru a închide și umple' },
  { id: 'prag', label: 'Prag', title: 'Pictează doar voxelii cu intensitatea în intervalul ales' },
];

export function ContourPanel() {
  const st = useApp();
  const prim = primarySeries(st);
  const [custom, setCustom] = useState('');
  const [marginMm, setMarginMm] = useState(1);
  const [boolB, setBoolB] = useState('');
  const [boolOp, setBoolOp] = useState<BoolOp>('union');
  const [refId, setRefId] = useState('');
  const [axis, setAxis] = useState<Axis>(2);
  const [diceRes, setDiceRes] = useState<{ a: string; b: string; d: number; va: number; vb: number } | null>(null);
  if (!prim) return <div className="panel"><h3>Conturare</h3><div className="hint">Încărcați mai întâi imagini.</div></div>;
  const vol = prim.volume;
  const active = st.structures.find((s) => s.id === st.activeStructureId) ?? null;
  const sliceIdx = Math.round(st.cursor[axis] / vol.spacing[axis]);
  const changed = () => { st.bumpStruct(); scheduleDose(); };
  const patch = (id: string, p: Partial<Structure>) => { st.set({ structures: st.structures.map((s) => (s.id === id ? { ...s, ...p } : s)) }); st.bumpStruct(); };

  const copySlice = (dir: 1 | -1) => {
    if (!active) return;
    const to = sliceIdx + dir;
    if (to < 0 || to >= vol.dims[axis]) return;
    pushUndoSlice(active.id, active.mask, vol.dims, axis, to);
    setSlice(active.mask, vol.dims, axis, to, getSlice(active.mask, vol.dims, axis, sliceIdx));
    const c = [...st.cursor] as Vec3;
    c[axis] = to * vol.spacing[axis];
    st.set({ cursor: c });
    changed();
  };
  const clearSlice = () => {
    if (!active) return;
    pushUndoSlice(active.id, active.mask, vol.dims, axis, sliceIdx);
    setSlice(active.mask, vol.dims, axis, sliceIdx, new Uint8Array(getSlice(active.mask, vol.dims, axis, sliceIdx).length));
    changed();
  };
  const doInterpolate = () => {
    if (!active) return;
    pushUndoWhole(active.id, active.mask);
    const n = interpolateSlices(active.mask, vol.dims, axis);
    st.set({ message: n ? `Interpolare: ${n} secțiuni completate.` : 'Interpolare: nu există goluri între secțiunile conturate pe această orientare.' });
    changed();
  };
  const doMargin = (asNew: boolean) => {
    if (!active) return;
    const m = margin3D(active.mask, vol.dims, vol.spacing, marginMm);
    if (asNew) addStructure(active.kind === 'tinta' ? `PTV (${active.name} + ${marginMm} mm)` : `${active.name} + ${marginMm} mm`, active.kind === 'referinta' ? 'tinta' : active.kind, m, active.constraintName);
    else { pushUndoWhole(active.id, active.mask); active.mask.set(m); }
    changed();
  };
  const doBool = () => {
    const b = st.structures.find((s) => s.id === boolB);
    if (!active || !b) return;
    pushUndoWhole(active.id, active.mask);
    active.mask.set(booleanOp(active.mask, b.mask, boolOp));
    changed();
  };
  const doGrow = () => {
    if (!active) return;
    const seed: Vec3 = [Math.round(st.cursor[0] / vol.spacing[0]), Math.round(st.cursor[1] / vol.spacing[1]), Math.round(st.cursor[2] / vol.spacing[2])];
    pushUndoWhole(active.id, active.mask);
    const g = regionGrow3D(vol.data, vol.dims, vol.spacing, seed, st.threshold.lo, st.threshold.hi, 25);
    active.mask.set(booleanOp(active.mask, g, 'union'));
    st.set({ message: `Creștere de regiune 3D din reticul: ${maskVolumeCc(g, vol.spacing).toFixed(2)} cm³ adăugați (rază maximă 25 mm).` });
    changed();
  };
  const ref = st.structures.find((s) => s.id === refId);

  return (
    <div className="panel">
      <h3>Conturare</h3>
      <div className="hint">Creați o structură, alegeți o unealtă și desenați pe oricare dintre vederi. <Term k="gtv">GTV / PTV</Term> · <Term k="oar">organ la risc</Term></div>
      <div className="row">
        {PRESETS.map((p) => <button key={p.name} onClick={() => addStructure(p.name, p.kind, undefined, p.constraint)}>+ {p.name}</button>)}
      </div>
      <div className="row">
        <input placeholder="Altă structură…" value={custom} onChange={(e) => setCustom(e.target.value)} style={{ flex: 1 }} />
        <button disabled={!custom.trim()} onClick={() => { addStructure(custom.trim(), 'oar'); setCustom(''); }}>Adaugă</button>
      </div>

      <table className="grid-table">
        <thead><tr><th></th><th>Structură</th><th>Tip</th><th>Volum (cm³)</th><th></th></tr></thead>
        <tbody>
          {st.structures.map((s) => (
            <tr key={s.id} className={s.id === st.activeStructureId ? 'sel' : ''} onClick={() => st.set({ activeStructureId: s.id })}>
              <td><input type="checkbox" checked={s.visible} title="Vizibilă" onClick={(e) => e.stopPropagation()} onChange={(e) => patch(s.id, { visible: e.target.checked })} /></td>
              <td><input type="color" value={s.color} onClick={(e) => e.stopPropagation()} onChange={(e) => patch(s.id, { color: e.target.value })} style={{ width: 22, padding: 0, border: 0, verticalAlign: 'middle' }} /> {s.name}</td>
              <td>
                <select value={s.kind} onClick={(e) => e.stopPropagation()} onChange={(e) => { patch(s.id, { kind: e.target.value as Structure['kind'] }); scheduleDose(); }}>
                  {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </td>
              <td>{cachedVolumeCc(s.mask).toFixed(3)}</td>
              <td><button title="Șterge structura" onClick={(e) => { e.stopPropagation(); st.set({ structures: st.structures.filter((x) => x.id !== s.id), activeStructureId: null }); changed(); }}>✕</button></td>
            </tr>
          ))}
          {!st.structures.length && <tr><td colSpan={5} className="hint">Nicio structură.</td></tr>}
        </tbody>
      </table>

      <fieldset>
        <legend>Unelte de desen {active ? `– ${active.name}` : '(alegeți o structură)'}</legend>
        <div className="row">
          {DRAW_TOOLS.map((t) => <button key={t.id} title={t.title} disabled={!active} className={st.tool === t.id ? 'active' : ''} onClick={() => st.set({ tool: t.id })}>{t.label}</button>)}
          <button onClick={() => undo(vol.dims)} title="Ctrl+Z">Anulează</button>
        </div>
        <label>Raza pensulei: {st.brushMm.toFixed(1)} mm
          <input type="range" min="0.5" max="15" step="0.5" value={st.brushMm} onChange={(e) => st.set({ brushMm: Number(e.target.value) })} />
        </label>
        <div className="row">
          <label>Prag minim<input type="number" value={Math.round(st.threshold.lo)} onChange={(e) => st.set({ threshold: { ...st.threshold, lo: Number(e.target.value) } })} /></label>
          <label>Prag maxim<input type="number" value={Math.round(st.threshold.hi)} onChange={(e) => st.set({ threshold: { ...st.threshold, hi: Number(e.target.value) } })} /></label>
          <button title="Setează pragul la ±25% în jurul intensității de sub reticul" onClick={() => { const v = intensityAt(st.cursor); st.set({ threshold: { lo: v * 0.75, hi: v * 1.35 } }); }}>Din reticul</button>
          <button disabled={!active} title="Creștere de regiune 3D pornind din reticul, în intervalul de prag" onClick={doGrow}>Creștere 3D</button>
        </div>
      </fieldset>

      <fieldset>
        <legend>Secțiuni</legend>
        <div className="row">
          <label>Orientare
            <select value={axis} onChange={(e) => setAxis(Number(e.target.value) as Axis)}>
              <option value={2}>axial</option><option value={1}>coronal</option><option value={0}>sagital</option>
            </select>
          </label>
          <button disabled={!active} onClick={() => copySlice(1)}>Copiază pe secțiunea următoare</button>
          <button disabled={!active} onClick={() => copySlice(-1)}>…precedentă</button>
        </div>
        <div className="row">
          <button disabled={!active} onClick={doInterpolate} title="Completează secțiunile goale dintre două secțiuni conturate">Interpolează între secțiuni</button>
          <button disabled={!active} onClick={clearSlice}>Șterge secțiunea curentă</button>
        </div>
      </fieldset>

      <fieldset>
        <legend>Margine 3D și operații booleene</legend>
        <div className="row">
          <label>Margine (mm, negativ = contracție)<input type="number" step="0.5" min="-10" max="15" value={marginMm} onChange={(e) => setMarginMm(Number(e.target.value))} /></label>
          <button disabled={!active} onClick={() => doMargin(true)}>Creează structură nouă (ex. PTV)</button>
          <button disabled={!active} onClick={() => doMargin(false)}>Aplică pe loc</button>
        </div>
        <div className="row">
          <label>Operație
            <select value={boolOp} onChange={(e) => setBoolOp(e.target.value as BoolOp)}>
              <option value="union">reuniune (A ∪ B)</option><option value="intersect">intersecție (A ∩ B)</option><option value="subtract">diferență (A − B)</option>
            </select>
          </label>
          <label>cu structura B
            <select value={boolB} onChange={(e) => setBoolB(e.target.value)}>
              <option value="">—</option>
              {st.structures.filter((s) => s.id !== active?.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <button disabled={!active || !boolB} onClick={doBool}>Aplică pe A = structura activă</button>
        </div>
      </fieldset>

      <fieldset>
        <legend>Comparație cu segmentarea de referință (<Term k="dice">Dice</Term>)</legend>
        <div className="row">
          <label>Referință
            <select value={refId} onChange={(e) => setRefId(e.target.value)}>
              <option value="">—</option>
              {st.structures.filter((s) => s.id !== active?.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <button disabled={!active || !ref} onClick={() => active && ref && setDiceRes({ a: active.name, b: ref.name, d: dice(active.mask, ref.mask), va: cachedVolumeCc(active.mask), vb: cachedVolumeCc(ref.mask) })}>Calculează</button>
        </div>
        {diceRes ? (
          <div className="kv">
            <span>Dice ({diceRes.a} vs {diceRes.b})</span><b>{diceRes.d.toFixed(3)}</b>
            <span>Volume</span><b>{diceRes.va.toFixed(3)} vs {diceRes.vb.toFixed(3)} cm³</b>
          </div>
        ) : <div className="hint">Alegeți structura activă (conturul dvs.) și o structură de referință.</div>}
      </fieldset>
    </div>
  );
}
