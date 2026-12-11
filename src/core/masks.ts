/**
 * Operații pe măști binare (structuri conturate) definite pe grila imaginii.
 */
import type { Vec3 } from './volume';

export type Axis = 0 | 1 | 2; // 0 = sagital (i fix), 1 = coronal (j fix), 2 = axial (k fix)

/** Pentru o secțiune pe axa `axis`, întoarce axele (u, v) din plan. */
export function planeAxes(axis: Axis): [number, number] {
  return axis === 2 ? [0, 1] : axis === 1 ? [0, 2] : [1, 2];
}

export function voxelIndex(dims: Vec3, axis: Axis, slice: number, u: number, v: number): number {
  const c: Vec3 = [0, 0, 0];
  const [au, av] = planeAxes(axis);
  c[axis] = slice;
  c[au] = u;
  c[av] = v;
  return c[0] + dims[0] * (c[1] + dims[1] * c[2]);
}

export function getSlice(mask: Uint8Array, dims: Vec3, axis: Axis, slice: number): Uint8Array {
  const [au, av] = planeAxes(axis);
  const nu = dims[au], nv = dims[av];
  const out = new Uint8Array(nu * nv);
  for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) out[u + nu * v] = mask[voxelIndex(dims, axis, slice, u, v)];
  return out;
}

export function setSlice(mask: Uint8Array, dims: Vec3, axis: Axis, slice: number, s: Uint8Array): void {
  const [au, av] = planeAxes(axis);
  const nu = dims[au], nv = dims[av];
  for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) mask[voxelIndex(dims, axis, slice, u, v)] = s[u + nu * v];
}

/** Pensulă circulară (rază în mm) pe o secțiune; value 1 = desenează, 0 = șterge. */
export function paintDisc(
  mask: Uint8Array, dims: Vec3, spacing: Vec3, axis: Axis, slice: number,
  cu: number, cv: number, radiusMm: number, value: 0 | 1,
): void {
  const [au, av] = planeAxes(axis);
  const ru = radiusMm / spacing[au], rv = radiusMm / spacing[av];
  const u0 = Math.max(0, Math.floor(cu - ru)), u1 = Math.min(dims[au] - 1, Math.ceil(cu + ru));
  const v0 = Math.max(0, Math.floor(cv - rv)), v1 = Math.min(dims[av] - 1, Math.ceil(cv + rv));
  for (let v = v0; v <= v1; v++) {
    for (let u = u0; u <= u1; u++) {
      const du = (u - cu) * spacing[au], dv = (v - cv) * spacing[av];
      if (du * du + dv * dv <= radiusMm * radiusMm) mask[voxelIndex(dims, axis, slice, u, v)] = value;
    }
  }
}

/** Umple un poligon (vârfuri în coordonate voxel din plan) pe o secțiune. */
export function fillPolygon(
  mask: Uint8Array, dims: Vec3, axis: Axis, slice: number, pts: [number, number][], value: 0 | 1,
): void {
  if (pts.length < 3) return;
  const [au, av] = planeAxes(axis);
  let vmin = Infinity, vmax = -Infinity;
  for (const p of pts) { vmin = Math.min(vmin, p[1]); vmax = Math.max(vmax, p[1]); }
  const v0 = Math.max(0, Math.ceil(vmin)), v1 = Math.min(dims[av] - 1, Math.floor(vmax));
  for (let v = v0; v <= v1; v++) {
    const xs: number[] = [];
    for (let n = 0; n < pts.length; n++) {
      const a = pts[n], b = pts[(n + 1) % pts.length];
      if ((a[1] <= v && b[1] > v) || (b[1] <= v && a[1] > v)) xs.push(a[0] + ((v - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let n = 0; n + 1 < xs.length; n += 2) {
      const u0 = Math.max(0, Math.ceil(xs[n])), u1 = Math.min(dims[au] - 1, Math.floor(xs[n + 1]));
      for (let u = u0; u <= u1; u++) mask[voxelIndex(dims, axis, slice, u, v)] = value;
    }
  }
}

/** Prag de intensitate într-o regiune circulară din secțiune (creștere limitată la disc). */
export function thresholdDisc(
  mask: Uint8Array, image: Float32Array, dims: Vec3, spacing: Vec3, axis: Axis, slice: number,
  cu: number, cv: number, radiusMm: number, lo: number, hi: number,
): void {
  const [au, av] = planeAxes(axis);
  const ru = radiusMm / spacing[au], rv = radiusMm / spacing[av];
  for (let v = Math.max(0, Math.floor(cv - rv)); v <= Math.min(dims[av] - 1, Math.ceil(cv + rv)); v++) {
    for (let u = Math.max(0, Math.floor(cu - ru)); u <= Math.min(dims[au] - 1, Math.ceil(cu + ru)); u++) {
      const du = (u - cu) * spacing[au], dv = (v - cv) * spacing[av];
      if (du * du + dv * dv > radiusMm * radiusMm) continue;
      const q = voxelIndex(dims, axis, slice, u, v);
      if (image[q] >= lo && image[q] <= hi) mask[q] = 1;
    }
  }
}

/** Prag 3D cu creștere de regiune (6-conectivitate) pornind dintr-un voxel-sămânță, limitat la o rază. */
export function regionGrow3D(
  image: Float32Array, dims: Vec3, spacing: Vec3, seed: Vec3, lo: number, hi: number, maxRadiusMm: number,
): Uint8Array {
  const out = new Uint8Array(image.length);
  const [nx, ny, nz] = dims;
  const start = seed[0] + nx * (seed[1] + ny * seed[2]);
  if (!(image[start] >= lo && image[start] <= hi)) return out;
  const stack = [start];
  out[start] = 1;
  const r2 = maxRadiusMm * maxRadiusMm;
  while (stack.length) {
    const q = stack.pop()!;
    const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
    const nb: [number, number, number][] = [[i - 1, j, k], [i + 1, j, k], [i, j - 1, k], [i, j + 1, k], [i, j, k - 1], [i, j, k + 1]];
    for (const [a, b, c] of nb) {
      if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
      const dx = (a - seed[0]) * spacing[0], dy = (b - seed[1]) * spacing[1], dz = (c - seed[2]) * spacing[2];
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      const p = a + nx * (b + ny * c);
      if (out[p] || !(image[p] >= lo && image[p] <= hi)) continue;
      out[p] = 1;
      stack.push(p);
    }
  }
  return out;
}

export type BoolOp = 'union' | 'intersect' | 'subtract';
export function booleanOp(a: Uint8Array, b: Uint8Array, op: BoolOp): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let q = 0; q < a.length; q++) {
    out[q] = op === 'union' ? (a[q] | b[q]) : op === 'intersect' ? (a[q] & b[q]) : a[q] && !b[q] ? 1 : 0;
  }
  return out;
}

export function boundingBox(mask: Uint8Array, dims: Vec3): { min: Vec3; max: Vec3 } | null {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-1, -1, -1];
  const [nx, ny, nz] = dims;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const row = nx * (j + ny * k);
    for (let i = 0; i < nx; i++) if (mask[row + i]) {
      if (i < min[0]) min[0] = i; if (i > max[0]) max[0] = i;
      if (j < min[1]) min[1] = j; if (j > max[1]) max[1] = j;
      if (k < min[2]) min[2] = k; if (k > max[2]) max[2] = k;
    }
  }
  return max[0] < 0 ? null : { min, max };
}

/** Margine 3D izotropă în mm (pozitivă = expansiune, negativă = contracție), cu element structurant sferic. */
export function margin3D(mask: Uint8Array, dims: Vec3, spacing: Vec3, marginMm: number): Uint8Array {
  if (marginMm === 0) return mask.slice();
  const [nx, ny, nz] = dims;
  const grow = marginMm > 0;
  const m = Math.abs(marginMm);
  const src = grow ? mask : mask.map((v) => (v ? 0 : 1));
  const bb = boundingBox(src, dims);
  const out = new Uint8Array(src.length);
  if (bb) {
    const ri = Math.floor(m / spacing[0]), rj = Math.floor(m / spacing[1]), rk = Math.floor(m / spacing[2]);
    const offs: number[][] = [];
    for (let c = -rk; c <= rk; c++) for (let b = -rj; b <= rj; b++) for (let a = -ri; a <= ri; a++) {
      const d2 = (a * spacing[0]) ** 2 + (b * spacing[1]) ** 2 + (c * spacing[2]) ** 2;
      if (d2 <= m * m + 1e-9) offs.push([a, b, c]);
    }
    // doar voxelii de suprafață contribuie la dilatare
    for (let k = bb.min[2]; k <= bb.max[2]; k++) for (let j = bb.min[1]; j <= bb.max[1]; j++) for (let i = bb.min[0]; i <= bb.max[0]; i++) {
      const q = i + nx * (j + ny * k);
      if (!src[q]) continue;
      out[q] = 1;
      const interior =
        i > 0 && i < nx - 1 && j > 0 && j < ny - 1 && k > 0 && k < nz - 1 &&
        src[q - 1] && src[q + 1] && src[q - nx] && src[q + nx] && src[q - nx * ny] && src[q + nx * ny];
      if (interior) continue;
      for (const [a, b, c] of offs) {
        const x = i + a, y = j + b, z = k + c;
        if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
        out[x + nx * (y + ny * z)] = 1;
      }
    }
  }
  return grow ? out : out.map((v) => (v ? 0 : 1));
}

/** Transformată de distanță cu semn 2D (aprox. chamfer 3-4), pozitivă în interior. */
function signedDistance2D(s: Uint8Array, nu: number, nv: number): Float32Array {
  const INF = 1e6;
  const pass = (inside: boolean) => {
    const d = new Float32Array(nu * nv);
    for (let q = 0; q < d.length; q++) d[q] = (s[q] ? inside : !inside) ? INF : 0;
    const at = (u: number, v: number) => (u < 0 || v < 0 || u >= nu || v >= nv ? INF : d[u + nu * v]);
    for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) {
      const q = u + nu * v;
      if (!d[q]) continue;
      d[q] = Math.min(d[q], at(u - 1, v) + 3, at(u, v - 1) + 3, at(u - 1, v - 1) + 4, at(u + 1, v - 1) + 4);
    }
    for (let v = nv - 1; v >= 0; v--) for (let u = nu - 1; u >= 0; u--) {
      const q = u + nu * v;
      if (!d[q]) continue;
      d[q] = Math.min(d[q], at(u + 1, v) + 3, at(u, v + 1) + 3, at(u + 1, v + 1) + 4, at(u - 1, v + 1) + 4);
    }
    return d;
  };
  const din = pass(true), dout = pass(false);
  const out = new Float32Array(nu * nv);
  for (let q = 0; q < out.length; q++) out[q] = (din[q] - dout[q]) / 3;
  return out;
}

/**
 * Interpolare între secțiuni (bazată pe formă): pentru fiecare pereche de secțiuni conturate
 * consecutive, secțiunile goale dintre ele se completează prin interpolarea liniară a
 * hărților de distanță cu semn. Întoarce numărul de secțiuni completate.
 */
export function interpolateSlices(mask: Uint8Array, dims: Vec3, axis: Axis): number {
  const [au, av] = planeAxes(axis);
  const nu = dims[au], nv = dims[av];
  const filled: number[] = [];
  for (let s = 0; s < dims[axis]; s++) {
    const sl = getSlice(mask, dims, axis, s);
    if (sl.some((x) => x)) filled.push(s);
  }
  let count = 0;
  for (let n = 0; n + 1 < filled.length; n++) {
    const a = filled[n], b = filled[n + 1];
    if (b - a < 2) continue;
    const da = signedDistance2D(getSlice(mask, dims, axis, a), nu, nv);
    const db = signedDistance2D(getSlice(mask, dims, axis, b), nu, nv);
    for (let s = a + 1; s < b; s++) {
      const t = (s - a) / (b - a);
      const sl = new Uint8Array(nu * nv);
      for (let q = 0; q < sl.length; q++) sl[q] = da[q] * (1 - t) + db[q] * t > 0 ? 1 : 0;
      setSlice(mask, dims, axis, s, sl);
      count++;
    }
  }
  return count;
}

export function maskVolumeCc(mask: Uint8Array, spacing: Vec3): number {
  let n = 0;
  for (let q = 0; q < mask.length; q++) if (mask[q]) n++;
  return (n * spacing[0] * spacing[1] * spacing[2]) / 1000;
}

export function centroidMm(mask: Uint8Array, dims: Vec3, spacing: Vec3): Vec3 | null {
  let n = 0, sx = 0, sy = 0, sz = 0;
  const [nx, ny, nz] = dims;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (mask[i + nx * (j + ny * k)]) { n++; sx += i; sy += j; sz += k; }
  }
  return n ? [(sx / n) * spacing[0], (sy / n) * spacing[1], (sz / n) * spacing[2]] : null;
}
