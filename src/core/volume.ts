/**
 * Volum 3D pe grilă regulată, în orientare canonică RAS+:
 *   i crește spre dreapta pacientului (R), j spre anterior (A), k spre superior (S).
 * Coordonatele „pacient” (mm) folosite în tot simulatorul sunt p = (i·sx, j·sy, k·sz),
 * adică axe aliniate cu grila imaginii. Oblicitatea reziduală a achiziției este ignorată
 * (aproximare educațională, documentată în README).
 */
export type Vec3 = [number, number, number];

export interface Volume {
  dims: Vec3; // nx, ny, nz
  spacing: Vec3; // mm
  data: Float32Array; // index = i + nx*(j + ny*k)
  /** afin voxel→lume (RAS, mm) după reorientare; rând-major 4x4 */
  affine: number[];
  name?: string;
}

export interface Grid {
  dims: Vec3;
  spacing: Vec3;
  /** originea (centrul voxelului 0,0,0) în mm pacient */
  origin: Vec3;
}

export function volumeGrid(v: Volume): Grid {
  return { dims: v.dims, spacing: v.spacing, origin: [0, 0, 0] };
}

export function idx(dims: Vec3, i: number, j: number, k: number): number {
  return i + dims[0] * (j + dims[1] * k);
}

export function voxelVolumeMm3(g: { spacing: Vec3 }): number {
  return g.spacing[0] * g.spacing[1] * g.spacing[2];
}

export function gridPoint(g: Grid, i: number, j: number, k: number): Vec3 {
  return [g.origin[0] + i * g.spacing[0], g.origin[1] + j * g.spacing[1], g.origin[2] + k * g.spacing[2]];
}

/** Eșantionare triliniară într-o grilă, la un punct în mm pacient. În afara grilei → 0. */
export function sampleTrilinear(data: Float32Array, g: Grid, p: Vec3): number {
  const [nx, ny, nz] = g.dims;
  const x = (p[0] - g.origin[0]) / g.spacing[0];
  const y = (p[1] - g.origin[1]) / g.spacing[1];
  const z = (p[2] - g.origin[2]) / g.spacing[2];
  if (x < 0 || y < 0 || z < 0 || x > nx - 1 || y > ny - 1 || z > nz - 1) return 0;
  const i0 = Math.min(Math.floor(x), nx - 2 < 0 ? 0 : nx - 2);
  const j0 = Math.min(Math.floor(y), ny - 2 < 0 ? 0 : ny - 2);
  const k0 = Math.min(Math.floor(z), nz - 2 < 0 ? 0 : nz - 2);
  const fx = x - i0, fy = y - j0, fz = z - k0;
  const i1 = Math.min(i0 + 1, nx - 1), j1 = Math.min(j0 + 1, ny - 1), k1 = Math.min(k0 + 1, nz - 1);
  const at = (i: number, j: number, k: number) => data[i + nx * (j + ny * k)];
  const c00 = at(i0, j0, k0) * (1 - fx) + at(i1, j0, k0) * fx;
  const c10 = at(i0, j1, k0) * (1 - fx) + at(i1, j1, k0) * fx;
  const c01 = at(i0, j0, k1) * (1 - fx) + at(i1, j0, k1) * fx;
  const c11 = at(i0, j1, k1) * (1 - fx) + at(i1, j1, k1) * fx;
  return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
}

export function add(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function scale(a: Vec3, s: number): Vec3 { return [a[0] * s, a[1] * s, a[2] * s]; }
export function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function norm(a: Vec3): number { return Math.hypot(a[0], a[1], a[2]); }
export function dist(a: Vec3, b: Vec3): number { return norm(sub(a, b)); }
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
