import { describe, expect, it } from 'vitest';
import { autoRegister, nmi, samplePoints } from '../src/core/registration';
import type { Vec3, Volume } from '../src/core/volume';

/** Fantom sintetic: „cap” elipsoidal cu ventriculi și o leziune, cu contrast diferit în cele două „secvențe”. */
function phantom(shift: Vec3, invert: boolean): Volume {
  const dims: Vec3 = [64, 64, 40], spacing: Vec3 = [2, 2, 3];
  const data = new Float32Array(dims[0] * dims[1] * dims[2]);
  for (let k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) {
    const x = i * 2 - 63 - shift[0], y = j * 2 - 63 - shift[1], z = k * 3 - 58 - shift[2];
    let v = 0;
    if ((x / 50) ** 2 + (y / 58) ** 2 + (z / 50) ** 2 < 1) v = 100;                // creier
    if ((x / 46) ** 2 + (y / 54) ** 2 + (z / 46) ** 2 < 1) v = invert ? 60 : 140;
    if (((x - 12) / 8) ** 2 + (y / 18) ** 2 + (z / 10) ** 2 < 1) v = invert ? 200 : 30; // ventricul
    if (((x + 12) / 8) ** 2 + (y / 18) ** 2 + (z / 10) ** 2 < 1) v = invert ? 200 : 30;
    if (((x - 25) / 7) ** 2 + ((y + 20) / 7) ** 2 + ((z + 10) / 7) ** 2 < 1) v = invert ? 150 : 220; // leziune
    data[i + dims[0] * (j + dims[1] * k)] = v;
  }
  return { dims, spacing, data, affine: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1] };
}

describe('înregistrare rigidă automată (informație mutuală)', () => {
  it('regăsește o translație cunoscută de (6, −4, 3) mm între două „secvențe” cu contrast diferit', () => {
    const primary = phantom([0, 0, 0], false);
    const secondary = phantom([-6, 4, -3], true); // secundarul e deplasat; corecția așteptată este t = (6, −4, 3)
    const r = autoRegister(primary, secondary, { t: [0, 0, 0], r: [0, 0, 0] });
    expect(r.nmiAfter).toBeGreaterThan(r.nmiBefore);
    expect(Math.abs(r.reg.t[0] - 6)).toBeLessThan(1);
    expect(Math.abs(r.reg.t[1] + 4)).toBeLessThan(1);
    expect(Math.abs(r.reg.t[2] - 3)).toBeLessThan(1.5);
    for (const a of r.reg.r) expect(Math.abs(a)).toBeLessThan(1.5);
  });
  it('NMI este maxim la alinierea corectă', () => {
    const p = phantom([0, 0, 0], false);
    const pts = samplePoints(p);
    const good = nmi(p, p, { t: [0, 0, 0], r: [0, 0, 0] }, pts);
    const bad = nmi(p, p, { t: [8, 0, 0], r: [0, 0, 5] }, pts);
    expect(good).toBeGreaterThan(bad);
  });
});
