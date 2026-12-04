// Builds the App Store marketing frames from the raw captures.
//
//   raw/<device>/*.png  →  svg/<device>/*.svg  (self-contained: screenshot, logo and
//                                              fonts embedded as base64)
//                       →  png/<device>/*.png  (exact Apple size, RGB, no alpha)
//
// Usage: node app-store-assets/ios/tools/frames.mjs
// Needs: playwright-core (repo node_modules) and ImageMagick (`magick`) for the logo
// conversion and the alpha flattening.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const REPO = path.resolve(ROOT, '..', '..');
const brand = JSON.parse(
  await readFile(path.join(REPO, 'apps/mobile/brands/brand.carolina.json'), 'utf8'),
);
const { primary: RED, secondary: CHARCOAL, accent: YELLOW } = brand.colors;

/* Headlines: short, truthful, about what each screen really does. */
const SCREENS = [
  { file: '01-home', bg: 'red', lines: ['Hot chicken,', 'order ahead'], sub: 'Browse the menu and order for pickup.' },
  { file: '02-product', bg: 'dark', lines: ['Pick your', 'heat level'], sub: 'From Mild to Reaper, extras your way.' },
  { file: '03-menu', bg: 'red', lines: ['The whole menu', 'in your hand'], sub: 'Combos, sandwiches, wings and starters.' },
  { file: '04-cart', bg: 'dark', lines: ['Your order,', 'your way'], sub: 'Review your cart and check out in a few taps.' },
  { file: '05-tracking', bg: 'red', lines: ['Track your', 'order live'], sub: 'See when it is in the kitchen and ready.' },
  { file: '06-rewards', bg: 'dark', lines: ['Earn points', 'on every order'], sub: 'Your points and activity, always at hand.' },
];

/* Layout per device: the iPad gets its own proportions, not a stretched iPhone. */
const DEVICES = {
  iphone: {
    width: 1320, height: 2868, src: [1320, 2868],
    logo: { size: 128, y: 70 },
    headline: { size: 150, y1: 345, y2: 490, oneLine: false },
    sub: { size: 52, y: 585 },
    screen: { width: 940, y: 690, radius: 104, bezel: 22 },
  },
  ipad: {
    width: 2064, height: 2752, src: [2064, 2752],
    logo: { size: 140, y: 70 },
    headline: { size: 140, y1: 380, oneLine: true },
    sub: { size: 60, y: 490 },
    screen: { width: 1440, y: 640, radius: 52, bezel: 34 },
  },
};

const b64 = async (file) => (await readFile(file)).toString('base64');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/* Fonts of the app itself (Barlow / Barlow Condensed, OFL), embedded. */
const fontDir = path.join(REPO, 'apps/mobile/src/assets/fonts');
const fontCss = (
  await Promise.all(
    [
      ['Barlow Condensed', 700, 'BarlowCondensed-700-latin.woff2'],
      ['Barlow', 500, 'Barlow-500-latin.woff2'],
    ].map(
      async ([family, weight, file]) =>
        `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${await b64(path.join(fontDir, file))}) format('woff2');}`,
    ),
  )
).join('');

/* Brand logo (public GET of the brand's logoUrl), converted to a small PNG. */
const scratch = path.join(os.tmpdir(), 'chc-app-store-frames');
await mkdir(scratch, { recursive: true });
const logoPng = path.join(scratch, 'logo.png');
const logoRes = await fetch(brand.logoUrl);
if (!logoRes.ok) throw new Error(`logo → ${logoRes.status}`);
await writeFile(path.join(scratch, 'logo.webp'), Buffer.from(await logoRes.arrayBuffer()));
execFileSync('magick', [path.join(scratch, 'logo.webp'), '-resize', '320x320', logoPng]);
const logo = await b64(logoPng);

const svgFor = async (device, screen, rawB64) => {
  const d = DEVICES[device];
  const { width: W, height: H } = d;
  const dark = screen.bg === 'dark';
  const base = dark ? CHARCOAL : RED;
  const glow = dark ? RED : YELLOW;
  const highlight = YELLOW;
  const sw = d.screen.width;
  const sh = Math.round((sw * d.src[1]) / d.src[0]);
  const sx = Math.round((W - sw) / 2);
  const sy = d.screen.y;
  const bz = d.screen.bezel;
  const r = d.screen.radius;
  const headline = d.headline.oneLine
    ? `<text x="${W / 2}" y="${d.headline.y1}" class="h" font-size="${d.headline.size}"><tspan fill="#FFFFFF">${esc(screen.lines[0])} </tspan><tspan fill="${highlight}">${esc(screen.lines[1])}</tspan></text>`
    : `<text x="${W / 2}" y="${d.headline.y1}" class="h" font-size="${d.headline.size}" fill="#FFFFFF">${esc(screen.lines[0])}</text>
  <text x="${W / 2}" y="${d.headline.y2}" class="h" font-size="${d.headline.size}" fill="${highlight}">${esc(screen.lines[1])}</text>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <style>${fontCss}
      .h{font-family:'Barlow Condensed','SF Pro Display','Helvetica Neue',Arial,sans-serif;font-weight:700;text-transform:uppercase;text-anchor:middle;letter-spacing:0.01em}
      .s{font-family:'Barlow','SF Pro Text','Helvetica Neue',Arial,sans-serif;font-weight:500;text-anchor:middle}
    </style>
    <radialGradient id="glow" cx="50%" cy="38%" r="70%">
      <stop offset="0" stop-color="${glow}" stop-opacity="${dark ? 0.32 : 0.28}"/>
      <stop offset="1" stop-color="${glow}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.28"/>
    </linearGradient>
    <pattern id="stripes" width="64" height="64" patternUnits="userSpaceOnUse" patternTransform="rotate(-30)">
      <rect width="22" height="64" fill="#FFFFFF" opacity="0.035"/>
    </pattern>
    <clipPath id="screen"><rect x="${sx}" y="${sy}" width="${sw}" height="${sh}" rx="${r}"/></clipPath>
    <filter id="shadow" x="-20%" y="-10%" width="140%" height="130%">
      <feDropShadow dx="0" dy="30" stdDeviation="40" flood-color="#000" flood-opacity="0.45"/>
    </filter>
  </defs>
  <rect width="${W}" height="${H}" fill="${base}"/>
  <rect width="${W}" height="${H}" fill="url(#stripes)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  <rect width="${W}" height="${H}" fill="url(#shade)"/>
  <image x="${(W - d.logo.size) / 2}" y="${d.logo.y}" width="${d.logo.size}" height="${d.logo.size}" xlink:href="data:image/png;base64,${logo}"/>
  ${headline}
  <text x="${W / 2}" y="${d.sub.y}" class="s" font-size="${d.sub.size}" fill="#FFFFFF" fill-opacity="0.88">${esc(screen.sub)}</text>
  <g filter="url(#shadow)">
    <rect x="${sx - bz}" y="${sy - bz}" width="${sw + 2 * bz}" height="${sh + 2 * bz}" rx="${r + bz}" fill="#0B0A0A"/>
  </g>
  <rect x="${sx - bz + 3}" y="${sy - bz + 3}" width="${sw + 2 * bz - 6}" height="${sh + 2 * bz - 6}" rx="${r + bz - 3}" fill="none" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="3"/>
  <image x="${sx}" y="${sy}" width="${sw}" height="${sh}" preserveAspectRatio="xMidYMid slice" clip-path="url(#screen)" xlink:href="data:image/png;base64,${rawB64}"/>
</svg>
`;
};

const browser = await chromium.launch();
for (const device of Object.keys(DEVICES)) {
  const d = DEVICES[device];
  await mkdir(path.join(ROOT, 'svg', device), { recursive: true });
  await mkdir(path.join(ROOT, 'png', device), { recursive: true });
  const page = await browser.newPage({ viewport: { width: d.width, height: d.height }, deviceScaleFactor: 1 });
  for (const screen of SCREENS) {
    const raw = path.join(ROOT, 'raw', device, `${screen.file}.png`);
    const svgPath = path.join(ROOT, 'svg', device, `${screen.file}.svg`);
    const pngPath = path.join(ROOT, 'png', device, `${screen.file}.png`);
    await writeFile(svgPath, await svgFor(device, screen, await b64(raw)));
    await page.goto(pathToFileURL(svgPath).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(150);
    const tmp = path.join(scratch, `${device}-${screen.file}.png`);
    await page.screenshot({ path: tmp, clip: { x: 0, y: 0, width: d.width, height: d.height } });
    // Apple rejects alpha: flatten onto the frame's own background, 24-bit RGB.
    const base = screen.bg === 'dark' ? CHARCOAL : RED;
    execFileSync('magick', [tmp, '-background', base, '-alpha', 'remove', '-alpha', 'off', `PNG24:${pngPath}`]);
    console.log(`✓ ${device}/${screen.file}`);
  }
  await page.close();
}
await browser.close();
