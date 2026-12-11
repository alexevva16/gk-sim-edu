import { chromium } from 'playwright';
export async function open(width = 1600, height = 950) {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width, height } });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto('http://localhost:5173/');
  await page.getByText('Am înțeles').click();
  await page.waitForFunction(() => document.querySelector('.status')?.textContent?.includes('Caz demonstrativ încărcat'), null, { timeout: 120000 });
  return { browser, page, logs };
}
/** clic în vederea axială (0), coronală (1), sagitală (2), la fracțiuni din lățime/înălțime */
export async function clickView(page, n, fx, fy, opts = {}) {
  const box = await page.locator('.view-cell').nth(n).boundingBox();
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy, opts);
}
