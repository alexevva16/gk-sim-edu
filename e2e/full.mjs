import { open, clickView } from './lib.mjs';
import { writeFileSync } from 'node:fs';
const { browser, page, logs } = await open();
const panel = (name) => page.locator('.steps button', { hasText: name }).click();
const status = () => page.locator('.status span').first().innerText();
const side = () => page.locator('.side').innerText();
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name); } catch (e) { console.log('FAIL', name, '\n     ', e.message.split('\n')[0]); } };
const waitDose = () => page.waitForFunction(() => !document.querySelector('.status .right')?.textContent, null, { timeout: 120000 });

await step('stereotaxie: detectare automată', async () => {
  await panel('Stereotaxie');
  await page.getByRole('button', { name: 'Detectare automată' }).click();
  const s = await status();
  if (!/Eroare medie de potrivire: 0\.00 mm/.test(s)) throw new Error(s);
  console.log('     ', s);
});
await step('conturare: GTV cu pensula pe 2 secțiuni + interpolare + Dice', async () => {
  await panel('Conturare');
  await page.getByRole('button', { name: '+ GTV' }).click();
  await page.getByRole('button', { name: 'Pensulă' }).click();
  await page.locator('.side input[type=range]').first().fill('6');
  const box = await page.locator('.view-cell').nth(0).boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const stroke = async () => { await page.mouse.move(cx - 6, cy); await page.mouse.down(); await page.mouse.move(cx + 6, cy + 4, { steps: 4 }); await page.mouse.up(); };
  await page.mouse.move(cx, cy);
  for (let q = 0; q < 3; q++) await page.mouse.wheel(0, 100);   // 3 secțiuni mai jos
  await page.waitForTimeout(200); await stroke();
  for (let q = 0; q < 6; q++) await page.mouse.wheel(0, -100);  // 6 secțiuni mai sus
  await page.waitForTimeout(200); await stroke();
  await page.getByRole('button', { name: 'Interpolează între secțiuni' }).click();
  console.log('     ', await status());
  await page.locator('fieldset', { hasText: 'Comparație cu segmentarea' }).locator('select').selectOption({ label: 'Tumoră (referință)' });
  await page.getByRole('button', { name: 'Calculează' }).click();
  const t = await page.locator('fieldset', { hasText: 'Comparație cu segmentarea' }).innerText();
  console.log('     ', t.replace(/\s+/g, ' ').slice(-120));
  await page.screenshot({ path: 'shots/03_conturare.png' });
  // șterge GTV-ul de test ca planificarea să folosească tumora de referință
  await page.locator('.grid-table tr', { hasText: 'GTV' }).getByTitle('Șterge structura').click();
});
await step('optimizare: plan nou', async () => {
  await panel('Optimizare');
  await page.getByRole('button', { name: 'Generează un plan nou' }).click();
  await page.waitForFunction(() => /Optimizare încheiată/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 300000 });
  console.log('     ', await status());
  await waitDose();
  console.log('     ', (await page.locator('fieldset', { hasText: 'Rezultatul optimizării' }).innerText()).replace(/\s+/g, ' ').slice(0, 600));
});
await step('evaluare: indici, DVH, constrângeri', async () => {
  await panel('Evaluare');
  await page.waitForTimeout(800);
  console.log('     ', (await page.locator('fieldset', { hasText: 'Indici de calitate' }).innerText()).replace(/\s+/g, ' '));
  console.log('     ', (await page.locator('fieldset', { hasText: 'Constrângeri pentru' }).locator('table').first().innerText()).replace(/\s+/g, ' '));
  await page.getByRole('button', { name: 'Salvează versiunea curentă' }).click();
  await page.screenshot({ path: 'shots/04_evaluare.png' });
});
await step('shot-uri: tabel și timpi; blocare sector', async () => {
  await panel('Shot-uri');
  console.log('     ', (await page.locator('.grid-table tbody').first().innerText()).replace(/\s+/g, ' ').slice(0, 400));
  const t = await side();
  console.log('     ', t.match(/Timp total de iradiere \/ fracțiune\s+[\d:]+ min/)?.[0], '|', t.match(/Rata de doză la data tratamentului\s+[\d.]+ Gy\/min/)?.[0]);
  await page.screenshot({ path: 'shots/05_plan.png' });
});
await step('fracționare: 3 fracțiuni', async () => {
  await panel('Fracționare');
  await page.getByRole('row', { name: /^3 / }).getByRole('button', { name: 'Aplică' }).click();
  console.log('     ', (await side()).match(/Doză totală de prescripție[^\n]*\n[^\n]*/)?.[0].replace(/\s+/g, ' '));
  await page.getByRole('row', { name: /^1 / }).getByRole('button', { name: 'Aplică' }).click();
});
await step('simulare: rulează până la capăt + aprobare', async () => {
  await panel('Simulare');
  await page.locator('.side select').selectOption('120');
  await page.getByRole('button', { name: /Pornește simularea/ }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'shots/06_simulare.png' });
  await page.waitForFunction(() => /Tratament încheiat/.test(document.querySelector('.side')?.textContent ?? ''), null, { timeout: 240000 });
  console.log('     ', (await side()).match(/Cronometru iradiere\s+[^\n]+/)?.[0]);
  for (const b of ['1. Verificare', '2. Aprobare', '3. Trimite la tratament (fictiv)']) await page.getByRole('button', { name: b }).click();
  console.log('     ', await status());
});
await step('raport: PDF + JSON salvare/încărcare', async () => {
  await panel('Raport');
  let dl = page.waitForEvent('download', { timeout: 60000 });
  await page.getByRole('button', { name: 'Exportă raportul PDF' }).click();
  let d = await dl; await d.saveAs('shots/raport.pdf');
  console.log('     ', await status());
  dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Salvează planul…' }).click();
  d = await dl; await d.saveAs('shots/plan.json');
  await page.locator('input[type=file][accept*=json]').setInputFiles('shots/plan.json');
  await page.waitForTimeout(500);
  console.log('     ', await status());
});
await step('învățare: tutorial + exercițiu + limitări', async () => {
  await panel('Învățare');
  const t = await side();
  console.log('      pași îndepliniți:', (t.match(/✔ Pasul/g) ?? []).length, '/ 9');
  await page.getByRole('button', { name: 'Exerciții' }).click();
  console.log('     ', (await side()).match(/Scor: \d+ \/ 100/)?.[0]);
  await page.screenshot({ path: 'shots/07_exercitii.png' });
  await page.getByRole('button', { name: 'Limitările simulatorului' }).click();
  console.log('      limitări listate:', await page.locator('.side ul.plain li').count());
});
console.log('--- consolă:', logs.filter((l) => !/niivue-warn/.test(l)).slice(0, 12).join('\n') || 'fără erori');
await browser.close();
