/**
 * Planificare inversă (educațională).
 *
 * 1) Amplasare inițială prin „împachetare de sfere”: în mod repetat se alege punctul din ținta încă
 *    neacoperită aflat cel mai departe de margine și se pune acolo colimatorul cel mai mare a cărui
 *    izodoză de 50% încape; regiunea acoperită se elimină.
 * 2) Căutare locală: pentru fiecare shot se încearcă modificări de pondere, deplasări mici, schimbarea
 *    colimatorului și eliminarea shot-ului; se păstrează orice modificare ce scade funcția-obiectiv
 *
 *      J = 15·wA·(0,98 − acoperire)₊ + 2·wS·(1 − selectivitate) + wG·(GI − 2,5)₊ + 0,1·wT·timp/timp₀ + Σ penalizări OAR
 *
 * Este un algoritm didactic, NU optimizatorul unui sistem clinic (vezi „Limitările simulatorului”).
 */
import {
  type HeadModel, type KernelSet, type SectorSetting, type Shot, type ShotOutput, addShotDose, shotOutput, shotRateAt,
} from './dose';
import { type Collimator, N_SECTORS, REFERENCE_PROFILES } from './physics';
import type { Grid, Vec3 } from './volume';

export interface OptOAR {
  name: string;
  /** puncte (x,y,z mm pacient) din structură */
  points: Float32Array;
  tip: 'max' | 'mean';
  limitGy: number;
}

export interface OptimizeRequest {
  /** grilă de evaluare în jurul țintei și masca țintei pe această grilă */
  grid: Grid;
  target: Uint8Array;
  oars: OptOAR[];
  weights: { coverage: number; selectivity: number; gradient: number; time: number; oar: number };
  rxDoseGy: number;
  isodosePct: number;
  maxShots: number;
  collimators: Collimator[];
  gammaDeg: number;
  /** dacă e dat, pornește de la aceste shot-uri (doar rafinare) */
  startShots?: Shot[];
  autoBlockSectors: number; // 0 = fără blocare automată
  sweeps: number;
}

export interface OptMetrics {
  coverage: number;
  selectivity: number;
  paddick: number;
  gradient: number;
  timeRel: number;
  oar: { name: string; valueGy: number; limitGy: number }[];
  objective: number;
}

export interface OptimizeResult {
  shots: Shot[];
  before?: OptMetrics;
  after: OptMetrics;
  log: string[];
}

const all = (c: SectorSetting): SectorSetting[] => Array(N_SECTORS).fill(c);
let idc = 0;
const newId = () => `opt${Date.now().toString(36)}${idc++}`;

/** Transformată de distanță aproximativă (chamfer 3D, în mm) – distanța până la exteriorul măștii. */
export function distanceInside(mask: Uint8Array, grid: Grid): Float32Array {
  const [nx, ny, nz] = grid.dims;
  const h = grid.spacing[0];
  const d = new Float32Array(mask.length);
  const INF = 1e6;
  for (let q = 0; q < d.length; q++) d[q] = mask[q] ? INF : 0;
  const at = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : d[i + nx * (j + ny * k)]);
  const pass = (dir: 1 | -1) => {
    const ks = dir === 1 ? 0 : nz - 1, ke = dir === 1 ? nz : -1;
    for (let k = ks; k !== ke; k += dir) for (let j = dir === 1 ? 0 : ny - 1; j !== (dir === 1 ? ny : -1); j += dir) for (let i = dir === 1 ? 0 : nx - 1; i !== (dir === 1 ? nx : -1); i += dir) {
      const q = i + nx * (j + ny * k);
      if (!d[q]) continue;
      let m = d[q];
      for (let c = -1; c <= 0; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        if (c === 0 && (b > 0 || (b === 0 && a >= 0))) continue;
        const v = at(i + a * dir, j + b * dir, k + c * dir) + h * Math.sqrt(a * a + b * b + c * c);
        if (v < m) m = v;
      }
      d[q] = m;
    }
  };
  pass(1);
  pass(-1);
  return d;
}

/** Raza „utilă” (mm) a izodozei de 50% pentru un colimator: media semiaxelor publicate. */
function shotRadius(c: Collimator): number {
  const r = REFERENCE_PROFILES[c];
  return (r.fwhmXY + r.fwhmXY + r.fwhmZ) / 6;
}

export function packShots(req: OptimizeRequest): Shot[] {
  const { grid } = req;
  const [nx, ny, nz] = grid.dims;
  const remaining = req.target.slice();
  let total = 0;
  for (let q = 0; q < remaining.length; q++) total += remaining[q];
  const cols = [...req.collimators].sort((a, b) => b - a);
  const shots: Shot[] = [];
  let left = total;
  while (shots.length < req.maxShots && left > Math.max(2, 0.03 * total)) {
    const dist = distanceInside(remaining, grid);
    let best = -1, bestD = 0;
    for (let q = 0; q < dist.length; q++) if (dist[q] > bestD) { bestD = dist[q]; best = q; }
    if (best < 0) break;
    // cel mai mare colimator a cărui rază nu depășește cu mult distanța până la margine
    const c = cols.find((x) => shotRadius(x) <= bestD * 1.4) ?? cols[cols.length - 1];
    const i = best % nx, j = Math.floor(best / nx) % ny, k = Math.floor(best / (nx * ny));
    const pos: Vec3 = [grid.origin[0] + i * grid.spacing[0], grid.origin[1] + j * grid.spacing[1], grid.origin[2] + k * grid.spacing[2]];
    shots.push({ id: newId(), pos, sectors: all(c), weight: 1, gammaDeg: req.gammaDeg });
    const r = Math.max(shotRadius(c), bestD) * 0.95;
    const ri = Math.ceil(r / grid.spacing[0]);
    for (let c2 = -ri; c2 <= ri; c2++) for (let b = -ri; b <= ri; b++) for (let a = -ri; a <= ri; a++) {
      const x = i + a, y = j + b, z = k + c2;
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
      if ((a * a + b * b + c2 * c2) * grid.spacing[0] ** 2 > r * r) continue;
      const q = x + nx * (y + ny * z);
      if (remaining[q]) { remaining[q] = 0; left--; }
    }
  }
  return shots;
}

/** Evaluator: păstrează contribuția fiecărui shot pe grila de evaluare și în punctele OAR. */
class Evaluator {
  req: OptimizeRequest;
  head: HeadModel;
  K: KernelSet;
  n: number;
  nT = 0;
  vecs: Float32Array[] = [];
  oarVecs: Float32Array[][] = [];
  outs: ShotOutput[] = [];
  total: Float32Array;
  time0 = 1;
  constructor(req: OptimizeRequest, head: HeadModel, K: KernelSet) {
    this.req = req; this.head = head; this.K = K;
    this.n = req.target.length;
    for (let q = 0; q < this.n; q++) this.nT += req.target[q];
    this.total = new Float32Array(this.n);
  }
  /** contribuția unui shot cu pondere 1 (normalizată la focar) */
  shotVec(s: Shot): { v: Float32Array; o: Float32Array[]; out: ShotOutput } {
    const out = shotOutput(s, this.head, this.K);
    const v = new Float32Array(this.n);
    const inv = out.focusOutput > 0 ? 1 / out.focusOutput : 0;
    if (inv > 0) addShotDose(v, this.req.grid, s, out, this.K, inv);
    const o = this.req.oars.map((oar) => {
      const m = oar.points.length / 3;
      const a = new Float32Array(m);
      for (let q = 0; q < m; q++) a[q] = shotRateAt(s, out, this.K, [oar.points[3 * q], oar.points[3 * q + 1], oar.points[3 * q + 2]]) * inv;
      return a;
    });
    return { v, o, out };
  }
  load(shots: Shot[]) {
    this.vecs = []; this.oarVecs = []; this.outs = [];
    for (const s of shots) {
      const r = this.shotVec(s);
      this.vecs.push(r.v); this.oarVecs.push(r.o); this.outs.push(r.out);
    }
    this.rebuild(shots);
  }
  /** recalculează suma tuturor contribuțiilor (după încărcare sau periodic, contra erorilor de rotunjire) */
  rebuild(shots: Shot[]) {
    const t = this.total;
    t.fill(0);
    for (let j = 0; j < shots.length; j++) this.addTo(this.vecs[j], shots[j].weight);
  }
  addTo(v: Float32Array, w: number) {
    if (w === 0) return;
    const t = this.total;
    for (let q = 0; q < this.n; q++) t[q] += w * v[q];
  }
  metrics(shots: Shot[]): OptMetrics {
    const t = this.total;
    let max = 0;
    for (let q = 0; q < this.n; q++) if (t[q] > max) max = t[q];
    const thr = (this.req.isodosePct / 100) * max;
    let piv = 0, tvPiv = 0, half = 0;
    const tg = this.req.target;
    for (let q = 0; q < this.n; q++) {
      const d = t[q];
      if (d >= thr) { piv++; if (tg[q]) tvPiv++; }
      if (d >= thr / 2) half++;
    }
    const coverage = this.nT ? tvPiv / this.nT : 0;
    const selectivity = piv ? tvPiv / piv : 0;
    const gradient = piv ? half / piv : 9;
    // timp relativ: Σ w_j/(output_j) / max  (∝ timpul total pentru o doză maximă dată)
    let time = 0;
    for (let j = 0; j < shots.length; j++) if (this.outs[j].focusOutput > 0) time += shots[j].weight / this.outs[j].focusOutput;
    const timeRel = max > 0 ? time / max : 99;
    const dmaxGy = this.req.rxDoseGy / (this.req.isodosePct / 100);
    const oar = this.req.oars.map((o, oi) => {
      const m = o.points.length / 3;
      let mx = 0, sum = 0;
      for (let q = 0; q < m; q++) {
        let d = 0;
        for (let j = 0; j < shots.length; j++) d += shots[j].weight * this.oarVecs[j][oi][q];
        if (d > mx) mx = d;
        sum += d;
      }
      const rel = o.tip === 'max' ? mx : m ? sum / m : 0;
      return { name: o.name, valueGy: max > 0 ? (rel / max) * dmaxGy : 0, limitGy: o.limitGy };
    });
    const w = this.req.weights;
    // acoperirea contează doar până la 98% (peste acest prag nu mai aduce beneficiu), apoi primează selectivitatea
    let J = w.coverage * Math.max(0, 0.98 - coverage) * 15 + w.selectivity * (1 - selectivity) * 2 +
      w.gradient * Math.max(0, gradient - 2.5) + (w.time * timeRel) / this.time0 * 0.1;
    for (const o of oar) if (o.valueGy > o.limitGy) J += w.oar * 2 * (o.valueGy / o.limitGy - 1) + w.oar * 0.2;
    return { coverage, selectivity, paddick: coverage * selectivity, gradient, timeRel, oar, objective: J };
  }
}

/** Blocare automată: pentru shot-urile apropiate de un OAR, blochează sectoarele care contribuie cel mai mult la doza în OAR. */
export function autoBlockSectors(shots: Shot[], oars: OptOAR[], head: HeadModel, K: KernelSet, nBlock: number, nearMm = 20): Shot[] {
  if (nBlock <= 0 || !oars.length) return shots;
  return shots.map((s) => {
    const contrib = new Float64Array(N_SECTORS);
    let near = false;
    const out = shotOutput(s, head, K);
    for (const o of oars) {
      const m = o.points.length / 3;
      for (let q = 0; q < m; q++) {
        const p: Vec3 = [o.points[3 * q], o.points[3 * q + 1], o.points[3 * q + 2]];
        if (Math.hypot(p[0] - s.pos[0], p[1] - s.pos[1], p[2] - s.pos[2]) > nearMm) continue;
        near = true;
        for (let sec = 0; sec < N_SECTORS; sec++) {
          if (!s.sectors[sec]) continue;
          const single: Shot = { ...s, sectors: s.sectors.map((c, x) => (x === sec ? c : 0)) };
          contrib[sec] += shotRateAt(single, out, K, p);
        }
      }
    }
    if (!near) return s;
    const order = [...contrib.keys()].sort((a, b) => contrib[b] - contrib[a]);
    const sectors = s.sectors.slice();
    for (let n = 0; n < Math.min(nBlock, 6) && contrib[order[n]] > 0; n++) sectors[order[n]] = 0;
    return { ...s, sectors };
  });
}

export function optimizePlan(
  req: OptimizeRequest, head: HeadModel, K: KernelSet, progress?: (p: number, text: string) => void,
): OptimizeResult {
  const log: string[] = [];
  const ev = new Evaluator(req, head, K);
  let before: OptMetrics | undefined;
  let shots: Shot[];
  if (req.startShots?.length) {
    shots = req.startShots.map((s) => ({ ...s, pos: [...s.pos] as Vec3, sectors: s.sectors.slice() }));
    ev.load(shots);
    ev.time0 = Math.max(1e-6, ev.metrics(shots).timeRel);
    before = ev.metrics(shots);
    log.push(`Pornesc de la planul existent (${shots.length} shot-uri).`);
  } else {
    shots = packShots(req);
    log.push(`Amplasare inițială: ${shots.length} shot-uri (${shots.map((s) => s.sectors[0]).join(', ')} mm).`);
    if (req.autoBlockSectors > 0) {
      shots = autoBlockSectors(shots, req.oars, head, K, req.autoBlockSectors);
      log.push(`Blocare automată: până la ${req.autoBlockSectors} sectoare la shot-urile de lângă organele la risc.`);
    }
    ev.load(shots);
    ev.time0 = Math.max(1e-6, ev.metrics(shots).timeRel);
  }
  let cur = ev.metrics(shots);
  log.push(`Obiectiv inițial ${cur.objective.toFixed(3)} (acoperire ${(cur.coverage * 100).toFixed(1)}%, selectivitate ${(cur.selectivity * 100).toFixed(1)}%).`);
  const tryChange = (j: number, mod: Shot | null): boolean => {
    const oldShot = shots[j], oldV = ev.vecs[j], oldO = ev.oarVecs[j], oldOut = ev.outs[j];
    if (mod === null) {
      if (shots.length <= 1) return false;
      shots.splice(j, 1); ev.vecs.splice(j, 1); ev.oarVecs.splice(j, 1); ev.outs.splice(j, 1);
      ev.addTo(oldV, -oldShot.weight);
      const m = ev.metrics(shots);
      if (m.objective < cur.objective - 1e-6) { cur = m; return true; }
      shots.splice(j, 0, oldShot); ev.vecs.splice(j, 0, oldV); ev.oarVecs.splice(j, 0, oldO); ev.outs.splice(j, 0, oldOut);
      ev.addTo(oldV, oldShot.weight);
      return false;
    }
    const geometryChanged = mod.pos !== oldShot.pos || mod.sectors !== oldShot.sectors;
    shots[j] = mod;
    if (geometryChanged) {
      const r = ev.shotVec(mod); ev.vecs[j] = r.v; ev.oarVecs[j] = r.o; ev.outs[j] = r.out;
      ev.addTo(oldV, -oldShot.weight); ev.addTo(r.v, mod.weight);
    } else ev.addTo(oldV, mod.weight - oldShot.weight);
    const m = ev.metrics(shots);
    if (m.objective < cur.objective - 1e-6) { cur = m; return true; }
    if (geometryChanged) { ev.addTo(ev.vecs[j], -mod.weight); ev.addTo(oldV, oldShot.weight); } else ev.addTo(oldV, oldShot.weight - mod.weight);
    shots[j] = oldShot; ev.vecs[j] = oldV; ev.oarVecs[j] = oldO; ev.outs[j] = oldOut;
    return false;
  };
  const distT = distanceInside(req.target, req.grid);
  const depthAt = (p: Vec3): number => {
    const g = req.grid;
    const i = Math.round((p[0] - g.origin[0]) / g.spacing[0]), j = Math.round((p[1] - g.origin[1]) / g.spacing[1]), k = Math.round((p[2] - g.origin[2]) / g.spacing[2]);
    if (i < 0 || j < 0 || k < 0 || i >= g.dims[0] || j >= g.dims[1] || k >= g.dims[2]) return 0;
    return distT[i + g.dims[0] * (j + g.dims[1] * k)];
  };
  const moves: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const runSweeps = (nSweeps: number, label: string) => {
  for (let sweep = 0; sweep < nSweeps; sweep++) {
    const step = sweep < nSweeps / 2 ? 1.0 : 0.5;
    let improved = 0;
    for (let j = 0; j < shots.length; j++) {
      progress?.((sweep + j / shots.length) / nSweeps, `${label} ${sweep + 1}/${nSweeps}, shot ${j + 1}/${shots.length}`);
      for (const f of [1.3, 0.77, 1.1, 0.91]) if (tryChange(j, { ...shots[j], weight: Math.min(4, Math.max(0.05, shots[j].weight * f)) })) improved++;
      for (const mv of moves) {
        const s = shots[j];
        if (tryChange(j, { ...s, pos: [s.pos[0] + mv[0] * step, s.pos[1] + mv[1] * step, s.pos[2] + mv[2] * step] })) improved++;
      }
      // schimbarea colimatorului: doar după prima trecere (când ponderile și pozițiile s-au așezat) și doar la mărimea vecină
      if (sweep >= 1 && sweep <= 3) {
        const s = shots[j];
        const cset = [...new Set(s.sectors.filter((c) => c))] as Collimator[];
        if (cset.length === 1) {
          const order: Collimator[] = [4, 8, 16];
          const at = order.indexOf(cset[0]);
          for (const c of [order[at - 1], order[at + 1]]) {
            if (!c || !req.collimators.includes(c)) continue;
            // un colimator mai mare e permis doar dacă izodoza lui de 50% încape (aprox.) în țintă în acel loc
            if (c > cset[0] && shotRadius(c) > 1.3 * depthAt(s.pos) + 0.5) continue;
            if (tryChange(j, { ...s, sectors: s.sectors.map((x) => (x ? c : 0)) })) { improved++; break; }
          }
        }
      }
    }
    if (sweep >= 1) for (let j = shots.length - 1; j >= 0; j--) if (tryChange(j, null)) { improved++; log.push('Un shot redundant a fost eliminat.'); }
    ev.rebuild(shots);
    cur = ev.metrics(shots);
    log.push(`${label} ${sweep + 1}: ${improved} îmbunătățiri, obiectiv ${cur.objective.toFixed(3)}.`);
    if (!improved && step === 0.5) break;
  }
  };
  runSweeps(req.sweeps, 'Rafinare');
  // repararea acoperirii: cât timp ținta e subdozată și mai sunt shot-uri disponibile, adaugă un shot mic în zona rece cea mai mare
  for (let rep = 0; rep < 4 && cur.coverage < 0.97 && shots.length < req.maxShots; rep++) {
    let max = 0;
    for (let q = 0; q < ev.n; q++) if (ev.total[q] > max) max = ev.total[q];
    const thr = (req.isodosePct / 100) * max;
    const cold = new Uint8Array(ev.n);
    for (let q = 0; q < ev.n; q++) cold[q] = req.target[q] && ev.total[q] < thr ? 1 : 0;
    const dc = distanceInside(cold, req.grid);
    let best = -1, bestD = 0;
    for (let q = 0; q < dc.length; q++) if (dc[q] > bestD) { bestD = dc[q]; best = q; }
    if (best < 0) break;
    const g = req.grid;
    const pos: Vec3 = [g.origin[0] + (best % g.dims[0]) * g.spacing[0], g.origin[1] + (Math.floor(best / g.dims[0]) % g.dims[1]) * g.spacing[1], g.origin[2] + Math.floor(best / (g.dims[0] * g.dims[1])) * g.spacing[2]];
    const c = [...req.collimators].sort((x, y) => x - y)[0];
    const add: Shot = { id: newId(), pos, sectors: all(c), weight: 0.6, gammaDeg: req.gammaDeg };
    shots.push(add);
    const r = ev.shotVec(add);
    ev.vecs.push(r.v); ev.oarVecs.push(r.o); ev.outs.push(r.out);
    ev.rebuild(shots);
    cur = ev.metrics(shots);
    log.push(`Acoperire insuficientă: adaug un shot de ${c} mm în zona subdozată (total ${shots.length}).`);
    runSweeps(2, 'Reparare');
  }
  // normalizează ponderile la maxim 1
  const wmax = Math.max(...shots.map((s) => s.weight));
  shots = shots.map((s) => ({ ...s, weight: +(s.weight / wmax).toFixed(3), pos: s.pos.map((x) => +x.toFixed(2)) as Vec3 }));
  ev.load(shots);
  const after = ev.metrics(shots);
  log.push(`Final: acoperire ${(after.coverage * 100).toFixed(1)}%, selectivitate ${(after.selectivity * 100).toFixed(1)}%, Paddick ${after.paddick.toFixed(2)}, gradient ${after.gradient.toFixed(2)}.`);
  progress?.(1, 'Gata');
  return { shots, before, after, log };
}
