import { describe, expect, it } from 'vitest';
import { bed, computeDVH, dice, doseAtVolumeCc, indicesFromVolumes, isoeffectiveTotalDose, volumeAtDoseCc } from '../src/core/indices';
import { booleanOp, fillPolygon, interpolateSlices, margin3D, maskVolumeCc, paintDisc } from '../src/core/masks';
import { isolineSegments } from '../src/core/isolines';
import type { Vec3 } from '../src/core/volume';

describe('indici de calitate – cazuri cu rezultat cunoscut', () => {
  it('exemplu numeric: TV 10, PIV 12, TV_PIV 9, V50% 36', () => {
    const ix = indicesFromVolumes(10, 12, 9, 36);
    expect(ix.coverage).toBeCloseTo(0.9);
    expect(ix.selectivity).toBeCloseTo(0.75);
    expect(ix.paddickCI).toBeCloseTo(0.675);
    expect(ix.paddickCI).toBeCloseTo(ix.coverage * ix.selectivity);
    expect(ix.gradientIndex).toBeCloseTo(3);
    expect(ix.rtogCI).toBeCloseTo(1.2);
  });
  it('plan perfect conformat → toți indicii de conformitate = 1', () => {
    const ix = indicesFromVolumes(5, 5, 5, 15);
    expect([ix.coverage, ix.selectivity, ix.paddickCI, ix.rtogCI]).toEqual([1, 1, 1, 1]);
  });
  it('izodoză care ratează complet ținta → Paddick 0, deși RTOG = 1 (de aceea RTOG poate induce în eroare)', () => {
    const ix = indicesFromVolumes(5, 5, 0, 15);
    expect(ix.paddickCI).toBe(0);
    expect(ix.rtogCI).toBe(1);
  });
});

describe('DVH', () => {
  it('doză uniformă 10 Gy: V(≤10) = 100%, medie = max = min = 10', () => {
    const d = new Float32Array(1000).fill(10);
    const h = computeDVH(d, 0.001, 20, 100);
    expect(h.meanGy).toBeCloseTo(10);
    expect(h.volumeCc).toBeCloseTo(1);
    expect(h.volumeFrac[50]).toBe(1);
    expect(h.volumeFrac[51]).toBe(0);
  });
  it('rampă liniară 0–20 Gy: V10 = 50%, D la cei mai fierbinți 10% = 18 Gy', () => {
    const d = new Float32Array(2000).map((_, q) => (q / 1999) * 20);
    expect(volumeAtDoseCc(d, 0.001, 10)).toBeCloseTo(1.0, 2);
    expect(doseAtVolumeCc(d, 0.001, 0.2)).toBeCloseTo(18, 1);
  });
});

describe('radiobiologie', () => {
  it('BED: 1 × 12 Gy cu α/β = 2,4 → 72 Gy', () => expect(bed(1, 12, 2.4)).toBeCloseTo(72));
  it('doza izoefectivă în 5 fracțiuni are același BED ca doza unică', () => {
    const D = isoeffectiveTotalDose(12, 5, 2.4);
    expect(bed(5, D / 5, 2.4)).toBeCloseTo(bed(1, 12, 2.4), 6);
    expect(D).toBeGreaterThan(12);
  });
});

describe('măști', () => {
  const dims: Vec3 = [60, 60, 30], sp: Vec3 = [0.5, 0.5, 1];
  const sphere = (r: number) => {
    const m = new Uint8Array(60 * 60 * 30);
    for (let k = 0; k < 30; k++) for (let j = 0; j < 60; j++) for (let i = 0; i < 60; i++) {
      if (((i - 30) * 0.5) ** 2 + ((j - 30) * 0.5) ** 2 + (k - 15) ** 2 <= r * r) m[i + 60 * (j + 60 * k)] = 1;
    }
    return m;
  };
  it('volumul unei sfere cu raza 8 mm ≈ 2,14 cm³', () => {
    expect(Math.abs(maskVolumeCc(sphere(8), sp) - 2.1447) / 2.1447).toBeLessThan(0.03);
  });
  it('Dice: identic = 1, disjunct = 0', () => {
    const a = sphere(5);
    expect(dice(a, a)).toBe(1);
    expect(dice(a, booleanOp(sphere(9), sphere(7), 'subtract'))).toBe(0);
  });
  it('margine 3D de 2 mm: sferă r=6 → sferă r≈8', () => {
    const g = margin3D(sphere(6), dims, sp, 2);
    expect(dice(g, sphere(8))).toBeGreaterThan(0.95);
    const s = margin3D(sphere(8), dims, sp, -2);
    expect(dice(s, sphere(6))).toBeGreaterThan(0.93);
  });
  it('pensulă, poligon și interpolare între secțiuni', () => {
    const m = new Uint8Array(60 * 60 * 30);
    paintDisc(m, dims, sp, 2, 5, 30, 30, 5, 1);
    fillPolygon(m, dims, 2, 11, [[20, 20], [40, 20], [40, 40], [20, 40]], 1);
    expect(interpolateSlices(m, dims, 2)).toBe(5);
    const mid = m.subarray(60 * 60 * 8, 60 * 60 * 9).reduce((s, v) => s + v, 0);
    expect(mid).toBeGreaterThan(300);
    expect(mid).toBeLessThan(441);
  });
  it('izolinie: cerc cu raza 10 → lungime ≈ 2π·10', () => {
    const n = 64, f = new Float32Array(n * n);
    for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) f[u + n * v] = 20 - Math.hypot(u - 32, v - 32);
    const seg = isolineSegments(f, n, n, 10);
    let len = 0;
    for (let q = 0; q < seg.length; q += 4) len += Math.hypot(seg[q + 2] - seg[q], seg[q + 3] - seg[q + 1]);
    expect(Math.abs(len - 2 * Math.PI * 10)).toBeLessThan(0.5);
  });
});

import { frameMarks, solveFrame } from '../src/core/stereo';
describe('definirea stereotactică (localizator în N simulat)', () => {
  it('centrul cadrului este regăsit exact din cele 6 fiduciale ale unei secțiuni', () => {
    const c: Vec3 = [104, 98, 91];
    for (const z of [60, 91, 130]) {
      const r = solveFrame(frameMarks(c, z)!)!;
      expect(r.center[0]).toBeCloseTo(c[0], 6);
      expect(r.center[1]).toBeCloseTo(c[1], 6);
      expect(r.center[2]).toBeCloseTo(c[2], 6);
      expect(r.errorMm).toBeLessThan(1e-6);
    }
  });
  it('un fiducial marcat greșit cu 3 mm produce o eroare de potrivire vizibilă', () => {
    const m = frameMarks([100, 100, 90], 90)!;
    m[2] = [m[2][0], m[2][1] + 3, m[2][2]];
    expect(solveFrame(m)!.errorMm).toBeGreaterThan(0.3);
  });
});
