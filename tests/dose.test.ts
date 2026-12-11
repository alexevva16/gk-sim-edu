import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildKernels, computePlanDose, type KernelSet, makeDoseGrid, maxDoseGy, profileWidths, type Shot, shotOutput,
  shotRateAt, shotTimesMin, spherePhantom, shotDoseDirect,
} from '../src/core/dose';
import {
  CO60_HALF_LIFE_YEARS, type Collimator, COLLIMATORS, DAYS_PER_YEAR, decayFactor, MU_WATER_PER_MM, OUTPUT_FACTOR,
  REFERENCE_PROFILES, RING_OUTPUT, SOURCES_PER_RING_PER_SECTOR,
} from '../src/core/physics';
import { computeIndices } from '../src/core/indices';
import type { Vec3 } from '../src/core/volume';

let K: KernelSet;
beforeAll(() => { K = buildKernels(); }, 120000);

const C: Vec3 = [100, 100, 100];
const shot = (c: Collimator | 0, pos: Vec3 = C, sectors?: (Collimator | 0)[]): Shot => ({
  id: 's', pos, sectors: sectors ?? Array(8).fill(c), weight: 1, gammaDeg: 90,
});

describe('date fizice', () => {
  it('factorii de output pe inel reproduc factorii globali publicați (0,814 / 0,900)', () => {
    const tot = (c: Collimator) => SOURCES_PER_RING_PER_SECTOR.reduce((s, n, r) => s + n * RING_OUTPUT[c][r], 0);
    expect(tot(4) / tot(16)).toBeCloseTo(OUTPUT_FACTOR[4], 2);
    expect(tot(8) / tot(16)).toBeCloseTo(OUTPUT_FACTOR[8], 2);
  });
  it('dezintegrarea Co-60: jumătate după un timp de înjumătățire', () => {
    const t0 = new Date('2020-01-01T00:00:00Z');
    const t1 = new Date(t0.getTime() + CO60_HALF_LIFE_YEARS * DAYS_PER_YEAR * 86400000);
    expect(decayFactor(t0, t1)).toBeCloseTo(0.5, 6);
    expect(decayFactor(t0, t0)).toBe(1);
  });
});

describe('un singur shot în fantomul sferic omogen (rază 80 mm)', () => {
  const phantom = spherePhantom(C, 80);
  it('rata de doză la focar = rata de calibrare × factorul de output', () => {
    for (const c of COLLIMATORS) {
      const o = shotOutput(shot(c), phantom, K);
      expect(o.meanDepth).toBeCloseTo(80, 6);
      expect(o.focusOutput).toBeCloseTo(OUTPUT_FACTOR[c], 2);
    }
  });
  it('FWHM și penumbra reproduc valorile de referință publicate (toleranță 0,3 mm)', () => {
    for (const c of COLLIMATORS) {
      const s = shot(c), o = shotOutput(s, phantom, K), r = REFERENCE_PROFILES[c];
      const f = (d: Vec3) => (t: number) => shotRateAt(s, o, K, [C[0] + d[0] * t, C[1] + d[1] * t, C[2] + d[2] * t]);
      const x = profileWidths(f([1, 0, 0]), c * 2.4), y = profileWidths(f([0, 1, 0]), c * 2.4);
      const zp = profileWidths(f([0, 0, 1]), c * 2.4), zm = profileWidths(f([0, 0, -1]), c * 2.4);
      expect(Math.abs(x.fwhm - r.fwhmXY)).toBeLessThan(0.3);
      expect(Math.abs(y.fwhm - r.fwhmXY)).toBeLessThan(0.3);
      expect(Math.abs((zp.fwhm + zm.fwhm) / 2 - r.fwhmZ)).toBeLessThan(0.3);
      expect(Math.abs(x.pen - r.penXY)).toBeLessThan(0.3);
      expect(Math.abs((zp.pen + zm.pen) / 2 - r.penZ)).toBeLessThan(0.3);
    }
  });
  it('nucleul precalculat coincide cu sumarea directă a fasciculelor (< 1% din maxim)', () => {
    const s = shot(8), o = shotOutput(s, phantom, K);
    for (const d of [[0, 0, 0], [3, 1, -2], [6, -4, 3], [0, 10, 0], [-12, 5, 7]] as Vec3[]) {
      const direct = shotDoseDirect(8, d);
      const viaKernel = shotRateAt(s, o, K, [C[0] + d[0], C[1] + d[1], C[2] + d[2]]);
      expect(Math.abs(direct - viaKernel)).toBeLessThan(0.01 * OUTPUT_FACTOR[8]);
    }
  });
  it('atenuarea: un focar cu 20 mm mai aproape de suprafață are output mai mare cu ~exp(μ·Δd) pe fasciculele afectate', () => {
    const shallow = shotOutput(shot(16), spherePhantom(C, 60), K);
    expect(shallow.focusOutput).toBeCloseTo(Math.exp(MU_WATER_PER_MM * 20), 2);
  });
  it('blocarea a 4 sectoare din 8 înjumătățește rata de doză la focar', () => {
    const o = shotOutput(shot(16, C, [16, 0, 16, 0, 16, 0, 16, 0]), phantom, K);
    expect(o.focusOutput).toBeCloseTo(0.5, 2);
  });
  it('timpul de iradiere: 12 Gy la 50% cu 3 Gy/min, shot de 16 mm → Dmax 24 Gy în 8 min', () => {
    const s = shot(16);
    const grid = makeDoseGrid([70, 70, 70], [130, 130, 130], 1);
    const pd = computePlanDose(grid, [s], phantom, K);
    // maximul este ușor deplasat spre surse (inversul pătratului distanței + atenuare): ≤ 2% peste valoarea din focar
    expect(pd.max).toBeGreaterThanOrEqual(0.999);
    expect(pd.max).toBeLessThan(1.02);
    const rx = { doseGy: 12, isodosePct: 50, fractions: 1 };
    expect(maxDoseGy(rx)).toBe(24);
    const t = shotTimesMin([s], pd.outputs, pd.max, rx, 3.0);
    expect(t[0] * pd.max).toBeCloseTo(8, 2);
    // după un timp de înjumătățire timpul se dublează
    expect(shotTimesMin([s], pd.outputs, pd.max, rx, 1.5)[0]).toBeCloseTo(2 * t[0], 6);
  });
  it('indicii pentru o țintă sferică = volumul izodozei de 50% a unui shot de 8 mm: acoperire, selectivitate, Paddick ≈ 1', () => {
    const s = shot(8);
    const grid = makeDoseGrid([75, 75, 75], [125, 125, 125], 0.5);
    const pd = computePlanDose(grid, [s], phantom, K);
    const target = new Uint8Array(pd.rel.length);
    for (let q = 0; q < target.length; q++) target[q] = pd.rel[q] >= 0.5 * pd.max ? 1 : 0;
    const ix = computeIndices({ mask: target, grid }, pd.rel, grid, 0.5 * pd.max);
    expect(ix.coverage).toBeCloseTo(1, 6);
    expect(ix.selectivity).toBeCloseTo(1, 6);
    expect(ix.paddickCI).toBeCloseTo(1, 6);
    expect(ix.rtogCI).toBeCloseTo(1, 6);
    // volumul izodozei de 50%: elipsoid cu axele ≈ FWHM (11,06 × 11,06 × 9,80 mm) → ~0,63 cm³
    const ell = (4 / 3) * Math.PI * (11.06 / 2) ** 2 * (9.8 / 2) / 1000;
    expect(Math.abs(ix.pivCc - ell) / ell).toBeLessThan(0.1);
    expect(ix.gradientIndex).toBeGreaterThan(2);
    expect(ix.gradientIndex).toBeLessThan(4);
    console.log('GI shot 8 mm:', ix.gradientIndex.toFixed(2), 'PIV cc', ix.pivCc.toFixed(3));
  });
});
