// verifică build-ul static servit dintr-un subdosar: node e2e/static.mjs <url>
import { chromium } from 'playwright';
const url = process.argv[2];
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1600, height: 950 } });
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => errs.push(e.message.slice(0, 200)));
page.on('requestfailed', (r) => errs.push('eșuat: ' + r.url()));
await page.goto(url);
console.log('avertisment la pornire:', (await page.locator('body').innerText()).includes('Simulator educațional – nu este dispozitiv medical'));
await page.getByRole('button').filter({ hasText: /înțeles|Am|Continu/i }).first().click().catch(() => {});
await page.waitForFunction(() => /Caz demonstrativ încărcat/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 120000 });
console.log('stare:', await page.locator('.status span').first().innerText());
console.log('erori:', errs.length ? errs.join(' | ') : 'niciuna');
await b.close();
