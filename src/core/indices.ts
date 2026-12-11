/**
 * Indici de calitate ai planului și histograme doză-volum.
 *
 * Definiții (referințe în README):
 *  - Acoperire  = TV_PIV / TV
 *  - Selectivitate = TV_PIV / PIV
 *  - Indicele de conformitate Paddick = TV_PIV² / (TV · PIV)        (Paddick 2000)
 *  - Indicele de gradient = V(50% din doza de prescripție) / PIV      (Paddick & Lippitz 2006)
 *  - Indicele de conformitate RTOG (PITV) = PIV / TV                  (Shaw et al. 1993)
 * unde TV = volumul țintei, PIV = volumul izodozei de prescripție,
 * TV_PIV = volumul țintei acoperit de izodoza de prescripție.
 */
import { type Grid, type Vec3, sampleTrilinear, voxelVolumeMm3 } from './volume';

export interface PlanIndices {
  tvCc: number;
  pivCc: number;
  tvPivCc: number;
  coverage: number;
  selectivity: number;
  paddickCI: number;
  gradientIndex: number;
  rtogCI: number;
  /** volumul izodozei de jumătate din prescripție, cm³ */
  halfPivCc: number;
}

export interface MaskOnGrid {
  mask: Uint8Array;
  grid: Grid;
}

/** Indicii pornind direct de la volume (cm³) – util pentru teste cu rezultat cunoscut. */
export function indicesFromVolumes(tv: number, piv: number, tvPiv: number, halfPiv: number): PlanIndices {
  return {
    tvCc: tv,
    pivCc: piv,
    tvPivCc: tvPiv,
    halfPivCc: halfPiv,
    coverage: tv > 0 ? tvPiv / tv : 0,
    selectivity: piv > 0 ? tvPiv / piv : 0,
    paddickCI: tv > 0 && piv > 0 ? (tvPiv * tvPiv) / (tv * piv) : 0,
    gradientIndex: piv > 0 ? halfPiv / piv : 0,
    rtogCI: tv > 0 ? piv / tv : 0,
  };
}

/** Doza în fiecare voxel al unei măști (mască pe grila imaginii, doză pe grila de doză). */
export function dosesInMask(m: MaskOnGrid, dose: Float32Array, doseGrid: Grid): Float32Array {
  const [nx, ny, nz] = m.grid.dims;
  let n = 0;
  for (let q = 0; q < m.mask.length; q++) if (m.mask[q]) n++;
  const out = new Float32Array(n);
  let c = 0;
  const p: Vec3 = [0, 0, 0];
  for (let k = 0; k < nz; k++) {
    p[2] = m.grid.origin[2] + k * m.grid.spacing[2];
    for (let j = 0; j < ny; j++) {
      p[1] = m.grid.origin[1] + j * m.grid.spacing[1];
      const row = nx * (j + ny * k);
      for (let i = 0; i < nx; i++) {
        if (!m.mask[row + i]) continue;
        p[0] = m.grid.origin[0] + i * m.grid.spacing[0];
        out[c++] = sampleTrilinear(dose, doseGrid, p);
      }
    }
  }
  return out;
}

/** Volumul (cm³) din grila de doză cu doza ≥ prag. */
export function volumeAboveCc(dose: Float32Array, doseGrid: Grid, threshold: number): number {
  let n = 0;
  for (let q = 0; q < dose.length; q++) if (dose[q] >= threshold) n++;
  return (n * voxelVolumeMm3(doseGrid)) / 1000;
}

export function computeIndices(
  target: MaskOnGrid,
  dose: Float32Array,
  doseGrid: Grid,
  prescriptionDose: number,
): PlanIndices {
  const dT = dosesInMask(target, dose, doseGrid);
  const vox = voxelVolumeMm3(target.grid) / 1000;
  let cov = 0;
  for (let q = 0; q < dT.length; q++) if (dT[q] >= prescriptionDose) cov++;
  const tv = dT.length * vox;
  const tvPiv = cov * vox;
  const piv = volumeAboveCc(dose, doseGrid, prescriptionDose);
  const half = volumeAboveCc(dose, doseGrid, prescriptionDose / 2);
  return indicesFromVolumes(tv, piv, tvPiv, half);
}

export interface DVH {
  /** marginile binurilor de doză (Gy), lungime n+1 */
  doseGy: Float32Array;
  /** volum cumulativ relativ (0..1) cu doza ≥ doseGy[i] */
  volumeFrac: Float32Array;
  volumeCc: number;
  minGy: number;
  maxGy: number;
  meanGy: number;
}

export function computeDVH(doses: Float32Array, voxelCc: number, maxDose: number, bins = 200): DVH {
  const hist = new Float64Array(bins + 1);
  let min = Infinity, max = 0, sum = 0;
  const top = maxDose > 0 ? maxDose : 1;
  for (let q = 0; q < doses.length; q++) {
    const d = doses[q];
    if (d < min) min = d;
    if (d > max) max = d;
    sum += d;
    hist[Math.min(bins, Math.floor((d / top) * bins))]++;
  }
  const doseGy = new Float32Array(bins + 1);
  const volumeFrac = new Float32Array(bins + 1);
  let acc = 0;
  for (let b = bins; b >= 0; b--) {
    acc += hist[b];
    volumeFrac[b] = doses.length ? acc / doses.length : 0;
    doseGy[b] = (b / bins) * top;
  }
  return {
    doseGy,
    volumeFrac,
    volumeCc: doses.length * voxelCc,
    minGy: doses.length ? min : 0,
    maxGy: max,
    meanGy: doses.length ? sum / doses.length : 0,
  };
}

/** Doza minimă primită de cele mai „fierbinți” `cc` cm³ (ex. D0.035cc). */
export function doseAtVolumeCc(doses: Float32Array, voxelCc: number, cc: number): number {
  if (!doses.length) return 0;
  const sorted = Float32Array.from(doses).sort();
  const n = Math.max(1, Math.round(cc / voxelCc));
  return sorted[Math.max(0, sorted.length - n)];
}

/** Volumul (cm³) dintr-un set de doze cu doza ≥ prag. */
export function volumeAtDoseCc(doses: Float32Array, voxelCc: number, threshold: number): number {
  let n = 0;
  for (let q = 0; q < doses.length; q++) if (doses[q] >= threshold) n++;
  return n * voxelCc;
}

/** Coeficientul Dice între două măști de aceeași dimensiune. */
export function dice(a: Uint8Array, b: Uint8Array): number {
  let inter = 0, na = 0, nb = 0;
  for (let q = 0; q < a.length; q++) {
    if (a[q]) na++;
    if (b[q]) nb++;
    if (a[q] && b[q]) inter++;
  }
  return na + nb > 0 ? (2 * inter) / (na + nb) : 1;
}

/**
 * Doza biologic efectivă: BED = n·d·(1 + d/(α/β)).
 * Folosită la fracționare pentru conversia constrângerilor (vezi README).
 */
export function bed(nFractions: number, dosePerFraction: number, alphaBeta: number): number {
  return nFractions * dosePerFraction * (1 + dosePerFraction / alphaBeta);
}

/** Doza totală în n fracțiuni izoefectivă cu o doză unică D1 (model liniar-pătratic). */
export function isoeffectiveTotalDose(singleDose: number, nFractions: number, alphaBeta: number): number {
  if (nFractions <= 1) return singleDose;
  const B = bed(1, singleDose, alphaBeta);
  // n·d·(1+d/ab) = B → d = (-1 + sqrt(1 + 4B/(n·ab))) · ab/2
  const d = ((-1 + Math.sqrt(1 + (4 * B) / (nFractions * alphaBeta))) * alphaBeta) / 2;
  return d * nFractions;
}
