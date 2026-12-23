/*
 * Ventea — one core, four worlds.
 * Pure Canvas 2D scene: VW.draw(ctx, t, W, H) paints the frame at time t (seconds).
 * No clocks, no unseeded randomness: same t, same pixels.
 */
(() => {
  'use strict';

  // ------------------------------------------------------------------ brand
  const C = {
    navy: '#0b1e3a', deep: '#06182c', ink: '#030d18', blue: '#14315c',
    teal: '#03adae', tealD: '#00696b', aqua: '#e2f4f4', white: '#ffffff',
  };
  const V_D = 'M224 345 L385 345 C424 345 449 367 465 395 L730 830 Q746 854 731 878 L680 950 C660 977 636 986 610 985 C582 984 557 968 540 940 L210 380 C201 365 203 345 224 345 Z';
  const T_D = 'M760 850 C757.5 836.7 758.3 800.8 745.0 770.0 C731.7 739.2 693.8 691.7 680.0 665.0 C666.2 638.3 665.0 627.5 662.0 610.0 C659.0 592.5 662.0 568.3 662.0 560.0 L662 490 C662 420 715 345 800 345 L1068 345 Q1090 345 1081 366 L1030 450 C1012 482 985 500 945 500 L850 500 Q815 500 815 535 L815 715 C815 770 795 815 760 850 Z';
  const WORD_D = [
    ['#ffffff', 'M62.8 -42.2 90.2 -108.4H126.4L81.6 0H42.4L-2.2 -108.4H36.8Z'],
    ['#ffffff', 'M239.4 -44.6H160.6Q163 -36.2 169.9 -31.7Q176.8 -27.2 187.2 -27.2Q195 -27.2 200.7 -29.4Q206.4 -31.6 212.2 -36.6L232.2 -15.8Q216.4 1.8 186 1.8Q167 1.8 152.6 -5.4Q138.2 -12.6 130.3 -25.4Q122.4 -38.2 122.4 -54.4Q122.4 -70.4 130.1 -83.1Q137.8 -95.8 151.4 -103Q165 -110.2 182 -110.2Q198.2 -110.2 211.4 -103.5Q224.6 -96.8 232.3 -84.1Q240 -71.4 240 -54Q240 -53.6 239.4 -44.6ZM160 -64.6H204.4Q202.8 -73.2 196.9 -78.2Q191 -83.2 182.2 -83.2Q173.4 -83.2 167.5 -78.2Q161.6 -73.2 160 -64.6Z'],
    ['#ffffff', 'M366 -62V0H328V-55.8Q328 -78 310.2 -78Q300.4 -78 294.5 -71.6Q288.6 -65.2 288.6 -52.4V0H250.6V-108.4H286.8V-96.6Q293.2 -103.2 302 -106.7Q310.8 -110.2 321.2 -110.2Q341.4 -110.2 353.7 -98.2Q366 -86.2 366 -62Z'],
    ['#03adae', 'M457.6 -4.4Q452.8 -1.4 445.9 0.2Q439 1.8 431.2 1.8Q410 1.8 398.6 -8.6Q387.2 -19 387.2 -39.6V-76H371.4V-104.4H387.2V-132.6H425.2V-104.4H450V-76H425.2V-40Q425.2 -34.2 428.3 -30.9Q431.4 -27.6 436.6 -27.6Q443.2 -27.6 448.2 -31Z'],
    ['#03adae', 'M575.4 -44.6H496.6Q499 -36.2 505.9 -31.7Q512.8 -27.2 523.2 -27.2Q531 -27.2 536.7 -29.4Q542.4 -31.6 548.2 -36.6L568.2 -15.8Q552.4 1.8 522 1.8Q503 1.8 488.6 -5.4Q474.2 -12.6 466.3 -25.4Q458.4 -38.2 458.4 -54.4Q458.4 -70.4 466.1 -83.1Q473.8 -95.8 487.4 -103Q501 -110.2 518 -110.2Q534.2 -110.2 547.4 -103.5Q560.6 -96.8 568.3 -84.1Q576 -71.4 576 -54Q576 -53.6 575.4 -44.6ZM496 -64.6H540.4Q538.8 -73.2 532.9 -78.2Q527 -83.2 518.2 -83.2Q509.4 -83.2 503.5 -78.2Q497.6 -73.2 496 -64.6Z'],
    ['#03adae', 'M688.2 -60.2V0H652.8V-14Q644.6 1.8 620.8 1.8Q608.2 1.8 599 -2.6Q589.8 -7 585.1 -14.5Q580.4 -22 580.4 -31.6Q580.4 -47 592.2 -55.5Q604 -64 628.6 -64H650.2Q649.2 -81.2 627.2 -81.2Q619.4 -81.2 611.4 -78.7Q603.4 -76.2 597.8 -71.8L585 -97.6Q594 -103.6 606.9 -106.9Q619.8 -110.2 632.8 -110.2Q659.8 -110.2 674 -97.9Q688.2 -85.6 688.2 -60.2ZM650.2 -34.8V-44.2H633.8Q617.2 -44.2 617.2 -33.2Q617.2 -28.2 621 -25.2Q624.8 -22.2 631.4 -22.2Q638 -22.2 643 -25.4Q648 -28.6 650.2 -34.8Z'],
  ];
  const WORDMARK = WORD_D.map(([c, d]) => [c, new Path2D(d)]);
  const PV = new Path2D(V_D);
  const PT = new Path2D(T_D);
  const PM = new Path2D(V_D + ' ' + T_D);
  const CX = 642, CY = 665, MS = 1.06; // mark centre and size on screen
  const BX = 170, BY = 310, BW = 945, BH = 710, TR = 1.5; // texture box and resolution
  const SANS = '"Geist", system-ui, sans-serif';
  const MONO = '"Geist Mono", ui-monospace, monospace';

  // ------------------------------------------------------------------ helpers
  const BEAT = 0.5, DUR = 36, TAU = Math.PI * 2;
  const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, p) => a + (b - a) * p;
  const prog = (x, a, b) => clamp((x - a) / (b - a));
  const io = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const out = (p) => 1 - Math.pow(1 - p, 4);
  const inn = (p) => p * p * p;
  const back = (p) => 1 + 2.4 * Math.pow(p - 1, 3) + 1.4 * Math.pow(p - 1, 2);
  const rng = (s) => () => {
    s = (s + 0x6d2b79f5) | 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  const hash = (a, b = 0) => {
    const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const env = (b, a0, a1, b0, b1, e = io) => e(prog(b, a0, a1)) * (1 - e(prog(b, b0, b1)));
  const pulse = (b, k = 5) => Math.exp(-(b - Math.floor(b)) * k);
  const keys = (b, ks) => {
    if (b <= ks[0][0]) return ks[0][1];
    for (let i = 1; i < ks.length; i++) {
      if (b < ks[i][0]) {
        const p = (b - ks[i - 1][0]) / (ks[i][0] - ks[i - 1][0]);
        return lerp(ks[i - 1][1], ks[i][1], (ks[i][2] || io)(p));
      }
    }
    return ks[ks.length - 1][1];
  };
  const mix = (c1, c2, p) => {
    const f = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const a = f(c1), b = f(c2);
    return `rgb(${a.map((x, i) => Math.round(lerp(x, b[i], p))).join(',')})`;
  };
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
  const canvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w);
    c.height = Math.ceil(h);
    return c;
  };
  const rr = (g, x, y, w, h, r) => {
    g.beginPath();
    g.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  };
  const line = (g, ...p) => {
    g.beginPath();
    g.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
    g.stroke();
  };
  const circ = (g, x, y, r) => {
    g.beginPath();
    g.arc(x, y, Math.max(0, r), 0, TAU);
  };
  const text = (g, s, x, y, size, font = SANS, weight = 600, align = 'left', ls = 0) => {
    g.font = `${weight} ${size}px ${font}`;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.letterSpacing = ls + 'px';
    g.fillText(s, x, y);
    g.letterSpacing = '0px';
  };
  const toMark = (g, s = MS) => {
    g.scale(s, s);
    g.translate(-CX, -CY);
  };
  const cache = new Map();
  const memo = (k, f) => {
    if (!cache.has(k)) cache.set(k, f());
    return cache.get(k);
  };
  /** Texture in mark coordinates; `clip` limits it to one of the two strokes. */
  const tex = (key, clip, paint) => memo('tex:' + key, () => {
    const c = canvas(BW * TR, BH * TR), g = c.getContext('2d');
    g.scale(TR, TR);
    g.translate(-BX, -BY);
    if (clip) g.clip(clip);
    paint(g);
    return c;
  });
  const put = (g, c) => g.drawImage(c, BX, BY, BW, BH);
  const inV = (() => {
    const g = canvas(4, 4).getContext('2d');
    return (x, y, p = PV) => g.isPointInPath(p, x, y);
  })();
  const flatten = (d, n) => memo('flat:' + d.length + ':' + n, () => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    const L = p.getTotalLength(), a = [];
    for (let i = 0; i < n; i++) {
      const q = p.getPointAtLength((L * i) / n);
      a.push([(q.x - CX) * MS, (q.y - CY) * MS]);
    }
    return a;
  });
  /** Double edge drawn inside the clipped stroke: the silhouette never grows or shrinks. */
  const rim = (g, path, edge) => {
    g.strokeStyle = C.white;
    g.lineWidth = 20;
    g.stroke(path);
    g.strokeStyle = edge;
    g.lineWidth = 9;
    g.stroke(path);
  };
  const coreLabel = (g, s, color, font = SANS, weight = 800, size = 66) => {
    g.fillStyle = color;
    text(g, s, 868, 425, size, font, weight, 'center', font === SANS ? 6 : 0);
  };

  // ------------------------------------------------------------------ 3D slabs (orthographic)
  /** Rotation: spin on the plane, then tilt. Returns the affine transform of the plane at height z. */
  const plane = (phi, th, z) => [
    Math.cos(phi), Math.sin(phi) * Math.cos(th), -Math.sin(phi), Math.cos(phi) * Math.cos(th), 0, -z * Math.sin(th),
  ];
  const slabSides = (g, pts, phi, th, z0, z1, dark, light, rib) => {
    const n = pts.length, q = [], cp = Math.cos(phi), sp = Math.sin(phi), ct = Math.cos(th), st = Math.sin(th);
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const nx = b[1] - a[1], ny = -(b[0] - a[0]);
      const ry = nx * sp + ny * cp;
      if (ry <= 0) continue;
      const len = Math.hypot(nx, ny) || 1;
      const ax = a[0] * cp - a[1] * sp, ay = a[0] * sp + a[1] * cp;
      const bx = b[0] * cp - b[1] * sp, by = b[0] * sp + b[1] * cp;
      q.push([ay + by, ax, ay * ct, bx, by * ct, (nx * cp - ny * sp) / len]);
    }
    q.sort((a, b) => a[0] - b[0]);
    const h0 = z0 * st, h1 = z1 * st;
    for (const [, ax, ay, bx, by, s] of q) {
      g.fillStyle = g.strokeStyle = mix(dark, light, clamp(0.5 + s * 0.5));
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(ax, ay - h0);
      g.lineTo(bx, by - h0);
      g.lineTo(bx, by - h1);
      g.lineTo(ax, ay - h1);
      g.closePath();
      g.fill();
      g.stroke();
    }
    if (rib) {
      g.strokeStyle = rib;
      g.lineWidth = 2;
      g.beginPath();
      const hm = (h0 + h1) / 2;
      for (const [, ax, ay, bx, by] of q) {
        g.moveTo(ax, ay - hm);
        g.lineTo(bx, by - hm);
      }
      g.stroke();
    }
  };
  const onPlane = (g, phi, th, z, fn) => {
    g.save();
    g.transform(...plane(phi, th, z));
    toMark(g);
    fn(g);
    g.restore();
  };

  // ================================================================== world 0 · blueprint
  const planV = () => tex('planV', PV, (g) => {
    const R = rng(11);
    g.fillStyle = C.navy;
    g.fillRect(BX, BY, BW, BH);
    g.strokeStyle = C.white;
    g.fillStyle = C.white;
    const names = ['API', 'AUTH', 'DB', 'QUEUE', 'WEB', 'JOBS', 'LOGS', 'CACHE', 'FILES', 'MAIL'];
    let ni = 0;
    const room = (x, y, w, h) => {
      g.lineWidth = 5;
      g.strokeRect(x, y, w, h);
      g.lineWidth = 1.6;
      const k = Math.floor(R() * 6), m = Math.min(w, h);
      if (k === 0) for (let i = 1; i < w / 8; i++) line(g, x + i * 8, y + 6, x + i * 8, y + h - 6);
      else if (k === 1) {
        g.beginPath();
        g.moveTo(x, y);
        g.arc(x, y, m * 0.7, 0, Math.PI / 2);
        g.closePath();
        g.stroke();
      } else if (k === 2) {
        circ(g, x + w / 2, y + h / 2, m * 0.3);
        g.stroke();
        circ(g, x + w / 2, y + h / 2, m * 0.14);
        g.fill();
      } else if (k === 3 && w > 48) {
        text(g, names[ni++ % names.length], x + w / 2, y + h / 2, Math.min(24, w * 0.27), MONO, 700, 'center');
      } else if (k === 4) for (let i = -h; i < w; i += 9) {
        g.save();
        g.beginPath();
        g.rect(x + 5, y + 5, w - 10, h - 10);
        g.clip();
        line(g, x + i, y + h, x + i + h, y);
        g.restore();
      } else for (let i = 0; i < 9; i++) g.fillRect(x + (w * (i % 3 + 0.7)) / 3.4, y + (h * (Math.floor(i / 3) + 0.7)) / 3.4, 5, 5);
    };
    const split = (x, y, w, h, d) => {
      if (d === 0 || (w < 80 && h < 80)) return room(x, y, w, h);
      const p = 0.36 + R() * 0.28;
      if (w > h) {
        split(x, y, w * p, h, d - 1);
        split(x + w * p, y, w * (1 - p), h, d - 1);
      } else {
        split(x, y, w, h * p, d - 1);
        split(x, y + h * p, w, h * (1 - p), d - 1);
      }
    };
    split(200, 340, 560, 650, 7);
    rim(g, PV, C.navy);
  });
  const planT = () => tex('planT', PT, (g) => {
    g.fillStyle = C.teal;
    g.fillRect(BX, BY, BW, BH);
    g.strokeStyle = 'rgba(255,255,255,.38)';
    g.lineWidth = 2;
    for (let i = 500; i < 1800; i += 15) line(g, i, 340, i - 700, 1040);
    g.fillStyle = C.teal;
    g.fillRect(735, 385, 266, 80);
    coreLabel(g, 'CORE', C.white);
    rim(g, PT, C.teal);
  });

  const paperBg = (vw, vh) => memo(`paper:${vw}x${vh}`, () => {
    const c = canvas(vw, vh), g = c.getContext('2d');
    g.translate(vw / 2, vh / 2);
    g.fillStyle = '#f3f8fa';
    g.fillRect(-vw / 2, -vh / 2, vw, vh);
    for (let k = 0; k < 2; k++) {
      const s = k ? 200 : 40;
      g.strokeStyle = rgba(C.blue, k ? 0.17 : 0.08);
      g.lineWidth = k ? 2 : 1;
      for (let x = Math.ceil(-vw / 2 / s) * s; x < vw / 2; x += s) line(g, x, -vh / 2, x, vh / 2);
      for (let y = Math.ceil(-vh / 2 / s) * s; y < vh / 2; y += s) line(g, -vw / 2, y, vw / 2, y);
    }
    // sheet frame and title block
    g.strokeStyle = C.navy;
    g.lineWidth = 4;
    g.strokeRect(-vw / 2 + 28, -vh / 2 + 28, vw - 56, vh - 56);
    const tw = 430, tx = vw / 2 - 28 - tw, ty = vh / 2 - 28 - 112;
    g.fillStyle = '#f3f8fa';
    g.fillRect(tx, ty, tw, 112);
    g.strokeRect(tx, ty, tw, 112);
    g.lineWidth = 2;
    line(g, tx, ty + 66, tx + tw, ty + 66);
    line(g, tx + 215, ty + 66, tx + 215, ty + 112);
    g.fillStyle = C.navy;
    text(g, 'ARCHITECTURE', tx + 20, ty + 35, 36, SANS, 800, 'left', 2);
    text(g, 'VENTEA', tx + 20, ty + 90, 20, MONO, 600);
    text(g, 'SCALE 1:1', tx + 235, ty + 90, 20, MONO, 600);
    return c;
  });

  /** Isometric block outline used as background architecture. */
  const isoBlock = (g, x, y, s, h, a, floors) => {
    const p = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([u, v]) => {
      const c = Math.cos(a), k = Math.sin(a);
      return [x + (u * c - v * k) * s, y + (u * k + v * c) * s * 0.5];
    });
    for (let f = 0; f <= floors; f++) {
      const z = (h * f) / floors;
      g.beginPath();
      p.forEach(([u, v], i) => (i ? g.lineTo(u, v - z) : g.moveTo(u, v - z)));
      g.closePath();
      g.globalAlpha *= f === floors || f === 0 ? 1 : 0.45;
      g.stroke();
      g.globalAlpha /= f === floors || f === 0 ? 1 : 0.45;
    }
    p.forEach(([u, v]) => line(g, u, v, u, v - h));
  };

  const W0 = {
    piece: (b) => env(b, 13.6, 14.6, 18.2, 19.2),
    glow: '#ffffff',
    base: '#f3f8fa',
    bg(g, vw, vh, t, b) {
      g.drawImage(paperBg(vw, vh), -vw / 2, -vh / 2, vw, vh);
      const wide = vw > vh, ex = wide ? vw / 2 - 210 : vw / 2 - 190, ey = wide ? vh / 2 - 260 : vh / 2 - 330;
      g.save();
      g.strokeStyle = C.navy;
      g.lineWidth = 2.5;
      isoBlock(g, -ex, wide ? -130 : -ey + 170, 92, 210, t * 0.5, 6);
      isoBlock(g, ex, wide ? 110 : ey - 40, 84, wide ? 260 : 210, -t * 0.4, 7);
      // compass drawing an arc
      const cx = wide ? -ex : -ex + 10, cy = wide ? vh / 2 - 190 : ey + 60, r = 104, a = t * 1.6;
      g.globalAlpha = 0.35;
      circ(g, cx, cy, r);
      g.stroke();
      circ(g, cx, cy, r * 0.5);
      g.stroke();
      g.globalAlpha = 1;
      g.lineWidth = 6;
      g.beginPath();
      g.arc(cx, cy, r, a - 1.9, a);
      g.stroke();
      g.lineWidth = 3;
      line(g, cx, cy, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      g.fillStyle = C.teal;
      circ(g, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 11);
      g.fill();
      // component diagram: loose boxes joined as one system
      const dx = wide ? ex : ex - 20, dy = wide ? -vh / 2 + 150 : -vh / 2 + 230;
      const nodes = [[-90, -40], [60, -60], [96, 46], [-60, 62]];
      g.lineWidth = 2.5;
      nodes.forEach(([x, y]) => line(g, dx, dy, dx + x, dy + y));
      nodes.forEach(([x, y], i) => {
        g.fillStyle = '#f3f8fa';
        const k = 1 + 0.12 * pulse(b + i * 0.25);
        g.fillRect(dx + x - 27 * k, dy + y - 17 * k, 54 * k, 34 * k);
        g.strokeRect(dx + x - 27 * k, dy + y - 17 * k, 54 * k, 34 * k);
      });
      g.fillStyle = C.teal;
      circ(g, dx, dy, 19);
      g.fill();
      g.restore();
      this.guides(g, vw, vh, 1 - this.piece(b));
    },
    guides(g, vw, vh, a) {
      if (a <= 0.01) return;
      g.save();
      g.globalAlpha = a;
      g.strokeStyle = C.navy;
      g.fillStyle = C.navy;
      const x0 = (203 - CX) * MS, x1 = (1086 - CX) * MS, y0 = (345 - CY) * MS, y1 = (985 - CY) * MS;
      g.lineWidth = 1.6;
      g.setLineDash([14, 8]);
      line(g, -vw / 2, y0, vw / 2, y0);
      line(g, -vw / 2, y1, vw / 2, y1);
      line(g, x0, -vh / 2, x0, vh / 2);
      line(g, x1, -vh / 2, x1, vh / 2);
      g.setLineDash([]);
      const y = y1 + 52;
      line(g, x0, y, -60, y);
      line(g, 60, y, x1, y);
      for (const [x, s] of [[x0, 1], [x1, -1]]) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 18 * s, y - 8);
        g.lineTo(x + 18 * s, y + 8);
        g.fill();
      }
      text(g, '905', 0, y, 26, MONO, 600, 'center');
      g.restore();
    },
    bodyV(g) { put(g, planV()); },
    core(g) { put(g, planT()); },
    actor(g, vw, vh, t, b) {
      const p = this.piece(b);
      const th = p * 0.98, phi = -io(prog(b, 13.6, 19.2)) * TAU;
      const FL = 7, lift = out(prog(b, 14.2, 15.8)) * (1 - inn(prog(b, 17.8, 19.1)));
      const v = flatten(V_D, 90), c = flatten(T_D, 120);
      g.save();
      g.translate(0, p * (vw > vh ? 160 : 190));
      const z = vw > vh ? 0.92 : 0.86;
      g.scale(lerp(1, z, p), lerp(1, z, p));
      g.save();
      g.globalAlpha = 0.16 * p;
      g.translate(26 * p, 30 * p);
      onPlane(g, phi, th, 0, (q) => { q.fillStyle = C.navy; q.fill(PM); });
      g.restore();
      for (let f = 0; f < FL; f++) {
        const zz = f * 66 * lift;
        if (f && lift < 0.02) continue;
        const top = f === FL - 1 || lift < 0.02;
        slabSides(g, v, phi, th, zz, zz + 40 * p, C.navy, '#4b6f9f', 'rgba(255,255,255,.75)');
        slabSides(g, c, phi, th, zz, zz + 40 * p, C.tealD, '#1fc9ca', 'rgba(255,255,255,.75)');
        onPlane(g, phi, th, zz + 40 * p, (q) => {
          if (top) { put(q, planV()); put(q, planT()); } else {
            q.fillStyle = C.white; q.fill(PV); q.fill(PT);
            q.lineWidth = 6 * clamp(lift * 4); q.strokeStyle = C.navy; q.stroke(PV); q.strokeStyle = C.teal; q.stroke(PT);
          }
        });
      }
      g.restore();
    },
  };

  // ================================================================== world 1 · circuit
  const route = (R, x, y, w, h, step) => {
    const pts = [[x, y]];
    let dir = R() < 0.5 ? 0 : 1;
    let cx = x, cy = y;
    for (let i = 0; i < 6; i++) {
      const l = step * (2 + Math.floor(R() * 5)), sg = R() < 0.5 ? -1 : 1;
      if (dir === 0) cx += l; else if (dir === 1) { cx += l * 0.6; cy += l * 0.6 * sg; } else cy += l * sg;
      pts.push([cx, cy]);
      dir = dir === 1 ? (R() < 0.7 ? 0 : 2) : 1;
      if (cx > x + w || Math.abs(cy - y) > h) break;
    }
    return pts;
  };
  const strokePts = (g, p) => {
    g.beginPath();
    p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  };
  const along = (p, u) => {
    let L = 0;
    const s = [];
    for (let i = 1; i < p.length; i++) {
      const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      s.push(d);
      L += d;
    }
    let d = u * L;
    for (let i = 0; i < s.length; i++) {
      if (d <= s[i]) return [lerp(p[i][0], p[i + 1][0], d / s[i]), lerp(p[i][1], p[i + 1][1], d / s[i])];
      d -= s[i];
    }
    return p[p.length - 1];
  };
  const chip = (g, x, y, w, h, label, size = 22) => {
    g.fillStyle = '#b9d9da';
    for (let i = 12; i < w - 8; i += 16) {
      g.fillRect(x + i, y - 9, 7, 9);
      g.fillRect(x + i, y + h, 7, 9);
    }
    const gr = g.createLinearGradient(x, y, x + w, y + h);
    gr.addColorStop(0, '#1c3a63');
    gr.addColorStop(1, C.ink);
    g.fillStyle = gr;
    rr(g, x, y, w, h, 6);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,.35)';
    g.lineWidth = 1.5;
    g.stroke();
    g.fillStyle = C.aqua;
    circ(g, x + 12, y + 12, 4);
    g.fill();
    if (label) text(g, label, x + w / 2, y + h / 2 + 1, size, MONO, 600, 'center');
  };
  const cap = (g, x, y, r) => {
    const gr = g.createRadialGradient(x - r * 0.4, y - r * 0.4, 1, x, y, r);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.6, '#a9cfd1');
    gr.addColorStop(1, '#3c6f78');
    g.fillStyle = gr;
    circ(g, x, y, r);
    g.fill();
    g.strokeStyle = C.deep;
    g.lineWidth = 3;
    line(g, x - r * 0.5, y, x + r * 0.5, y);
    line(g, x, y - r * 0.5, x, y + r * 0.5);
  };
  const pcbRoutes = memo('pcbRoutes', () => {
    const R = rng(5), a = [];
    for (let i = 0; i < 30; i++) a.push(route(R, 205 + R() * 330, 350 + (i / 30) * 620, 260, 170, 17));
    return a;
  });
  const pcbSub = () => tex('pcbSub', PV, (g) => {
    const gr = g.createLinearGradient(200, 340, 740, 980);
    gr.addColorStop(0, '#018b8c');
    gr.addColorStop(1, '#004a4c');
    g.fillStyle = gr;
    g.fillRect(BX, BY, BW, BH);
  });
  const pcbCu = () => tex('pcbCu', PV, (g) => {
    g.lineJoin = 'round';
    for (const p of pcbRoutes) {
      g.strokeStyle = '#9fe3e2';
      g.lineWidth = 5;
      strokePts(g, p);
      for (const q of [p[0], p[p.length - 1]]) {
        g.fillStyle = '#e8ffff';
        circ(g, q[0], q[1], 9);
        g.fill();
        g.fillStyle = C.deep;
        circ(g, q[0], q[1], 4);
        g.fill();
      }
    }
    g.strokeStyle = C.white;
    g.lineWidth = 14;
    g.stroke(PV);
  });
  const pcbChips = () => tex('pcbChips', PV, (g) => {
    chip(g, 262, 372, 128, 66, 'ORDERS');
    chip(g, 352, 512, 138, 74, 'AI', 34);
    chip(g, 430, 650, 146, 66, 'PAYMENTS');
    chip(g, 540, 800, 124, 70, 'EMAIL');
    for (const [x, y, r] of [[425, 402, 17], [312, 482, 14], [530, 560, 15], [396, 632, 14], [612, 700, 17], [505, 762, 14], [690, 850, 15], [590, 915, 16]]) cap(g, x, y, r);
  });
  const pcbT = () => tex('pcbT', PT, (g) => {
    const gr = g.createLinearGradient(660, 345, 900, 850);
    gr.addColorStop(0, '#1fd0d0');
    gr.addColorStop(0.45, C.teal);
    gr.addColorStop(1, '#028d8f');
    g.fillStyle = gr;
    g.fillRect(BX, BY, BW, BH);
    g.fillStyle = 'rgba(255,255,255,.8)';
    for (let y = 545; y < 780; y += 24) for (let x = 690; x < 806; x += 24) {
      circ(g, x, y, 5);
      g.fill();
    }
    coreLabel(g, 'CORE', C.white);
    g.strokeStyle = C.white;
    g.lineWidth = 12;
    g.stroke(PT);
  });
  const boardBg = (vw, vh) => memo(`board:${vw}x${vh}`, () => {
    const c = canvas(vw, vh), R = rng(21);
    let g = c.getContext('2d');
    g.translate(vw / 2, vh / 2);
    const gr = g.createRadialGradient(0, 0, 80, 0, 0, Math.hypot(vw, vh) * 0.55);
    gr.addColorStop(0, '#00585c');
    gr.addColorStop(0.55, '#063748');
    gr.addColorStop(1, C.deep);
    g.fillStyle = gr;
    g.fillRect(-vw / 2, -vh / 2, vw, vh);
    const routes = [];
    g.lineJoin = 'round';
    for (let k = 0; k < 26; k++) {
      const base = route(R, -vw / 2 - 60 + R() * vw, -vh / 2 + (vh * k) / 26, vw * 0.5, 320, 34);
      for (let j = 0; j < 4; j++) {
        const p = base.map(([x, y]) => [x + j * 4, y + j * 13]);
        g.strokeStyle = j % 2 ? 'rgba(3,173,174,.30)' : 'rgba(3,173,174,.50)';
        g.lineWidth = 4;
        strokePts(g, p);
        for (const q of [p[0], p[p.length - 1]]) {
          g.fillStyle = 'rgba(159,227,226,.7)';
          circ(g, q[0], q[1], 6);
          g.fill();
        }
        if (j === 1) routes.push(p);
      }
    }
    // chips, capacitors and title sit above the moving pulses
    const top = canvas(vw, vh);
    g = top.getContext('2d');
    g.translate(vw / 2, vh / 2);
    const wide = vw > vh, x = vw / 2, y = vh / 2;
    const list = wide
      ? [[-x + 70, -y + 90, 230, 130, 'CRM'], [x - 300, -y + 330, 210, 130, 'STOCK'], [-x + 90, y - 330, 210, 120, 'SHIPPING'], [x - 330, y - 210, 240, 120, 'CALENDAR']]
      : [[-x + 70, -y + 200, 250, 150, 'CRM'], [x - 330, -y + 330, 240, 140, 'STOCK'], [-x + 80, y - 440, 250, 140, 'SHIPPING'], [x - 330, y - 330, 250, 140, 'CALENDAR']];
    for (const [a, b, w, h, l] of list) chip(g, a, b, w, h, l, 34);
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU, qx = Math.cos(a) * x * 0.9, qy = Math.sin(a) * y * 0.9, cr = 18 + R() * 12;
      const title = wide ? qx > x - 560 && qy < -y + 170 : qy > y - 190;
      if (!title && !list.some(([p, q, w, h]) => qx > p - 50 && qx < p + w + 50 && qy > q - 50 && qy < q + h + 50)) cap(g, qx, qy, cr);
    }
    g.fillStyle = 'rgba(6,24,44,.82)';
    if (wide) rr(g, x - 540, -y + 48, 500, 96, 18); else rr(g, -330, y - 172, 660, 124, 22);
    g.fill();
    g.fillStyle = C.aqua;
    text(g, 'AUTOMATION', wide ? x - 290 : 0, wide ? -y + 97 : y - 109, wide ? 58 : 76, SANS, 800, 'center', 4);
    return { c, top, routes };
  });
  const comet = (g, p, u, r) => {
    for (let k = 15; k >= 0; k--) {
      const v = u - k * 0.007;
      if (v < 0 || v > 1) continue;
      const [x, y] = along(p, v);
      g.globalAlpha = 1 - k / 16;
      g.fillStyle = k > 4 ? '#5fdcdb' : C.white;
      circ(g, x, y, r * (1 - k * 0.045));
      g.fill();
    }
    g.globalAlpha = 1;
  };
  const W1 = {
    piece: (b) => env(b, 23.6, 24.7, 28.2, 29.2),
    glow: '#7ff0ee',
    base: '#063748',
    bg(g, vw, vh, t, b) {
      const { c, top, routes } = boardBg(vw, vh);
      g.drawImage(c, -vw / 2, -vh / 2, vw, vh);
      routes.forEach((p, i) => {
        const u = ((b * 0.5 + hash(i)) % 1) * 1.5;
        if (u < 1.2) comet(g, p, u, 9);
      });
      g.drawImage(top, -vw / 2, -vh / 2, vw, vh);
    },
    pulses(g, b) {
      g.save();
      g.clip(PV);
      pcbRoutes.forEach((p, i) => {
        const u = ((b * 0.5 + hash(i, 3)) % 1) * 1.4;
        if (u < 1.2) comet(g, p, u, 8);
      });
      g.restore();
    },
    bodyV(g, t, b) {
      put(g, pcbSub());
      put(g, pcbCu());
      this.pulses(g, b);
      put(g, pcbChips());
    },
    core(g) { put(g, pcbT()); },
    actor(g, vw, vh, t, b) {
      const p = this.piece(b);
      const th = p * 0.86, phi = p * (-0.5 + 0.32 * Math.sin((b - 24) * 0.55));
      const gap = (k) => back(prog(b, 24.2 + k * 0.28, 25.5 + k * 0.28)) * (1 - io(prog(b, 27.8, 28.9))) * 168 * k;
      const v = flatten(V_D, 90), c = flatten(T_D, 120);
      g.save();
      g.translate(0, p * 165);
      const z = lerp(1, 0.86, p);
      g.scale(z, z);
      g.save();
      g.globalAlpha = 0.35 * p;
      g.translate(0, 46 * p);
      onPlane(g, phi, th, 0, (q) => { q.fillStyle = C.ink; q.fill(PM); });
      g.restore();
      const zc = gap(1), zh = gap(2), zk = gap(3);
      const post = (x, y, z0, z1) => {
        const q = plane(phi, th, 0), X = (x - CX) * MS, Y = (y - CY) * MS;
        const sx = q[0] * X + q[2] * Y, sy = q[1] * X + q[3] * Y, st = Math.sin(th);
        line(g, sx, sy - z0 * st, sx, sy - z1 * st);
      };
      const posts = (z0, z1) => {
        g.save();
        g.globalAlpha = p;
        g.strokeStyle = C.aqua;
        g.lineWidth = 2.5;
        g.setLineDash([7, 7]);
        for (const [x, y] of [[240, 370], [400, 380], [600, 950], [720, 850]]) post(x, y, z0, z1);
        g.restore();
      };
      slabSides(g, v, phi, th, 0, 30 * p, '#003a3c', '#02a0a1');
      onPlane(g, phi, th, 30 * p, (q) => { put(q, pcbSub()); q.strokeStyle = C.white; q.lineWidth = 5 * p; q.stroke(PV); });
      posts(30, zc + 30);
      onPlane(g, phi, th, zc + 30 * p, (q) => {
        q.fillStyle = `rgba(6,24,44,${0.55 * p})`;
        q.fill(PV);
        put(q, pcbCu());
        this.pulses(q, b);
      });
      posts(zc + 30, zh + 30);
      onPlane(g, phi, th, zh + 30 * p, (q) => {
        q.fillStyle = `rgba(226,244,244,${0.16 * p})`;
        q.fill(PV);
        q.strokeStyle = 'rgba(255,255,255,.8)';
        q.lineWidth = 3 * p;
        q.stroke(PV);
        put(q, pcbChips());
      });
      slabSides(g, c, phi, th, zk * 0.62, zk * 0.62 + 58 * p, C.tealD, '#19c4c5');
      onPlane(g, phi, th, zk * 0.62 + 58 * p, (q) => put(q, pcbT()));
      g.restore();
    },
  };

  // ================================================================== world 2 · interface
  const CELL = 64;
  const KINDS = {
    toggle: [2, 1], slider: [3, 1], chat: [3, 1], photo: [2, 2], button: [2, 1], heart: [1, 1], bell: [1, 1],
    cart: [1, 1], cal: [2, 2], map: [2, 2], search: [3, 1], stars: [3, 1], play: [1, 1], pin: [1, 1],
  };
  const icon = (g, k, x, y, s, col) => {
    g.save();
    g.translate(x, y);
    g.scale(s / 24, s / 24);
    g.fillStyle = g.strokeStyle = col;
    g.lineWidth = 2.6;
    g.lineCap = g.lineJoin = 'round';
    if (k === 'heart') {
      g.beginPath();
      g.moveTo(0, 9);
      g.bezierCurveTo(-16, -2, -8, -14, 0, -5);
      g.bezierCurveTo(8, -14, 16, -2, 0, 9);
      g.fill();
    } else if (k === 'bell') {
      g.beginPath();
      g.moveTo(-8, 5);
      g.quadraticCurveTo(-6, 3, -6, -2);
      g.arc(0, -3, 6, Math.PI, 0);
      g.quadraticCurveTo(6, 3, 8, 5);
      g.closePath();
      g.fill();
      circ(g, 0, 8, 2.4);
      g.fill();
    } else if (k === 'cart') {
      strokePts(g, [[-10, -8], [-7, -8], [-4, 4], [7, 4], [9, -4], [-5.5, -4]]);
      circ(g, -3, 9, 2);
      g.fill();
      circ(g, 6, 9, 2);
      g.fill();
    } else if (k === 'play') {
      g.beginPath();
      g.moveTo(-6, -9);
      g.lineTo(9, 0);
      g.lineTo(-6, 9);
      g.closePath();
      g.fill();
    } else if (k === 'pin') {
      g.beginPath();
      g.moveTo(0, 11);
      g.quadraticCurveTo(-8, 1, -8, -3);
      g.arc(0, -3, 8, Math.PI, 0);
      g.quadraticCurveTo(8, 1, 0, 11);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,.95)';
      circ(g, 0, -3, 3);
      g.fill();
    } else if (k === 'star') {
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 4.4 : 10, a = -Math.PI / 2 + (i * Math.PI) / 5;
        g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
    }
    g.restore();
  };
  const widget = (g, k, w, h, i, b) => {
    const on = (Math.floor(b + i) % 4) < 2, s = pulse(b + i * 0.5, 4);
    const pal = [C.navy, C.tealD, '#c9ebeb', C.blue, '#eef9f9'][i % 5];
    const darkBg = [C.navy, C.tealD, C.blue].includes(pal), fg = darkBg ? C.white : C.navy, r = 15;
    g.fillStyle = pal;
    rr(g, 0, 0, w, h, r);
    g.fill();
    if (k === 'toggle') {
      g.fillStyle = on ? C.teal : '#8fa6b8';
      rr(g, w / 2 - 38, h / 2 - 18, 76, 36, 18);
      g.fill();
      g.fillStyle = C.white;
      circ(g, w / 2 + (on ? 20 : -20) * out(prog(b % 1, 0, 0.35)) - (on ? -1 : 1) * -20 * (1 - out(prog(b % 1, 0, 0.35))) * (Math.floor(b + i) % 2 ? 0 : 1), h / 2, 14);
      g.fill();
    } else if (k === 'slider') {
      const p = 0.5 + 0.35 * Math.sin(b * 0.9 + i);
      g.fillStyle = darkBg ? 'rgba(255,255,255,.3)' : 'rgba(11,30,58,.18)';
      rr(g, 18, h / 2 - 5, w - 36, 10, 5);
      g.fill();
      g.fillStyle = C.teal;
      rr(g, 18, h / 2 - 5, (w - 36) * p, 10, 5);
      g.fill();
      g.fillStyle = C.white;
      circ(g, 18 + (w - 36) * p, h / 2, 14);
      g.fill();
      g.strokeStyle = C.teal;
      g.lineWidth = 5;
      g.stroke();
    } else if (k === 'chat') {
      g.fillStyle = C.teal;
      circ(g, 32, h / 2, 19);
      g.fill();
      g.fillStyle = fg;
      rr(g, 62, h / 2 - 15, w - 82, 11, 5);
      g.fill();
      g.globalAlpha *= 0.5;
      rr(g, 62, h / 2 + 5, (w - 82) * 0.6, 11, 5);
      g.fill();
      g.globalAlpha /= 0.5;
    } else if (k === 'photo') {
      g.save();
      rr(g, 7, 7, w - 14, h - 14, 10);
      g.clip();
      g.fillStyle = '#9fdfe0';
      g.fillRect(0, 0, w, h);
      g.fillStyle = C.white;
      circ(g, w * 0.7, h * 0.32 - s * 4, 15);
      g.fill();
      g.fillStyle = C.tealD;
      g.beginPath();
      g.moveTo(0, h);
      g.lineTo(w * 0.36, h * 0.42);
      g.lineTo(w * 0.75, h);
      g.fill();
      g.fillStyle = C.navy;
      g.beginPath();
      g.moveTo(w * 0.34, h);
      g.lineTo(w * 0.7, h * 0.58);
      g.lineTo(w * 1.1, h);
      g.fill();
      g.restore();
    } else if (k === 'button') {
      g.fillStyle = C.teal;
      rr(g, 9, 11 + s * 3, w - 18, h - 22, 12);
      g.fill();
      g.fillStyle = C.white;
      text(g, ['Book', 'Pay', 'Order'][i % 3], w / 2, h / 2 + s * 3 + 1, 25, SANS, 700, 'center');
    } else if (k === 'cal') {
      g.fillStyle = C.teal;
      g.beginPath();
      g.roundRect(0, 0, w, 30, [r, r, 0, 0]);
      g.fill();
      for (let q = 0; q < 12; q++) {
        g.fillStyle = q === Math.floor(b * 2 + i) % 12 ? C.teal : fg;
        g.globalAlpha *= q === Math.floor(b * 2 + i) % 12 ? 1 : 0.35;
        rr(g, 13 + (q % 4) * 27, 43 + Math.floor(q / 4) * 26, 19, 18, 5);
        g.fill();
        g.globalAlpha /= q === Math.floor(b * 2 + i) % 12 ? 1 : 0.35;
      }
    } else if (k === 'map') {
      g.save();
      rr(g, 0, 0, w, h, r);
      g.clip();
      g.fillStyle = '#d3efef';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = C.white;
      g.lineWidth = 12;
      line(g, -10, h * 0.7, w + 10, h * 0.35);
      line(g, w * 0.3, -10, w * 0.55, h + 10);
      g.restore();
      icon(g, 'pin', w * 0.52, h * 0.44 - s * 7, 46, C.navy);
    } else if (k === 'search') {
      g.fillStyle = C.white;
      rr(g, 9, 11, w - 18, h - 22, 21);
      g.fill();
      g.strokeStyle = C.navy;
      g.lineWidth = 4;
      circ(g, 34, h / 2 - 2, 8);
      g.stroke();
      line(g, 40, h / 2 + 4, 46, h / 2 + 10);
      g.fillStyle = '#8fa6b8';
      rr(g, 60, h / 2 - 5, (w - 90) * (0.35 + 0.6 * ((b * 0.5 + i * 0.3) % 1)), 10, 5);
      g.fill();
    } else if (k === 'stars') {
      for (let q = 0; q < 5; q++) icon(g, 'star', 28 + q * 34, h / 2, 27 * (1 + 0.2 * pulse(b - q * 0.12, 6)), darkBg ? '#7fe0e0' : C.teal);
    } else icon(g, k, w / 2, h / 2, 34 * (1 + 0.16 * s), darkBg ? C.white : C.teal);
  };
  const cards = memo('cards', () => {
    const R = rng(8), X0 = 204, Y0 = 345, cols = 9, rows = 10, used = new Set(), a = [];
    const names = Object.keys(KINDS);
    let last = '';
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (used.has(x + ',' + y)) continue;
      let k = 'heart';
      for (let q = 0; q < 14; q++) {
        const c = names[Math.floor(R() * names.length)], [w, h] = KINDS[c];
        let ok = c !== last && x + w <= cols && y + h <= rows;
        for (let j = 0; j < h && ok; j++) for (let i = 0; i < w; i++) if (used.has(x + i + ',' + (y + j))) ok = false;
        if (ok) { k = c; break; }
      }
      last = k;
      const [w, h] = KINDS[k];
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) used.add(x + i + ',' + (y + j));
      const c = { k, x: X0 + x * CELL, y: Y0 + y * CELL, w: w * CELL, h: h * CELL, gw: w, gh: h };
      let hit = 0;
      for (let j = 0; j <= 6; j++) for (let i = 0; i <= 6; i++) if (inV(c.x + (c.w * i) / 6, c.y + (c.h * j) / 6)) hit++;
      if (hit > 5) a.push(c);
    }
    // phone layout: 5 columns; the first rows are kept for the mark
    const taken = new Set(), PCOL = 5, PROW = 9;
    const order = [...a.keys()].sort((p, q) => a[q].gw * a[q].gh - a[p].gw * a[p].gh || p - q);
    const seen = {};
    for (const n of order) {
      const c = a[n];
      seen[c.k] = (seen[c.k] || 0) + 1;
      if (seen[c.k] > 2) continue;
      search: for (let y = 0; y <= PROW - c.gh; y++) for (let x = 0; x <= PCOL - c.gw; x++) {
        let ok = true;
        for (let j = 0; j < c.gh; j++) for (let i = 0; i < c.gw; i++) if (taken.has(x + i + ',' + (y + j))) ok = false;
        if (!ok) continue;
        for (let j = 0; j < c.gh; j++) for (let i = 0; i < c.gw; i++) taken.add(x + i + ',' + (y + j));
        c.px = x;
        c.py = y;
        break search;
      }
    }
    return a;
  });
  const uiT = () => tex('uiT', PT, (g) => {
    const gr = g.createLinearGradient(700, 345, 780, 850);
    gr.addColorStop(0, '#22d2d2');
    gr.addColorStop(0.3, C.teal);
    gr.addColorStop(1, '#029193');
    g.fillStyle = gr;
    g.fillRect(BX, BY, BW, BH);
    coreLabel(g, 'Core', C.white, SANS, 700, 74);
    rim(g, PT, C.teal);
  });
  const appWindow = (g, w, h, k, b) => {
    g.save();
    g.shadowColor = 'rgba(11,30,58,.20)';
    g.shadowBlur = 50;
    g.shadowOffsetY = 22;
    g.fillStyle = C.white;
    rr(g, -w / 2, -h / 2, w, h, 26);
    g.fill();
    g.shadowColor = 'transparent';
    g.fillStyle = [C.navy, C.teal, C.tealD, C.blue][k % 4];
    g.beginPath();
    g.roundRect(-w / 2, -h / 2, w, 50, [26, 26, 0, 0]);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,.8)';
    for (let i = 0; i < 3; i++) { circ(g, -w / 2 + 30 + i * 24, -h / 2 + 25, 7); g.fill(); }
    const kinds = ['photo', 'cal', 'map', 'photo'];
    g.save();
    g.translate(-w / 2 + 22, -h / 2 + 72);
    const f = (w - 44) / 128;
    g.scale(f, Math.min(f, (h - 160) / 128));
    widget(g, kinds[k % 4], 128, 128, k + 2, b);
    g.restore();
    g.fillStyle = '#c9dfe4';
    rr(g, -w / 2 + 22, h / 2 - 66, w - 44, 14, 7);
    g.fill();
    rr(g, -w / 2 + 22, h / 2 - 40, (w - 44) * 0.6, 14, 7);
    g.fill();
    g.restore();
  };
  const softBg = (vw, vh) => memo(`soft:${vw}x${vh}`, () => {
    const c = canvas(vw, vh), g = c.getContext('2d');
    g.translate(vw / 2, vh / 2);
    const gr = g.createLinearGradient(-vw / 2, -vh / 2, vw / 2, vh / 2);
    gr.addColorStop(0, '#f2fbfb');
    gr.addColorStop(1, '#a9dfe0');
    g.fillStyle = gr;
    g.fillRect(-vw / 2, -vh / 2, vw, vh);
    g.fillStyle = 'rgba(255,255,255,.45)';
    circ(g, 0, 0, 640);
    g.fill();
    circ(g, 0, 0, 460);
    g.fill();
    g.fillStyle = C.navy;
    const wide = vw > vh;
    text(g, 'WEB & MOBILE APPS', wide ? -vw / 2 + 60 : 0, wide ? vh / 2 - 66 : vh / 2 - 110, wide ? 50 : 66, SANS, 800, wide ? 'left' : 'center', 2);
    return c;
  });
  const W2 = {
    piece: (b) => env(b, 33.6, 34.9, 38.2, 39.2),
    glow: '#ffffff',
    base: '#dff3f3',
    bg(g, vw, vh, t, b) {
      g.drawImage(softBg(vw, vh), -vw / 2, -vh / 2, vw, vh);
      const wide = vw > vh, x = vw / 2, y = vh / 2, f = (i) => Math.sin(t * 1.1 + i * 1.7) * 14;
      const list = wide
        ? [[-x + 190, -y + 230 + f(0), 260, 300], [x - 180, -y + 210 + f(1), 270, 290], [x - 210, y - 220 + f(2), 290, 310], [-x + 230, y - 300 + f(3), 220, 250]]
        : [[-x + 210, -y + 250 + f(0), 300, 330], [x - 210, -y + 330 + f(1), 280, 310], [x - 220, y - 390 + f(2), 300, 320], [-x + 210, y - 340 + f(3), 270, 300]];
      list.forEach(([a, c, w, h], i) => {
        g.save();
        g.translate(a, c);
        g.rotate([-0.09, 0.08, -0.07, 0.1][i]);
        appWindow(g, w, h, i, b);
        g.restore();
      });
    },
    shell(g, path, a = 1) {
      g.save();
      g.globalAlpha *= a;
      g.shadowColor = 'rgba(11,30,58,.35)';
      g.shadowBlur = 60;
      g.shadowOffsetY = 30;
      g.fillStyle = C.white;
      g.fill(path);
      g.restore();
    },
    bodyV(g, t, b) {
      this.shell(g, PV);
      g.save();
      g.clip(PV);
      cards.forEach((c, i) => {
        g.save();
        g.translate(c.x + 3, c.y + 3);
        widget(g, c.k, c.w - 6, c.h - 6, i, b);
        g.restore();
      });
      rim(g, PV, C.navy);
      g.restore();
    },
    core(g) {
      this.shell(g, PT);
      put(g, uiT());
    },
    actor(g, vw, vh, t, b) {
      const p = this.piece(b);
      const PC = 78, pw = 5 * PC + 44, ph = 930, wide = vw > vh, zs = wide ? 1 : 1.35;
      g.save();
      g.scale(lerp(1, zs, p), lerp(1, zs, p));
      const pop = back(prog(b, 33.8, 35)) * (1 - inn(prog(b, 38.2, 38.9)));
      // body leaves
      g.save();
      toMark(g);
      this.shell(g, PV, clamp(1 - p * 3));
      g.restore();
      if (pop > 0.01) {
        g.save();
        g.scale(Math.max(pop, 0.01), Math.max(pop, 0.01));
        g.shadowColor = 'rgba(11,30,58,.4)';
        g.shadowBlur = 90;
        g.shadowOffsetY = 40;
        g.fillStyle = C.deep;
        rr(g, -pw / 2 - 16, -ph / 2 - 16, pw + 32, ph + 32, 74);
        g.fill();
        g.shadowColor = 'transparent';
        g.fillStyle = '#f7fcfc';
        rr(g, -pw / 2, -ph / 2, pw, ph, 58);
        g.fill();
        g.fillStyle = C.navy;
        g.beginPath();
        g.roundRect(-pw / 2, -ph / 2, pw, 222, [58, 58, 0, 0]);
        g.fill();
        g.fillStyle = C.deep;
        rr(g, -56, -ph / 2 + 13, 112, 28, 14);
        g.fill();
        g.restore();
      }
      // the cards start inside the stroke; its outline opens up as they leave and closes as they return
      const open = prog(p, 0, 0.3);
      g.save();
      if (open < 1) {
        const m = g.getTransform(), e = 1 + 9 * open * open;
        toMark(g);
        g.translate(480, 680);
        g.scale(e, e);
        g.translate(-480, -680);
        g.clip(PV);
        g.setTransform(m);
      }
      const seq = cards.map((c, i) => i).sort((p1, p2) => (cards[p1].px === undefined ? 1 : 0) - (cards[p2].px === undefined ? 1 : 0)).reverse();
      for (const i of seq) {
        const c = cards[i], d = hash(i, 9) * 0.5;
        const q = io(prog(b, 33.6 + d, 34.7 + d)) * (1 - io(prog(b, 38 + d * 0.6, 38.9 + d * 0.6)));
        const sx = (c.x + c.w / 2 - CX) * MS, sy = (c.y + c.h / 2 - CY) * MS;
        const home = c.px !== undefined;
        const tx = home ? -pw / 2 + 22 + (c.px + c.gw / 2) * PC : sx * 1.8, ty = home ? -ph / 2 + 236 + (c.py + c.gh / 2) * PC * 0.97 : sy * 1.8;
        const arc = Math.sin(q * Math.PI), s0 = MS, s1 = home ? PC / CELL : 0;
        const s = lerp(s0, s1, q) * (1 + 0.12 * arc);
        if (s < 0.02) continue;
        g.save();
        g.translate(lerp(sx, tx, q) + arc * (hash(i) - 0.5) * 260, lerp(sy, ty, q) - arc * 60);
        g.rotate(arc * (hash(i, 2) - 0.5) * 1.2);
        g.scale(s, s);
        g.translate(-c.w / 2 + 3, -c.h / 2 + 3);
        widget(g, c.k, c.w - 6, c.h - 6, i, b);
        g.restore();
      }
      g.restore();
      if (open < 1) {
        g.save();
        toMark(g);
        g.globalAlpha = 1 - open;
        g.clip(PV);
        rim(g, PV, C.navy);
        g.restore();
      }
      // the core flies into the app header, next to its white stroke
      const q = io(prog(b, 33.7, 34.8)) * (1 - io(prog(b, 38.1, 39.1)));
      const hs = 0.235, hy = -ph / 2 + 135;
      g.save();
      g.translate(0, lerp(0, hy, q));
      const s = lerp(MS, hs, q) * (1 + 0.16 * Math.sin(q * Math.PI));
      g.scale(s, s);
      g.translate(-CX, -CY);
      g.save();
      g.globalAlpha = prog(q, 0.85, 1);
      g.fillStyle = C.white;
      g.fill(PV);
      g.restore();
      if (q < 0.6) this.shell(g, PT, 1 - q / 0.6);
      put(g, uiT());
      g.restore();
      g.restore();
    },
  };

  // ================================================================== world 3 · code
  const SOURCE = memo('source', () => [plane, slabSides, onPlane, route, along, keys, comet, flatten, widget]
    .map(String).join('\n').split('\n').map((l) => l.trim()).filter((l) => l.length > 3).join(' ').replace(/\s+/g, ' '));
  const codeRows = (g, x0, y0, w, rows, size, lh, off, colors) => {
    g.font = `600 ${size}px ${MONO}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const cw = size * 0.6, n = Math.floor(w / cw);
    for (let r = 0; r < rows; r++) {
      const k = (((r + off) * n) % (SOURCE.length - n) + SOURCE.length - n) % (SOURCE.length - n);
      const words = SOURCE.slice(k, k + n).split(/(\b)/);
      let x = 0;
      for (const s of words) {
        if (s.trim()) {
          g.fillStyle = /^(const|let|for|if|return|of|else|new|break)$/.test(s) ? colors[0] : /^[\d.]+$/.test(s) ? colors[1] : /^\w+$/.test(s) ? colors[2] : colors[3];
          g.fillText(s, x0 + x * cw, y0 + r * lh);
        }
        x += s.length;
      }
    }
  };
  const codeV = () => tex('codeV', PV, (g) => {
    g.fillStyle = '#04182b';
    g.fillRect(BX, BY, BW, BH);
    codeRows(g, 200, 358, 560, 28, 20, 23.5, 0, [C.white, '#7fe9e8', '#9fd6dc', '#4f9aa8']);
    g.strokeStyle = C.aqua;
    g.lineWidth = 14;
    g.stroke(PV);
  });
  const codeT = () => tex('codeT', PT, (g) => {
    g.fillStyle = C.teal;
    g.fillRect(BX, BY, BW, BH);
    g.globalAlpha = 0.34;
    codeRows(g, 655, 358, 440, 22, 20, 23.5, 40, [C.navy, C.navy, C.navy, C.navy]);
    g.globalAlpha = 1;
    g.fillStyle = C.teal;
    g.fillRect(722, 380, 292, 88);
    coreLabel(g, '{ core }', C.navy, MONO, 700, 56);
  });
  const codeSheet = () => memo('sheet', () => {
    const c = canvas(1600, 1200), g = c.getContext('2d');
    codeRows(g, 0, 14, 1600, 40, 22, 30, 3, ['#03adae', '#0b7f86', '#0a5f70', '#0a4a5c']);
    return c;
  });
  const darkBg = (vw, vh) => memo(`dark:${vw}x${vh}`, () => {
    const c = canvas(vw, vh), g = c.getContext('2d');
    g.translate(vw / 2, vh / 2);
    g.fillStyle = C.ink;
    g.fillRect(-vw / 2, -vh / 2, vw, vh);
    const gr = g.createRadialGradient(0, 0, 40, 0, 0, Math.max(vw, vh) * 0.5);
    gr.addColorStop(0, 'rgba(3,173,174,.26)');
    gr.addColorStop(1, 'rgba(3,173,174,0)');
    g.fillStyle = gr;
    g.fillRect(-vw / 2, -vh / 2, vw, vh);
    return c;
  });
  const TERM = ['architecture', 'automation', 'web & mobile apps', 'custom software'];
  const CMD = 'ventea --all';
  const W3 = {
    piece: (b) => env(b, 43.2, 45, 46.2, 48),
    glow: '#03adae',
    base: C.ink,
    bg(g, vw, vh, t, b) {
      g.drawImage(darkBg(vw, vh), -vw / 2, -vh / 2, vw, vh);
      // four walls of source code in perspective
      const s = codeSheet(), x = vw / 2, y = vh / 2, k = 0.42;
      const N = 26;
      for (const side of [-1, 1]) for (let i = 0; i < N; i++) {
        const d0 = Math.pow(i / N, 1.6), d1 = Math.pow((i + 1) / N, 1.6);
        const a = lerp(x, x * k, d0), c = lerp(x, x * k, d1), hh = lerp(y, y * k, (d0 + d1) / 2);
        g.globalAlpha = 0.6 * (1 - d0 * 0.75);
        const u = (((i / N) * 760 + t * 60) % 1560);
        g.drawImage(s, u, 0, 30, 1200, side > 0 ? c : -a, -hh, a - c + 1, hh * 2);
      }
      g.globalAlpha = 1;
      g.strokeStyle = 'rgba(3,173,174,.5)';
      g.lineWidth = 2;
      for (let i = 0; i < 6; i++) {
        const d = ((i + t * 0.5) % 6) / 6, q = lerp(1, k, Math.pow(d, 0.6));
        g.globalAlpha = 0.5 * Math.sin(d * Math.PI);
        g.strokeRect(-x * q, -y * q, vw * q, vh * q);
      }
      g.globalAlpha = 1;
      this.term(g, vw, vh, b);
    },
    term(g, vw, vh, b) {
      const wide = vw > vh, h = wide ? 122 : 330, y = vh / 2 - h, x = -vw / 2;
      g.fillStyle = 'rgba(2,9,17,.94)';
      g.fillRect(x, y, vw, h);
      g.fillStyle = C.teal;
      g.fillRect(x, y, vw, 3);
      const n = Math.floor(clamp((b - 48.4) / 2.2) * CMD.length), blink = Math.floor(b * 2) % 2 === 0;
      const press = b > 51.2 && b < 51.9 ? 1 : 0;
      const live = b >= 40;
      if (wide) {
        g.fillStyle = C.white;
        text(g, 'CUSTOM SOFTWARE', x + 50, y + 63, 40, SANS, 800, 'left', 2);
        for (let i = 0; i < 4; i++) {
          const ok = !live || b > 47.9 + i * 0.12;
          g.fillStyle = ok ? C.teal : '#24506a';
          text(g, ok ? '✓' : '·', x + 540 + (i % 2) * 290, y + 42 + Math.floor(i / 2) * 42, 25, MONO, 700);
          g.fillStyle = ok ? C.aqua : '#5b8297';
          text(g, TERM[i], x + 572 + (i % 2) * 290, y + 42 + Math.floor(i / 2) * 42, 21, MONO, 500);
        }
        g.fillStyle = C.teal;
        text(g, '>', x + 1130, y + 63, 36, MONO, 700);
        g.fillStyle = C.white;
        text(g, CMD.slice(0, n) + (blink ? '█' : ''), x + 1168, y + 63, 36, MONO, 600);
      } else {
        g.fillStyle = C.white;
        text(g, 'CUSTOM SOFTWARE', 0, y + 62, 60, SANS, 800, 'center', 2);
        for (let i = 0; i < 4; i++) {
          const ok = !live || b > 47.9 + i * 0.12;
          g.fillStyle = ok ? C.teal : '#24506a';
          text(g, ok ? '✓' : '·', x + 70 + (i % 2) * 480, y + 128 + Math.floor(i / 2) * 50, 32, MONO, 700);
          g.fillStyle = ok ? C.aqua : '#5b8297';
          text(g, TERM[i], x + 110 + (i % 2) * 480, y + 128 + Math.floor(i / 2) * 50, 30, MONO, 500);
        }
        g.fillStyle = C.teal;
        text(g, '>', x + 70, y + 262, 46, MONO, 700);
        g.fillStyle = C.white;
        text(g, CMD.slice(0, n) + (blink ? '█' : ''), x + 118, y + 262, 46, MONO, 600);
      }
      const [rx, ry] = runPos(vw, vh);
      g.save();
      g.translate(rx, ry);
      g.scale(1 - 0.12 * press, 1 - 0.12 * press);
      g.fillStyle = press ? C.white : C.teal;
      rr(g, -72, -32, 144, 64, 14);
      g.fill();
      icon(g, 'play', -38, 0, 26, C.navy);
      g.fillStyle = C.navy;
      text(g, 'Run', 12, 1, 30, SANS, 800, 'center');
      g.restore();
    },
    bodyV(g, t, b) {
      g.save();
      g.shadowColor = C.teal;
      g.shadowBlur = 46;
      g.fillStyle = '#04182b';
      g.fill(PV);
      g.restore();
      put(g, codeV());
      // a scan row runs down the code
      g.save();
      g.clip(PV);
      const y = 345 + ((b * 0.5) % 1) * 660;
      const gr = g.createLinearGradient(0, y - 120, 0, y);
      gr.addColorStop(0, 'rgba(3,173,174,0)');
      gr.addColorStop(1, 'rgba(3,173,174,.55)');
      g.fillStyle = gr;
      g.fillRect(190, y - 120, 600, 120);
      g.restore();
    },
    core(g) {
      g.save();
      g.shadowColor = C.teal;
      g.shadowBlur = 60;
      g.fillStyle = C.teal;
      g.fill(PT);
      g.restore();
      put(g, codeT());
    },
    /** Zoom out: the mark is one cell of a mosaic that draws the mark again. */
    actor(g, vw, vh, t, b) {
      const p = this.piece(b);
      const PX = 905 + 60, PY = 670 + 60; // cell pitch, mark units
      const wide = vw > vh, zEnd = wide ? 0.031 : 0.029;
      const z = Math.exp(lerp(0, Math.log(zEnd), p)) * MS;
      const K = 1 / zEnd; // size of the big mark, in mark units per unit
      const f = [505, 665]; // our cell sits here inside the big mark
      const pan = io(clamp(p * 1.05)) ;
      const ox = -(CX - f[0]) * K * pan * z, oy = -(CY - f[1]) * K * pan * z;
      g.save();
      g.fillStyle = `rgba(3,13,24,${clamp(p * 6)})`;
      g.fillRect(-vw / 2, -vh / 2, vw, vh * 1.2);
      const cols = Math.ceil(vw / 2 / (PX * z)) + 1, rows = Math.ceil((vh * 0.62) / (PY * z)) + 1;
      const c0 = Math.round(-ox / (PX * z)), r0 = Math.round(-oy / (PY * z));
      const detail = z > 0.12;
      for (let r = r0 - rows; r <= r0 + rows; r++) for (let c = c0 - cols; c <= c0 + cols; c++) {
        if (!r && !c) continue;
        const mx = f[0] + (c * PX) / K, my = f[1] + (r * PY) / K;
        const isV = inV(mx, my), isT = !isV && inV(mx, my, PT), h = hash(c, r);
        const tw = 0.75 + 0.25 * Math.sin(b * 3 + h * 20);
        const a1 = isV ? lerp(0.7, 1, tw) : isT ? 1 : 0.13 + 0.07 * tw;
        g.save();
        g.translate(ox + c * PX * z, oy + r * PY * z);
        g.scale(z, z);
        g.translate(-CX, -CY);
        g.globalAlpha = a1;
        g.fillStyle = isT ? C.teal : isV ? C.white : detail ? '#2e6a80' : '#2b6076';
        g.fill(PV);
        g.fillStyle = isV ? (detail ? C.teal : '#c8eeee') : C.teal;
        g.fill(PT);
        g.restore();
      }
      g.translate(ox, oy);
      g.scale(z, z);
      g.translate(-CX, -CY);
      this.bodyV(g, t, b);
      this.core(g);
      g.restore();
    },
  };
  const runPos = (vw, vh) => (vw > vh ? [vw / 2 - 210, vh / 2 - 59] : [vw / 2 - 150, vh / 2 - 68]);

  // ================================================================== plain mark on dark
  const voidBg = (vw, vh) => memo(`void:${vw}x${vh}`, () => {
    const c = canvas(vw, vh), g = c.getContext('2d');
    g.translate(vw / 2, vh / 2);
    g.fillStyle = '#030d18';
    g.fillRect(-vw / 2, -vh / 2, vw, vh);
    const gr = g.createRadialGradient(0, 0, 60, 0, 0, 900);
    gr.addColorStop(0, C.blue);
    gr.addColorStop(0.5, C.deep);
    gr.addColorStop(1, 'rgba(3,13,24,0)');
    g.fillStyle = gr;
    g.fillRect(-vw / 2, -vh / 2, vw, vh);
    return c;
  });
  const WP = {
    glow: C.teal,
    base: C.deep,
    bg(g, vw, vh) { g.drawImage(voidBg(vw, vh), -vw / 2, -vh / 2, vw, vh); },
    bodyV(g) { g.fillStyle = C.white; g.fill(PV); },
    core(g) { g.fillStyle = C.teal; g.fill(PT); },
  };
  const WORLDS = [W0, W1, W2, W3, WP];

  /** The mark has one size and one position everywhere; only this shared beat moves it. */
  const pose = (g, b, k = 1, lean = 0) => {
    const q = pulse(b, 6) * k;
    g.translate(0, -7 * Math.sin(b * Math.PI) * k);
    g.rotate(lean);
    g.scale((1 + 0.022 * q) * (1 + 0.012 * q), (1 + 0.022 * q) * (1 - 0.012 * q));
  };
  const mark = (g, i, t, b, core = true) => {
    WORLDS[i].bodyV(g, t, b);
    if (core) WORLDS[i].core(g, t, b);
  };
  /** Draw one world centred on the origin of g, filling vw × vh. `bare` leaves the background out. */
  const world = (g, i, vw, vh, t, b, o = {}) => {
    const w = WORLDS[i], p = o.solo || !w.piece ? 0 : w.piece(b);
    if (!o.bare) w.bg(g, vw, vh, t, b);
    g.save();
    pose(g, b, o.noCore ? 0 : 1 - p, o.lean);
    if (p >= 0.004) w.actor(g, vw, vh, t, b);
    else {
      toMark(g);
      if (i === 4) {
        g.save();
        g.globalAlpha = 0.1;
        g.translate(0, 2 * 1010);
        g.scale(1, -1);
        mark(g, i, t, b);
        g.restore();
      }
      mark(g, i, t, b, !o.noCore);
    }
    g.restore();
  };

  // ================================================================== handles and wipes
  const layers = [];
  const layer = (n, W, H) => {
    if (!layers[n] || layers[n].width !== W || layers[n].height !== H) layers[n] = canvas(W, H);
    const g = layers[n].getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    return g;
  };
  const shot = (n, i, W, H, t, b, o) => {
    const g = layer(n, W, H);
    g.translate(W / 2, H / 2);
    world(g, i, W, H, t, b, o);
    return layers[n];
  };
  const cursor = (g, x, y, s = 1, down = 0) => {
    g.save();
    g.translate(x, y);
    g.scale(s * (1 - 0.14 * down), s * (1 - 0.14 * down));
    g.shadowColor = 'rgba(3,13,24,.5)';
    g.shadowBlur = 14;
    g.shadowOffsetY = 6;
    g.beginPath();
    [[0, 0], [0, 44], [11, 34], [19, 52], [28, 48], [20, 31], [35, 30]].forEach(([a, c], i) => (i ? g.lineTo(a, c) : g.moveTo(a, c)));
    g.closePath();
    g.fillStyle = C.white;
    g.fill();
    g.shadowColor = 'transparent';
    g.strokeStyle = C.navy;
    g.lineWidth = 3.5;
    g.lineJoin = 'round';
    g.stroke();
    g.restore();
  };
  const handle = (g, x, y, i) => {
    g.save();
    g.translate(x, y);
    g.shadowColor = WORLDS[i].glow;
    g.shadowBlur = 50;
    g.fillStyle = C.teal;
    circ(g, 0, 0, 40);
    g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = C.white;
    g.lineWidth = 5;
    g.stroke();
    g.fillStyle = C.white;
    g.lineWidth = 4.5;
    g.lineCap = g.lineJoin = 'round';
    if (i === 0) { strokePts(g, [[-15, 15], [0, -17], [15, 15]]); line(g, -8, 3, 8, 3); }
    else if (i === 1) {
      g.strokeRect(-10, -10, 20, 20);
      for (const q of [-6, 6]) { line(g, q, -18, q, -11); line(g, q, 11, q, 18); line(g, -18, q, -11, q); line(g, 11, q, 18, q); }
    } else if (i === 2) { rr(g, -10, -17, 20, 34, 5); g.stroke(); line(g, -3, 11, 3, 11); }
    else text(g, '>_', 0, 0, 30, MONO, 700, 'center');
    g.restore();
  };
  /** Elastic edge: points far from the handle trail behind it in time. */
  const edge = (X, b, H, yh) => {
    const a = [];
    for (let i = 0; i <= 24; i++) {
      const y = (H * i) / 24;
      a.push([X(b - (Math.abs(y - yh) / Math.max(yh, H - yh)) * 0.2), y]);
    }
    return a;
  };
  const edgeX = (e, y, H) => {
    const u = clamp(y / H) * 24, i = Math.min(23, Math.floor(u));
    return lerp(e[i][0], e[i + 1][0], u - i);
  };
  const tracePts = (g, e) => e.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  const edgeGlow = (g, e, col) => {
    g.save();
    g.lineJoin = 'round';
    g.shadowColor = col;
    g.strokeStyle = col;
    g.shadowBlur = 60;
    g.lineWidth = 12;
    g.beginPath();
    tracePts(g, e);
    g.stroke();
    g.stroke();
    g.shadowBlur = 0;
    g.strokeStyle = C.white;
    g.lineWidth = 5;
    g.stroke();
    g.restore();
  };
  /** Incoming image near the edge is still made of loose tiles that lock into place. */
  const shards = (g, img, e, side, W, H, amount, seed, base) => {
    const S = 40, reach = 330 * amount;
    if (reach < 24) return;
    for (let r = 0; r * S < H; r++) {
      const ex = edgeX(e, r * S + S / 2, H);
      const c0 = Math.floor((side > 0 ? ex : ex - reach) / S) - 1, c1 = Math.ceil((side > 0 ? ex + reach : ex) / S) + 1;
      for (let c = Math.max(0, c0); c <= c1 && c * S < W; c++) {
        const d = ((c + 0.5) * S - ex) * side;
        if (d < 0 || d > reach) continue;
        const h = hash(c + seed, r), q = clamp(d / reach + (h - 0.5) * 0.5);
        if (q > 0.97) continue;
        g.fillStyle = base;
        g.fillRect(c * S - 0.5, r * S - 0.5, S + 1, S + 1);
      }
      for (let c = Math.max(0, c0); c <= c1 && c * S < W; c++) {
        const d = ((c + 0.5) * S - ex) * side;
        if (d < 0 || d > reach) continue;
        const h = hash(c + seed, r), q = clamp(d / reach + (h - 0.5) * 0.5);
        if (q > 0.97 || q < 0.1) continue;
        const s = q * 0.95, fly = (1 - q) * 90;
        g.save();
        g.translate((c + 0.5) * S + side * fly * h, (r + 0.5) * S + (h - 0.4) * fly);
        g.rotate((1 - q) * (h - 0.5) * 3);
        g.drawImage(img, c * S, r * S, Math.min(S, W - c * S), Math.min(S, H - r * S), (-S / 2) * s, (-S / 2) * s, S * s, S * s);
        g.restore();
      }
    }
  };
  /** b0..b0+3: drag from A to B, going back once like a hand that compares both. */
  const wipe = (g, W, H, t, b, b0, A, B, side) => {
    const far = side > 0 ? 1.1 : -0.1, end = 1 - far;
    const X = (q) => W * keys(q, [
      [b0, far], [b0 + 0.8, side > 0 ? 0.42 : 0.58], [b0 + 1, side > 0 ? 0.42 : 0.58, (x) => x],
      [b0 + 1.5, side > 0 ? 0.7 : 0.3], [b0 + 2.25, end], // through the mark when the beat drops at b0 + 2
    ]);
    const yh = H * 0.85, e = edge(X, b, H, yh), v = Math.abs(X(b) - X(b - 0.12)) / W / 0.12;
    const lean = clamp((X(b) - X(b - 0.15)) / W, -0.1, 0.1) * 0.5;
    const a = shot(0, A, W, H, t, b, { lean }), z = shot(1, B, W, H, t, b, { lean });
    g.drawImage(a, 0, 0);
    g.save();
    g.beginPath();
    tracePts(g, e);
    g.lineTo(side > 0 ? W + 400 : -400, H);
    g.lineTo(side > 0 ? W + 400 : -400, 0);
    g.closePath();
    g.clip();
    g.drawImage(z, 0, 0);
    shards(g, z, e, side, W, H, clamp(v * 1.5), B * 31, WORLDS[B].base);
    g.restore();
    edgeGlow(g, e, C.teal);
    handle(g, X(b), yh, B);
    cursor(g, X(b) + 10, yh + 12, 1.25, 1);
  };

  // ================================================================== sections
  const flash = (g, W, H, a, col = C.white) => {
    if (a <= 0.004) return;
    g.save();
    g.globalAlpha = a;
    g.fillStyle = col;
    g.fillRect(0, 0, W, H);
    g.restore();
  };
  const full = (g, i, W, H, t, b, o) => {
    g.save();
    g.translate(W / 2, H / 2);
    world(g, i, W, H, t, b, o);
    g.restore();
  };

  /** Beats 0–12: plain mark, then four handles compare every world at once. */
  const EDGES = [
    { w: 1, y: 0.14, k: [[6, -0.12], [6.7, 0.2], [7, 0.2], [7.5, 0.56], [8, 0.56], [8.5, 0.08], [9, 0.08], [9.5, 0.06], [10, 0.06], [10.5, 0.22], [11, 0.22], [11.7, 0.44]] },
    { w: 0, y: 0.86, k: [[2.4, 0.002], [3.7, 0.4], [4.4, 0.34], [5, 0.34], [5.6, 0.3], [6, 0.3], [6.7, 0.4], [7, 0.4], [7.5, 0.66], [8, 0.66], [8.5, 0.16], [9, 0.16], [9.5, 0.62], [10, 0.62], [10.5, 0.36], [11, 0.36], [11.7, 0.48]] },
    { w: 2, y: 0.14, k: [[4.4, 1.12], [5.4, 0.62], [6, 0.66], [6.7, 0.58], [7, 0.58], [7.5, 0.78], [8, 0.78], [8.5, 0.26], [9, 0.26], [9.5, 0.76], [10, 0.76], [10.5, 0.62], [11, 0.62], [11.7, 0.52]] },
    { w: 3, y: 0.86, k: [[6.2, 1.12], [6.9, 0.8], [7.5, 0.9], [8, 0.9], [8.5, 0.4], [9, 0.4], [9.5, 0.94], [10, 0.94], [10.5, 0.8], [11, 0.8], [11.7, 0.56]] },
  ];
  const opening = (g, W, H, t, b) => {
    const es = EDGES.map((q) => {
      const X = (u) => W * keys(u, q.k);
      return { ...q, X, e: edge(X, b, H, H * q.y), on: b > q.k[0][0] };
    });
    const hop = Math.sin(clamp((b - 1.6) / 0.8) * Math.PI);
    g.save();
    g.translate(W / 2, H / 2 - hop * 34);
    world(g, 4, W, H + 80, t, b, { lean: 0.03 * Math.sin(b * 1.57) * (1 - prog(b, 1.6, 2.4)) });
    g.restore();
    // side: which half-plane the world of each edge covers. Outer worlds go on top.
    for (const [n, side] of [[1, -1], [2, 1], [0, -1], [3, 1]]) {
      const q = es[n];
      if (!q.on) continue;
      const img = shot(n, q.w, W, H, t, b), v = Math.abs(q.X(b) - q.X(b - 0.12)) / W / 0.12;
      g.save();
      g.beginPath();
      tracePts(g, q.e);
      g.lineTo(side > 0 ? W + 400 : -400, H);
      g.lineTo(side > 0 ? W + 400 : -400, 0);
      g.closePath();
      g.clip();
      g.drawImage(img, 0, 0);
      shards(g, img, q.e, side, W, H, clamp(v * 0.8), n * 17, WORLDS[q.w].base);
      g.restore();
    }
    for (const n of [1, 2, 0, 3]) if (es[n].on) edgeGlow(g, es[n].e, n % 2 ? C.teal : '#7ff0ee');
    for (const n of [1, 2, 0, 3]) if (es[n].on) {
      const x = es[n].X(b), y = H * es[n].y;
      handle(g, x, y, es[n].w);
      cursor(g, x + 10, y + 12, 1.25, 1);
    }
    if (b < 2.4) {
      const p = out(prog(b, 0.6, 2.2));
      cursor(g, lerp(W * 0.3, 14, p), lerp(H * 1.06, H * 0.86 + 12, p), 1.25);
    }
    flash(g, W, H, inn(prog(b, 11.35, 12)));
  };

  const GRID = [[0, 1, 2, 3], [2, 0, 3, 1], [3, 2, 1, 0], [1, 3, 0, 2], [0, 1, 2, 3], [0, 1, 2, 3], [0, 1, 2, 3]];
  /** Beats 52–62: the four worlds side by side, then only the core is left. */
  const grid = (g, W, H, t, b) => {
    const cw = W / 2, ch = H / 2, k = Math.min(6, Math.floor(b - 52)), order = GRID[k];
    const dim = io(prog(b, 57.4, 58.6)), fly = io(prog(b, 60.2, 61.8));
    g.fillStyle = '#030d18';
    g.fillRect(0, 0, W, H);
    for (let q = 0; q < 4; q++) {
      const i = order[q], x = (q % 2) * cw, y = Math.floor(q / 2) * ch;
      const f = prog(b - Math.floor(b), 0, 0.3), sl = b < 57 ? 1 - out(f) : 0;
      if (fly < 1) {
        g.save();
        g.beginPath();
        g.rect(x, y, cw, ch);
        g.clip();
        g.translate(x + cw / 2 + (q % 2 ? 1 : -1) * sl * cw * 0.2, y + ch / 2);
        g.scale(0.5 * (1 + 0.45 * sl), 0.5 * (1 + 0.45 * sl));
        world(g, i, W, H, t, b, { solo: true, noCore: dim > 0 });
        g.fillStyle = `rgba(3,13,24,${lerp(dim * 0.86, 1, fly)})`;
        g.fillRect(-W, -H, W * 2, H * 2);
        g.restore();
      }
    }
    // second pass, so no cell covers a core on its way to the centre
    for (let q = 0; q < 4; q++) {
      const i = order[q], x = (q % 2) * cw, y = Math.floor(q / 2) * ch;
      if (dim > 0) {
        // the core stays lit, in its own material, and flies to the centre
        const s = 0.5 * lerp(1, 1.22, dim) * (1 + 0.05 * pulse(b, 5) * dim * (1 - fly)) * lerp(1, 2 / 1.22, fly);
        const px = lerp(x + cw / 2, W / 2, fly), py = lerp(y + ch / 2, H / 2, fly);
        const turn = Math.sin(fly * Math.PI) * (q % 2 ? 0.5 : -0.5);
        g.save();
        g.translate(px, py);
        g.rotate(turn);
        toMark(g, s * MS);
        // centre the stroke itself, not the whole mark, while it is alone
        g.translate(lerp(0, CX - 868, dim * (1 - fly)), lerp(0, CY - 600, dim * (1 - fly)));
        WORLDS[i].core(g, t, b);
        if (fly > 0.5) {
          g.globalAlpha = prog(fly, 0.5, 1);
          g.fillStyle = C.teal;
          g.fill(PT);
        }
        g.restore();
      }
    }
    if (dim < 1) {
      g.globalAlpha = 1 - dim;
      g.fillStyle = C.white;
      g.fillRect(cw - 4, 0, 8, H);
      g.fillRect(0, ch - 4, W, 8);
      g.globalAlpha = 1;
    }
    if (b < 57) flash(g, W, H, 0.28 * Math.exp(-(b % 1) * 12));
  };

  /** Beats 62–72: the white stroke comes back, the mark becomes the logo. */
  const closing = (g, W, H, t, b) => {
    const wide = W > H;
    g.drawImage(voidBg(W, H), 0, 0, W, H);
    const cx = W / 2, cy = H / 2;
    // shockwave on the downbeat
    const r = prog(b, 62, 64);
    if (r > 0 && r < 1) for (let i = 0; i < 3; i++) {
      const q = clamp(out(r) - i * 0.12);
      g.save();
      g.globalAlpha = (1 - r) * (0.8 - i * 0.2);
      g.strokeStyle = i ? C.teal : C.white;
      g.translate(cx, cy);
      const ss = MS * (0.3 + q * 3.4);
      toMark(g, ss);
      g.lineWidth = (7 * (1 - r) + 1.5) / ss;
      g.stroke(PM);
      g.restore();
    }
    if (r > 0 && r < 1) for (let i = 0; i < 70; i++) {
      const a = hash(i, 1) * TAU, d = out(r) * (260 + hash(i, 2) * 900), s = (1 - r) * (6 + hash(i, 3) * 14);
      g.fillStyle = i % 3 ? C.teal : C.white;
      g.fillRect(cx + Math.cos(a) * d - s / 2, cy + Math.sin(a) * d - s / 2, s, s);
    }
    const LS = wide ? 1.42 : 1.06, lw = 923.8 * LS; // logo scale
    const lx = cx - lw / 2 + 231.6 * LS, ly = wide ? cy - 6 : cy - 70; // wordmark origin
    const m = io(prog(b, 64.2, 65.4));
    const ms1 = 0.21356 * LS;
    const mx1 = lx + (-268.19 + 0.21356 * CX) * LS, my1 = ly + (-196.22 + 0.21356 * CY) * LS;
    const s = lerp(MS * (1 + 0.022 * pulse(b, 6) * (b < 64 ? 1 : 0)), ms1, m);
    g.save();
    g.translate(lerp(cx, mx1, m), lerp(cy, my1, m));
    toMark(g, s);
    const dv = io(prog(b, 62, 63.4));
    if (dv > 0) {
      g.save();
      g.beginPath();
      g.moveTo(100, 200);
      g.lineTo(1200, 200);
      g.lineTo(1200, 200 + 830 * dv);
      g.lineTo(100, 200 + 830 * dv);
      g.closePath();
      g.clip();
      g.fillStyle = C.white;
      g.fill(PV);
      g.restore();
      if (dv < 1) {
        g.save();
        g.clip(PV);
        g.fillStyle = C.teal;
        g.fillRect(190, 200 + 830 * dv - 26, 600, 26);
        g.restore();
      }
    }
    g.fillStyle = C.teal;
    g.fill(PT);
    g.restore();
    WORDMARK.forEach(([col, p], i) => {
      const q = out(prog(b, 64.8 + i * 0.14, 66 + i * 0.14));
      if (q <= 0) return;
      g.save();
      g.translate(lx, ly);
      g.scale(LS, LS);
      g.beginPath();
      g.rect(-10, -142, 720, 152);
      g.clip();
      g.translate(0, (1 - q) * 160);
      g.fillStyle = col;
      g.fill(p);
      g.restore();
    });
    const q1 = out(prog(b, 66, 67.2)), q2 = out(prog(b, 67, 68.2));
    g.save();
    g.globalAlpha = q1;
    g.fillStyle = C.white;
    const ty = ly + (wide ? 132 : 130) + (1 - q1) * 40;
    text(g, 'One core. Any business.', cx, ty, wide ? 68 : 72, SANS, 600, 'center', -1);
    g.globalAlpha = q2;
    g.fillStyle = C.teal;
    text(g, 'ventea.tech', cx, ty + (wide ? 92 : 104) + (1 - q2) * 30, wide ? 40 : 48, MONO, 600, 'center');
    g.restore();
    flash(g, W, H, 0.9 * Math.exp(-Math.max(0, b - 62) * 5) * (b >= 62 ? 1 : 0));
  };

  const draw = (g, t, W, H) => {
    t = clamp(t, 0, DUR);
    const b = t / BEAT;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    if (b < 12) opening(g, W, H, t, b);
    else if (b < 20) { full(g, 0, W, H, t, b); flash(g, W, H, Math.exp(-(b - 12) * 4)); }
    else if (b < 23) wipe(g, W, H, t, b, 20, 0, 1, 1);
    else if (b < 30) full(g, 1, W, H, t, b);
    else if (b < 33) wipe(g, W, H, t, b, 30, 1, 2, -1);
    else if (b < 40) full(g, 2, W, H, t, b);
    else if (b < 43) wipe(g, W, H, t, b, 40, 2, 3, 1);
    else if (b < 52) {
      full(g, 3, W, H, t, b);
      const [rx, ry] = runPos(W, H), p = io(prog(b, 49.6, 51)), dn = b > 51.2 && b < 51.7 ? 1 : 0;
      if (b > 49.4) cursor(g, W / 2 + lerp(W * 0.55, rx + 20, p), H / 2 + lerp(-H * 0.1, ry + 4, p), 1.25, dn);
      flash(g, W, H, inn(prog(b, 51.5, 52)) * 0.9);
    } else if (b < 62) grid(g, W, H, t, b);
    else closing(g, W, H, t, b);
  };

  window.VW = { draw, DUR, bare: (g, i, t, W, H) => world(g, i, W, H, t, t / BEAT, { bare: true }) };
})();
