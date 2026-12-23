// Single frames or contact sheets without a full render.
//   node still.mjs --t 6.9 --out a.png [--vertical]
//   node still.mjs --sheet 0,36,0.5 --cols 8 --out sheet.jpg [--vertical]
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => (process.argv.includes('--' + n) ? process.argv[process.argv.indexOf('--' + n) + 1] : d);
const load = () => {
  for (const base of [here, 'C:/Users/Mario/Desktop/Ventea/', process.cwd() + '/']) {
    try { return createRequire(join(base, 'x.js'))('playwright-core'); } catch { /* next location */ }
  }
  throw new Error('playwright-core not found: run npm ci in the monorepo');
};
export const open = async (vertical) => {
  execFileSync(process.execPath, [join(here, 'build.mjs')]);
  const { chromium } = load();
  const pw = join(homedir(), 'AppData/Local/ms-playwright');
  const dir = existsSync(pw) ? readdirSync(pw).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => a.split('-')[1] - b.split('-')[1]).pop() : null;
  const exe = dir && ['chrome-win64', 'chrome-win'].map((d) => join(pw, dir, d, 'chrome.exe')).find(existsSync);
  const browser = await chromium.launch({ headless: true, executablePath: exe || undefined, args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage({ viewport: vertical ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.stack || e)));
  await page.goto(pathToFileURL(join(here, '..', vertical ? 'vertical' : '.', 'index.html')).href);
  await page.waitForFunction('window.__ready === true', null, { timeout: 20000 }).catch(() => { throw new Error('page not ready: ' + errors.join('\n')); });
  return { browser, page, errors };
};
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const vertical = process.argv.includes('--vertical'), file = resolve(arg('out', 'still.png'));
  const { browser, page, errors } = await open(vertical);
  const t0 = Date.now();
  const data = await page.evaluate(({ t, sheet, cols }) => {
    const c = document.getElementById('stage'), g = c.getContext('2d'), W = c.width, H = c.height;
    if (!sheet) { VW.draw(g, t, W, H); return c.toDataURL('image/png'); }
    const [a, b, s] = sheet, n = Math.round((b - a) / s), w = W > H ? 480 : 270, h = (w * H) / W;
    const o = document.createElement('canvas');
    o.width = cols * w; o.height = Math.ceil(n / cols) * h;
    const q = o.getContext('2d');
    for (let i = 0; i < n; i++) {
      VW.draw(g, a + i * s, W, H);
      const x = (i % cols) * w, y = Math.floor(i / cols) * h;
      q.drawImage(c, x, y, w, h);
      q.fillStyle = '#000'; q.fillRect(x, y, 62, 22);
      q.fillStyle = '#ff0'; q.font = '16px monospace'; q.fillText((a + i * s).toFixed(2), x + 4, y + 16);
    }
    return o.toDataURL('image/jpeg', 0.9);
  }, { t: +arg('t', 0), sheet: arg('sheet') && arg('sheet').split(',').map(Number), cols: +arg('cols', 4) });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(data.split(',')[1], 'base64'));
  await browser.close();
  if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
  console.log(file, Date.now() - t0 + ' ms');
}
