/**
 * Citire/scriere NIfTI-1 și reorientare în RAS+ canonic (permutări/oglindiri de axe, fără interpolare).
 */
import * as nifti from 'nifti-reader-js';
import type { Vec3, Volume } from '../core/volume';

function typedView(code: number, buf: ArrayBuffer, littleEndian: boolean): ArrayLike<number> {
  const le = littleEndian;
  const hostLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  if (le === hostLE) {
    // cale rapidă: vedere directă pe tampon (copiat doar dacă nu e aliniat)
    const view = <T>(Ctor: { new (b: ArrayBuffer): T; BYTES_PER_ELEMENT: number }): T => {
      const n = buf.byteLength - (buf.byteLength % Ctor.BYTES_PER_ELEMENT);
      return new Ctor(n === buf.byteLength ? buf : buf.slice(0, n));
    };
    switch (code) {
      case 4: return view(Int16Array);
      case 512: return view(Uint16Array);
      case 8: return view(Int32Array);
      case 768: return view(Uint32Array);
      case 16: return view(Float32Array);
      case 64: return view(Float64Array);
    }
  }
  const dv = new DataView(buf);
  const read = (bytes: number, get: (o: number) => number) => {
    const n = Math.floor(buf.byteLength / bytes);
    const out = new Float32Array(n);
    for (let q = 0; q < n; q++) out[q] = get(q * bytes);
    return out;
  };
  switch (code) {
    case 2: return new Uint8Array(buf);
    case 256: return new Int8Array(buf);
    case 4: return read(2, (o) => dv.getInt16(o, le));
    case 512: return read(2, (o) => dv.getUint16(o, le));
    case 8: return read(4, (o) => dv.getInt32(o, le));
    case 768: return read(4, (o) => dv.getUint32(o, le));
    case 16: return read(4, (o) => dv.getFloat32(o, le));
    case 64: return read(8, (o) => dv.getFloat64(o, le));
    default: throw new Error(`Tip de date NIfTI nesuportat: ${code}`);
  }
}

export interface ReorientInfo {
  /** pentru fiecare axă de ieșire (R,A,S): axa de intrare și dacă e oglindită */
  src: Vec3;
  flip: [boolean, boolean, boolean];
}

export function reorientPlan(affine: number[][]): ReorientInfo {
  const src: Vec3 = [0, 1, 2];
  const flip: [boolean, boolean, boolean] = [false, false, false];
  const used = [false, false, false];
  // pentru fiecare axă lume, alege axa voxel cu componenta cea mai mare (lacom, în ordinea dominanței)
  const cand: { w: number; a: number; v: number }[] = [];
  for (let w = 0; w < 3; w++) for (let a = 0; a < 3; a++) cand.push({ w, a, v: affine[w][a] });
  cand.sort((p, q) => Math.abs(q.v) - Math.abs(p.v));
  const doneW = [false, false, false];
  for (const c of cand) {
    if (doneW[c.w] || used[c.a]) continue;
    doneW[c.w] = true;
    used[c.a] = true;
    src[c.w] = c.a;
    flip[c.w] = c.v < 0;
  }
  return { src, flip };
}

export function parseNifti(input: ArrayBuffer, name?: string): Volume {
  let buf = input;
  if (nifti.isCompressed(buf)) buf = nifti.decompress(buf) as ArrayBuffer;
  if (!nifti.isNIFTI(buf)) throw new Error('Fișierul nu este NIfTI valid.');
  const h = nifti.readHeader(buf);
  if (!h) throw new Error('Antet NIfTI invalid.');
  const img = nifti.readImage(h, buf);
  const raw = typedView(h.datatypeCode, img, h.littleEndian);
  const inDims: Vec3 = [h.dims[1], h.dims[2] || 1, h.dims[3] || 1];
  const inSp: Vec3 = [Math.abs(h.pixDims[1]) || 1, Math.abs(h.pixDims[2]) || 1, Math.abs(h.pixDims[3]) || 1];
  let A: number[][] = h.affine as number[][];
  const det3 =
    A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
    A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
    A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  if (!isFinite(det3) || Math.abs(det3) < 1e-9) {
    A = [[inSp[0], 0, 0, 0], [0, inSp[1], 0, 0], [0, 0, inSp[2], 0], [0, 0, 0, 1]];
  }
  const slope = h.scl_slope && isFinite(h.scl_slope) && h.scl_slope !== 0 ? h.scl_slope : 1;
  const inter = h.scl_inter && isFinite(h.scl_inter) ? h.scl_inter : 0;
  return reorientToRAS(inDims, inSp, A, raw, slope, inter, name);
}

/** Reorientează un volum cu afin oarecare (voxel → lume RAS) în ordinea canonică RAS+. */
export function reorientToRAS(
  inDims: Vec3, inSp: Vec3, A: number[][], raw: ArrayLike<number>, slope = 1, inter = 0, name?: string,
): Volume {
  const plan = reorientPlan(A);
  const dims: Vec3 = [inDims[plan.src[0]], inDims[plan.src[1]], inDims[plan.src[2]]];
  const spacing: Vec3 = [inSp[plan.src[0]], inSp[plan.src[1]], inSp[plan.src[2]]];
  const data = new Float32Array(dims[0] * dims[1] * dims[2]);
  const strideIn = [1, inDims[0], inDims[0] * inDims[1]];
  const table = (w: number) => {
    const t = new Int32Array(dims[w]);
    for (let o = 0; o < dims[w]; o++) t[o] = (plan.flip[w] ? dims[w] - 1 - o : o) * strideIn[plan.src[w]];
    return t;
  };
  const tx = table(0), ty = table(1), tz = table(2);
  let q = 0;
  for (let k = 0; k < dims[2]; k++) {
    for (let j = 0; j < dims[1]; j++) {
      const base = tz[k] + ty[j];
      for (let i = 0; i < dims[0]; i++) data[q++] = raw[base + tx[i]] * slope + inter;
    }
  }
  // afin nou: coloana w = ±coloana src[w]; translația = poziția voxelului de ieșire (0,0,0)
  const aff = new Array(16).fill(0);
  const t = [A[0][3], A[1][3], A[2][3]];
  for (let w = 0; w < 3; w++) {
    const a = plan.src[w];
    const s = plan.flip[w] ? -1 : 1;
    for (let r = 0; r < 3; r++) {
      aff[r * 4 + w] = s * A[r][a];
      if (plan.flip[w]) t[r] += A[r][a] * (dims[w] - 1);
    }
  }
  aff[3] = t[0]; aff[7] = t[1]; aff[11] = t[2]; aff[15] = 1;
  return { dims, spacing, data, affine: aff, name };
}

/** Scrie un volum (deja RAS+) ca NIfTI-1 necomprimat. dtype: 'float32' sau 'uint8'. */
export function writeNifti(
  dims: Vec3,
  spacing: Vec3,
  affine: number[],
  data: Float32Array | Uint8Array,
): ArrayBuffer {
  const isU8 = data instanceof Uint8Array;
  const vox = 352;
  const buf = new ArrayBuffer(vox + data.byteLength);
  const dv = new DataView(buf);
  dv.setInt32(0, 348, true);
  const dimArr = [3, dims[0], dims[1], dims[2], 1, 1, 1, 1];
  dimArr.forEach((d, n) => dv.setInt16(40 + 2 * n, d, true));
  dv.setInt16(70, isU8 ? 2 : 16, true);
  dv.setInt16(72, isU8 ? 8 : 32, true);
  const pix = [1, spacing[0], spacing[1], spacing[2], 1, 1, 1, 1];
  pix.forEach((p, n) => dv.setFloat32(76 + 4 * n, p, true));
  dv.setFloat32(108, vox, true);
  dv.setFloat32(112, 1, true); // scl_slope
  dv.setUint8(123, 2); // xyzt_units: mm
  dv.setInt16(252, 0, true); // qform_code
  dv.setInt16(254, 1, true); // sform_code
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) dv.setFloat32(280 + 4 * (r * 4 + c), affine[r * 4 + c], true);
  // magic "n+1\0"
  [0x6e, 0x2b, 0x31, 0x00].forEach((b, n) => dv.setUint8(344 + n, b));
  new Uint8Array(buf, vox).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return buf;
}

/** Decomprimă gzip cu API-ul nativ (rapid, asincron) dacă este cazul, apoi parsează. */
export async function loadNifti(input: ArrayBuffer, name?: string): Promise<Volume> {
  const b = new Uint8Array(input, 0, Math.min(2, input.byteLength));
  let buf = input;
  if (b[0] === 0x1f && b[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip'));
    buf = await new Response(stream).arrayBuffer();
  }
  return parseNifti(buf, name);
}
