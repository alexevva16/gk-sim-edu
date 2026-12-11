import { open, clickView } from './lib.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
// serie secundară sintetică: cazul demo cu intensități inversate („pseudo-T2”) și deplasat cu 10 voxeli pe x (4,1 mm)
const nii = gunzipSync(readFileSync('public/demo/case_ceT1.nii.gz'));
const out = Buffer.from(nii);
const nx = 512, n = 512 * 512 * 120, src = new Int16Array(nii.buffer, nii.byteOffset + 352, n), dst = new Int16Array(out.buffer, out.byteOffset + 352, n);
for (let q = 0; q < n; q++) { const i = q % nx; const v = i >= 10 ? src[q - 10] : 0; dst[q] = v > 60 ? Math.max(0, 1500 - v) : 0; }
writeFileSync('shots/secundar_T2.nii.gz', gzipSync(out, { level: 1 }));

const { browser, page, logs } = await open();
const panel = (name) => page.locator('.steps button', { hasText: name }).click();
const status = () => page.locator('.status span').first().innerText();
const side = () => page.locator('.side').innerText();
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name); } catch (e) { console.log('FAIL', name, '\n     ', e.message.split('\n').slice(0, 3).join(' | ')); } };
const waitDose = async () => { await page.waitForTimeout(400); await page.waitForFunction(() => !document.querySelector('.status .right')?.textContent, null, { timeout: 120000 }); };
const box = await page.locator('.view-cell').nth(0).boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
const dragView = async (dx0, dy0, dx1, dy1) => { await page.mouse.move(cx + dx0, cy + dy0); await page.mouse.down(); await page.mouse.move(cx + dx1, cy + dy1, { steps: 5 }); await page.mouse.up(); };

await step('fuziune: serie secundară + înregistrare automată', async () => {
  await page.locator('input[type=file]').first().setInputFiles('shots/secundar_T2.nii.gz'); // asPrimary=false implicit → secundară
  await page.waitForFunction(() => /a fost adăugată ca imagine secundară/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 60000 });
  await page.getByRole('button', { name: 'Înregistrare rigidă automată' }).click();
  await page.waitForFunction(() => /Înregistrare automată: NMI/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 180000 });
  console.log('     ', await status());
  const t = await page.locator('fieldset', { hasText: 'Fuziune de imagini' }).locator('input[type=number]').evaluateAll((els) => els.map((e) => e.value));
  console.log('      translații/rotații găsite:', t.join(', '), '(serie deplasată sintetic cu 4,1 mm pe D–S)');
  await page.locator('fieldset', { hasText: 'Fuziune de imagini' }).locator('select').selectOption('sah');
  await page.screenshot({ path: 'shots/08_fuziune.png' });
  await page.getByRole('button', { name: 'suprapusă' }).click();
});
await step('măsurători: distanță, unghi, ROI', async () => {
  await page.getByRole('button', { name: 'Distanță' }).click(); await dragView(-60, -60, 0, -60);
  await page.getByRole('button', { name: 'ROI', exact: true }).click(); await dragView(-30, 20, 10, 50);
  await page.getByRole('button', { name: 'Unghi' }).click();
  for (const [dx, dy] of [[40, -80], [80, -80], [80, -40]]) await page.mouse.click(cx + dx, cy + dy);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'shots/09_masuratori.png', clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
});
await step('conturare: poligon + prag + margine PTV + boolean', async () => {
  await panel('Conturare');
  await page.getByRole('button', { name: '+ GTV' }).click();
  await page.getByRole('button', { name: 'Poligon' }).click();
  for (const [dx, dy] of [[-12, -10], [12, -10], [14, 10], [-10, 12]]) await page.mouse.click(cx + dx, cy + dy);
  await page.mouse.dblclick(cx - 12, cy + 2);
  await page.waitForTimeout(300);
  const v1 = await page.locator('.grid-table tr', { hasText: 'GTV' }).locator('td').nth(3).innerText();
  await page.getByRole('button', { name: 'Din reticul' }).click();
  await page.getByRole('button', { name: 'Prag', exact: true }).click();
  await page.mouse.click(cx + 3, cy + 16);
  await page.getByRole('button', { name: 'Creează structură nouă (ex. PTV)' }).click();
  await page.waitForTimeout(500);
  const rows = await page.locator('.grid-table').first().locator('tbody tr').allInnerTexts();
  console.log('      GTV după poligon:', v1, 'cm³ | structuri:', rows.map((r) => r.replace(/\s+/g, ' ').slice(0, 60)).join(' ; '));
  if (!(Number(v1) > 0)) throw new Error('poligonul nu a umplut nimic');
  for (const name of ['PTV', 'GTV']) await page.locator('.grid-table tr', { hasText: name }).first().getByTitle('Șterge structura').click();
});
await step('shot manual: plasare, sectoare (blocare + compozit), gamma, pondere, copiere, blocare automată', async () => {
  await panel('Shot-uri');
  await page.getByRole('button', { name: /Plasează shot/ }).click();
  await page.mouse.click(cx, cy);
  await waitDose();
  const t0 = (await side()).match(/Timp total de iradiere \/ fracțiune\s+([\d:]+)/)?.[1];
  await page.locator('.sector-wheel g').nth(0).click();   // 8 → 16
  await page.locator('.sector-wheel g').nth(3).click(); await page.locator('.sector-wheel g').nth(3).click(); // 8 → 16 → blocat
  await waitDose();
  const row = (await page.locator('.grid-table tbody tr').first().innerText()).replace(/\s+/g, ' ');
  const t1 = (await side()).match(/Timp total de iradiere \/ fracțiune\s+([\d:]+)/)?.[1];
  console.log('      shot compozit:', row, '| timp', t0, '→', t1);
  if (!/compozit/.test(row)) throw new Error('sectoarele nu s-au schimbat');
  await page.locator('fieldset', { hasText: 'Shot-ul 1' }).locator('select').selectOption('70');
  await page.getByTitle('Copiază shot-ul').first().click();
  await waitDose();
  await page.locator('fieldset', { hasText: 'Blocare automată' }).locator('input[type=checkbox]').check();
  await page.getByRole('button', { name: 'Blochează 1 sector' }).click();
  await waitDose();
  console.log('     ', await status());
  console.log('     ', (await page.locator('.grid-table tbody').first().innerText()).replace(/\s+/g, ' '));
  await page.screenshot({ path: 'shots/10_shot_compozit.png' });
});
await step('doză în punct și profil pe linie', async () => {
  await page.getByRole('button', { name: 'Doză în punct' }).click(); await page.mouse.click(cx + 2, cy + 2);
  await page.getByRole('button', { name: 'Profil de doză' }).click(); await dragView(-70, 0, 70, 0);
  await panel('Evaluare');
  const f = await page.locator('fieldset', { hasText: 'Doză în punct și profil' }).innerText();
  console.log('     ', f.replace(/\s+/g, ' ').slice(0, 200));
  if (!/Gy \(\d+% din maxim\)/.test(f) || !(await page.locator('svg[aria-label="Profil de doză"]').count())) throw new Error('lipsește doza în punct sau profilul');
  await page.locator('fieldset', { hasText: 'Doză în punct și profil' }).screenshot({ path: 'shots/11_profil.png' });
});
await step('mod fără cadru: CBCT simulat, efectul erorii, corecție', async () => {
  await panel('Evaluare');
  const cov = async () => (await side()).match(/Acoperire\s+([\d.]+)%/)?.[1];
  const before = await cov();
  await panel('Stereotaxie');
  await page.getByRole('button', { name: /Fără cadru/ }).click();
  await page.getByRole('button', { name: 'Simulează un CBCT de poziționare' }).click();
  await page.locator('label', { hasText: 'arată efectul asupra dozei' }).locator('input').check();
  await waitDose();
  console.log('     ', (await side()).match(/Deplasare detectată[^\n]*\n[^\n]*/)?.[0].replace(/\s+/g, ' '));
  await panel('Evaluare'); const during = await cov();
  await panel('Stereotaxie'); await page.getByRole('button', { name: 'Aplică corecția de poziție' }).click(); await waitDose();
  await panel('Evaluare'); const after = await cov();
  console.log(`      acoperire: ${before}% → fără corecție ${during}% → după corecție ${after}%`);
  if (before !== after) throw new Error('corecția nu a readus planul la starea inițială');
});
await step('conturul craniului din măsurători manuale schimbă timpii', async () => {
  await panel('Shot-uri');
  const t = async () => (await side()).match(/Timp total de iradiere \/ fracțiune\s+([\d:]+)/)?.[1];
  const a = await t();
  await panel('Stereotaxie'); await page.getByRole('button', { name: 'Din măsurători manuale' }).click(); await waitDose();
  await panel('Shot-uri'); const b = await t();
  console.log(`      timp: ${a} (contur din imagine) → ${b} (elipsoid)`);
});
console.log('--- consolă:', logs.filter((l) => !/niivue-warn/.test(l)).slice(0, 12).join('\n') || 'fără erori');
await browser.close();
