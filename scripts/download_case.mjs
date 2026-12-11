#!/usr/bin/env node
/**
 * GK-Sim Edu – descarcă UN caz de schwannom vestibular (RMN T1 cu contrast + segmentare de referință).
 *
 * Sursă: crossMoDA 2021 (Zenodo, https://zenodo.org/records/4662239), licență CC BY 4.0, fără cont.
 * Este varianta NIfTI a colecției „Vestibular-Schwannoma-SEG” (The Cancer Imaging Archive,
 * Shapey et al. 2021, https://doi.org/10.7937/TCIA.9YTJ-5Q73) – pacienți tratați Gamma Knife.
 *
 * Arhiva de antrenare are ~6 GB; scriptul NU o descarcă integral: citește directorul central al
 * arhivei ZIP prin cereri HTTP „Range” și aduce doar cele două fișiere ale cazului (~39 MB).
 *
 * Utilizare:  node scripts/download_case.mjs [--case N] [--out public/demo]
 * Etichete în segmentare: 1 = tumoră (schwannom vestibular), 2 = cohlee.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';

const URL_ZIP = 'https://zenodo.org/api/records/4662239/files/crossmoda_training.zip/content';
const UA = { 'User-Agent': 'gk-sim-edu-downloader/1.0 (educational script)' };
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const caseId = Number(opt('case', '1'));
const outDir = resolve(opt('out', 'public/demo'));

async function range(start, end) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(URL_ZIP, { headers: { ...UA, Range: `bytes=${start}-${end}` } });
      if (r.status !== 206) throw new Error(`HTTP ${r.status} (serverul nu a acceptat cererea Range)`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (attempt >= 4) throw e;
      console.warn(`  reîncerc (${attempt}) – ${e.message}`);
      await new Promise((ok) => setTimeout(ok, 2000 * attempt));
    }
  }
}

async function totalSize() {
  const r = await fetch(URL_ZIP, { method: 'HEAD', headers: UA });
  const n = Number(r.headers.get('content-length'));
  if (!r.ok || !n) throw new Error(`Nu pot afla dimensiunea arhivei (HTTP ${r.status}).`);
  return n;
}

async function readCentralDirectory(size) {
  const tailLen = Math.min(size, 70000);
  const tail = await range(size - tailLen, size - 1);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('Nu găsesc sfârșitul directorului central ZIP.');
  let cdSize = tail.readUInt32LE(eocd + 12);
  let cdOffset = tail.readUInt32LE(eocd + 16);
  const loc = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]));
  if (loc >= 0) {
    const z64Off = Number(tail.readBigUInt64LE(loc + 8));
    const z64 = await range(z64Off, z64Off + 55);
    if (z64.readUInt32LE(0) !== 0x06064b50) throw new Error('Înregistrare ZIP64 invalidă.');
    cdSize = Number(z64.readBigUInt64LE(40));
    cdOffset = Number(z64.readBigUInt64LE(48));
  }
  const cd = await range(cdOffset, cdOffset + cdSize - 1);
  const entries = [];
  let p = 0;
  while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50) {
    const method = cd.readUInt16LE(p + 10);
    let csize = cd.readUInt32LE(p + 20);
    let usize = cd.readUInt32LE(p + 24);
    const nlen = cd.readUInt16LE(p + 28), xlen = cd.readUInt16LE(p + 30), clen = cd.readUInt16LE(p + 32);
    let off = cd.readUInt32LE(p + 42);
    const name = cd.toString('utf8', p + 46, p + 46 + nlen);
    // câmpul suplimentar ZIP64 (id 0x0001)
    let x = p + 46 + nlen;
    const xend = x + xlen;
    while (x + 4 <= xend) {
      const id = cd.readUInt16LE(x), len = cd.readUInt16LE(x + 2);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(cd.readBigUInt64LE(q)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(cd.readBigUInt64LE(q)); q += 8; }
        if (off === 0xffffffff) { off = Number(cd.readBigUInt64LE(q)); q += 8; }
      }
      x += 4 + len;
    }
    entries.push({ name, method, csize, usize, off });
    p += 46 + nlen + xlen + clen;
  }
  return entries;
}

async function extract(entry) {
  const lh = await range(entry.off, entry.off + 29);
  if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error(`Antet local invalid pentru ${entry.name}`);
  const dataStart = entry.off + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
  const chunks = [];
  const CH = 8 * 1024 * 1024;
  for (let s = 0; s < entry.csize; s += CH) {
    const e = Math.min(entry.csize, s + CH);
    chunks.push(await range(dataStart + s, dataStart + e - 1));
    process.stdout.write(`\r  ${entry.name}: ${((e / entry.csize) * 100).toFixed(0)}%   `);
  }
  process.stdout.write('\n');
  const raw = Buffer.concat(chunks);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateRawSync(raw);
  throw new Error(`Metodă de compresie ZIP nesuportată: ${entry.method}`);
}

/**
 * Conversie în NIfTI-1 compact: imaginea → int16 (sau float32 dacă nu încape), segmentarea → uint8.
 * Antetul (geometria, sform/qform) se păstrează neschimbat; se schimbă doar tipul de date.
 */
function convertNifti(gz, label, asLabel) {
  if (gz[0] !== 0x1f || gz[1] !== 0x8b) throw new Error(`${label}: nu este gzip`);
  const nii = gunzipSync(gz);
  if (nii.readInt32LE(0) !== 348) throw new Error(`${label}: antet NIfTI-1 invalid (sau big-endian)`);
  const dims = [nii.readInt16LE(42), nii.readInt16LE(44), nii.readInt16LE(46)];
  const pix = [nii.readFloatLE(80), nii.readFloatLE(84), nii.readFloatLE(88)].map((v) => +v.toFixed(3));
  const dtype = nii.readInt16LE(70);
  const voxOff = Math.round(nii.readFloatLE(108));
  const slope = nii.readFloatLE(112) || 1, inter = nii.readFloatLE(116) || 0;
  const n = dims[0] * dims[1] * dims[2];
  const body = nii.subarray(voxOff);
  const readers = {
    2: (q) => body[q], 4: (q) => body.readInt16LE(q * 2), 512: (q) => body.readUInt16LE(q * 2),
    8: (q) => body.readInt32LE(q * 4), 16: (q) => body.readFloatLE(q * 4), 64: (q) => body.readDoubleLE(q * 8),
  };
  const rd = readers[dtype];
  if (!rd) throw new Error(`${label}: tip de date NIfTI nesuportat (${dtype})`);
  const vals = new Float32Array(n);
  let min = Infinity, max = -Infinity, integral = true;
  for (let q = 0; q < n; q++) {
    const v = rd(q) * slope + inter;
    vals[q] = v;
    if (v < min) min = v;
    if (v > max) max = v;
    if (integral && v !== Math.round(v)) integral = false;
  }
  let out, code, bits;
  if (asLabel) { out = Uint8Array.from(vals, (v) => Math.round(v)); code = 2; bits = 8; }
  else if (integral && min >= -32768 && max <= 32767) { out = Int16Array.from(vals); code = 4; bits = 16; }
  else { out = vals; code = 16; bits = 32; }
  const head = Buffer.alloc(352);
  nii.copy(head, 0, 0, 348);
  head.writeInt16LE(code, 70);
  head.writeInt16LE(bits, 72);
  head.writeFloatLE(352, 108);
  head.writeFloatLE(1, 112);
  head.writeFloatLE(0, 116);
  head.write('n+1\0', 344, 'latin1');
  const res = gzipSync(Buffer.concat([head, Buffer.from(out.buffer, out.byteOffset, out.byteLength)]), { level: 6 });
  console.log(`  ${label}: ${dims.join(' × ')} voxeli, ${pix.join(' × ')} mm, valori ${min}…${max} → ${(res.length / 1e6).toFixed(1)} MB`);
  return { dims, pix, gz: res };
}

console.log(`GK-Sim Edu – descarc cazul crossmoda_${caseId} (schwannom vestibular, CC BY 4.0)`);
const size = await totalSize();
console.log(`Arhiva sursă: ${(size / 1e9).toFixed(2)} GB – citesc doar directorul central…`);
const entries = await readCentralDirectory(size);
const want = {
  image: `source_training/crossmoda_${caseId}_ceT1.nii.gz`,
  label: `source_training/crossmoda_${caseId}_Label.nii.gz`,
};
const eImg = entries.find((e) => e.name.endsWith(want.image));
const eLab = entries.find((e) => e.name.endsWith(want.label));
if (!eImg || !eLab) {
  console.error(`Cazul ${caseId} nu există în arhivă (cazuri etichetate disponibile: 1–105).`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const img = await extract(eImg);
const lab = await extract(eLab);
const a = convertNifti(img, 'RMN T1 cu contrast', false);
const b = convertNifti(lab, 'Segmentare de referință', true);
if (a.dims.join() !== b.dims.join()) throw new Error('Imaginea și segmentarea au dimensiuni diferite.');
writeFileSync(resolve(outDir, 'case_ceT1.nii.gz'), a.gz);
writeFileSync(resolve(outDir, 'case_label.nii.gz'), b.gz);
writeFileSync(
  resolve(outDir, 'case.json'),
  JSON.stringify(
    {
      id: `crossmoda_${caseId}`,
      titlu: 'Schwannom vestibular – caz demonstrativ (anonimizat)',
      imagine: 'case_ceT1.nii.gz',
      secventa: 'T1 cu contrast (ceT1)',
      segmentare: 'case_label.nii.gz',
      etichete: { 1: 'Tumoră (schwannom vestibular)', 2: 'Cohlee' },
      sursa: 'crossMoDA 2021, Zenodo record 4662239 (derivat din TCIA Vestibular-Schwannoma-SEG)',
      url: 'https://zenodo.org/records/4662239',
      licenta: 'CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)',
      citare: [
        'Shapey J. et al. (2021). Segmentation of Vestibular Schwannoma from MRI: An Open Annotated Dataset and Baseline Algorithm. Scientific Data 8:286. https://doi.org/10.1038/s41597-021-01064-w',
        'Shapey J. et al. (2021). Vestibular-Schwannoma-SEG (v2). The Cancer Imaging Archive. https://doi.org/10.7937/TCIA.9YTJ-5Q73',
        'Dorent R. et al. (2023). CrossMoDA 2021 challenge. Medical Image Analysis 83:102628. https://doi.org/10.1016/j.media.2022.102628',
      ],
      descarcat: new Date().toISOString().slice(0, 10),
    },
    null,
    2,
  ),
);
console.log(`Gata. Fișiere salvate în ${outDir}`);
