/* ตัวอ่านกระดาษคำตอบ: หาจุดดำ 4 มุม -> ดัดภาพให้ตรง -> วัดความเข้มของแต่ละวง
   หน่วยตำแหน่งทั้งหมดเป็นมิลลิเมตรบนกระดาษ 148 x 210 */
(function (root) {
  "use strict";
  const S = 7, W = 148 * S, H = 210 * S; // ภาพที่ดัดตรงแล้ว 7 พิกเซลต่อมม.
  // แบบกระดาษ: c = จุดกลางของจุดดำมุม, m = เครื่องหมายบอกจำนวนข้อ อยู่คนละที่จึงแยกแบบใหม่กับแบบเดิมได้
  const box = (a, b, c, d) => [[a, b], [c, b], [c, d], [a, d]];
  const FORMS = [{ c: box(7.5, 7.5, 140.5, 202.5), m: 92, y: 202.5, k: 6, more: [110, 115] }, { c: box(5, 5, 143, 205), m: 71.75, y: 203.75, k: 9 }];
  const LAYOUT = {
    20: { rows: 10, x0: 19, cw: 60, hp: 9, vp: 11.2, r: 2.6, y0: 84.45 },
    30: { rows: 15, x0: 19, cw: 60, hp: 9, vp: 7.65, r: 2.6, y0: 81 },
    40: { rows: 14, x0: 12, cw: 43, hp: 6.8, vp: 8.2, r: 2.6, y0: 81.55 },
    50: { rows: 17, x0: 12, cw: 43, hp: 6.8, vp: 6.85, r: 2.6, y0: 80 }
  };
  // จุดเล็กใต้กระดาษถัดจากจุดแรก (1 = มีจุด) -> [จำนวนข้อ, รัศมีวง] กระดาษ 30 ข้อรุ่นแรกวงใหญ่กว่า จึงยังอ่านได้ทั้งสองขนาด
  const CODE = { "000": [30, 3.1], "100": [50, 2.6], "010": [30, 2.6], "001": [20, 2.6], "111": [40, 2.6] };
  const BLANK = -1, OVER = -2;

  function bubble(n, q, j) {
    const L = LAYOUT[n], c = Math.floor(q / L.rows), k = q % L.rows;
    return [L.x0 + c * L.cw + 10 + j * L.hp, L.y0 + k * L.vp];
  }

  function toGray(d, w, h) {
    const g = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
    return g;
  }

  // แปลงพิกัดมม. -> พิกเซลในภาพ จาก 4 คู่จุด
  function homography(src, dst) {
    const A = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let i = 0; i < 8; i++) {
      let p = i;
      for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      if (Math.abs(A[p][i]) < 1e-12) return null;
      [A[i], A[p]] = [A[p], A[i]];
      for (let r = 0; r < 8; r++) if (r !== i) {
        const f = A[r][i] / A[i][i];
        for (let c = i; c < 9; c++) A[r][c] -= f * A[i][c];
      }
    }
    const h = A.map((row, i) => row[8] / row[i]);
    h.push(1);
    return h;
  }
  function apply(h, x, y) {
    const w = h[6] * x + h[7] * y + 1;
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  }

  // หาสี่เหลี่ยมดำทึบทั้งหมดในภาพ
  function squares(g, w, h) {
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; }
    }
    const R = Math.round(Math.max(w, h) / 18), b = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
        const m = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        if (g[y * w + x] < m * 0.7) b[y * w + x] = 1;
      }
    }
    const out = [], st = new Int32Array(w * h), minA = Math.max(30, Math.pow(Math.min(w, h) * 0.014, 2)), maxA = Math.pow(Math.min(w, h) * 0.075, 2);
    for (let i = 0; i < b.length; i++) {
      if (b[i] !== 1) continue;
      let top = 0, n = 0, sx = 0, sy = 0; st[top++] = i; b[i] = 2;
      while (n < top) { // st ทำหน้าที่เป็นคิว จึงใช้ซ้ำเป็นรายการจุดได้
        const p = st[n++], x = p % w, y = (p / w) | 0; sx += x; sy += y;
        if (x > 0 && b[p - 1] === 1) { b[p - 1] = 2; st[top++] = p - 1; }
        if (x < w - 1 && b[p + 1] === 1) { b[p + 1] = 2; st[top++] = p + 1; }
        if (y > 0 && b[p - w] === 1) { b[p - w] = 2; st[top++] = p - w; }
        if (y < h - 1 && b[p + w] === 1) { b[p + w] = 2; st[top++] = p + w; }
      }
      if (n < minA || n > maxA) continue;
      const cx = sx / n, cy = sy / n; let rm = 0, a = 0, d = 0, c = 0;
      for (let k = 0; k < n; k++) {
        const dx = st[k] % w - cx, dy = ((st[k] / w) | 0) - cy, r = dx * dx + dy * dy;
        if (r > rm) rm = r; a += dx * dx; d += dy * dy; c += dx * dy;
      }
      a /= n; d /= n; c /= n;
      const t = Math.sqrt((a - d) * (a - d) / 4 + c * c), e = ((a + d) / 2 + t) / Math.max(0.01, (a + d) / 2 - t);
      if (rm / n > 0.8 || e > 3) continue; // ไม่ใช่ก้อนทึบ
      out.push({ x: cx, y: cy, a: n, sq: rm / n }); // sq: สี่เหลี่ยมราว 0.5 วงกลมราว 0.32
    }
    return out;
  }

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function patch(g, w, h, hm, x, y, r) { // ค่าเฉลี่ยรอบจุด (มม.)
    let s = 0, n = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const [u, v] = apply(hm, x + i * r, y + j * r), a = Math.round(u), b = Math.round(v);
      if (a < 0 || b < 0 || a >= w || b >= h) return -1;
      s += g[b * w + a]; n++;
    }
    return s / n;
  }

  // ตรวจว่า 4 จุดที่เลือกเป็นกระดาษจริง และรู้ว่าเป็นแบบกี่ข้อ
  function verify(g, w, h, q) {
    const v = FORMS.map(f => verifyAs(g, w, h, q, f)).filter(Boolean);
    return v.length > 1 && v[1].score > v[0].score ? v[1] : v[0] || null;
  }
  function verifyAs(g, w, h, q, f) {
    const hm = homography(f.c, q.map(p => [p.x, p.y])), [[l, t0], , [r, b]] = f.c;
    if (!hm) return null;
    // กระดาษโค้งทำให้เครื่องหมายด้านล่างเลื่อนขึ้นลงได้ จึงหาตำแหน่งที่ดำที่สุดก่อน
    let my = f.y, dark = 999;
    for (const o of [0, -0.8, 0.8, -1.6, 1.6]) { const v = patch(g, w, h, hm, f.m, f.y + o, 0.7); if (v >= 0 && v < dark - 2) { dark = v; my = f.y + o; } }
    if (dark === 999) return null;
    const marks = [f.m + 5, ...(f.more || [])].map(x => patch(g, w, h, hm, x, my, 0.5));
    const whites = [[f.m - 7.75, my], [f.m + 12.25, my], [f.m, my - 4.45], [l + 8, b - 1], [r - 8, b - 1], [l + 1, t0 + 8], [r - 1, t0 + 8], [l + 1, b - f.k], [r - 1, b - f.k]].map(p => patch(g, w, h, hm, p[0], p[1], 0.6));
    if (marks.some(v => v < 0) || whites.some(v => v < 0)) return null;
    const near = (whites[0] + whites[1] + whites[2]) / 3;
    if (dark > Math.min(...whites.slice(0, 3)) * 0.72) return null;
    if (Math.min(...whites) < Math.max(...whites) * 0.28) return null;
    if (Math.min(...whites.slice(0, 3)) < Math.max(...whites.slice(0, 3)) * 0.45) return null;
    let code = "";
    for (const v of marks) { const t = (whites[1] - v) / Math.max(1, whites[1] - dark); if (t > 0.35 && t < 0.6) return null; code += t >= 0.6 ? 1 : 0; }
    const c = CODE[code.padEnd(3, "0")];
    return c ? { hm, f, n: c[0], r: c[1], score: near - dark } : null;
  }

  // คืนมุมเรียง ซ้ายบน ขวาบน ขวาล่าง ซ้ายล่าง ของกระดาษ
  let spots = []; // จุดดำทั้งหมดที่เห็นในภาพล่าสุด ใช้บอกครูว่ามุมไหนยังไม่เข้ากรอบ
  function detect(g, w, h) {
    const c = spots = squares(g, w, h);
    if (c.length < 4) return null;
    const pick = f => c.slice().sort((a, b) => f(a) - f(b)).slice(0, 7);
    const TL = pick(p => p.x + p.y), TR = pick(p => p.y - p.x), BR = pick(p => -p.x - p.y), BL = pick(p => p.x - p.y);
    let best = null;
    for (const a of TL) for (const c3 of BR) {
      if (a === c3) continue;
      const diag = dist(a, c3), side = Math.sqrt(a.a);
      if (diag < Math.min(w, h) * 0.45 || side / diag < 0.015 || side / diag > 0.04) continue;
      for (const b of TR) {
        if (b === a || b === c3) continue;
        for (const d of BL) {
          if (d === a || d === b || d === c3) continue;
          const dg = dist(b, d); if (Math.max(dg, diag) > Math.min(dg, diag) * 1.3) continue; // กระดาษจริงเส้นทแยงมุมยาวใกล้กัน
          const A = [a.a, b.a, c3.a, d.a], mx = Math.max(...A), mn = Math.min(...A);
          if (mx > mn * 2.8) continue;
          const t = dist(a, b), r = dist(b, c3), bt = dist(d, c3), l = dist(a, d);
          if (Math.max(t, bt) > Math.min(t, bt) * 1.45 || Math.max(l, r) > Math.min(l, r) * 1.45) continue;
          const asp = (t + bt) / (l + r), land = asp > 1;
          const e = land ? 1 / asp : asp;
          if (e < 0.52 || e > 0.88) continue;
          const o = land ? [[b, c3, d, a], [d, a, b, c3]] : [[a, b, c3, d], [c3, d, a, b]];
          for (const q of o) {
            const v = verify(g, w, h, q);
            if (!v) continue;
            const sc = v.score - Math.abs(e - 0.69) * 200 - (mx / mn - 1) * 20;
            if (!best || sc > best.sc) best = { sc, n: v.n, mm: v.f.c[1][0] - v.f.c[0][0], pts: q.map(p => ({ x: p.x, y: p.y, a: p.a, sq: p.sq })) };
          }
        }
      }
    }
    return best;
  }

  // หาจุดกึ่งกลางของจุดดำให้ละเอียดขึ้นในภาพเต็ม
  function refine(g, w, h, p, side) {
    let cx = p.x, cy = p.y;
    for (let it = 0; it < 2; it++) {
      const R = side * 0.8, x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(w - 1, Math.ceil(cx + R)), y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(h - 1, Math.ceil(cy + R));
      let lo = 255, hi = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = g[y * w + x]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const T = lo + (hi - lo) * 0.32; let s = 0, sx = 0, sy = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d = T - g[y * w + x];
        if (d > 0) { const k = Math.min(d, (hi - lo) * 0.16); s += k; sx += k * x; sy += k * y; }
      }
      if (!s) break;
      cx = sx / s; cy = sy / s;
    }
    return { x: cx, y: cy };
  }

  // ดัดภาพให้ตรง คืน RGBA และขาวดำ
  function rectify(data, w, h, pts, f) {
    const hm = homography(f.c, pts.map(p => [p.x, p.y]));
    const out = new Uint8ClampedArray(W * H * 4), gray = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const X = (x + 0.5) / S, Y = (y + 0.5) / S, k = hm[6] * X + hm[7] * Y + 1;
      const u = (hm[0] * X + hm[1] * Y + hm[2]) / k, v = (hm[3] * X + hm[4] * Y + hm[5]) / k;
      const o = (y * W + x) * 4; out[o + 3] = 255;
      const a = Math.floor(u), b = Math.floor(v);
      if (a < 0 || b < 0 || a >= w - 1 || b >= h - 1) { out[o] = out[o + 1] = out[o + 2] = 235; gray[y * W + x] = 235; continue; }
      const fx = u - a, fy = v - b, p = (b * w + a) * 4, r = p + w * 4;
      const c0 = (1 - fx) * (1 - fy), c1 = fx * (1 - fy), c2 = (1 - fx) * fy, c3 = fx * fy;
      const R = data[p] * c0 + data[p + 4] * c1 + data[r] * c2 + data[r + 4] * c3;
      const G = data[p + 1] * c0 + data[p + 5] * c1 + data[r + 1] * c2 + data[r + 5] * c3;
      const B = data[p + 2] * c0 + data[p + 6] * c1 + data[r + 2] * c2 + data[r + 6] * c3;
      out[o] = R; out[o + 1] = G; out[o + 2] = B; gray[y * W + x] = R * 0.3 + G * 0.59 + B * 0.11;
    }
    return { rgba: out, gray };
  }

  const at = (g, x, y) => {
    const a = Math.min(W - 1, Math.max(0, Math.round(x * S - 0.5))), b = Math.min(H - 1, Math.max(0, Math.round(y * S - 0.5)));
    return g[b * W + a];
  };
  const CIRC = Array.from({ length: 24 }, (_, i) => [Math.cos(i * Math.PI / 12), Math.sin(i * Math.PI / 12)]);

  // กระดาษโค้งทำให้วงเลื่อนได้เล็กน้อย จึงหาตำแหน่งจริงทีละกลุ่ม
  function align(g, n, r) {
    const L = { ...LAYOUT[n], r }, off = [];
    const cols = Math.ceil(n / L.rows);
    for (let c = 0; c < cols; c++) {
      const cen = [];
      for (let k = 0; k < L.rows; k += 3) {
        const pts = [];
        for (let i = k; i < k + 3; i++) { const q = c * L.rows + i; if (i < L.rows && q < n) for (let j = 0; j < 5; j++) pts.push(bubble(n, q, j)); }
        if (!pts.length) continue;
        let bs = -1e9, bx = 0, by = 0;
        const tryAt = (dx, dy) => {
          let t = 0;
          for (const p of pts) for (let a = 0; a < 24; a += 2) {
            const [u, v] = CIRC[a];
            t += at(g, p[0] + dx + u * L.r * 1.25, p[1] + dy + v * L.r * 1.25) - at(g, p[0] + dx + u * L.r, p[1] + dy + v * L.r);
          }
          t = t / (pts.length * 12) - (dx * dx + dy * dy);
          if (t > bs) { bs = t; bx = dx; by = dy; }
        };
        // หยาบก่อนแล้วค่อยละเอียด ค้นได้ไกล 2.4 มม.
        for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) tryAt(x * 0.3, y * 0.3);
        const x0 = bx, y0 = by;
        for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) tryAt(x0 + x * 0.1, y0 + y * 0.1);
        cen.push({ k: k + 1, dx: bx, dy: by, s: bs });
      }
      off.push(cen);
    }
    const all = off.flat(), sharp = all.reduce((a, b) => a + b.s, 0) / all.length;
    // ถ้าจับมุมพลาด บางกลุ่มจะไม่เจอเส้นวงหรือเลื่อนจนสุดระยะ
    const ringed = all.map(b => b.s + b.dx * b.dx + b.dy * b.dy).sort((a, b) => a - b);
    return {
      sharp, low: ringed[0], mid: ringed[ringed.length >> 1], far: Math.max(...all.map(b => Math.max(Math.abs(b.dx), Math.abs(b.dy)))),
      at(q) {
        const c = off[Math.floor(q / L.rows)], k = q % L.rows;
        if (k <= c[0].k) return c[0];
        for (let i = 1; i < c.length; i++) if (k <= c[i].k) {
          const t = (k - c[i - 1].k) / (c[i].k - c[i - 1].k);
          return { dx: c[i - 1].dx * (1 - t) + c[i].dx * t, dy: c[i - 1].dy * (1 - t) + c[i].dy * t };
        }
        return c[c.length - 1];
      }
    };
  }

  function mean(g, cx, cy, r) {
    let s = 0, n = 0;
    const x0 = Math.floor((cx - r) * S), x1 = Math.ceil((cx + r) * S), y0 = Math.floor((cy - r) * S), y1 = Math.ceil((cy + r) * S), R = r * r * S * S;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx * S, dy = y + 0.5 - cy * S;
      if (dx * dx + dy * dy <= R && x >= 0 && y >= 0 && x < W && y < H) { s += g[y * W + x]; n++; }
    }
    return s / n;
  }
  function white(g, x0, y0, x1, y1) { // ความสว่างของกระดาษบริเวณนั้น
    const v = [];
    for (let y = y0; y <= y1; y += 0.5) for (let x = x0; x <= x1; x += 0.5) v.push(at(g, x, y));
    v.sort((a, b) => a - b);
    return v[Math.floor(v.length * 0.88)];
  }

  // ความสว่างกระดาษรอบวงเดียว ใช้พื้นที่แคบเพื่อให้ทนเงาที่พาดกระดาษ
  function around(g, cx, cy, r) {
    const v = [];
    for (let i = 0; i < 48; i++) for (const k of [1.2, 1.27, 1.34]) v.push(at(g, cx + Math.cos(i * Math.PI / 24) * r * k, cy + Math.sin(i * Math.PI / 24) * r * k));
    const top = v.slice().sort((a, b) => a - b)[Math.floor(v.length * 0.9)], w = v.filter(x => x > top * 0.5);
    return w.reduce((a, b) => a + b, 0) / w.length;
  }

  // อ่านคำตอบจากภาพที่ดัดตรงแล้ว
  function read(g, n, f, r) {
    const L = { ...LAYOUT[n], r }, al = align(g, n, r);
    const kb = f.c.reduce((s, [x, y]) => s + mean(g, x, y, 1.8) / white(g, Math.max(0.5, x - 5), y > 100 ? y - 8 : y + 4, Math.min(147, x + 5), y > 100 ? y - 4 : y + 8), 0) / 4;
    const fills = [], cross = [];
    for (let q = 0; q < n; q++) {
      const o = al.at(q), f = [], c = [];
      for (let j = 0; j < 5; j++) {
        const [x, y] = bubble(n, q, j), cx = x + o.dx, cy = y + o.dy, wh = around(g, cx, cy, L.r);
        const ink = v => Math.max(0, Math.min(1, (1 - v / wh) / Math.max(0.2, 1 - kb)));
        f.push(ink(mean(g, cx, cy, L.r * 0.8)));
        // รอยขีดฆ่า: มีเส้นยื่นพ้นวงตั้งแต่ 2 ด้านขึ้นไป
        const on = [];
        for (let i = 0; i < 48; i++) {
          const t = i * Math.PI / 24; let m = 1;
          for (const k of [1.2, 1.27, 1.34]) m = Math.min(m, ink(at(g, cx + Math.cos(t) * L.r * k, cy + Math.sin(t) * L.r * k)));
          on.push(m > 0.28);
        }
        let seg = 0;
        for (let i = 0; i < 48; i++) if (on[i] && !on[(i + 47) % 48]) seg++;
        c.push(seg);
      }
      fills.push(f); cross.push(c);
    }
    const strong = fills.map(f => Math.max(...f)).filter(v => v > 0.3).sort((a, b) => a - b);
    const med = strong.length ? strong[strong.length >> 1] : 0.7;
    const hi = Math.max(0.3, Math.min(0.45, med * 0.6)), lo = 0.19;
    const ans = [], why = [];
    for (let q = 0; q < n; q++) {
      const f = fills[q], top = Math.max(...f), m = [], u = [];
      f.forEach((v, j) => { if (v >= hi) m.push(j); else if (v >= Math.max(lo, top >= hi ? top * 0.36 : 0)) u.push(j); });
      const x = [...m, ...u].some(j => cross[q][j] >= 2);
      let a = null, w = null;
      if (x) w = "cross";
      else if (u.length && m.length < 2) w = "unclear";
      else if (!m.length) a = BLANK;
      else if (m.length === 1) a = m[0];
      else a = OVER;
      ans.push(a); why.push(w);
    }
    return { ans, why, fills, cross, sharp: al.sharp, low: al.low, mid: al.mid, far: al.far };
  }

  // ลายมือชื่อ ชั้น เลขที่ ย่อเป็นตาราง ใช้เทียบว่าเป็นแผ่นเดิมหรือไม่
  function signature(g) {
    const v = []; let ink = 0;
    for (const [x0, x1] of [[33, 89], [126, 137]]) {
      const wh = white(g, x0, 27.7, x1, 35.7);
      for (let y = 28; y < 35; y += 1.2) for (let x = x0 + 1; x < x1 - 1; x += 1.2) {
        let s = 0;
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) s += at(g, x + i * 0.4, y + j * 0.4);
        const d = Math.max(0, 1 - s / 16 / wh - 0.05); v.push(d); ink += d;
      }
    }
    return { v: v.map(d => Math.round(d * 1000) / 1000), ink: ink / v.length };
  }
  function sameName(a, b) { // 0-1; null เมื่อไม่ได้เขียนชื่อ
    if (!a || !b || (a.ink < 0.006 && b.ink < 0.006)) return null;
    const n = a.v.length, ma = a.v.reduce((s, x) => s + x, 0) / n, mb = b.v.reduce((s, x) => s + x, 0) / n;
    let p = 0, q = 0, r = 0;
    for (let i = 0; i < n; i++) { const x = a.v[i] - ma, y = b.v[i] - mb; p += x * y; q += x * x; r += y * y; }
    return q && r ? p / Math.sqrt(q * r) : 0;
  }
  function isSame(a, b) { // a,b = {ans, sig}
    if (a.ans.length !== b.ans.length) return false;
    let ne = 0; a.ans.forEach((v, i) => { if (v !== b.ans[i]) ne++; });
    const s = sameName(a.sig, b.sig);
    return s === null ? ne === 0 : (ne === 0 && s > 0.5) || (ne <= 2 && s > 0.75);
  }

  // ทำครบทุกขั้นจากภาพเต็ม; hint = ผล detect จากภาพย่อ พร้อมสัดส่วน
  function process(img, hint, scale) {
    const { data, width: w, height: h } = img, g = toGray(data, w, h);
    let d = hint, k = scale || 1;
    if (!d) return null;
    const pts = d.pts.map(p => refine(g, w, h, { x: (p.x + 0.5) * k - 0.5, y: (p.y + 0.5) * k - 0.5 }, Math.sqrt(p.a) * k));
    const v = verify(g, w, h, pts);
    if (!v) return null;
    const rc = rectify(data, w, h, pts, v.f), rd = read(rc.gray, v.n, v.f, v.r);
    // ตำแหน่งวงไม่แน่นอน (เงาทับมุมหรือกระดาษโค้งมาก) ห้ามให้คะแนน
    if (rd.far > 2.35 || rd.low < rd.mid * 0.3 || rd.mid < 15) return { unsure: true, n: v.n, r: v.r };
    return Object.assign(rd, { n: v.n, r: v.r, rgba: rc.rgba, gray: rc.gray, sig: signature(rc.gray), pts, px: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) / (v.f.c[1][0] - v.f.c[0][0]) });
  }

  root.OMR = { S, W, H, LAYOUT, BLANK, OVER, bubble, toGray, homography, apply, detect, process, spots: () => spots, sameName, isSame };
})(typeof window !== "undefined" ? window : globalThis);
