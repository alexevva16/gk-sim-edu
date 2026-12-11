/**
 * Motorul de doză GK-Sim Edu – model „TMR-like” pentru mediu omogen (apă).
 *
 * Pentru fiecare fascicul i (sursă Co-60 → focar), rata de doză relativă într-un punct aflat la
 * distanța axială a (spre sursă) și radială ρ față de focar este
 *
 *   k_i = OF_inel · exp(−μ0·(d_i − 80 mm)) · exp(μ0·a) · (V_i/(V_i − a))² · P_c(ρ · S_i/(S_i − a))
 *
 * (forma publicată de Mamalui-Hunter et al., JACMP 2013, ec. 1, pentru algoritmul TMR clasic), unde
 * d_i = adâncimea focarului pe direcția fasciculului, V_i = distanța virtuală sursă–focar,
 * S_i = distanța sursă–focar, P_c = profilul radial al fasciculului pentru colimatorul c.
 * Suma este normalizată astfel încât 8 sectoare de 16 mm, în centrul sferei de 80 mm, dau 1,0
 * (= rata de doză de calibrare).
 *
 * Pentru viteză, suma celor 24 de fascicule ale unui sector se precalculează ca nucleu 3D
 * („kernel”) per colimator; celelalte sectoare se obțin prin rotații de 45° în jurul axei Z,
 * iar atenuarea până la focar se aplică pe sector (media celor 24 de fascicule).
 * Limitări: vezi README (fără heterogenități, fără build-up, nucleu trunchiat la o sferă).
 */
import {
  BEAM_FIT, type BeamFit, CALIBRATION_DEPTH_MM, type Collimator, COLLIMATORS, MU_WATER_PER_MM, N_SECTORS,
  RING_OUTPUT, RING_SFD, RING_VIRTUAL_SFD, SOURCES_PER_RING_PER_SECTOR,
} from './physics';
import type { Grid, Vec3 } from './volume';

export type SectorSetting = Collimator | 0; // 0 = sector blocat

export interface Shot {
  id: string;
  /** poziția focarului în mm pacient (grila imaginii) */
  pos: Vec3;
  sectors: SectorSetting[]; // 8 valori
  weight: number;
  gammaDeg: number; // 70 | 90 | 110
}

export interface Beam { dir: Vec3; ring: number }

export function erf(x: number): number {
  const s = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return s * y;
}

/** Profilul radial al unui fascicul: top-hat (lățime w) ⊗ gaussiană (σ), normalizat la 1 pe ax. */
export function beamProfile(rho: number, fit: BeamFit): number {
  const k = 1 / (fit.sigma * Math.SQRT2);
  const h = fit.width / 2;
  return (erf((h + rho) * k) + erf((h - rho) * k)) / (2 * erf(h * k));
}

/** Cele 24 de fascicule ale sectorului 0 (azimut 0–45°), în sistemul mașinii (Z = axa unității). */
export function sectorBeams(fit: BeamFit): Beam[] {
  const beams: Beam[] = [];
  for (let ring = 0; ring < 5; ring++) {
    const lat = ((fit.latMin + ((fit.latMax - fit.latMin) * ring) / 4) * Math.PI) / 180;
    const n = SOURCES_PER_RING_PER_SECTOR[ring];
    for (let m = 0; m < n; m++) {
      const phi = (((m + 0.5) * 45) / n) * (Math.PI / 180);
      beams.push({ dir: [Math.cos(lat) * Math.cos(phi), Math.cos(lat) * Math.sin(phi), Math.sin(lat)], ring });
    }
  }
  return beams;
}

/** Normalizare: 8 sectoare de 16 mm la focar, la adâncimea de calibrare → 1. */
export const BEAM_NORM =
  1 / (N_SECTORS * SOURCES_PER_RING_PER_SECTOR.reduce((s, n, r) => s + n * RING_OUTPUT[16][r], 0));

function rotZ(v: Vec3, ang: number): Vec3 {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
}
function rotX(v: Vec3, ang: number): Vec3 {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]];
}
const SECTOR_ANGLE = Math.PI / 4;
export function gammaTilt(gammaDeg: number): number {
  return ((gammaDeg - 90) * Math.PI) / 180;
}

/** Direcția (focar → sursă) în sistemul pacientului pentru un fascicul din sectorul s. */
export function beamDirPatient(b: Beam, sector: number, gammaDeg: number): Vec3 {
  return rotX(rotZ(b.dir, sector * SECTOR_ANGLE), gammaTilt(gammaDeg));
}

/** Contribuția relativă a unui sector (colimator c) în punctul r (mm, sistemul sectorului 0), fără atenuarea până la focar. */
export function sectorDoseDirect(c: Collimator, r: Vec3, fit: BeamFit = BEAM_FIT[c], beams = sectorBeams(fit)): number {
  let sum = 0;
  const r2 = r[0] * r[0] + r[1] * r[1] + r[2] * r[2];
  for (const b of beams) {
    const a = r[0] * b.dir[0] + r[1] * b.dir[1] + r[2] * b.dir[2];
    const rho = Math.sqrt(Math.max(0, r2 - a * a));
    const S = RING_SFD[c][b.ring], V = RING_VIRTUAL_SFD[c][b.ring];
    const inv = V / (V - a);
    sum += RING_OUTPUT[c][b.ring] * Math.exp(MU_WATER_PER_MM * a) * inv * inv * beamProfile((rho * S) / (S - a), fit);
  }
  return sum * BEAM_NORM;
}

/** Rata de doză relativă a unui shot complet (toate sectoarele la fel), calcul direct – pentru teste/ajustare. */
export function shotDoseDirect(c: Collimator, r: Vec3, fit: BeamFit = BEAM_FIT[c]): number {
  const beams = sectorBeams(fit);
  let sum = 0;
  for (let s = 0; s < N_SECTORS; s++) sum += sectorDoseDirect(c, rotZ(r, -s * SECTOR_ANGLE), fit, beams);
  return sum;
}

// ---------------------------------------------------------------- nuclee precalculate
export interface Kernel {
  collimator: Collimator;
  h: number; // pasul grilei, mm
  n: number; // voxeli pe axă (impar)
  half: number; // raza de valabilitate, mm
  data: Float32Array;
}

const KERNEL_SPEC: Record<Collimator, { half: number; h: number }> = {
  4: { half: 30, h: 0.5 },
  8: { half: 36, h: 0.5 },
  16: { half: 50, h: 1.0 },
};

export function buildKernel(c: Collimator, fit: BeamFit = BEAM_FIT[c]): Kernel {
  const { half, h } = KERNEL_SPEC[c];
  const m = Math.round(half / h);
  const n = 2 * m + 1;
  const data = new Float32Array(n * n * n);
  const beams = sectorBeams(fit);
  // tabel de căutare pentru profil
  const dr = 0.02, nLut = Math.ceil((half * 2.2) / dr) + 2;
  const lut = new Float32Array(nLut);
  for (let q = 0; q < nLut; q++) lut[q] = beamProfile(q * dr, fit);
  const nb = beams.length;
  const bx = new Float64Array(nb), by = new Float64Array(nb), bz = new Float64Array(nb);
  const bS = new Float64Array(nb), bV = new Float64Array(nb), bO = new Float64Array(nb);
  beams.forEach((b, q) => {
    bx[q] = b.dir[0]; by[q] = b.dir[1]; bz[q] = b.dir[2];
    bS[q] = RING_SFD[c][b.ring]; bV[q] = RING_VIRTUAL_SFD[c][b.ring]; bO[q] = RING_OUTPUT[c][b.ring] * BEAM_NORM;
  });
  let p = 0;
  for (let k = -m; k <= m; k++) {
    const z = k * h;
    for (let j = -m; j <= m; j++) {
      const y = j * h;
      for (let i = -m; i <= m; i++, p++) {
        const x = i * h;
        const r2 = x * x + y * y + z * z;
        if (r2 > (half + h) * (half + h)) continue;
        let sum = 0;
        for (let q = 0; q < nb; q++) {
          const a = x * bx[q] + y * by[q] + z * bz[q];
          const rho = (Math.sqrt(Math.max(0, r2 - a * a)) * bS[q]) / (bS[q] - a);
          const t = rho / dr;
          const t0 = t | 0;
          if (t0 >= nLut - 1) continue;
          const prof = lut[t0] + (lut[t0 + 1] - lut[t0]) * (t - t0);
          if (prof < 1e-7) continue;
          const inv = bV[q] / (bV[q] - a);
          sum += bO[q] * Math.exp(MU_WATER_PER_MM * a) * inv * inv * prof;
        }
        data[p] = sum;
      }
    }
  }
  return { collimator: c, h, n, half, data };
}

export type KernelSet = Record<Collimator, Kernel>;
export function buildKernels(): KernelSet {
  const out = {} as KernelSet;
  for (const c of COLLIMATORS) out[c] = buildKernel(c);
  return out;
}

/** Eșantionare triliniară a nucleului în punctul r (sistemul sectorului 0). */
export function sampleKernel(k: Kernel, x: number, y: number, z: number): number {
  if (x * x + y * y + z * z > k.half * k.half) return 0;
  const m = (k.n - 1) / 2, n = k.n;
  const fx = x / k.h + m, fy = y / k.h + m, fz = z / k.h + m;
  let i0 = fx | 0, j0 = fy | 0, k0 = fz | 0;
  if (i0 > n - 2) i0 = n - 2;
  if (j0 > n - 2) j0 = n - 2;
  if (k0 > n - 2) k0 = n - 2;
  const tx = fx - i0, ty = fy - j0, tz = fz - k0;
  const d = k.data, o = i0 + n * (j0 + n * k0), nn = n * n;
  const c00 = d[o] + (d[o + 1] - d[o]) * tx;
  const c10 = d[o + n] + (d[o + n + 1] - d[o + n]) * tx;
  const c01 = d[o + nn] + (d[o + nn + 1] - d[o + nn]) * tx;
  const c11 = d[o + nn + n] + (d[o + nn + n + 1] - d[o + nn + n]) * tx;
  const c0 = c00 + (c10 - c00) * ty, c1 = c01 + (c11 - c01) * ty;
  return c0 + (c1 - c0) * tz;
}

// ---------------------------------------------------------------- modelul capului (adâncimi)
export type HeadModel =
  | { kind: 'none' }
  | { kind: 'ellipsoid'; center: Vec3; semiAxes: Vec3 }
  | { kind: 'mask'; grid: Grid; mask: Uint8Array };

export function spherePhantom(center: Vec3, radius = 80): HeadModel {
  return { kind: 'ellipsoid', center, semiAxes: [radius, radius, radius] };
}

export function isInsideHead(head: HeadModel, p: Vec3): boolean {
  if (head.kind === 'none') return true;
  if (head.kind === 'ellipsoid') {
    const x = (p[0] - head.center[0]) / head.semiAxes[0];
    const y = (p[1] - head.center[1]) / head.semiAxes[1];
    const z = (p[2] - head.center[2]) / head.semiAxes[2];
    return x * x + y * y + z * z <= 1;
  }
  const g = head.grid;
  const i = Math.round((p[0] - g.origin[0]) / g.spacing[0]);
  const j = Math.round((p[1] - g.origin[1]) / g.spacing[1]);
  const k = Math.round((p[2] - g.origin[2]) / g.spacing[2]);
  if (i < 0 || j < 0 || k < 0 || i >= g.dims[0] || j >= g.dims[1] || k >= g.dims[2]) return false;
  return head.mask[i + g.dims[0] * (j + g.dims[1] * k)] !== 0;
}

/** Adâncimea (mm) de la suprafața capului până la focar, pe direcția `dir` (focar → sursă). */
export function depthToSurface(head: HeadModel, focus: Vec3, dir: Vec3): number {
  if (head.kind === 'none') return CALIBRATION_DEPTH_MM;
  if (head.kind === 'ellipsoid') {
    const s = head.semiAxes;
    const o: Vec3 = [(focus[0] - head.center[0]) / s[0], (focus[1] - head.center[1]) / s[1], (focus[2] - head.center[2]) / s[2]];
    const d: Vec3 = [dir[0] / s[0], dir[1] / s[1], dir[2] / s[2]];
    const A = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const B = 2 * (o[0] * d[0] + o[1] * d[1] + o[2] * d[2]);
    const C = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - 1;
    const disc = B * B - 4 * A * C;
    if (disc <= 0) return 0;
    return Math.max(0, (-B + Math.sqrt(disc)) / (2 * A));
  }
  // mască: mers pe rază cu pas de 1 mm; ultima poziție aflată în interior
  let last = 0;
  const p: Vec3 = [0, 0, 0];
  for (let t = 0; t <= 260; t += 1) {
    p[0] = focus[0] + dir[0] * t; p[1] = focus[1] + dir[1] * t; p[2] = focus[2] + dir[2] * t;
    if (isInsideHead(head, p)) last = t;
  }
  return last;
}

// ---------------------------------------------------------------- doza unui plan
export interface ShotOutput {
  /** factorul de atenuare mediu pe fiecare sector, exp(−μ(d−80)) ponderat cu factorii de output */
  sectorFactor: number[];
  /** rata de doză relativă la focar (raportată la rata de calibrare) */
  focusOutput: number;
  /** adâncimea medie a focarului (mm) */
  meanDepth: number;
}

const beamCache = new Map<Collimator, Beam[]>();
function beamsFor(c: Collimator): Beam[] {
  let b = beamCache.get(c);
  if (!b) { b = sectorBeams(BEAM_FIT[c]); beamCache.set(c, b); }
  return b;
}

export function shotOutput(shot: Shot, head: HeadModel, kernels: KernelSet): ShotOutput {
  const sectorFactor: number[] = [];
  let focusOutput = 0, depthSum = 0, depthN = 0;
  for (let s = 0; s < N_SECTORS; s++) {
    const c = shot.sectors[s];
    if (!c) { sectorFactor.push(0); continue; }
    let num = 0, den = 0;
    for (const b of beamsFor(c)) {
      const d = depthToSurface(head, shot.pos, beamDirPatient(b, s, shot.gammaDeg));
      const w = RING_OUTPUT[c][b.ring];
      num += w * Math.exp(-MU_WATER_PER_MM * (d - CALIBRATION_DEPTH_MM));
      den += w;
      depthSum += d; depthN++;
    }
    const f = num / den;
    sectorFactor.push(f);
    focusOutput += f * sampleKernel(kernels[c], 0, 0, 0);
  }
  return { sectorFactor, focusOutput, meanDepth: depthN ? depthSum / depthN : 0 };
}

/** Rata de doză relativă a unui shot într-un punct (mm pacient), raportată la rata de calibrare. */
export function shotRateAt(shot: Shot, out: ShotOutput, kernels: KernelSet, p: Vec3): number {
  const tilt = -gammaTilt(shot.gammaDeg);
  const r0 = rotX([p[0] - shot.pos[0], p[1] - shot.pos[1], p[2] - shot.pos[2]], tilt);
  let sum = 0;
  for (let s = 0; s < N_SECTORS; s++) {
    const c = shot.sectors[s];
    if (!c) continue;
    const r = rotZ(r0, -s * SECTOR_ANGLE);
    sum += out.sectorFactor[s] * sampleKernel(kernels[c], r[0], r[1], r[2]);
  }
  return sum;
}

/** Adaugă în `acc` contribuția unui shot: scale · rata relativă, pe toată grila de doză. */
export function addShotDose(acc: Float32Array, grid: Grid, shot: Shot, out: ShotOutput, kernels: KernelSet, scale: number): void {
  const [nx, ny, nz] = grid.dims;
  const tilt = -gammaTilt(shot.gammaDeg);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  for (let s = 0; s < N_SECTORS; s++) {
    const c = shot.sectors[s];
    if (!c) continue;
    const kern = kernels[c];
    const f = out.sectorFactor[s] * scale;
    if (f === 0) continue;
    const half = kern.half, half2 = half * half;
    const ang = -s * SECTOR_ANGLE;
    const cz = Math.cos(ang), sz = Math.sin(ang);
    // M = Rz(ang) · Rx(tilt)
    const m00 = cz, m01 = -sz * ct, m02 = sz * st;
    const m10 = sz, m11 = cz * ct, m12 = -cz * st;
    const m20 = 0, m21 = st, m22 = ct;
    const i0 = Math.max(0, Math.ceil((shot.pos[0] - half - grid.origin[0]) / grid.spacing[0]));
    const i1 = Math.min(nx - 1, Math.floor((shot.pos[0] + half - grid.origin[0]) / grid.spacing[0]));
    const j0 = Math.max(0, Math.ceil((shot.pos[1] - half - grid.origin[1]) / grid.spacing[1]));
    const j1 = Math.min(ny - 1, Math.floor((shot.pos[1] + half - grid.origin[1]) / grid.spacing[1]));
    const k0 = Math.max(0, Math.ceil((shot.pos[2] - half - grid.origin[2]) / grid.spacing[2]));
    const k1 = Math.min(nz - 1, Math.floor((shot.pos[2] + half - grid.origin[2]) / grid.spacing[2]));
    const n = kern.n, nn = n * n, mid = (n - 1) / 2, invh = 1 / kern.h, d = kern.data;
    for (let k = k0; k <= k1; k++) {
      const pz = grid.origin[2] + k * grid.spacing[2] - shot.pos[2];
      for (let j = j0; j <= j1; j++) {
        const py = grid.origin[1] + j * grid.spacing[1] - shot.pos[1];
        const yz2 = py * py + pz * pz;
        if (yz2 > half2) continue;
        const row = nx * (j + ny * k);
        for (let i = i0; i <= i1; i++) {
          const px = grid.origin[0] + i * grid.spacing[0] - shot.pos[0];
          if (px * px + yz2 > half2) continue;
          const fx = (m00 * px + m01 * py + m02 * pz) * invh + mid;
          const fy = (m10 * px + m11 * py + m12 * pz) * invh + mid;
          const fz = (m20 * px + m21 * py + m22 * pz) * invh + mid;
          let a = fx | 0, b = fy | 0, e = fz | 0;
          if (a > n - 2) a = n - 2;
          if (b > n - 2) b = n - 2;
          if (e > n - 2) e = n - 2;
          const tx = fx - a, ty = fy - b, tz = fz - e;
          const o = a + n * (b + n * e);
          const c00 = d[o] + (d[o + 1] - d[o]) * tx;
          const c10 = d[o + n] + (d[o + n + 1] - d[o + n]) * tx;
          const c01 = d[o + nn] + (d[o + nn + 1] - d[o + nn]) * tx;
          const c11 = d[o + nn + n] + (d[o + nn + n + 1] - d[o + nn + n]) * tx;
          const c0 = c00 + (c10 - c00) * ty, c1 = c01 + (c11 - c01) * ty;
          acc[row + i] += f * (c0 + (c1 - c0) * tz);
        }
      }
    }
  }
}

export interface PlanDose {
  /** doza relativă: Σ_j w_j · rata_j(p)/rata_j(focar_j) */
  rel: Float32Array;
  max: number;
  maxIndex: number;
  outputs: ShotOutput[];
}

export function computePlanDose(grid: Grid, shots: Shot[], head: HeadModel, kernels: KernelSet): PlanDose {
  const rel = new Float32Array(grid.dims[0] * grid.dims[1] * grid.dims[2]);
  const outputs = shots.map((s) => shotOutput(s, head, kernels));
  shots.forEach((s, q) => {
    if (s.weight > 0 && outputs[q].focusOutput > 0) addShotDose(rel, grid, s, outputs[q], kernels, s.weight / outputs[q].focusOutput);
  });
  let max = 0, maxIndex = 0;
  for (let q = 0; q < rel.length; q++) if (rel[q] > max) { max = rel[q]; maxIndex = q; }
  return { rel, max, maxIndex, outputs };
}

export interface Prescription {
  /** doza de prescripție totală (Gy) la izodoza `isodosePct` */
  doseGy: number;
  isodosePct: number;
  fractions: number;
}

export function maxDoseGy(rx: Prescription): number {
  return rx.doseGy / (rx.isodosePct / 100);
}

/**
 * Timpii de iradiere (minute, pe fracțiune) pentru fiecare shot.
 * D(p) = Dmax · rel(p)/relMax, iar shot-ul j livrează la focarul propriu Dmax·w_j/relMax
 * cu rata focusOutput_j · rataCalibrare.
 */
export function shotTimesMin(
  shots: Shot[], outputs: ShotOutput[], relMax: number, rx: Prescription, doseRateGyMin: number,
): number[] {
  const perFraction = maxDoseGy(rx) / Math.max(1, rx.fractions);
  return shots.map((s, q) =>
    relMax > 0 && outputs[q].focusOutput > 0 ? (perFraction * s.weight) / (relMax * outputs[q].focusOutput * doseRateGyMin) : 0,
  );
}

/** Grilă de doză izotropă care acoperă un paralelipiped [lo, hi] (mm pacient). */
export function makeDoseGrid(lo: Vec3, hi: Vec3, res: number): Grid {
  const dims: Vec3 = [0, 0, 0];
  for (let a = 0; a < 3; a++) dims[a] = Math.max(2, Math.ceil((hi[a] - lo[a]) / res) + 1);
  return { dims, spacing: [res, res, res], origin: [lo[0], lo[1], lo[2]] };
}

/** Profil pe o linie: FWHM și penumbra 80–20% (mm) ale unei funcții 1D simetrice f(x), x ≥ 0. */
export function profileWidths(f: (x: number) => number, maxX: number, step = 0.01): { fwhm: number; pen: number } {
  const f0 = f(0);
  const cross = (level: number) => {
    let prev = f0;
    for (let x = step; x <= maxX; x += step) {
      const v = f(x);
      if (v <= level * f0) return x - step + (step * (prev - level * f0)) / (prev - v);
      prev = v;
    }
    return maxX;
  };
  return { fwhm: 2 * cross(0.5), pen: cross(0.2) - cross(0.8) };
}
