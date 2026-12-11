import { beforeAll, describe, expect, it } from 'vitest';
import { buildKernels, computePlanDose, type KernelSet, makeDoseGrid, spherePhantom } from '../src/core/dose';
import { computeIndices } from '../src/core/indices';
import { autoBlockSectors, optimizePlan, type OptimizeRequest } from '../src/core/optimize';
import { shotOutput, shotRateAt } from '../src/core/dose';

let K: KernelSet;
beforeAll(() => { K = buildKernels(); }, 120000);

describe('planificare inversă pe o țintă sintetică', () => {
  const grid = makeDoseGrid([70, 70, 70], [130, 130, 130], 1);
  const target = new Uint8Array(grid.dims[0] * grid.dims[1] * grid.dims[2]);
  // țintă elipsoidală 16 × 12 × 10 mm (semiaxe 8, 6, 5) – ~1 cm³
  for (let k = 0; k < grid.dims[2]; k++) for (let j = 0; j < grid.dims[1]; j++) for (let i = 0; i < grid.dims[0]; i++) {
    if (((i - 30) / 8) ** 2 + ((j - 30) / 6) ** 2 + ((k - 30) / 5) ** 2 <= 1) target[i + grid.dims[0] * (j + grid.dims[1] * k)] = 1;
  }
  const head = spherePhantom([100, 100, 100], 80);
  const req: OptimizeRequest = {
    grid, target, oars: [], weights: { coverage: 1, selectivity: 1, gradient: 0.5, time: 0.3, oar: 1 },
    rxDoseGy: 12, isodosePct: 50, maxShots: 10, collimators: [4, 8, 16], gammaDeg: 90, autoBlockSectors: 0, sweeps: 5,
  };
  it('obține acoperire ≥ 95%, indice Paddick > 0,7 și gradient < 3,2; rezultatul coincide cu calculul independent al dozei', () => {
    const t0 = performance.now();
    const res = optimizePlan(req, head, K);
    const ms = performance.now() - t0;
    console.log(`optimizare: ${res.shots.length} shot-uri în ${ms.toFixed(0)} ms; acoperire ${(res.after.coverage * 100).toFixed(1)}%, Paddick ${res.after.paddick.toFixed(2)}, GI ${res.after.gradient.toFixed(2)}`);
    expect(res.after.coverage).toBeGreaterThanOrEqual(0.95);
    expect(res.after.paddick).toBeGreaterThan(0.7);
    expect(res.after.gradient).toBeLessThan(3.2);
    // verificare încrucișată cu motorul de doză complet
    const pd = computePlanDose(grid, res.shots, head, K);
    const ix = computeIndices({ mask: target, grid }, pd.rel, grid, 0.5 * pd.max);
    expect(ix.coverage).toBeCloseTo(res.after.coverage, 2);
    expect(ix.selectivity).toBeCloseTo(res.after.selectivity, 2);
  }, 300000);
  it('blocarea automată reduce doza într-un organ la risc aflat lângă shot', () => {
    const shot = { id: 'a', pos: [100, 100, 100] as [number, number, number], sectors: Array(8).fill(8), weight: 1, gammaDeg: 90 };
    const pts = new Float32Array([112, 104, 101, 113, 105, 100, 112, 106, 102]); // organ la ~13 mm lateral
    const oar = { name: 'OAR', points: pts, tip: 'max' as const, limitGy: 4 };
    const [blocked] = autoBlockSectors([shot], [oar], head, K, 2);
    expect(blocked.sectors.filter((c) => c === 0).length).toBe(2);
    const rel = (s: typeof shot) => { const o = shotOutput(s, head, K); return shotRateAt(s, o, K, [112, 104, 101]) / o.focusOutput; };
    expect(rel(blocked)).toBeLessThan(rel(shot) * 0.8);
  });
});
