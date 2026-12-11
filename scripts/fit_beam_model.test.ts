/**
 * Ajustarea parametrilor fasciculului (APROXIMARE EDUCAȚIONALĂ, vezi src/core/physics.ts):
 * caută, pentru fiecare colimator, (width, sigma, latMin, latMax) astfel încât un shot complet
 * (192 de fascicule) să reproducă FWHM și penumbra 80–20% publicate pe X și Z.
 * Rulare:  npm run fit     → afișează valorile de copiat în BEAM_FIT.
 */
import { it } from 'vitest';
import { profileWidths, shotDoseDirect } from '../src/core/dose';
import { type BeamFit, type Collimator, COLLIMATORS, REFERENCE_PROFILES } from '../src/core/physics';

export function measure(c: Collimator, fit: BeamFit) {
  const maxX = c * 2.5;
  const x = profileWidths((t) => shotDoseDirect(c, [t, 0, 0], fit), maxX, 0.02);
  const zp = profileWidths((t) => shotDoseDirect(c, [0, 0, t], fit), maxX, 0.02);
  const zm = profileWidths((t) => shotDoseDirect(c, [0, 0, -t], fit), maxX, 0.02);
  return { fwhmXY: x.fwhm, penXY: x.pen, fwhmZ: (zp.fwhm + zm.fwhm) / 2, penZ: (zp.pen + zm.pen) / 2 };
}

function cost(c: Collimator, v: number[]): number {
  const [width, sigma, latMin, latMax] = v;
  if (width < 1 || sigma < 0.15 || latMin < 0 || latMax > 60 || latMax < latMin + 2) return 1e9;
  const m = measure(c, { width, sigma, latMin, latMax });
  const r = REFERENCE_PROFILES[c];
  return (
    4 * ((m.fwhmXY - r.fwhmXY) / r.fwhmXY) ** 2 + 4 * ((m.fwhmZ - r.fwhmZ) / r.fwhmZ) ** 2 +
    ((m.penXY - r.penXY) / r.penXY) ** 2 + ((m.penZ - r.penZ) / r.penZ) ** 2
  );
}

function nelderMead(f: (v: number[]) => number, x0: number[], step: number[], iters: number): number[] {
  const n = x0.length;
  let pts = [x0, ...x0.map((_, i) => x0.map((x, j) => (i === j ? x + step[j] : x)))].map((x) => ({ x, f: f(x) }));
  for (let it = 0; it < iters; it++) {
    pts.sort((a, b) => a.f - b.f);
    const cen = x0.map((_, j) => pts.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n);
    const worst = pts[n];
    const at = (t: number) => cen.map((cj, j) => cj + t * (worst.x[j] - cj));
    const xr = at(-1), fr = f(xr);
    if (fr < pts[0].f) {
      const xe = at(-2), fe = f(xe);
      pts[n] = fe < fr ? { x: xe, f: fe } : { x: xr, f: fr };
    } else if (fr < pts[n - 1].f) pts[n] = { x: xr, f: fr };
    else {
      const xc = at(0.5), fc = f(xc);
      if (fc < worst.f) pts[n] = { x: xc, f: fc };
      else pts = pts.map((p, i) => (i === 0 ? p : (() => { const x = p.x.map((v, j) => pts[0].x[j] + 0.5 * (v - pts[0].x[j])); return { x, f: f(x) }; })()));
    }
  }
  pts.sort((a, b) => a.f - b.f);
  return pts[0].x;
}

it('ajustare parametri fascicul', () => {
  for (const c of COLLIMATORS) {
    let best: number[] = [], bestF = Infinity;
    for (const start of [[c * 1.1, 1.0, 6, 36], [c * 1.05, 0.6, 10, 45], [c * 1.15, 1.5, 2, 30]]) {
      const v = nelderMead((x) => cost(c, x), start, [0.5, 0.3, 4, 6], 160);
      const fv = cost(c, v);
      if (fv < bestF) { bestF = fv; best = v; }
    }
    const fit = { width: +best[0].toFixed(3), sigma: +best[1].toFixed(3), latMin: +best[2].toFixed(2), latMax: +best[3].toFixed(2) };
    const m = measure(c, fit);
    const r = REFERENCE_PROFILES[c];
    console.log(`FIT ${c}: ${JSON.stringify(fit)},  cost=${bestF.toExponential(2)}`);
    console.log(`   FWHM XY ${m.fwhmXY.toFixed(2)} (ref ${r.fwhmXY})  Z ${m.fwhmZ.toFixed(2)} (ref ${r.fwhmZ})  pen XY ${m.penXY.toFixed(2)} (ref ${r.penXY})  Z ${m.penZ.toFixed(2)} (ref ${r.penZ})`);
  }
}, 600000);
