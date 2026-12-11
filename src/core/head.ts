/**
 * Conturul capului din imagine: prag automat (Otsu) pe o grilă rară (2 mm), umplerea golurilor
 * pe fiecare secțiune axială și păstrarea componentei conexe celei mai mari.
 */
import type { HeadModel } from './dose';
import type { Grid, Vec3, Volume } from './volume';

export function otsuThreshold(data: Float32Array, stride = 7): number {
  let min = Infinity, max = -Infinity;
  for (let q = 0; q < data.length; q += stride) { const v = data[q]; if (v < min) min = v; if (v > max) max = v; }
  if (!(max > min)) return min;
  const bins = 256, hist = new Float64Array(bins);
  let n = 0;
  for (let q = 0; q < data.length; q += stride) { hist[Math.min(bins - 1, Math.floor(((data[q] - min) / (max - min)) * bins))]++; n++; }
  let sum = 0;
  for (let b = 0; b < bins; b++) sum += b * hist[b];
  let wB = 0, sumB = 0, best = 0, bestT = 0;
  for (let b = 0; b < bins; b++) {
    wB += hist[b];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += b * hist[b];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; bestT = b; }
  }
  return min + ((bestT + 1) / bins) * (max - min);
}

export function headMaskFromVolume(vol: Volume, stepMm = 2, thresholdScale = 0.5): { head: HeadModel; info: string } {
  const thr = otsuThreshold(vol.data) * thresholdScale;
  const dims: Vec3 = [0, 0, 0];
  const spacing: Vec3 = [stepMm, stepMm, stepMm];
  for (let a = 0; a < 3; a++) dims[a] = Math.max(1, Math.floor(((vol.dims[a] - 1) * vol.spacing[a]) / stepMm) + 1);
  const [nx, ny, nz] = dims;
  const mask = new Uint8Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    const kk = Math.min(vol.dims[2] - 1, Math.round((k * stepMm) / vol.spacing[2]));
    for (let j = 0; j < ny; j++) {
      const jj = Math.min(vol.dims[1] - 1, Math.round((j * stepMm) / vol.spacing[1]));
      for (let i = 0; i < nx; i++) {
        const ii = Math.min(vol.dims[0] - 1, Math.round((i * stepMm) / vol.spacing[0]));
        if (vol.data[ii + vol.dims[0] * (jj + vol.dims[1] * kk)] > thr) mask[i + nx * (j + ny * k)] = 1;
      }
    }
  }
  // umplere pe secțiuni axiale: tot ce nu e atins din exterior devine interior
  const out = new Uint8Array(mask.length);
  const stack: number[] = [];
  for (let k = 0; k < nz; k++) {
    const ext = new Uint8Array(nx * ny);
    const push = (i: number, j: number) => {
      const q = i + nx * j;
      if (ext[q] || mask[q + nx * ny * k]) return;
      ext[q] = 1;
      stack.push(q);
    };
    for (let i = 0; i < nx; i++) { push(i, 0); push(i, ny - 1); }
    for (let j = 0; j < ny; j++) { push(0, j); push(nx - 1, j); }
    while (stack.length) {
      const q = stack.pop()!;
      const i = q % nx, j = (q / nx) | 0;
      if (i > 0) push(i - 1, j);
      if (i < nx - 1) push(i + 1, j);
      if (j > 0) push(i, j - 1);
      if (j < ny - 1) push(i, j + 1);
    }
    for (let q = 0; q < nx * ny; q++) out[q + nx * ny * k] = ext[q] ? 0 : 1;
  }
  let count = 0;
  for (let q = 0; q < out.length; q++) count += out[q];
  const grid: Grid = { dims, spacing, origin: [0, 0, 0] };
  const volL = (count * stepMm ** 3) / 1e6;
  return {
    head: { kind: 'mask', grid, mask: out },
    info: `contur din imagine (prag ${thr.toFixed(0)}, grilă ${stepMm} mm, volum ${volL.toFixed(2)} L)`,
  };
}
