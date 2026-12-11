/**
 * Evaluarea planului: DVH, indici, V12, verificarea constrângerilor. Rezultatul este memorat
 * (se recalculează doar când se schimbă doza, structurile, prescripția sau constrângerile).
 */
import { maxDoseGy } from '../core/dose';
import { computeDVH, computeIndices, dosesInMask, type DVH, type PlanIndices } from '../core/indices';
import { maskVolumeCc } from '../core/masks';
import type { OptOAR } from '../core/optimize';
import type { Constraint } from '../core/physics';
import { type Grid, gridPoint, type Vec3, voxelVolumeMm3, volumeGrid } from '../core/volume';
import { targetStructures, unionTargetMask } from './engine';
import { type AppState, primarySeries, type Structure, useApp } from './store';

export interface StructEval {
  id: string; name: string; color: string; kind: Structure['kind'];
  volumeCc: number; dvh: DVH | null;
}
export interface ConstraintEval {
  c: Constraint; structName: string; value: number; limit: number | null; ok: boolean | null; unit: string; label: string; note: string;
}
export interface PlanEval {
  structs: StructEval[];
  indices: PlanIndices | null;
  targetVolumeCc: number;
  v12Cc: number; v12ThresholdGy: number;
  constraints: ConstraintEval[];
  dmaxGy: number;
  rxGy: number;
}

/** Limita pentru n fracțiuni: valori publicate pentru 1, 3, 5; 2 și 4 se interpolează liniar. */
export function limitFor(vals: [number, number | null, number | null], n: number): { v: number | null; interp: boolean } {
  if (n <= 1) return { v: vals[0], interp: false };
  if (n === 3) return { v: vals[1], interp: false };
  if (n >= 5) return { v: vals[2], interp: false };
  const a = n === 2 ? vals[0] : vals[1], b = n === 2 ? vals[1] : vals[2];
  return { v: a != null && b != null ? (a + b) / 2 : null, interp: true };
}

function matches(s: Structure, c: Constraint): boolean {
  const key = c.structura.toLowerCase();
  if (s.constraintName && s.constraintName.toLowerCase() === key) return true;
  const first = key.split(' ')[0];
  return s.kind !== 'tinta' && s.name.toLowerCase().includes(first);
}

/** Masca țintei reeșantionată (cel mai apropiat vecin) pe grila de doză. */
export function maskOnGrid(mask: Uint8Array, imgDims: Vec3, imgSpacing: Vec3, g: Grid): Uint8Array {
  const out = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]);
  let q = 0;
  for (let k = 0; k < g.dims[2]; k++) {
    const kk = Math.round((g.origin[2] + k * g.spacing[2]) / imgSpacing[2]);
    for (let j = 0; j < g.dims[1]; j++) {
      const jj = Math.round((g.origin[1] + j * g.spacing[1]) / imgSpacing[1]);
      for (let i = 0; i < g.dims[0]; i++, q++) {
        const ii = Math.round((g.origin[0] + i * g.spacing[0]) / imgSpacing[0]);
        if (ii < 0 || jj < 0 || kk < 0 || ii >= imgDims[0] || jj >= imgDims[1] || kk >= imgDims[2]) continue;
        out[q] = mask[ii + imgDims[0] * (jj + imgDims[1] * kk)];
      }
    }
  }
  return out;
}

let memoKey: unknown[] = [];
let memoVal: PlanEval | null = null;

export function evaluatePlan(st: AppState = useApp.getState()): PlanEval | null {
  const prim = primarySeries(st);
  if (!prim) return null;
  const key = [st.dose, st.structVersion, st.rx.doseGy, st.rx.isodosePct, st.rx.fractions, st.constraints, st.structures.length];
  if (memoVal && key.every((k, q) => k === memoKey[q])) return memoVal;
  const vol = prim.volume;
  const imgGrid = volumeGrid(vol);
  const dose = st.dose && st.dose.max > 0 ? st.dose : null;
  const dmaxGy = maxDoseGy(st.rx);
  const toGy = dose ? dmaxGy / dose.max : 0;
  const voxCc = voxelVolumeMm3(vol) / 1000;
  const dosesByStruct = new Map<string, Float32Array>();
  const structs: StructEval[] = st.structures.map((s) => {
    let dvh: DVH | null = null;
    if (dose) {
      const d = dosesInMask({ mask: s.mask, grid: imgGrid }, dose.rel, dose.grid);
      for (let q = 0; q < d.length; q++) d[q] *= toGy;
      dosesByStruct.set(s.id, d);
      dvh = computeDVH(d, voxCc, dmaxGy * 1.02, 240);
    }
    return { id: s.id, name: s.name, color: s.color, kind: s.kind, volumeCc: dvh ? dvh.volumeCc : maskVolumeCc(s.mask, vol.spacing), dvh };
  });
  let indices: PlanIndices | null = null;
  let targetVolumeCc = 0;
  const tm = unionTargetMask();
  if (tm) {
    targetVolumeCc = maskVolumeCc(tm, vol.spacing);
    if (dose) {
      const onDose = maskOnGrid(tm, vol.dims, vol.spacing, dose.grid);
      indices = computeIndices({ mask: onDose, grid: dose.grid }, dose.rel, dose.grid, (st.rx.isodosePct / 100) * dose.max);
    }
  }
  const n = st.rx.fractions;
  const constraints: ConstraintEval[] = [];
  let v12Cc = 0, v12ThresholdGy = 12;
  for (const c of st.constraints) {
    const lim = limitFor(c.limita, n);
    const note = lim.v == null ? 'fără valoare publicată pentru această fracționare' : lim.interp ? 'limită interpolată între valorile publicate' : '';
    if (c.tip === 'vol') {
      const thr = limitFor(c.dozaGy ?? [12, null, null], n).v ?? 12;
      v12ThresholdGy = thr;
      let value = 0;
      if (dose) {
        let cnt = 0;
        const t = thr / toGy;
        for (let q = 0; q < dose.rel.length; q++) if (dose.rel[q] >= t) cnt++;
        value = (cnt * voxelVolumeMm3(dose.grid)) / 1000;
      }
      v12Cc = value;
      constraints.push({ c, structName: 'Țesut (inclusiv ținta)', value, limit: lim.v, ok: dose && lim.v != null ? value <= lim.v : null, unit: 'cm³', label: `V${thr} Gy`, note });
      continue;
    }
    for (const s of st.structures) {
      if (!matches(s, c)) continue;
      const ev = structs.find((x) => x.id === s.id)!;
      const value = ev.dvh ? (c.tip === 'max' ? ev.dvh.maxGy : ev.dvh.meanGy) : 0;
      constraints.push({ c, structName: s.name, value, limit: lim.v, ok: ev.dvh && lim.v != null ? value <= lim.v : null, unit: 'Gy', label: c.tip === 'max' ? 'Doză maximă' : 'Doză medie', note });
    }
  }
  memoKey = key;
  memoVal = { structs, indices, targetVolumeCc, v12Cc, v12ThresholdGy, constraints, dmaxGy, rxGy: st.rx.doseGy };
  return memoVal;
}

/** Seturi de puncte pentru organele la risc (pentru optimizare și blocarea automată a sectoarelor). */
export function oarPointSets(maxPoints = 600): OptOAR[] {
  const st = useApp.getState();
  const prim = primarySeries(st);
  if (!prim) return [];
  const g = volumeGrid(prim.volume);
  const targets = new Set(targetStructures().map((t) => t.id));
  const out: OptOAR[] = [];
  for (const s of st.structures) {
    if (targets.has(s.id) || s.kind === 'tinta') continue;
    const cs = st.constraints.filter((c) => c.tip !== 'vol' && matches(s, c));
    if (!cs.length) continue;
    const idxs: number[] = [];
    for (let q = 0; q < s.mask.length; q++) if (s.mask[q]) idxs.push(q);
    if (!idxs.length) continue;
    const step = Math.max(1, Math.floor(idxs.length / maxPoints));
    const pts: number[] = [];
    for (let m = 0; m < idxs.length; m += step) {
      const q = idxs[m];
      const p = gridPoint(g, q % g.dims[0], Math.floor(q / g.dims[0]) % g.dims[1], Math.floor(q / (g.dims[0] * g.dims[1])));
      pts.push(p[0], p[1], p[2]);
    }
    for (const c of cs) {
      const lim = limitFor(c.limita, st.rx.fractions).v;
      if (lim == null) continue;
      out.push({ name: `${s.name} (${c.tip === 'max' ? 'max' : 'medie'})`, points: new Float32Array(pts), tip: c.tip as 'max' | 'mean', limitGy: lim });
    }
  }
  return out;
}
