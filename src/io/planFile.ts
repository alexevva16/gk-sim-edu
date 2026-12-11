/**
 * Salvarea/încărcarea planului ca fișier JSON local (fără server).
 */
import type { Shot } from '../core/dose';
import { DISCLAIMER } from '../disclaimer';
import { computeDoseNow, setHead } from '../state/engine';
import { type AppState, primarySeries, type Structure, uid, useApp } from '../state/store';

export function rleEncode(mask: Uint8Array): number[] {
  const runs: number[] = [];
  let cur = 0, len = 0;
  for (let q = 0; q < mask.length; q++) {
    const v = mask[q] ? 1 : 0;
    if (v === cur) len++;
    else { runs.push(len); cur = v; len = 1; }
  }
  runs.push(len);
  return runs;
}
export function rleDecode(runs: number[], n: number): Uint8Array {
  const out = new Uint8Array(n);
  let p = 0, v = 0;
  for (const r of runs) {
    if (v) out.fill(1, p, Math.min(n, p + r));
    p += r;
    v ^= 1;
  }
  return out;
}

export interface PlanFile {
  format: 'gk-sim-edu-plan';
  version: 1;
  avertisment: string;
  salvat: string;
  caz: AppState['caseInfo'];
  imagine: { dims: number[]; spacing: number[] };
  prescriptie: AppState['rx'];
  calibrare: AppState['calibration'];
  shots: Shot[];
  izodoze: AppState['isoLevels'];
  constrangeri: AppState['constraints'];
  stereotaxie: AppState['stereo'];
  cap: { kind: string; center?: number[]; semiAxes?: number[]; info: string };
  rezolutieDoza: number;
  aprobare: AppState['approval'];
  versiuni: AppState['snapshots'];
  structuri: { name: string; kind: Structure['kind']; color: string; constraintName?: string; rle: number[] }[];
}

export function serializePlan(st: AppState = useApp.getState()): PlanFile {
  const prim = primarySeries(st);
  return {
    format: 'gk-sim-edu-plan', version: 1, avertisment: DISCLAIMER, salvat: new Date().toISOString(),
    caz: st.caseInfo,
    imagine: { dims: prim ? [...prim.volume.dims] : [], spacing: prim ? [...prim.volume.spacing] : [] },
    prescriptie: st.rx, calibrare: st.calibration, shots: st.shots, izodoze: st.isoLevels, constrangeri: st.constraints,
    stereotaxie: st.stereo,
    cap: st.head.kind === 'ellipsoid' ? { kind: 'ellipsoid', center: st.head.center, semiAxes: st.head.semiAxes, info: st.headInfo } : { kind: st.head.kind, info: st.headInfo },
    rezolutieDoza: st.doseRes, aprobare: st.approval, versiuni: st.snapshots,
    structuri: st.structures.map((s) => ({ name: s.name, kind: s.kind, color: s.color, constraintName: s.constraintName, rle: rleEncode(s.mask) })),
  };
}

export function applyPlan(p: PlanFile): string {
  if (p.format !== 'gk-sim-edu-plan') throw new Error('Fișierul nu este un plan GK-Sim Edu.');
  const st = useApp.getState();
  const prim = primarySeries(st);
  if (!prim) throw new Error('Încărcați mai întâi imaginile cazului.');
  const sameGrid = p.imagine.dims.join() === prim.volume.dims.join();
  const notes: string[] = [];
  let structures = st.structures;
  if (sameGrid) {
    const n = prim.volume.data.length;
    structures = p.structuri.map((s) => ({ id: uid('str'), name: s.name, kind: s.kind, color: s.color, constraintName: s.constraintName, visible: true, mask: rleDecode(s.rle, n) }));
  } else notes.push('structurile din fișier au fost ignorate (imaginea încărcată are altă grilă)');
  st.set({
    rx: p.prescriptie, calibration: p.calibrare, shots: p.shots, selectedShotId: null, isoLevels: p.izodoze, constraints: p.constrangeri,
    stereo: p.stereotaxie, doseRes: p.rezolutieDoza, approval: p.aprobare, snapshots: p.versiuni ?? [], structures, activeStructureId: null,
    structVersion: st.structVersion + 1,
  });
  if (p.cap.kind === 'ellipsoid' && p.cap.center && p.cap.semiAxes) {
    setHead({ kind: 'ellipsoid', center: p.cap.center as [number, number, number], semiAxes: p.cap.semiAxes as [number, number, number] }, p.cap.info);
  }
  computeDoseNow();
  return `Plan încărcat: ${p.shots.length} shot-uri, ${sameGrid ? p.structuri.length : 0} structuri${notes.length ? ` (${notes.join('; ')})` : ''}.`;
}

export function downloadBlob(data: BlobPart, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
