import { describe, expect, it } from 'vitest';
import { buildDicomSeries } from '../src/io/dicom';

/** Scriitor DICOM minimal (Explicit VR Little Endian) pentru o secțiune sintetică. */
function dicomSlice(k: number, rows: number, cols: number, seriesUid: string): ArrayBuffer {
  const parts: number[] = [];
  const str = (s: string) => { const b = [...s].map((c) => c.charCodeAt(0)); if (b.length % 2) b.push(0x20); return b; };
  const u16 = (v: number) => [v & 255, (v >> 8) & 255];
  const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const el = (g: number, e: number, vr: string, val: number[]) => {
    parts.push(...u16(g), ...u16(e), vr.charCodeAt(0), vr.charCodeAt(1));
    if (['OB', 'OW', 'SQ', 'UN'].includes(vr)) parts.push(0, 0, ...u32(val.length)); else parts.push(...u16(val.length));
    parts.push(...val);
  };
  const meta: number[] = [];
  const save = parts.splice(0);
  el(0x0002, 0x0010, 'UI', str('1.2.840.10008.1.2.1'));
  meta.push(...parts.splice(0));
  parts.push(...save);
  for (let q = 0; q < 128; q++) parts.push(0);
  parts.push(...str('DICM'));
  el(0x0002, 0x0000, 'UL', u32(meta.length));
  parts.push(...meta);
  el(0x0008, 0x0060, 'CS', str('MR'));
  el(0x0008, 0x103e, 'LO', str('T1 sintetic'));
  el(0x0020, 0x000e, 'UI', str(seriesUid));
  // secțiuni axiale în LPS: poziția crește spre cap cu 2 mm
  el(0x0020, 0x0032, 'DS', str(`-10\\-20\\${k * 2}`));
  el(0x0020, 0x0037, 'DS', str('1\\0\\0\\0\\1\\0'));
  el(0x0028, 0x0010, 'US', u16(rows));
  el(0x0028, 0x0011, 'US', u16(cols));
  el(0x0028, 0x0030, 'DS', str('0.5\\0.5'));
  el(0x0028, 0x0100, 'US', u16(16));
  el(0x0028, 0x0103, 'US', u16(0));
  el(0x0028, 0x1052, 'DS', str('-100'));
  el(0x0028, 0x1053, 'DS', str('2'));
  const px: number[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) px.push(...u16(k * 100 + r * 10 + c));
  el(0x7fe0, 0x0010, 'OW', px);
  return new Uint8Array(parts).buffer;
}

describe('import DICOM', () => {
  it('grupează pe serii, ordonează secțiunile și reorientează LPS → RAS', () => {
    const files = [2, 0, 1].map((k) => dicomSlice(k, 3, 4, '1.2.3')).concat([dicomSlice(0, 3, 4, '9.9.9')]);
    const { series } = buildDicomSeries(files);
    expect(series.length).toBe(2);
    const v = series[0].volume;
    expect(series[0].nFiles).toBe(3);
    expect(v.dims).toEqual([4, 3, 3]);
    expect(v.spacing).toEqual([0.5, 0.5, 2]);
    // voxelul RAS (0,0,0) = cel mai din stânga-posterior-inferior = în LPS coloana 3 (x maxim), rândul 2 (y maxim), secțiunea 0
    expect(v.data[0]).toBe((0 * 100 + 2 * 10 + 3) * 2 - 100);
    // secțiunea superioară, colțul opus
    expect(v.data[v.data.length - 1]).toBe((2 * 100 + 0 * 10 + 0) * 2 - 100);
  });
});
