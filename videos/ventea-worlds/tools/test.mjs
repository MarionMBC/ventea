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
    // Solid pixels of a world drawn without its background (halos and shadows are translucent).
    const shape = (i, t) => {
      const o = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
      o.translate(W / 2, H / 2);
      VW.bare(o, i, t, W, H);
      const d = o.getImageData(0, 0, W, H).data, r = [W, H, 0, 0];
      let area = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 215) {
        area++;
        r[0] = Math.min(r[0], x); r[1] = Math.min(r[1], y); r[2] = Math.max(r[2], x); r[3] = Math.max(r[3], y);
      }
      return { r, area };
    };
    const rest = [5.75, 10.6, 15.75, 20.75, 27.75].flatMap((t) => [0, 1, 2, 3].map((i) => ({ i, t, s: shape(i, t), ref: shape(4, t) })));
    // Frame by frame through the first and last moments of each world's set piece, against the plain mark on the same frame
    // so the shared beat cancels out.
    const drift = (i, t) => {
      const s = shape(i, t), ref = shape(4, t);
      return { r: s.r.map((v, k) => v - ref.r[k]), area: s.area / ref.area };
    };
    const seams = [[0, 13.6, 1], [0, 19.2, -1], [1, 23.6, 1], [1, 29.2, -1], [2, 33.6, 1], [2, 39.2, -1], [3, 43.2, 1], [3, 48, -1]].map(([i, b, dir]) => (
      { i, b, s: [-1, 0, 1, 2, 3, 4, 5, 6].map((k) => drift(i, b * 0.5 + (dir * k) / 60)) }));
    return { a, b, rest, seams, dur: VW.DUR, stroke: [g.globalAlpha, g.shadowBlur, g.filter] };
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
  for (const { i, t, s, ref } of r.rest) {
    s.r.forEach((v, k) => assert.ok(Math.abs(v - ref.r[k]) <= 2, `${name} world ${i} t=${t}: mark ${s.r} differs from plain ${ref.r}`));
    assert.ok(Math.abs(s.area / ref.area - 1) < 0.02, `${name} world ${i} t=${t}: area ${s.area} vs ${ref.area}`);
  }
  // Real motion speeds up from rest; a jump is a big step that the next frame does not carry on.
  for (const { i, b, s } of r.seams) {
    const step = s.slice(1).map((f, k) => ({ px: Math.max(...f.r.map((v, n) => Math.abs(v - s[k].r[n]))), area: Math.abs(f.area - s[k].area) }));
    step.slice(0, -1).forEach((d, k) => {
      const at = `${name} world ${i} beat ${b} frame ${k}`;
      assert.ok(d.px <= 2 + 2 * step[k + 1].px, `${at}: mark jumps ${d.px}px`);
      assert.ok(d.area <= 0.01 + 2 * step[k + 1].area, `${at}: area jumps ${(d.area * 100).toFixed(1)}%`);
    });
  }
  assert.deepEqual(r.stroke, [1, 0, 'none'], `${name}: canvas state leaked`);
  console.log('ok', name, times.length * 2, 'frames, mark steady');
  await browser.close();
}));
