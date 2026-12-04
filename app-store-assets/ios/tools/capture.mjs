// Captures real screens of the Carolina Hot Chicken app (vite dev server) for the App Store.
//
// Public catalogue data (tenant, locations, menu, media) comes from the production API
// through the dev server proxy, GET only. Everything that needs an account (profile,
// rewards, orders) is answered locally with mocked data shaped like `apps/mobile/src/api/types.ts`
// and built from the real menu. Any non-GET request is aborted: nothing is ever written
// to the production API.
//
// Usage (dev server must be running, see ../README.md):
//   node app-store-assets/ios/tools/capture.mjs [iphone|ipad|all] [--only=home,menu]
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const BASE = process.env.APP_URL ?? 'http://localhost:5173';
const OUT = path.resolve(import.meta.dirname, '..', 'raw');
const SLUG = 'carolina-hot-chicken';
const key = (name) => `ventea.${SLUG}.${name}`;

const DEVICES = {
  iphone: {
    viewport: { width: 440, height: 956 },
    deviceScaleFactor: 3,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  ipad: {
    viewport: { width: 1032, height: 1376 },
    deviceScaleFactor: 2,
    // iPadOS 13+ Safari reports a Mac UA; an explicit iPad UA keeps Ionic in iOS mode.
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
};

const args = process.argv.slice(2);
const which = args.find((a) => !a.startsWith('--')) ?? 'all';
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');

/* ── Real public data, fetched once (GET) to build the mocks ─────────────── */
const getJson = async (p) => {
  const res = await fetch(`${BASE}${p}`, { headers: { 'X-Tenant-Slug': SLUG } });
  if (!res.ok) throw new Error(`${p} → ${res.status}`);
  return res.json();
};
const menu = await getJson('/api/menu');
const locations = await getJson('/api/locations');
const items = menu.categories.flatMap((c) => c.items);
const byName = (name) => items.find((i) => i.name === name) ?? items[0];
const option = (item, groupName, optionName) =>
  item.modifierGroups.find((g) => g.name === groupName)?.options.find((o) => o.name === optionName);

/* ── Mocked account data (fictitious customer) ─────────────────────────── */
const customer = {
  id: 'demo-customer',
  email: 'alex.morgan@example.com',
  firstName: 'Alex',
  lastName: 'Morgan',
  phone: null,
};
const session = { accessToken: 'demo-access', refreshToken: 'demo-refresh', customer };

const combo = byName('Carolina 4');
const slider = byName('Carolina Classic Slider');
const mozz = byName('Carolina Fire Mozz');
const line = (id, item, quantity, opts) => {
  const selected = opts.filter(Boolean);
  const unit = item.basePriceCents + selected.reduce((s, o) => s + o.priceDeltaCents, 0);
  return {
    id,
    menuItemId: item.id,
    nameSnapshot: item.name,
    quantity,
    unitPriceCents: unit,
    totalCents: unit * quantity,
    selectedOptions: selected.map((o) => ({
      id: o.id,
      nameSnapshot: o.name,
      priceDeltaCents: o.priceDeltaCents,
    })),
    notes: null,
  };
};
const orderLines = [
  line('l1', combo, 1, [option(combo, 'Heat level', 'Hot'), option(combo, 'Extras', 'Ranch dip')]),
  line('l2', slider, 1, [option(slider, 'Heat level', 'Medium')]),
];
const subtotal = orderLines.reduce((s, l) => s + l.totalCents, 0);
const tax = Math.round(subtotal * 0.0725);
const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();
const activeOrder = {
  id: 'demo-order-1',
  code: 'CH-2417',
  status: 'preparing',
  paymentStatus: 'pending',
  fulfillmentType: 'pickup',
  locationId: locations[0].id,
  lines: orderLines,
  subtotalCents: subtotal,
  discountCents: 0,
  taxCents: tax,
  totalCents: subtotal + tax,
  pointsEarned: Math.floor((subtotal + tax) / 100),
  pointsRedeemed: 0,
  placedAt: minutesAgo(6),
  scheduledFor: null,
};
const pastOrder = {
  ...activeOrder,
  id: 'demo-order-0',
  code: 'CH-2288',
  status: 'completed',
  lines: [line('l3', mozz, 2, [])],
  subtotalCents: mozz.basePriceCents * 2,
  taxCents: Math.round(mozz.basePriceCents * 2 * 0.0725),
  totalCents: mozz.basePriceCents * 2 + Math.round(mozz.basePriceCents * 2 * 0.0725),
  placedAt: minutesAgo(60 * 24 * 3),
};
pastOrder.pointsEarned = Math.floor(pastOrder.totalCents / 100);
const ledger = [
  { id: 'r1', points: 50, reason: 'signup_bonus', orderId: null, note: null, createdAt: minutesAgo(60 * 24 * 20) },
  { id: 'r2', points: pastOrder.pointsEarned, reason: 'order_earned', orderId: pastOrder.id, note: null, createdAt: pastOrder.placedAt },
];
const points = ledger.reduce((s, e) => s + e.points, 0);
const balance = { customerId: customer.id, balance: points, lifetimeEarned: points };

const MOCKS = [
  [/^\/api\/me$/, () => customer],
  [/^\/api\/rewards\/balance$/, () => balance],
  [/^\/api\/rewards\/ledger$/, () => ledger],
  [/^\/api\/orders$/, () => [activeOrder, pastOrder]],
  [/^\/api\/orders\/demo-order-1$/, () => activeOrder],
  [/^\/api\/orders\/demo-order-0$/, () => pastOrder],
];
const PUBLIC_GET = /^\/api\/(tenant|locations|menu|media\/)/;

/* ── Screens, in store order ───────────────────────────────────────────── */
const cart = {
  ownerId: customer.id,
  lines: [
    { productId: combo.id, optionIds: [option(combo, 'Heat level', 'Hot').id, option(combo, 'Extras', 'Ranch dip').id], quantity: 1 },
    { productId: slider.id, optionIds: [option(slider, 'Heat level', 'Medium').id], quantity: 2 },
    { productId: mozz.id, optionIds: [], quantity: 1 },
  ],
};

const SCREENS = [
  { name: '01-home', url: '/home' },
  { name: '02-product', url: `/menu/${combo.id}`, prepare: async (page) => {
    // Pick a heat level so the screen shows a real choice being made.
    await page.getByText('Hot', { exact: true }).first().click().catch(() => {});
  } },
  { name: '03-menu', url: '/menu' },
  { name: '04-cart', url: '/cart', cart: true },
  { name: '05-tracking', url: `/orders/${activeOrder.id}` },
  { name: '06-rewards', url: '/profile' },
];

const waitForImages = (page) =>
  page.waitForFunction(() =>
    [...document.images].every((img) => img.complete && (img.naturalWidth > 0 || !img.src)),
    null,
    { timeout: 20_000 },
  ).catch(() => console.warn('  ! some images did not finish loading'));

const capture = async (browser, device) => {
  await mkdir(path.join(OUT, device), { recursive: true });
  for (const screen of SCREENS) {
    if (only && !only.some((o) => screen.name.includes(o))) continue;
    const context = await browser.newContext({
      ...DEVICES[device],
      isMobile: true,
      hasTouch: true,
      locale: 'en-US',
      timezoneId: 'America/New_York',
      colorScheme: 'light',
    });
    await context.addInitScript(
      ({ sessionKey, session, cartKey, cart, withCart, locationKey, locationId }) => {
        if (sessionStorage.getItem('__seeded')) return;
        sessionStorage.setItem('__seeded', '1');
        localStorage.clear();
        localStorage.setItem(sessionKey, JSON.stringify(session));
        localStorage.setItem(locationKey, locationId);
        if (withCart) localStorage.setItem(cartKey, JSON.stringify(cart));
      },
      {
        sessionKey: key('session'),
        session,
        cartKey: key('cart'),
        cart,
        withCart: Boolean(screen.cart),
        locationKey: key('location'),
        locationId: locations[0].id,
      },
    );
    const page = await context.newPage();
    page.on('pageerror', (e) => console.warn('  ! pageerror', e.message));
    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      // The glob also matches app source modules (`/src/api/*.ts`): only the API is handled.
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (req.method() !== 'GET') {
        console.warn(`  ! blocked ${req.method()} ${url.pathname}`);
        return route.abort();
      }
      if (PUBLIC_GET.test(url.pathname)) return route.continue();
      const mock = MOCKS.find(([re]) => re.test(url.pathname));
      if (mock) return route.fulfill({ json: mock[1]() });
      console.warn(`  ! unmocked GET ${url.pathname} → 404`);
      return route.fulfill({ status: 404, json: { statusCode: 404, message: 'Not found' } });
    });
    await page.goto(`${BASE}${screen.url}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);
    if (screen.prepare) await screen.prepare(page);
    await waitForImages(page);
    await page.waitForTimeout(700);
    const file = path.join(OUT, device, `${screen.name}.png`);
    await page.screenshot({ path: file });
    console.log(`  ✓ ${device}/${screen.name}.png`);
    await context.close();
  }
};

const browser = await chromium.launch();
for (const device of which === 'all' ? Object.keys(DEVICES) : [which]) {
  console.log(device);
  await capture(browser, device);
}
await browser.close();
