/* Reads seven-segment digits from a lit display. Pure functions, no libraries, nothing leaves the phone. */
(function (root) {
  'use strict';
  // segments: a top, b top-right, c bottom-right, d bottom, e bottom-left, f top-left, g middle
  // the last pattern is the other common way to draw a 7
  const DIGITS = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '1011111', '1110000', '1111111', '1111011', '1110010']
    .map(s => [...s].map(Number));
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  function hsv(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, mx ? d / mx : 0, mx / 255];
  }

  function hull(pts) {
    pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = ps => {
      const h = [];
      for (const p of ps) { while (h.length > 1 && cr(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); }
      h.pop(); return h;
    };
    return half(pts).concat(half(pts.slice().reverse()));
  }
  const polyArea = p => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - a[1] * b[0]; }, 0)) / 2;

  function bestQuad(h) {
    while (h.length > 22) { // drop the vertex that matters least
      let bi = 0, bv = Infinity;
      for (let i = 0; i < h.length; i++) {
        const v = polyArea([h[(i + h.length - 1) % h.length], h[i], h[(i + 1) % h.length]]);
        if (v < bv) { bv = v; bi = i; }
      }
      h.splice(bi, 1);
    }
    let best = null, ba = 0; const n = h.length;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
      const q = [h[a], h[b], h[c], h[d]], v = polyArea(q);
      if (v > ba) { ba = v; best = q; }
    }
    return best;
  }

  // Finds the glowing panels: big areas that share one strong colour.
  function findPanels(img) {
    const { data, width: w, height: h } = img, n = w * h;
    const hue = new Float32Array(n).fill(-1), hist = new Float64Array(36);
    for (let i = 0; i < n; i++) {
      const [H, S, V] = hsv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
      if (S > 0.32 && V > 0.42) { hue[i] = H; hist[Math.floor(H / 10) % 36]++; }
    }
    const peaks = [...hist.keys()].map(i => [hist[(i + 35) % 36] + hist[i] + hist[(i + 1) % 36], i]).sort((a, b) => b[0] - a[0]);
    const used = [], out = [];
    for (const [cnt, k] of peaks) {
      if (used.length === 3 || cnt < n * 0.008) break;
      if (used.some(u => Math.min((u - k + 36) % 36, (k - u + 36) % 36) < 4)) continue;
      used.push(k);
      const mask = new Uint8Array(n), c = k * 10 + 5;
      for (let i = 0; i < n; i++) if (hue[i] >= 0) { let d = Math.abs(hue[i] - c); d = Math.min(d, 360 - d); if (d < 24) mask[i] = 1; }
      const seen = new Uint8Array(n), st = new Int32Array(n);
      for (let s = 0; s < n; s++) {
        if (!mask[s] || seen[s]) continue;
        let top = 0, area = 0; st[top++] = s; seen[s] = 1;
        const lo = new Map(), hi = new Map();
        while (top) {
          const p = st[--top], x = p % w, y = (p / w) | 0; area++;
          if (!(lo.get(y) <= x)) lo.set(y, x);
          if (!(hi.get(y) >= x)) hi.set(y, x);
          if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; st[top++] = p - 1; }
          if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; st[top++] = p + 1; }
          if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; st[top++] = p - w; }
          if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; st[top++] = p + w; }
        }
        if (area < n * 0.008) continue;
        const pts = []; for (const [y, x] of lo) pts.push([x, y]); for (const [y, x] of hi) pts.push([x, y]);
        const H = hull(pts); if (H.length < 4) continue;
        const q = bestQuad(H), fill = area / polyArea(q);
        if (fill > 0.55) out.push({ quad: q, score: area * Math.min(1, fill) });
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 3);
  }

  function orderQuad(q) { // top-left, top-right, bottom-right, bottom-left
    const s = q.slice().sort((a, b) => a[1] - b[1]);
    // pick the edge pair whose direction is closest to horizontal
    const cyc = q; let bi = 0, bv = -1;
    for (let i = 0; i < 2; i++) {
      const f = (a, b) => Math.abs(b[0] - a[0]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
      const v = f(cyc[i], cyc[i + 1]) + f(cyc[i + 2], cyc[(i + 3) % 4]);
      if (v > bv) { bv = v; bi = i; }
    }
    let e1 = [cyc[bi], cyc[bi + 1]], e2 = [cyc[bi + 2], cyc[(bi + 3) % 4]];
    const my = e => e[0][1] + e[1][1];
    if (my(e1) > my(e2)) [e1, e2] = [e2, e1];
    e1.sort((a, b) => a[0] - b[0]); e2.sort((a, b) => a[0] - b[0]);
    return s && [e1[0], e1[1], e2[1], e2[0]];
  }

  function homography(q, W, H) { // rectangle -> quad
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
    const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
    const den = dx1 * dy2 - dx2 * dy1, g = (dx3 * dy2 - dx2 * dy3) / den, h = (dx1 * dy3 - dx3 * dy1) / den;
    return (u, v) => {
      u /= W; v /= H; const k = g * u + h * v + 1;
      return [((x1 - x0 + g * x1) * u + (x3 - x0 + h * x3) * v + x0) / k, ((y1 - y0 + g * y1) * u + (y3 - y0 + h * y3) * v + y0) / k];
    };
  }

  function rectify(img, quad) {
    const q = orderQuad(quad), D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let W = (D(q[0], q[1]) + D(q[3], q[2])) / 2, H = (D(q[0], q[3]) + D(q[1], q[2])) / 2;
    const k = 640 / Math.max(W, H); W = Math.round(W * k); H = Math.round(H * k);
    const f = homography(q, W, H), g = new Float32Array(W * H), { data, width: w, height: h } = img;
    const lum = (x, y) => { const i = (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4; return 0.4 * data[i] + 0.6 * data[i + 1]; };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [sx, sy] = f(x + 0.5, y + 0.5), ix = Math.floor(sx - 0.5), iy = Math.floor(sy - 0.5), a = sx - 0.5 - ix, b = sy - 0.5 - iy;
      g[y * W + x] = (lum(ix, iy) * (1 - a) + lum(ix + 1, iy) * a) * (1 - b) + (lum(ix, iy + 1) * (1 - a) + lum(ix + 1, iy + 1) * a) * b;
    }
    return { g, W, H };
  }

  // Ink map 0..1: how much darker each pixel is than the panel around it.
  function ink({ g, W, H }) {
    const B = Math.round(Math.max(W, H) / 14), out = new Float32Array(W * H), cell = 8;
    // background = 80th percentile in blocks, interpolated
    const gw = Math.ceil(W / cell), gh = Math.ceil(H / cell), bg = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const v = [], cx = i * cell + 4, cy = j * cell + 4;
      for (let y = Math.max(0, cy - B); y < Math.min(H, cy + B); y += 4) for (let x = Math.max(0, cx - B); x < Math.min(W, cx + B); x += 4) v.push(g[y * W + x]);
      v.sort((a, b) => a - b); bg[j * gw + i] = v[Math.floor(v.length * 0.75)];
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const b = bg[Math.min(gh - 1, (y / cell) | 0) * gw + Math.min(gw - 1, (x / cell) | 0)];
      out[y * W + x] = clamp(1 - g[y * W + x] / b, 0, 1);
    }
    return { m: out, W, H };
  }

  function otsu(m) {
    const h = new Float64Array(64); let n = 0;
    for (const v of m) { h[Math.min(63, (v * 64) | 0)]++; n++; }
    let sum = 0; h.forEach((c, i) => sum += c * i);
    let w = 0, s = 0, best = 0, t = 0;
    for (let i = 0; i < 64; i++) {
      w += h[i]; s += h[i] * i; if (!w || w === n) continue;
      const d = s / w - (sum - s) / (n - w), v = w * (n - w) * d * d;
      if (v > best) { best = v; t = i; }
    }
    return (t + 1) / 64;
  }

  // Splits the straightened panel into text lines of clean black/white ink.
  function findLines(k) {
    const { m, W, H } = k, t = Math.max(0.12, otsu(m)), b = new Uint8Array(W * H);
    const y0 = Math.round(H * 0.025), y1 = H - y0, x0 = Math.round(W * 0.015);
    for (let y = y0; y < y1; y++) for (let x = x0; x < W; x++) b[y * W + x] = m[y * W + x] > t ? 1 : 0;
    // remove frame shadows (touch top/bottom/left edge) and specks
    const lab = new Uint8Array(W * H), st = new Int32Array(W * H);
    for (let s = 0; s < W * H; s++) {
      if (!b[s] || lab[s]) continue;
      let top = 0, edge = false, ya = H, yb = 0, xa = W, xb = 0; const px = []; st[top++] = s; lab[s] = 1;
      while (top) {
        const p = st[--top], x = p % W, y = (p / W) | 0; px.push(p);
        ya = Math.min(ya, y); yb = Math.max(yb, y); xa = Math.min(xa, x); xb = Math.max(xb, x);
        if (y <= y0 || y >= y1 - 1 || x <= x0) edge = true;
        for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) if (q >= 0 && q < W * H && b[q] && !lab[q]) { lab[q] = 1; st[top++] = q; }
      }
      const sliver = xa > W * 0.97 || (yb - ya > H * 0.6 && xb - xa < W * 0.05 && xb > W * 0.95);
      if (edge || sliver || px.length < W * H * 0.0002) for (const p of px) b[p] = 0;
    }
    const rows = []; let cur = null;
    for (let y = 0; y <= H; y++) {
      let c = 0; if (y < H) for (let x = 0; x < W; x++) c += b[y * W + x];
      if (c > Math.max(2, W * 0.006)) { if (!cur) cur = [y, y]; cur[1] = y; } else if (cur) { rows.push(cur); cur = null; }
    }
    for (let i = 0; i + 1 < rows.length;) { // the waist of a 1 or 0 can leave a thin gap
      if (rows[i + 1][0] - rows[i][1] < 0.16 * Math.max(rows[i + 1][1] - rows[i + 1][0], rows[i][1] - rows[i][0])) { rows[i][1] = rows[i + 1][1]; rows.splice(i + 1, 1); } else i++;
    }
    const tall = Math.max(0, ...rows.map(r => r[1] - r[0]));
    return { b, W, H, rows: rows.filter(r => r[1] - r[0] > H * 0.08 && r[1] - r[0] > tall * 0.4) };
  }

  // Explains one line as evenly spaced seven-segment digits with the fewest unexplained pixels.
  function readLine(L, [ya, yb]) {
    const { b, W } = L, h = yb - ya + 1, S = 64, pad = 90, FW = W + pad * 2;
    let best = null;
    for (let sh = -0.1; sh <= 0.301; sh += 0.05) {
      const I = new Float32Array((FW + 1) * (S + 1)); let ink = 0;
      const vis = new Uint8Array(FW * S);
      for (let y = 0; y < S; y++) {
        let r = 0; const sy = ya + Math.min(h - 1, ((y + 0.5) * h / S) | 0), off = Math.round((sy - (ya + yb) / 2) * -sh);
        for (let x = 0; x < FW; x++) {
          const sx = x - pad + off, v = sx >= 0 && sx < W ? b[sy * W + sx] : 0;
          vis[y * FW + x] = sx < W ? 1 : 0;
          r += v; ink += v; I[(y + 1) * (FW + 1) + x + 1] = I[y * (FW + 1) + x + 1] + r;
        }
      }
      if (!ink) return null;
      const V = new Float32Array(FW + 1); // visible width per column, for clipped digits
      for (let x = 0; x < FW; x++) V[x + 1] = V[x] + vis[(S >> 1) * FW + x];
      const box = (x0, y0, x1, y1) => { x0 = clamp(x0, 0, FW); x1 = clamp(x1, 0, FW); return I[y1 * (FW + 1) + x1] - I[y0 * (FW + 1) + x1] - I[y1 * (FW + 1) + x0] + I[y0 * (FW + 1) + x0]; };
      for (let w = h * 0.17; w <= h * 0.72; w *= 1.12) {
        const wi = Math.round(w); if (wi < 10) continue;
        for (const tf of [0.22, 0.34, 0.46]) {
          const tx = Math.max(2, Math.round(wi * tf)), ty = 8, mid = S >> 1;
          const segs = [[0.5 * tx, 0, wi - 0.5 * tx, ty], [wi - tx, 5, wi, mid - 2], [wi - tx, mid + 2, wi, S - 5], [0.5 * tx, S - ty, wi - 0.5 * tx, S],
            [0, mid + 2, tx, S - 5], [0, 5, tx, mid - 2], [0.6 * tx, mid - 4, wi - 0.6 * tx, mid + 4]].map(r => r.map(Math.round));
          const holes = [[tx, ty, wi - tx, mid - 4], [tx, mid + 4, wi - tx, S - ty]];
          const N = FW - wi, cc = new Float32Array(N), dg = new Int8Array(N), all = new Array(N);
          for (let x = 0; x < N; x++) {
            let holeInk = 0; const on = [], off = [];
            for (const [a, c, d, e] of holes) if (d > a) holeInk += box(x + a, c, x + d, e);
            segs.forEach(([a, c, d, e]) => { const v = box(x + a, c, x + d, e), ar = (V[clamp(x + d, 0, FW)] - V[clamp(x + a, 0, FW)]) * (e - c); off.push(v); on.push(Math.max(0, ar * 0.92 - v)); });
            let bd = 0, bc = Infinity; const cs = DIGITS.map(D => { let c = holeInk; for (let i = 0; i < 7; i++) c += D[i] ? on[i] : off[i]; return c; });
            cs[7] = Math.min(cs[7], cs.pop());
            cs.forEach((c, i) => { if (c < bc) { bc = c; bd = i; } });
            cc[x] = bc; dg[x] = bd; all[x] = cs;
          }
          const col = (x0, x1) => box(x0, 0, x1, S), lam = 0.05 * wi * S;
          for (const pr of [1.12, 1.24, 1.38, 1.54]) {
            const pmin = Math.max(wi + 1, Math.round(wi * pr * 0.93)), pmax = Math.round(wi * pr * 1.09);
            const D = new Float32Array(N), from = new Int32Array(N).fill(-1);
            let ex = -1, ec = Infinity;
            for (let x = 0; x < N; x++) {
              let c = col(0, x); // start here
              for (let p = pmin; p <= pmax && x - p >= 0; p++) { const v = D[x - p] + col(x - p + wi, x); if (v < c) { c = v; from[x] = x - p; } }
              D[x] = c + cc[x] + lam;
              if (V[x + wi] - V[x] < wi * 0.25) { D[x] = 1e9; continue; }
              const e = D[x] + col(x + wi, FW); if (e < ec) { ec = e; ex = x; }
            }
            const score = ec / ink;
            if (!best || score < best.score) {
              const cells = []; for (let x = ex; x >= 0; x = from[x]) cells.unshift({ d: dg[x], cost: all[x].map(v => v / (wi * S)), seen: (V[x + wi] - V[x]) / wi });
              best = { score, cells, sh, w: wi, pr };
            }
          }
        }
      }
    }
    best.text = best.cells.map(c => c.d).join('');
    return best;
  }

  function readDisplays(img) {
    return findPanels(img).map(p => {
      const k = findLines(ink(rectify(img, p.quad)));
      return { quad: p.quad, lines: k.rows.map(r => readLine(k, r)).filter(l => l && l.score < 0.75) };
    }).filter(p => p.lines.length);
  }

  // Most likely readings of one line, cheapest first.
  function options(line, max) {
    let list = [{ t: '', c: 0 }];
    for (const cell of line.cells) {
      const lo = Math.min(...cell.cost), room = cell.seen < 0.9 ? 0.16 : 0.07, nx = [];
      cell.cost.forEach((v, d) => { if (v - lo <= room) for (const o of list) nx.push({ t: o.t + d, c: o.c + v - lo }); });
      list = nx.sort((a, b) => a.c - b.c).slice(0, max);
    }
    return list;
  }
  const place = (t, dec) => Number(t) / Math.pow(10, dec);

  // Pump: price on top, then litres, then rate. litres x rate must give the price.
  function readPump(img) {
    let found = null; const panels = readDisplays(img);
    for (const p of panels) {
      const L = p.lines;
      for (let i = 0; i + 2 < L.length; i++) {
        const [P, Q, R] = [0, 1, 2].map(j => options(L[i + j], 60));
        for (const r of R) for (const rd of [2, 1, 0]) {
          const rate = place(r.t, rd); if (rate < 50 || rate > 1500) continue;
          for (const q of Q) for (const qd of [2, 3]) {
            const litres = place(q.t, qd); if ((qd === 3 && q.t.length < 5) || litres < 0.5 || litres > 150) continue;
            const want = litres * rate;
            for (const a of P) for (const pd of [2, 1, 0]) {
              const price = place(a.t, pd), err = Math.abs(want - price);
              if (err > rate * 0.0055 + 0.51 * Math.pow(10, -pd)) continue;
              const exact = err <= 0.51 * Math.pow(10, -pd) + 1e-6;
              const c = a.c + q.c + r.c + (exact ? 0 : 0.08) + (2 - pd) * 0.02 + (2 - rd) * 0.02 + (qd - 2) * 0.02;
              if (!found || c < found.c) found = { c, litres, price, rate, checked: true };
            }
          }
        }
      }
      if (found) break;
    }
    if (found) return found;
    for (const p of panels) { // no proof: offer a guess, marked as unchecked
      const L = p.lines; if (L.length < 2 || L[0].score > 0.5 || L[1].score > 0.5) continue;
      const price = place(L[0].text, 2), litres = place(L[1].text, 2), rate = price / litres;
      if (litres >= 0.5 && litres <= 150 && rate > 100 && rate < 800) return { litres, price, rate: null, checked: false };
    }
    return null;
  }

  // Trip meter: a short number. Long ones are the car's total KMs, which must not be used.
  function readTrip(img) {
    let total = null;
    for (const p of readDisplays(img)) {
      for (const l of p.lines.filter(l => l.score < 0.5)) {
        const n = Number(l.text);
        if (l.cells.length >= 5) total = total || n;
        else if (l.cells.length === 4 && n > 1500) return { km: n / 10, guessedDecimal: true };
        else if (l.cells.length >= 2 && n >= 10) return { km: n, guessedDecimal: false };
      }
    }
    return total ? { total } : null;
  }

  root.FuelReader = { readPump, readTrip };
  root.__fuel = { findLines, readLine, readDisplays,  DIGITS, clamp, findPanels, rectify, ink, otsu };
})(typeof self !== 'undefined' ? self : globalThis);
