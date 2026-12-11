import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadNifti, parseNifti, writeNifti } from '../src/io/nifti';
import { maskVolumeCc } from '../src/core/masks';

const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

describe('NIfTI', () => {
  it('scriere + citire păstrează datele și reorientează în RAS+', () => {
    const dims: [number, number, number] = [4, 3, 2];
    const data = new Float32Array(24).map((_, q) => q);
    // afin LPS-like: x și y inversate
    const aff = [-2, 0, 0, 10, 0, -1, 0, 20, 0, 0, 3, 30, 0, 0, 0, 1];
    const v = parseNifti(writeNifti(dims, [2, 1, 3], aff, data));
    expect(v.dims).toEqual([4, 3, 2]);
    expect(v.spacing).toEqual([2, 1, 3]);
    // voxelul de ieșire (0,0,0) = voxelul de intrare (3,2,0)
    expect(v.data[0]).toBe(3 + 4 * 2);
    expect(v.affine[0]).toBeCloseTo(2);
    expect(v.affine[3]).toBeCloseTo(10 - 2 * 3);
    expect(v.affine[7]).toBeCloseTo(20 - 1 * 2);
  });

  it.skipIf(!existsSync('public/demo/case_label.nii.gz'))('cazul demonstrativ: tumoră ~2,4 cm³ și cohlee', async () => {
    const lab = await loadNifti(ab(readFileSync('public/demo/case_label.nii.gz')));
    const img = await loadNifti(ab(readFileSync('public/demo/case_ceT1.nii.gz')));
    expect(lab.dims).toEqual(img.dims);
    const tum = Uint8Array.from(lab.data, (x) => (Math.round(x) === 1 ? 1 : 0));
    const coh = Uint8Array.from(lab.data, (x) => (Math.round(x) === 2 ? 1 : 0));
    const vt = maskVolumeCc(tum, lab.spacing), vc = maskVolumeCc(coh, lab.spacing);
    console.log('dims', img.dims, 'spacing', img.spacing, 'tumoră cc', vt, 'cohlee cc', vc, 'affine', img.affine.map((x) => +x.toFixed(2)));
    expect(vt).toBeGreaterThan(1);
    expect(vt).toBeLessThan(4);
    expect(vc).toBeGreaterThan(0.05);
  }, 60000);
});
