// Scene checks: node tools/test.mjs
import assert from 'node:assert/strict';
import { open } from './still.mjs';

const times = [0, 1.2, 2.7, 4.3, 5.8, 7.7, 8.6, 10.6, 11.2, 12.9, 15.4, 17.2, 18.4, 20.7, 22.1, 23, 25.4, 26.6, 28.2, 29.4, 30.5, 31.3, 32.4, 33.2, 35, 36];
await Promise.all([false, true].map(async (vertical) => {
  const { browser, page, errors } = await open(vertical);
  const r = await page.evaluate((ts) => {
    const c = document.getElementById('stage'), g = c.getContext('2d', { willReadFrequently: true }), W = c.width, H = c.height;
    const frame = (t) => {
      VW.draw(g, t, W, H);
      const d = g.getImageData(0, 0, W, H).data;
      let h = 2166136261, teal = 0, opaque = true, n = 0;
      const tones = new Set();
      for (let i = 0; i < d.length; i += 4) {
        h = Math.imul(h ^ ((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]), 16777619);
        if (d[i + 3] !== 255) opaque = false;
        if (i % 64 === 0) {
          n++;
          tones.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
          if (Math.abs(d[i] - 3) < 14 && Math.abs(d[i + 1] - 173) < 18 && Math.abs(d[i + 2] - 174) < 18) teal++;
        }
      }
      return { t, h: h >>> 0, opaque, tones: tones.size, teal: teal / n };
    };
    const a = ts.map(frame);
    const b = [...ts].reverse().map(frame).reverse(); // seek backwards: no state may leak
    // Solid pixels of the bare mark in each world (halos and shadows are translucent).
    const box = (i, t) => {
      const o = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
      o.translate(W / 2, H / 2);
      VW.mark(o, i, t);
      const d = o.getImageData(0, 0, W, H).data, r = [W, H, 0, 0];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 215) {
        r[0] = Math.min(r[0], x); r[1] = Math.min(r[1], y); r[2] = Math.max(r[2], x); r[3] = Math.max(r[3], y);
      }
      return r;
    };
    const boxes = [0, 1, 2, 3, 4].flatMap((i) => [5.75, 10.75, 15.75, 20.75, 27.75].map((t) => ({ i, t, r: box(i, t) })));
    return { a, b, boxes, dur: VW.DUR, stroke: [g.globalAlpha, g.shadowBlur, g.filter] };
  }, times);
  const name = vertical ? '9:16' : '16:9';
  assert.deepEqual(errors, [], name);
  assert.equal(r.dur, 36);
  r.a.forEach((f, i) => {
    assert.equal(f.h, r.b[i].h, `${name} t=${f.t}: same time must give the same pixels`);
    assert.ok(f.opaque, `${name} t=${f.t}: transparent pixels`);
    assert.ok(f.tones > 4, `${name} t=${f.t}: blank frame`);
  });
  for (const t of [7.7, 12.9, 18.4, 25.4, 29.4, 35]) assert.ok(r.a.find((f) => f.t === t).teal > 0.003, `${name} t=${t}: teal core missing`);
  const ref = r.boxes.find((x) => x.i === 4).r;
  for (const { i, t, r: q } of r.boxes) q.forEach((v, k) => assert.ok(Math.abs(v - ref[k]) <= 2, `${name} world ${i} t=${t}: mark ${q} differs from plain ${ref}`));
  assert.deepEqual(r.stroke, [1, 0, 'none'], `${name}: canvas state leaked`);
  console.log('ok', name, times.length * 2, 'frames, mark', ref.join(','));
  await browser.close();
}));
