/**
 * Controlerul principal: încărcarea imaginilor, grila de doză, comunicarea cu Web Worker-ul.
 */
import { makeDoseGrid, maxDoseGy, type Shot, shotTimesMin } from '../core/dose';
import { headMaskFromVolume } from '../core/head';
import { boundingBox } from '../core/masks';
import type { OptimizeRequest, OptimizeResult } from '../core/optimize';
import { decayFactor } from '../core/physics';
import { type Grid, sampleTrilinear, type Vec3, type Volume } from '../core/volume';
import { initialFromAffines } from '../core/registration';
import { buildDicomSeries } from '../io/dicom';
import { loadNifti } from '../io/nifti';
import { type ImageSeries, primarySeries, STRUCT_COLORS, type Structure, uid, useApp } from './store';

let worker: Worker | null = null;
let reqId = 0;
const pending = new Map<number, { resolve: (r: OptimizeResult) => void; progress?: (p: number, t: string) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../worker/doseWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === 'dose') {
      if (m.id !== reqId) return; // rezultat depășit
      useApp.getState().set({
        dose: { grid: m.grid, rel: m.rel, max: m.max, maxIndex: m.maxIndex, outputs: m.outputs, shotIds: m.shotIds, ms: m.ms },
        doseBusy: false,
      });
    } else if (m.type === 'progress') {
      pending.get(m.id)?.progress?.(m.progress, m.text);
    } else if (m.type === 'optimize') {
      pending.get(m.id)?.resolve(m.result);
      pending.delete(m.id);
    }
  };
  worker.onerror = (e) => useApp.getState().set({ message: `Eroare în worker-ul de doză: ${e.message}`, doseBusy: false });
  return worker;
}

export function percentileWL(vol: Volume): { center: number; width: number } {
  const sample: number[] = [];
  const step = Math.max(1, Math.floor(vol.data.length / 200000));
  for (let q = 0; q < vol.data.length; q += step) if (vol.data[q] > 0) sample.push(vol.data[q]);
  sample.sort((a, b) => a - b);
  if (!sample.length) return { center: 0.5, width: 1 };
  const lo = sample[Math.floor(sample.length * 0.02)], hi = sample[Math.floor(sample.length * 0.995)];
  return { center: (lo + hi) / 2, width: Math.max(1e-3, hi - lo) };
}

export function volumeExtent(vol: Volume): Vec3 {
  return [(vol.dims[0] - 1) * vol.spacing[0], (vol.dims[1] - 1) * vol.spacing[1], (vol.dims[2] - 1) * vol.spacing[2]];
}

export function setPrimary(vol: Volume, name: string, modality: string, caseInfo?: { titlu: string; sursa?: string; licenta?: string }) {
  const st = useApp.getState();
  const ser: ImageSeries = { id: uid('ser'), name, modality, volume: vol, reg: { t: [0, 0, 0], r: [0, 0, 0] } };
  const ext = volumeExtent(vol);
  const center: Vec3 = [ext[0] / 2, ext[1] / 2, ext[2] / 2];
  const { head, info } = headMaskFromVolume(vol);
  getWorker().postMessage({ type: 'head', head });
  st.set({
    series: [ser], primaryId: ser.id, overlayId: null, structures: [], activeStructureId: null, shots: [], selectedShotId: null,
    dose: null, measurements: [], cursor: center, wl: percentileWL(vol), zoom: 1, head, headInfo: info,
    stereo: { mode: 'cadru', center, defined: false, trueCenter: [center[0] + 3, center[1] - 4, center[2] + 5], showFrame: false },
    fiducials: [], caseInfo: caseInfo ?? { titlu: name }, approval: 'schita', snapshots: [],
  });
}

export function setHead(head: ReturnType<typeof headMaskFromVolume>['head'], info: string) {
  getWorker().postMessage({ type: 'head', head });
  useApp.getState().set({ head, headInfo: info });
  scheduleDose();
}

export function addStructure(name: string, kind: Structure['kind'], mask?: Uint8Array, constraintName?: string): Structure | null {
  const st = useApp.getState();
  const prim = primarySeries(st);
  if (!prim) return null;
  const s: Structure = {
    id: uid('str'), name, kind, visible: true, constraintName,
    color: STRUCT_COLORS[st.structures.length % STRUCT_COLORS.length],
    mask: mask ?? new Uint8Array(prim.volume.data.length),
  };
  st.set({ structures: [...st.structures, s], activeStructureId: s.id, structVersion: st.structVersion + 1 });
  return s;
}

export async function loadDemoCase(): Promise<void> {
  const st = useApp.getState();
  st.set({ message: 'Se încarcă cazul demonstrativ…' });
  try {
    const meta = await (await fetch('demo/case.json')).json();
    const img = await loadNifti(await (await fetch(`demo/${meta.imagine}`)).arrayBuffer(), meta.secventa);
    setPrimary(img, meta.secventa, 'RMN T1+C', { titlu: meta.titlu, sursa: meta.sursa, licenta: meta.licenta });
    const lab = await loadNifti(await (await fetch(`demo/${meta.segmentare}`)).arrayBuffer());
    if (lab.data.length === img.data.length) {
      const tum = new Uint8Array(lab.data.length), coh = new Uint8Array(lab.data.length);
      for (let q = 0; q < lab.data.length; q++) {
        const v = Math.round(lab.data[q]);
        if (v === 1) tum[q] = 1; else if (v === 2) coh[q] = 1;
      }
      addStructure('Tumoră (referință)', 'referinta', tum);
      // segmentarea de referință conține ambele cohlee sub aceeași etichetă: le separăm după latura față de tumoră
      const nx = img.dims[0];
      let sx = 0, n = 0, tx = 0, tn = 0;
      for (let q = 0; q < coh.length; q++) { if (coh[q]) { sx += q % nx; n++; } if (tum[q]) { tx += q % nx; tn++; } }
      const mid = n ? sx / n : 0, tumX = tn ? tx / tn : 0;
      const ipsi = new Uint8Array(coh.length), contra = new Uint8Array(coh.length);
      let nContra = 0;
      for (let q = 0; q < coh.length; q++) {
        if (!coh[q]) continue;
        if ((q % nx < mid) === (tumX < mid)) ipsi[q] = 1; else { contra[q] = 1; nContra++; }
      }
      addStructure('Cohlee ipsilaterală (referință)', 'referinta', ipsi, 'Cohlee');
      if (nContra) addStructure('Cohlee contralaterală (referință)', 'referinta', contra);
      const bb = boundingBox(tum, img.dims);
      if (bb) {
        const c: Vec3 = [0, 0, 0];
        for (let a = 0; a < 3; a++) c[a] = ((bb.min[a] + bb.max[a]) / 2) * img.spacing[a];
        useApp.getState().set({ cursor: c, zoom: 2.5, recenter: useApp.getState().recenter + 1 });
      }
    }
    useApp.getState().set({ message: 'Caz demonstrativ încărcat: schwannom vestibular (crossMoDA / TCIA, CC BY 4.0).', activeStructureId: null });
  } catch (e) {
    st.set({ message: `Nu am putut încărca cazul demonstrativ (rulați „npm run download-case”): ${(e as Error).message}` });
  }
}

/** Structurile considerate ținte pentru planificare (GTV/PTV desenate; dacă lipsesc, tumora de referință). */
export function targetStructures(): Structure[] {
  const st = useApp.getState();
  const t = st.structures.filter((s) => s.kind === 'tinta');
  if (t.length) return t;
  return st.structures.filter((s) => s.kind === 'referinta' && /tumor/i.test(s.name));
}

export function unionTargetMask(): Uint8Array | null {
  const ts = targetStructures();
  if (!ts.length) return null;
  if (ts.length === 1) return ts[0].mask;
  const out = new Uint8Array(ts[0].mask.length);
  for (const t of ts) for (let q = 0; q < out.length; q++) if (t.mask[q]) out[q] = 1;
  return out;
}

export function planDoseGrid(marginMm = 30): Grid | null {
  const st = useApp.getState();
  const prim = primarySeries(st);
  if (!prim) return null;
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const grow = (p: Vec3) => { for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); } };
  for (const t of targetStructures()) {
    const bb = boundingBox(t.mask, prim.volume.dims);
    if (bb) {
      grow([bb.min[0] * prim.volume.spacing[0], bb.min[1] * prim.volume.spacing[1], bb.min[2] * prim.volume.spacing[2]]);
      grow([bb.max[0] * prim.volume.spacing[0], bb.max[1] * prim.volume.spacing[1], bb.max[2] * prim.volume.spacing[2]]);
    }
  }
  for (const s of st.shots) grow(s.pos);
  if (!isFinite(lo[0])) return null;
  const ext = volumeExtent(prim.volume);
  for (let a = 0; a < 3; a++) { lo[a] = Math.max(0, lo[a] - marginMm); hi[a] = Math.min(ext[a], hi[a] + marginMm); }
  return makeDoseGrid(lo, hi, st.doseRes);
}

let timer: ReturnType<typeof setTimeout> | null = null;
export function scheduleDose(delay = 120): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(computeDoseNow, delay);
}

export function computeDoseNow(): void {
  const st = useApp.getState();
  const grid = planDoseGrid();
  if (!grid || !st.shots.length) { reqId++; st.set({ dose: null, doseBusy: false }); return; }
  reqId++;
  st.set({ doseBusy: true });
  getWorker().postMessage({ type: 'dose', id: reqId, grid, shots: shotsForDose() });
}

export function runOptimizer(req: OptimizeRequest, progress?: (p: number, t: string) => void): Promise<OptimizeResult> {
  const id = ++reqId + 100000;
  return new Promise((resolve) => {
    pending.set(id, { resolve, progress });
    getWorker().postMessage({ type: 'optimize', id, req });
  });
}

export function setShots(shots: Shot[], selectedShotId?: string | null): void {
  const st = useApp.getState();
  st.set({ shots, selectedShotId: selectedShotId === undefined ? st.selectedShotId : selectedShotId, approval: 'schita' });
  scheduleDose();
}

/** Rata de doză la data tratamentului (Gy/min), ținând cont de dezintegrarea Co-60. */
export function currentDoseRate(): number {
  const c = useApp.getState().calibration;
  return c.doseRateGyMin * decayFactor(new Date(c.date), new Date(c.treatmentDate));
}

/** Doza absolută (Gy, total pe toate fracțiunile) într-un punct. */
export function doseGyAt(p: Vec3): number {
  const st = useApp.getState();
  if (!st.dose || st.dose.max <= 0) return 0;
  return (sampleTrilinear(st.dose.rel, st.dose.grid, p) / st.dose.max) * maxDoseGy(st.rx);
}

export function intensityAt(p: Vec3): number {
  const prim = primarySeries();
  if (!prim) return 0;
  const v = prim.volume;
  const i = Math.round(p[0] / v.spacing[0]), j = Math.round(p[1] / v.spacing[1]), k = Math.round(p[2] / v.spacing[2]);
  if (i < 0 || j < 0 || k < 0 || i >= v.dims[0] || j >= v.dims[1] || k >= v.dims[2]) return 0;
  return v.data[i + v.dims[0] * (j + v.dims[1] * k)];
}


/** Timpii de iradiere pe shot (minute pe fracțiune), aliniați cu lista de shot-uri curentă. */
export function planTimes(): { perShot: number[]; total: number; valid: boolean } {
  const st = useApp.getState();
  const d = st.dose;
  if (!d || d.shotIds.length !== st.shots.length || d.shotIds.some((id, q) => id !== st.shots[q].id)) {
    return { perShot: st.shots.map(() => 0), total: 0, valid: false };
  }
  const perShot = shotTimesMin(st.shots, d.outputs, d.max, st.rx, currentDoseRate());
  return { perShot, total: perShot.reduce((a, b) => a + b, 0), valid: true };
}

export function fmtMin(min: number): string {
  const s = Math.round(min * 60);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Adaugă o serie secundară (pentru fuziune) sau, dacă nu există încă una primară, o face primară. */
export function addSeries(vol: Volume, name: string, modality: string): void {
  const st = useApp.getState();
  if (!st.primaryId) { setPrimary(vol, name, modality); return; }
  const prim = primarySeries(st)!;
  const ser: ImageSeries = { id: uid('ser'), name, modality, volume: vol, reg: initialFromAffines(prim.volume, vol) };
  st.set({ series: [...st.series, ser], overlayId: ser.id, message: `Seria „${name}” a fost adăugată ca imagine secundară. Verificați înregistrarea în panoul „Imagini”.` });
}

export function guessModality(name: string): string {
  const n = name.toLowerCase();
  if (/ct(?![a-z])/.test(n) && !/cet1|ce-t1/.test(n)) return 'CT';
  if (/flair/.test(n)) return 'RMN FLAIR';
  if (/t2/.test(n)) return 'RMN T2';
  if (/t1.*(c|gd|ce)|cet1|t1gd|t1c/.test(n)) return 'RMN T1+C';
  if (/t1/.test(n)) return 'RMN T1';
  return 'RMN';
}

export async function importFiles(files: File[], asPrimary: boolean): Promise<void> {
  const st = useApp.getState();
  try {
    const nii = files.filter((f) => /\.nii(\.gz)?$/i.test(f.name));
    const rest = files.filter((f) => !/\.nii(\.gz)?$/i.test(f.name));
    let first = asPrimary;
    for (const f of nii) {
      const vol = await loadNifti(await f.arrayBuffer(), f.name);
      if (first) { setPrimary(vol, f.name, guessModality(f.name), { titlu: `Caz importat: ${f.name}` }); first = false; }
      else addSeries(vol, f.name, guessModality(f.name));
    }
    if (rest.length) {
      const bufs = await Promise.all(rest.map((f) => f.arrayBuffer()));
      const { series, skipped } = buildDicomSeries(bufs);
      if (!series.length) throw new Error('Nu am găsit imagini DICOM necomprimate în fișierele alese.');
      for (const s of series) {
        const mod = s.modality === 'CT' ? 'CT' : guessModality(s.description);
        if (first) { setPrimary(s.volume, s.description, mod, { titlu: `Caz importat (DICOM): ${s.description}` }); first = false; }
        else addSeries(s.volume, s.description, mod);
      }
      useApp.getState().set({ message: `Import DICOM: ${series.length} serii (${series.map((s) => `${s.description}: ${s.nFiles} secțiuni`).join('; ')})${skipped ? `, ${skipped} fișiere ignorate` : ''}.` });
    }
    useApp.getState().set({ recenter: useApp.getState().recenter + 1 });
  } catch (e) {
    st.set({ message: `Import eșuat: ${(e as Error).message}` });
  }
}

const volCache = new WeakMap<Uint8Array, { ver: number; cc: number }>();
/** Volumul unei structuri (cm³), memorat până la următoarea modificare a contururilor. */
export function cachedVolumeCc(mask: Uint8Array): number {
  const st = useApp.getState();
  const prim = primarySeries(st);
  if (!prim) return 0;
  const c = volCache.get(mask);
  if (c && c.ver === st.structVersion) return c.cc;
  let n = 0;
  for (let q = 0; q < mask.length; q++) n += mask[q];
  const sp = prim.volume.spacing;
  const cc = (n * sp[0] * sp[1] * sp[2]) / 1000;
  volCache.set(mask, { ver: st.structVersion, cc });
  return cc;
}

/** Shot-urile așa cum ar fi livrate: în modul cu mască, eroarea de poziționare necorectată le deplasează (dacă se cere afișarea efectului). */
export function shotsForDose(): Shot[] {
  const st = useApp.getState();
  const sh = st.stereo.maskShift;
  if (st.stereo.mode !== 'masca' || !sh || st.stereo.maskCorrected || !st.stereo.showErrorEffect) return st.shots;
  return st.shots.map((s) => ({ ...s, pos: [s.pos[0] + sh.t[0], s.pos[1] + sh.t[1], s.pos[2] + sh.t[2]] as Vec3 }));
}
