/**
 * Import DICOM (serii multiple): gruparea fișierelor pe SeriesInstanceUID, ordonarea secțiunilor
 * după poziție și construirea unui volum RAS+. Sunt acceptate imaginile necomprimate pe 8/16 biți
 * (sintaxele de transfer little-endian implicit/explicit); seriile comprimate (JPEG etc.) sunt
 * semnalate ca nesuportate.
 */
import dicomParser from 'dicom-parser';
import type { Vec3, Volume } from '../core/volume';
import { reorientToRAS } from './nifti';

export interface DicomSeries {
  uid: string;
  description: string;
  modality: string;
  volume: Volume;
  nFiles: number;
}

interface Slice {
  pos: number[]; orient: number[]; rows: number; cols: number; spacing: number[]; thickness: number;
  slope: number; inter: number; pixels: ArrayLike<number>; uid: string; desc: string; modality: string;
}

const UNCOMPRESSED = ['1.2.840.10008.1.2', '1.2.840.10008.1.2.1', '1.2.840.10008.1.2.1.99'];

function parseOne(buf: ArrayBuffer): Slice | null {
  let ds: dicomParser.DataSet;
  try { ds = dicomParser.parseDicom(new Uint8Array(buf)); } catch { return null; }
  const px = ds.elements.x7fe00010;
  const rows = ds.uint16('x00280010'), cols = ds.uint16('x00280011');
  if (!px || !rows || !cols) return null; // nu este imagine (ex. RTSTRUCT)
  const ts = ds.string('x00020010') ?? '1.2.840.10008.1.2';
  if (!UNCOMPRESSED.includes(ts)) throw new Error(`Sintaxă de transfer DICOM comprimată, nesuportată (${ts}).`);
  const nums = (tag: string, n: number, def: number[]) => {
    const s = ds.string(tag);
    if (!s) return def;
    const v = s.split('\\').map(Number);
    return v.length >= n && v.every((x) => isFinite(x)) ? v : def;
  };
  const bits = ds.uint16('x00280100') ?? 16;
  const signed = (ds.uint16('x00280103') ?? 0) === 1;
  const n = rows * cols;
  const off = ds.byteArray.byteOffset + px.dataOffset;
  let pixels: ArrayLike<number>;
  if (bits === 8) pixels = new Uint8Array(ds.byteArray.buffer, off, n);
  else {
    const copy = ds.byteArray.buffer.slice(off, off + n * 2);
    pixels = signed ? new Int16Array(copy) : new Uint16Array(copy);
  }
  return {
    pos: nums('x00200032', 3, [0, 0, Number(ds.string('x00201041') ?? ds.string('x00200013') ?? 0)]),
    orient: nums('x00200037', 6, [1, 0, 0, 0, 1, 0]),
    rows, cols,
    spacing: nums('x00280030', 2, [1, 1]),
    thickness: Number(ds.string('x00180050') ?? 1) || 1,
    slope: Number(ds.string('x00281053') ?? 1) || 1,
    inter: Number(ds.string('x00281052') ?? 0) || 0,
    pixels,
    uid: ds.string('x0020000e') ?? 'serie',
    desc: ds.string('x0008103e') ?? '',
    modality: ds.string('x00080060') ?? '',
  };
}

export function buildDicomSeries(files: ArrayBuffer[]): { series: DicomSeries[]; skipped: number } {
  const groups = new Map<string, Slice[]>();
  let skipped = 0;
  for (const f of files) {
    const s = parseOne(f);
    if (!s) { skipped++; continue; }
    const g = groups.get(s.uid) ?? [];
    g.push(s);
    groups.set(s.uid, g);
  }
  const series: DicomSeries[] = [];
  for (const [uid, sl] of groups) {
    const s0 = sl[0];
    const [rx, ry, rz, cx, cy, cz] = s0.orient; // direcția rândului (creșterea coloanei) și a coloanei
    const nrm = [ry * cz - rz * cy, rz * cx - rx * cz, rx * cy - ry * cx];
    const proj = (s: Slice) => s.pos[0] * nrm[0] + s.pos[1] * nrm[1] + s.pos[2] * nrm[2];
    const same = sl.filter((s) => s.rows === s0.rows && s.cols === s0.cols).sort((a, b) => proj(a) - proj(b));
    const nz = same.length;
    const dz = nz > 1 ? (proj(same[nz - 1]) - proj(same[0])) / (nz - 1) : s0.thickness;
    const dims: Vec3 = [s0.cols, s0.rows, nz];
    const sp: Vec3 = [s0.spacing[1], s0.spacing[0], Math.abs(dz) || s0.thickness];
    const raw = new Float32Array(dims[0] * dims[1] * dims[2]);
    same.forEach((s, k) => {
      const base = k * dims[0] * dims[1];
      for (let q = 0; q < dims[0] * dims[1]; q++) raw[base + q] = s.pixels[q] * s.slope + s.inter;
    });
    // afin voxel → LPS, apoi LPS → RAS (se inversează semnul pe x și y)
    const p0 = same[0].pos;
    const L = [
      [rx * sp[0], cx * sp[1], nrm[0] * sp[2], p0[0]],
      [ry * sp[0], cy * sp[1], nrm[1] * sp[2], p0[1]],
      [rz * sp[0], cz * sp[1], nrm[2] * sp[2], p0[2]],
    ];
    const A = [L[0].map((v) => -v), L[1].map((v) => -v), L[2], [0, 0, 0, 1]];
    const volume = reorientToRAS(dims, sp, A, raw, 1, 0, s0.desc || uid);
    series.push({ uid, description: s0.desc || `Serie ${series.length + 1}`, modality: s0.modality, volume, nFiles: nz });
  }
  series.sort((a, b) => b.nFiles - a.nFiles);
  return { series, skipped };
}
