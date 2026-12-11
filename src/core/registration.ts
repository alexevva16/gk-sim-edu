/**
 * Fuziune de imagini: transformare rigidă (6 parametri), reeșantionare și înregistrare automată
 * prin maximizarea informației mutuale normalizate (NMI) cu căutare pe coordonate, multi-rezoluție.
 * Algoritm didactic; calitatea se verifică vizual (suprapunere/tablă de șah) și prin NMI.
 */
import { type Axis, planeAxes } from './masks';
import type { Vec3, Volume } from './volume';

export interface RigidParams { t: Vec3; r: Vec3 } // mm, grade

function rotationMatrix(r: Vec3): number[] {
  const [ax, ay, az] = r.map((d) => (d * Math.PI) / 180);
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  // R = Rz · Ry · Rx
  return [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ];
}

function center(v: Volume): Vec3 {
  return [((v.dims[0] - 1) * v.spacing[0]) / 2, ((v.dims[1] - 1) * v.spacing[1]) / 2, ((v.dims[2] - 1) * v.spacing[2]) / 2];
}

/** Întoarce funcția p (mm în primar) → q (mm în secundar): q = Rᵀ·(p − c_p − t) + c_s. */
export function primaryToSecondary(primary: Volume, secondary: Volume, reg: RigidParams): (p: Vec3, out: Vec3) => void {
  const R = rotationMatrix(reg.r);
  const cp = center(primary), cs = center(secondary);
  return (p, out) => {
    const x = p[0] - cp[0] - reg.t[0], y = p[1] - cp[1] - reg.t[1], z = p[2] - cp[2] - reg.t[2];
    out[0] = R[0] * x + R[3] * y + R[6] * z + cs[0];
    out[1] = R[1] * x + R[4] * y + R[7] * z + cs[1];
    out[2] = R[2] * x + R[5] * y + R[8] * z + cs[2];
  };
}

function sampleVol(v: Volume, q: Vec3): number {
  const x = q[0] / v.spacing[0], y = q[1] / v.spacing[1], z = q[2] / v.spacing[2];
  const [nx, ny, nz] = v.dims;
  if (x < 0 || y < 0 || z < 0 || x > nx - 1 || y > ny - 1 || z > nz - 1) return NaN;
  const i0 = Math.min(nx - 2, x | 0), j0 = Math.min(ny - 2, y | 0), k0 = Math.min(Math.max(nz - 2, 0), z | 0);
  const fx = x - i0, fy = y - j0, fz = nz > 1 ? z - k0 : 0;
  const d = v.data, o = i0 + nx * (j0 + ny * k0), sz = nz > 1 ? nx * ny : 0;
  const c00 = d[o] + (d[o + 1] - d[o]) * fx, c10 = d[o + nx] + (d[o + nx + 1] - d[o + nx]) * fx;
  const c01 = d[o + sz] + (d[o + sz + 1] - d[o + sz]) * fx, c11 = d[o + sz + nx] + (d[o + sz + nx + 1] - d[o + sz + nx]) * fx;
  const c0 = c00 + (c10 - c00) * fy, c1 = c01 + (c11 - c01) * fy;
  return c0 + (c1 - c0) * fz;
}

/** Reeșantionează seria secundară pe o secțiune a seriei primare (NaN în afara volumului). */
export function resampleOverlaySlice(primary: Volume, secondary: Volume, reg: RigidParams, axis: Axis, slice: number): Float32Array {
  const [au, av] = planeAxes(axis);
  const nu = primary.dims[au], nv = primary.dims[av];
  const out = new Float32Array(nu * nv);
  const map = primaryToSecondary(primary, secondary, reg);
  const p: Vec3 = [0, 0, 0], q: Vec3 = [0, 0, 0];
  p[axis] = slice * primary.spacing[axis];
  for (let v = 0; v < nv; v++) {
    p[av] = v * primary.spacing[av];
    for (let u = 0; u < nu; u++) {
      p[au] = u * primary.spacing[au];
      map(p, q);
      out[u + nu * v] = sampleVol(secondary, q);
    }
  }
  return out;
}

/** Alinierea inițială din antetele imaginilor (diferența centrelor în coordonate lume). */
export function initialFromAffines(primary: Volume, secondary: Volume): RigidParams {
  const world = (v: Volume): Vec3 => {
    const c = [(v.dims[0] - 1) / 2, (v.dims[1] - 1) / 2, (v.dims[2] - 1) / 2];
    const A = v.affine;
    return [A[0] * c[0] + A[1] * c[1] + A[2] * c[2] + A[3], A[4] * c[0] + A[5] * c[1] + A[6] * c[2] + A[7], A[8] * c[0] + A[9] * c[1] + A[10] * c[2] + A[11]];
  };
  const wp = world(primary), ws = world(secondary);
  const t: Vec3 = [ws[0] - wp[0], ws[1] - wp[1], ws[2] - wp[2]];
  // dacă antetele nu au sens (diferențe uriașe), pornește cu centrele suprapuse
  if (t.some((x) => !isFinite(x) || Math.abs(x) > 150)) return { t: [0, 0, 0], r: [0, 0, 0] };
  return { t, r: [0, 0, 0] };
}

/** Informația mutuală normalizată NMI = (H(A)+H(B))/H(A,B), pe un set de puncte din primar. */
export function nmi(primary: Volume, secondary: Volume, reg: RigidParams, points: Float32Array, bins = 32): number {
  const map = primaryToSecondary(primary, secondary, reg);
  const rangeOf = (v: Volume) => {
    let mn = Infinity, mx = -Infinity;
    const st = Math.max(1, Math.floor(v.data.length / 50000));
    for (let q = 0; q < v.data.length; q += st) { if (v.data[q] < mn) mn = v.data[q]; if (v.data[q] > mx) mx = v.data[q]; }
    return [mn, mx > mn ? mx : mn + 1];
  };
  const [pa, pb] = rangeOf(primary), [sa, sb] = rangeOf(secondary);
  const joint = new Float64Array(bins * bins);
  let n = 0;
  const p: Vec3 = [0, 0, 0], q: Vec3 = [0, 0, 0];
  for (let m = 0; m < points.length; m += 4) {
    p[0] = points[m]; p[1] = points[m + 1]; p[2] = points[m + 2];
    map(p, q);
    const sv = sampleVol(secondary, q);
    if (Number.isNaN(sv)) continue;
    const a = Math.min(bins - 1, Math.max(0, Math.floor(((points[m + 3] - pa) / (pb - pa)) * bins)));
    const b = Math.min(bins - 1, Math.max(0, Math.floor(((sv - sa) / (sb - sa)) * bins)));
    joint[a + bins * b]++;
    n++;
  }
  if (n < points.length / 16) return 0; // suprapunere insuficientă
  const ha = new Float64Array(bins), hb = new Float64Array(bins);
  let Hab = 0;
  for (let b = 0; b < bins; b++) for (let a = 0; a < bins; a++) {
    const c = joint[a + bins * b];
    if (!c) continue;
    ha[a] += c; hb[b] += c;
    Hab -= (c / n) * Math.log(c / n);
  }
  let Ha = 0, Hb = 0;
  for (let a = 0; a < bins; a++) { if (ha[a]) Ha -= (ha[a] / n) * Math.log(ha[a] / n); if (hb[a]) Hb -= (hb[a] / n) * Math.log(hb[a] / n); }
  return Hab > 0 ? (Ha + Hb) / Hab : 0;
}

/** Puncte de eșantionare (x,y,z mm, intensitate) pe o grilă rară din primar. */
export function samplePoints(primary: Volume, target = 30000): Float32Array {
  const total = primary.data.length;
  const stride = Math.max(1, Math.round(Math.cbrt(total / target)));
  const out: number[] = [];
  const [nx, ny, nz] = primary.dims;
  const kStride = Math.max(1, Math.round((stride * primary.spacing[0]) / primary.spacing[2]));
  for (let k = 0; k < nz; k += kStride) for (let j = 0; j < ny; j += stride) for (let i = 0; i < nx; i += stride) {
    out.push(i * primary.spacing[0], j * primary.spacing[1], k * primary.spacing[2], primary.data[i + nx * (j + ny * k)]);
  }
  return new Float32Array(out);
}

export function autoRegister(
  primary: Volume, secondary: Volume, start: RigidParams,
): { reg: RigidParams; nmiBefore: number; nmiAfter: number; evaluations: number } {
  const pts = samplePoints(primary);
  let cur: RigidParams = { t: [...start.t] as Vec3, r: [...start.r] as Vec3 };
  const f = (r: RigidParams) => nmi(primary, secondary, r, pts);
  const before = f(cur);
  let best = before, evals = 1;
  for (const step of [8, 4, 2, 1, 0.5, 0.25]) {
    let improved = true, guard = 0;
    while (improved && guard++ < 12) {
      improved = false;
      for (let param = 0; param < 6; param++) {
        for (const dir of [1, -1]) {
          const cand: RigidParams = { t: [...cur.t] as Vec3, r: [...cur.r] as Vec3 };
          if (param < 3) cand.t[param] += dir * step; else cand.r[param - 3] += dir * step * 0.5;
          const v = f(cand);
          evals++;
          if (v > best + 1e-5) { best = v; cur = cand; improved = true; break; }
        }
      }
    }
  }
  cur.t = cur.t.map((x) => +x.toFixed(2)) as Vec3;
  cur.r = cur.r.map((x) => +x.toFixed(2)) as Vec3;
  return { reg: cur, nmiBefore: before, nmiAfter: best, evaluations: evals };
}
