/* 그림 지킴이. 폰은 다른 앱에 갔다 오거나 메모리가 모자라면 GPU를 다시 켜는데, 그때 2D 캔버스에 그려 둔 그림이 전부 지워진다.
   바닥이나 블록이 까맣게 나오고 얼굴이 사라지던 이유다. 안드로이드는 willReadFrequently로 막히지만 아이폰은 그 캔버스도 지우고,
   그 순간의 getImageData는 오류 없이 빈 그림을 준다. 그래서 다 그린 그림은 픽셀을 떠 두었다가, 지워지면 캔버스를 도로 채우고
   GPU에도 떠 둔 것을 올린다. 지워지지 않으면 아무것도 바꾸지 않는다. 게임 코드는 이걸 몰라도 된다. 모든 게임에 같은 코드가 들어 있다. */
(function () {
  var C = window.CanvasRenderingContext2D, E = window.HTMLCanvasElement;
  if (!C || !E || !window.WeakRef || window.__pictures) return;
  var P = C.prototype, open = E.prototype.getContext, read = P.getImageData, put = P.putImageData, fill = P.fillRect, draw = P.drawImage;
  var SLICE = 262144, CPU = { willReadFrequently: true };
  var all = [], due = [], loose = [], work = null, beat = 1, timer = 0, webgl = false, probe = tool(300), desk = tool(1, CPU);
  if (!probe || !desk) return;
  fill.call(probe, 0, 0, 300, 300);
  function tool(n, o) { var cv = document.createElement('canvas'); cv.width = cv.height = n; return open.call(cv, '2d', o); }

  /* ── 떠 둔 그림 줄이기: 같은 색이 이어지는 칸을 묶는다. [칸 수, 색] 또는 [칸 수 + 2^31, 색, 색, ...] ── */
  function pack(d) {
    var n = d.length, out = null, turn, o, i, j, from, v;
    for (turn = 0; turn < 2; turn++) {
      for (o = i = from = 0; i < n; i = j) {
        v = d[i]; j = i + 1; while (j < n && d[j] === v) j++;
        if (j - i < 3 && j < n) continue;
        if (j - i < 3) i = j;
        if (i > from) { if (out) { out[o] = 0x80000000 + i - from; out.set(d.subarray(from, i), o + 1); } o += 1 + i - from; }
        if (j > i) { if (out) { out[o] = j - i; out[o + 1] = v; } o += 2; }
        from = j;
      }
      if (!out) { if (o > n * 0.75) return null; out = new Uint32Array(o); }
    }
    return out;
  }
  function pixels(s) {
    if (s.px) return s.px;
    var d = new Uint32Array(s.w * s.h), at = 0;
    s.zip.forEach(function (p) {
      var end = Math.min(at + SLICE, d.length), i = 0, n;
      if (p.length === end - at) { d.set(p, at); at = end; return; } // 줄지 않아서 그대로 둔 칸
      while (i < p.length) { n = p[i++]; if (n < 0x80000000) d.fill(p[i++], at, at + n); else { n -= 0x80000000; d.set(p.subarray(i, i + n), at); i += n; } at += n; }
    });
    return new ImageData(new Uint8ClampedArray(d.buffer), s.w, s.h);
  }
  function forget(s) { s.px = s.zip = null; }
  function has(s) { return !!s && !s.off && !!(s.px || s.zip); }

  /* ── 뜨기 ── */
  function grab(s, cv, x, y, w, h) { // 화면에 붙은 캔버스는 바로 읽으면 크롬이 느린 방식으로 바꿔 버려서, 옮겨 그린 뒤에 읽는다
    if (s.cpu) return read.call(s.c.deref(), x, y, w, h);
    desk.canvas.width = w; desk.canvas.height = h; draw.call(desk, cv, x, y, w, h, 0, 0, w, h);
    var d = read.call(desk, 0, 0, w, h); desk.canvas.width = desk.canvas.height = 1; return d;
  }
  function painted(d) { // 칠해진 점 하나의 자리 (전부 비었으면 -1)
    var n = d.length, i, step = Math.max(1, Math.floor(n / 388)) * 4;
    for (i = 3; i < n; i += step) if (d[i] > 127) return i;
    for (i = 3; i < n; i += 4) if (d[i]) return i;
    return -1;
  }
  function blank(s, cv) { // 칠해져 있던 점이 비었으면 그림이 지워진 것이다
    try { return !grab(s, cv, s.at % s.w, Math.floor(s.at / s.w), 1, 1).data[3]; } catch (e) { return false; }
  }
  function wiped() { // 미리 칠해 둔 캔버스가 비었으면 그 사이에 GPU가 다시 켜진 것이다
    if (read.call(probe, 9, 9, 1, 1).data[3]) return false;
    fill.call(probe, 0, 0, 300, 300); return true;
  }
  function copy(s, cv) {
    s.dirty = false; var w = cv.width, h = cv.height, d, at;
    if (!w || !h || w * h > 4300000) { forget(s); return; }
    try { d = grab(s, cv, 0, 0, w, h); } catch (e) { forget(s); s.off = true; desk = tool(1, CPU); return; } // 다른 사이트 그림이 섞인 캔버스는 못 읽는다
    at = painted(d.data);
    if (at < 0 && has(s) && wiped()) { heal(); return; } // 비운 게 아니라 지워진 것
    forget(s); if (at < 0) return;
    s.px = d; s.at = (at - 3) / 4; s.w = w; s.h = h; s.born = beat; if (!s.hard) loose.push(s);
  }
  function flush(force) { // 새로 만든 텍스처는 바로 다음 박자에, 덧그리는 것은 손이 멈춘 뒤에, 매 프레임 그리던 것은 완전히 멈춘 뒤에 뜬다
    var rest = [], room = 3000000;
    due.forEach(function (s) {
      var cv = s.cv.deref(), still = beat - s.seen; if (!cv || s.off || !s.dirty) return;
      if (!force && (room < 0 || still < (!s.n && !cv.isConnected ? 1 : s.busy > 40 ? 12 : Math.min(3 + s.n * 2, 20)))) { if (still < 2) s.busy++; rest.push(s); return; }
      room -= cv.width * cv.height; s.n++; s.busy = 0; copy(s, cv);
    });
    due = rest;
  }
  function tick() { // 0.15초에 한 번. 화면이 끊기지 않게 조금씩만 한다
    beat++; flush();
    var room = 2, i, s, v, z;
    while (room > 0) {
      for (i = 0; !work && i < loose.length; i++) {
        s = loose[i];
        if (!s.px || !s.cv.deref()) loose.splice(i--, 1);
        else if (beat - s.born > 11) { loose.splice(i, 1); work = { s: s, px: s.px, d: new Uint32Array(s.px.data.buffer), at: 0, out: [], size: 0 }; }
      }
      if (!work) break;
      if (work.s.px !== work.px) { work = null; continue; } // 그 사이에 다시 그렸다
      v = work.d.subarray(work.at, work.at + SLICE); z = pack(v) || v.slice();
      work.out.push(z); work.size += z.length; work.at += SLICE; room -= Math.max(0.1, v.length / SLICE);
      if (work.at < work.d.length) continue;
      if (work.size < work.d.length * 0.75) { work.s.zip = work.out; work.s.px = null; } else work.s.hard = true;
      work = null;
    }
    if (!due.length && !loose.length && !work) { clearInterval(timer); timer = 0; }
  }
  function touch(s) {
    s.seen = beat; if (s.dirty) return;
    s.dirty = true; due.push(s); if (!timer) timer = setInterval(tick, 150);
  }

  /* ── 되돌리기 ── */
  function heal() {
    all = all.filter(function (r) {
      var cv = r.deref(), s, c; if (!cv) return false;
      s = cv.__pic; c = s.c.deref();
      if (c && has(s) && cv.width === s.w && cv.height === s.h) try {
        if (s.dirty ? painted(grab(s, cv, 0, 0, s.w, s.h).data) < 0 : blank(s, cv)) put.call(c, pixels(s), 0, 0);
      } catch (e) { }
      return true;
    });
    fill.call(probe, 0, 0, 300, 300);
  }
  function look() { if (!document.hidden && wiped()) heal(); }

  /* ── 게임이 쓰는 함수에 끼어들기 ── */
  E.prototype.getContext = function (type, o) {
    if (type !== '2d') { if (/webgl/.test(type)) webgl = true; return open.apply(this, arguments); }
    if (this.__pic) return open.apply(this, arguments);
    // 화면에 붙어 있지 않은 캔버스는 텍스처나 도장으로 쓰는 것이다: CPU 메모리에 두면 안드로이드에서는 이것만으로도 안 지워진다
    var c = o || this.isConnected ? open.apply(this, arguments) : open.call(this, type, CPU), a;
    if (!c) return c;
    a = c.getContextAttributes && c.getContextAttributes();
    this.__pic = c.__pic = { cv: new WeakRef(this), c: new WeakRef(c), cpu: !!(a && a.willReadFrequently), px: null, zip: null, at: 0, w: 0, h: 0, born: 0, n: 0, seen: 0, busy: 0, dirty: false, off: false, hard: false };
    all.push(new WeakRef(this)); if (all.length % 200 === 0) all = all.filter(function (r) { return r.deref(); });
    return c;
  };
  ['fill', 'stroke', 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'strokeText', 'drawImage', 'putImageData', 'reset'].forEach(function (k) {
    var f = P[k]; if (!f) return;
    P[k] = function () { var s = this.__pic; if (s && !s.off) touch(s); return f.apply(this, arguments); };
  });
  ['width', 'height'].forEach(function (k) { // 크기를 새로 넣으면 캔버스가 비워진다
    var d = Object.getOwnPropertyDescriptor(E.prototype, k); if (!d || !d.set) return;
    Object.defineProperty(E.prototype, k, { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) { d.set.call(this, v); if (this.__pic) forget(this.__pic); } });
  });
  P.getImageData = function (x, y, w, h) {
    var s = this.__pic;
    if (arguments.length === 4 && has(s) && !s.dirty && !x && !y && w === s.w && h === s.h && blank(s, this.canvas))
      return s.px ? new ImageData(new Uint8ClampedArray(s.px.data), w, h) : pixels(s);
    return read.apply(this, arguments);
  };
  [window.WebGLRenderingContext, window.WebGL2RenderingContext].forEach(function (G) {
    if (G) ['texImage2D', 'texSubImage2D'].forEach(function (k) {
      var f = G.prototype[k];
      G.prototype[k] = function () {
        var n = arguments.length - 1, cv = arguments[n], s = cv && cv.__pic;
        if (has(s) && !s.dirty && blank(s, cv)) arguments[n] = pixels(s);
        return f.apply(this, arguments);
      };
    });
  });

  window.addEventListener('webglcontextrestored', function () { heal(); setTimeout(look, 1000); }, true); // 게임보다 먼저 받아서, 텍스처를 다시 올리기 전에 채운다
  window.addEventListener('contextrestored', heal, true); // 크롬이 화면의 2D 캔버스에 주는 신호
  window.addEventListener('pageshow', look); window.addEventListener('focus', look);
  document.addEventListener('visibilitychange', function () { if (document.hidden) flush(true); else look(); });
  setInterval(function () { if (!webgl) look(); }, 2500); // 아이폰은 2D 게임에 GPU가 다시 켜졌다고 알려 주지 않는다
  window.__pictures = { heal: heal, flush: flush, pixels: pixels, list: function () { return all.map(function (r) { return r.deref(); }).filter(Boolean); } };
})();

/* Near plane fitted to the scene, for phones with a 16-bit depth buffer.
   Such phones cannot tell apart surfaces that lie close together (a shadow on the floor, a puddle,
   a sticker on a box) when the camera's near plane sits very close to the camera, so those surfaces
   flicker. Before each render this finds how close the nearest visible geometry is and moves the
   near plane out to 80% of that distance. The game's own near value stays the lower limit and is put
   back after the render, so nothing else in the game sees a different camera. */
function fitNearPlane(renderer, opts) {
  if (!renderer || renderer.__nearFit) return renderer;
  opts = opts || {};
  const KEEP = opts.keep || 0.8, MARGIN = 0.08, LEAF = 16, MAX_TRIS = 3000000;
  const state = renderer.__nearFit = { last: 0, on: true };
  state.of = c => cams.get(c);
  const PN = new Float64Array(5), PL = new Float64Array(20), CA = new Float64Array(64), CB = new Float64Array(64), CV = new Float64Array(24);
  const M = new Float64Array(16), MI = new Float64Array(16), P0 = new Float64Array(16);
  const trees = new WeakMap(), itrees = new WeakMap(), cams = new WeakMap();
  let best = Infinity;

  function mulInto(o, a, b) { // o = a * b, column-major 4x4 (affine b)
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
  }
  const PP = new Float64Array(16);
  function planes(P) { // view-space frustum side planes (widened a little) and "in front of the camera"
    for (let k = 0; k < 16; k++) PP[k] = P[k];
    const k = 1 + MARGIN, w = [P[3], P[7], P[11], P[15]], x = [P[0], P[4], P[8], P[12]], y = [P[1], P[5], P[9], P[13]];
    for (let i = 0; i < 4; i++) {
      PL[i] = k * w[i] + x[i]; PL[4 + i] = k * w[i] - x[i];
      PL[8 + i] = k * w[i] + y[i]; PL[12 + i] = k * w[i] - y[i];
    }
    PL[16] = 0; PL[17] = 0; PL[18] = -1; PL[19] = -1e-6;
    for (let p = 0; p < 5; p++) PN[p] = Math.sqrt(PL[4 * p] * PL[4 * p] + PL[4 * p + 1] * PL[4 * p + 1] + PL[4 * p + 2] * PL[4 * p + 2]);
  }
  // cheap test of a bounding sphere (world center x,y,z and radius r): false when it cannot lower the result
  function sphereMay(V, x, y, z, r) {
    const vx = V[0] * x + V[4] * y + V[8] * z + V[12], vy = V[1] * x + V[5] * y + V[9] * z + V[13], vz = V[2] * x + V[6] * y + V[10] * z + V[14];
    if (-vz - r >= best) return false;
    for (let p = 0; p < 16; p += 4) if (PL[p] * vx + PL[p + 1] * vy + PL[p + 2] * vz + PL[p + 3] < -r * PN[p >> 2]) return false;
    return true;
  }
  function clipMin(n) { // polygon in CA (view space) -> nearest depth of the part inside the frustum
    let src = CA, dst = CB;
    for (let p = 0; p < 20; p += 4) {
      const a = PL[p], b = PL[p + 1], c = PL[p + 2], e = PL[p + 3];
      let m = 0, j = 3 * (n - 1);
      let px = src[j], py = src[j + 1], pz = src[j + 2], pd = a * px + b * py + c * pz + e;
      for (let i = 0; i < n; i++) {
        const x = src[3 * i], y = src[3 * i + 1], z = src[3 * i + 2], d = a * x + b * y + c * z + e;
        if ((d >= 0) !== (pd >= 0)) {
          const t = pd / (pd - d);
          dst[3 * m] = px + (x - px) * t; dst[3 * m + 1] = py + (y - py) * t; dst[3 * m + 2] = pz + (z - pz) * t; m++;
        }
        if (d >= 0) { dst[3 * m] = x; dst[3 * m + 1] = y; dst[3 * m + 2] = z; m++; }
        px = x; py = y; pz = z; pd = d;
      }
      n = m;
      if (!n) return Infinity;
      const t = src; src = dst; dst = t;
    }
    let r = Infinity;
    for (let i = 0; i < n; i++) { const d = -src[3 * i + 2]; if (d < r) r = d; }
    return r;
  }
  const FACES = [0, 2, 6, 4, 1, 3, 7, 5, 0, 1, 5, 4, 2, 3, 7, 6, 0, 1, 3, 2, 4, 5, 7, 6];
  // Nearest visible depth of a box (local min/max in b at offset o) seen through matrix m.
  // Returns Infinity if out of view and 0 if the camera is inside the box.
  function boxMin(m, b, o) {
    let all = true, dmin = Infinity;
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? b[o + 3] : b[o], y = i & 2 ? b[o + 4] : b[o + 1], z = i & 4 ? b[o + 5] : b[o + 2];
      const vx = m[0] * x + m[4] * y + m[8] * z + m[12], vy = m[1] * x + m[5] * y + m[9] * z + m[13], vz = m[2] * x + m[6] * y + m[10] * z + m[14];
      CV[3 * i] = vx; CV[3 * i + 1] = vy; CV[3 * i + 2] = vz;
      if (-vz < dmin) dmin = -vz;
    }
    if (dmin >= best) return Infinity;
    for (let p = 0; p < 20; p += 4) {
      let inside = 0;
      for (let i = 0; i < 8; i++) if (PL[p] * CV[3 * i] + PL[p + 1] * CV[3 * i + 1] + PL[p + 2] * CV[3 * i + 2] + PL[p + 3] >= 0) inside++;
      if (!inside) return Infinity;
      if (inside < 8) all = false;
    }
    if (all) return dmin;
    if (dmin > 0) { // wholly in front: the nearest corner is a safe answer; clip only boxes big next to their distance
      const dx = CV[21] - CV[0], dy = CV[22] - CV[1], dz = CV[23] - CV[2];
      if (dx * dx + dy * dy + dz * dz < 0.0625 * dmin * dmin) return dmin;
    }
    // camera inside the box?
    const ox = CV[0], oy = CV[1], oz = CV[2];
    const ax = CV[3] - ox, ay = CV[4] - oy, az = CV[5] - oz, bx = CV[6] - ox, by = CV[7] - oy, bz = CV[8] - oz, cx = CV[12] - ox, cy = CV[13] - oy, cz = CV[14] - oz;
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx, vol = ax * nx + ay * ny + az * nz;
    if (Math.abs(vol) > 1e-12) {
      const px = -ox, py = -oy, pz = -oz;
      const u = (px * nx + py * ny + pz * nz) / vol;
      const v = (ax * (py * cz - pz * cy) + ay * (pz * cx - px * cz) + az * (px * cy - py * cx)) / vol;
      const w = (ax * (by * pz - bz * py) + ay * (bz * px - bx * pz) + az * (bx * py - by * px)) / vol;
      if (u > -1e-3 && u < 1.001 && v > -1e-3 && v < 1.001 && w > -1e-3 && w < 1.001) return 0;
    }
    let r = Infinity;
    for (let f = 0; f < 24; f += 4) {
      for (let k = 0; k < 4; k++) { const c = FACES[f + k]; CA[3 * k] = CV[3 * c]; CA[3 * k + 1] = CV[3 * c + 1]; CA[3 * k + 2] = CV[3 * c + 2]; }
      const d = clipMin(4);
      if (d < r) r = d;
    }
    return r;
  }

  function tree(g) { // bounding-box tree over a geometry's triangles
    const pos = g.attributes.position;
    return cached(trees, g, pos.isInterleavedBufferAttribute ? pos.data.version : pos.version, t => {
      const idx = g.index, n = Math.floor((idx ? idx.count : pos.count) / 3);
      const ia = idx ? idx.array : null, pa = pos.isInterleavedBufferAttribute ? pos.data.array : pos.array;
      const ps = pos.isInterleavedBufferAttribute ? pos.data.stride : pos.itemSize, po = pos.isInterleavedBufferAttribute ? pos.offset : 0;
      const raw = !pos.normalized && pa instanceof Float32Array;
      t.pos = pos; t.idx = idx;
      return [n, (tb, i) => {
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (let k = 0; k < 3; k++) {
          const v = ia ? ia[3 * i + k] : 3 * i + k;
          const x = raw ? pa[v * ps + po] : pos.getX(v), y = raw ? pa[v * ps + po + 1] : pos.getY(v), z = raw ? pa[v * ps + po + 2] : pos.getZ(v);
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
        }
        tb[6 * i] = x0; tb[6 * i + 1] = y0; tb[6 * i + 2] = z0; tb[6 * i + 3] = x1; tb[6 * i + 4] = y1; tb[6 * i + 5] = z1;
      }];
    });
  }
  function instTree(o, b) { // the same over the instances of an InstancedMesh, in the mesh's own space
    const im = o.instanceMatrix, a = im.array;
    return cached(itrees, o, im.version * 1e6 + o.count, t => { b = Float64Array.from(b); return [o.count, (tb, i) => {
      const q = 16 * i;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let k = 0; k < 8; k++) {
        const x = k & 1 ? b[3] : b[0], y = k & 2 ? b[4] : b[1], z = k & 4 ? b[5] : b[2];
        const wx = a[q] * x + a[q + 4] * y + a[q + 8] * z + a[q + 12], wy = a[q + 1] * x + a[q + 5] * y + a[q + 9] * z + a[q + 13], wz = a[q + 2] * x + a[q + 6] * y + a[q + 10] * z + a[q + 14];
        if (wx < x0) x0 = wx; if (wx > x1) x1 = wx; if (wy < y0) y0 = wy; if (wy > y1) y1 = wy; if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
      }
      tb[6 * i] = x0; tb[6 * i + 1] = y0; tb[6 * i + 2] = z0; tb[6 * i + 3] = x1; tb[6 * i + 4] = y1; tb[6 * i + 5] = z1;
    }]; });
  }
  // A tree is built once per version of its data; data that keeps changing gets no tree (its plain box is used).
  // Big trees are built a little at a time between frames.
  function cached(map, key, ver, setup) {
    let t = map.get(key);
    if (t && t.ver === ver && t.root) return t;
    const now = performance.now();
    if (t) {
      if (t.ver === ver) { if (t.root || t.job || t.big || now - t.at < 1000) return t.root ? t : null; }
      else { const quick = now - t.at < 1000; t.ver = ver; t.at = now; t.root = null; if (t.job) t.job.cancel = true; t.job = null; if (quick) return null; }
    } else map.set(key, t = { ver, at: now, root: null, job: null, big: false });
    const [n, fill] = setup(t);
    build(t, n, fill);
    return t.root ? t : null;
  }
  function build(t, n, fill) {
    if (!n || n > MAX_TRIS) { t.big = true; return; }
    const job = t.job = { cancel: false };
    const tb = new Float32Array(6 * n), tri = new Int32Array(n), boxes = [], kids = [], todo = [];
    let made = 0;
    function step(deadline) {
      while (made < n) {
        for (const e = Math.min(n, made + 4000); made < e; made++) { fill(tb, made); tri[made] = made; }
        if (made === n) todo.push(0, n, -1);
        if (performance.now() > deadline) return false;
      }
      while (todo.length) {
        const p = todo.pop(), hi = todo.pop(), lo = todo.pop(), id = kids.length / 3;
        if (p >= 0) kids[3 * (p >> 1) + (p & 1)] = id;
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        let c0x = Infinity, c0y = Infinity, c0z = Infinity, c1x = -Infinity, c1y = -Infinity, c1z = -Infinity;
        for (let i = lo; i < hi; i++) {
          const q = 6 * tri[i];
          if (tb[q] < x0) x0 = tb[q]; if (tb[q + 1] < y0) y0 = tb[q + 1]; if (tb[q + 2] < z0) z0 = tb[q + 2];
          if (tb[q + 3] > x1) x1 = tb[q + 3]; if (tb[q + 4] > y1) y1 = tb[q + 4]; if (tb[q + 5] > z1) z1 = tb[q + 5];
          const cx = tb[q] + tb[q + 3], cy = tb[q + 1] + tb[q + 4], cz = tb[q + 2] + tb[q + 5];
          if (cx < c0x) c0x = cx; if (cx > c1x) c1x = cx; if (cy < c0y) c0y = cy; if (cy > c1y) c1y = cy; if (cz < c0z) c0z = cz; if (cz > c1z) c1z = cz;
        }
        boxes.push(x0, y0, z0, x1, y1, z1);
        kids.push(-1, lo, hi);
        if (hi - lo > LEAF) {
          const a = c1x - c0x >= c1y - c0y && c1x - c0x >= c1z - c0z ? 0 : (c1y - c0y >= c1z - c0z ? 1 : 2);
          const mid = a === 0 ? (c0x + c1x) / 2 : a === 1 ? (c0y + c1y) / 2 : (c0z + c1z) / 2;
          let i = lo, j = hi - 1;
          while (i <= j) {
            const q = 6 * tri[i];
            if (tb[q + a] + tb[q + 3 + a] < mid) i++; else { const s = tri[i]; tri[i] = tri[j]; tri[j] = s; j--; }
          }
          if (i === lo || i === hi) i = (lo + hi) >> 1;
          kids[3 * id] = -2;
          todo.push(lo, i, 2 * id, i, hi, 2 * id + 1);
        }
        if (performance.now() > deadline) return false;
      }
      return true;
    }
    const finish = () => { t.boxes = new Float32Array(boxes); t.kids = new Int32Array(kids); t.tri = tri; t.root = true; t.job = null; };
    if (n <= 4000) { step(Infinity); finish(); return; }
    const later = cb => (window.requestIdleCallback ? requestIdleCallback(cb, { timeout: 60 }) : setTimeout(cb, 16));
    const run = () => { if (job.cancel) return; if (step(performance.now() + 10)) finish(); else later(run); };
    later(run);
  }
  const stack = new Int32Array(256);
  function trisMin(m, t) {
    const pos = t.pos, idx = t.idx;
    let sp = 0; stack[sp++] = 0;
    while (sp) {
      const id = stack[--sp], r = boxMin(m, t.boxes, 6 * id);
      if (r >= best) continue;
      const a = t.kids[3 * id];
      if (a !== -1) { stack[sp++] = a; stack[sp++] = t.kids[3 * id + 1]; continue; }
      if (r > 0) { best = r; continue; }
      for (let i = t.kids[3 * id + 1], e = t.kids[3 * id + 2]; i < e; i++) {
        const tr = t.tri[i];
        for (let k = 0; k < 3; k++) {
          const v = idx ? idx.getX(3 * tr + k) : 3 * tr + k, x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
          CA[3 * k] = m[0] * x + m[4] * y + m[8] * z + m[12]; CA[3 * k + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; CA[3 * k + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
        const d = clipMin(3);
        if (d < best) best = d;
      }
    }
  }
  function vertsMin(m, g, segs, r) { // points (segs 0) or line pieces (segs 1 strip, 2 pairs)
    const pos = g.attributes.position, idx = g.index, n = idx ? idx.count : pos.count;
    if (n > MAX_TRIS * 3) { best = r; return; }
    const at = i => idx ? idx.getX(i) : i;
    const put = (k, v) => { const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      CA[3 * k] = m[0] * x + m[4] * y + m[8] * z + m[12]; CA[3 * k + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; CA[3 * k + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]; };
    if (!segs) { for (let i = 0; i < n; i++) { put(0, at(i)); const d = clipMin(1); if (d < best) best = d; } return; }
    const step = segs === 2 ? 2 : 1;
    for (let i = 0; i + 1 < n; i += step) { put(0, at(i)); put(1, at(i + 1)); const d = clipMin(2); if (d < best) best = d; }
  }
  const BOX = new Float64Array(6), live = new WeakMap();
  function geomBox(o, g) { // the geometry's box; measured from the vertices when it may be out of date
    const pos = g.attributes.position, ver = pos.isInterleavedBufferAttribute ? pos.data.version : pos.version;
    let b = g.boundingBox;
    if (!b) { g.computeBoundingBox(); b = g.boundingBox; live.set(g, { ver, box: null }); }
    const L = live.get(g);
    if (o.frustumCulled === false || (L ? L.ver !== ver || L.box : ver > 0)) {
      let c = L;
      if (!c) live.set(g, c = { ver: -1, box: null });
      if (c.ver !== ver || !c.box) {
        const bx = c.box || (c.box = new Float64Array(6)), n = pos.count;
        bx[0] = bx[1] = bx[2] = Infinity; bx[3] = bx[4] = bx[5] = -Infinity;
        for (let i = 0; i < n; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          if (x < bx[0]) bx[0] = x; if (x > bx[3]) bx[3] = x; if (y < bx[1]) bx[1] = y; if (y > bx[4]) bx[4] = y; if (z < bx[2]) bx[2] = z; if (z > bx[5]) bx[5] = z;
        }
        c.ver = ver;
      }
      return c.box[0] <= c.box[3] ? c.box : null;
    }
    if (!b || b.isEmpty()) return null;
    BOX[0] = b.min.x; BOX[1] = b.min.y; BOX[2] = b.min.z; BOX[3] = b.max.x; BOX[4] = b.max.y; BOX[5] = b.max.z;
    return BOX;
  }
  function shows(o, cam) {
    if (!cam.layers.test(o.layers)) return false;
    const mt = o.material;
    if (Array.isArray(mt)) return mt.some(x => x && x.visible !== false);
    return !!mt && mt.visible !== false;
  }
  function visit(o, V) {
    if (o.isSprite) { // a sprite faces the camera: test its square in view space
      const e = o.matrixWorld.elements;
      const x = V[0] * e[12] + V[4] * e[13] + V[8] * e[14] + V[12], y = V[1] * e[12] + V[5] * e[13] + V[9] * e[14] + V[13], z = V[2] * e[12] + V[6] * e[13] + V[10] * e[14] + V[14];
      if (-z >= best) return;
      const sx = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]), sy = Math.sqrt(e[4] * e[4] + e[5] * e[5] + e[6] * e[6]), c = o.center;
      const r = Math.max(sx, sy) * (0.75 + (c ? Math.abs(c.x - 0.5) + Math.abs(c.y - 0.5) : 0));
      for (let k = 0; k < 4; k++) { CA[3 * k] = x + (k & 1 ? r : -r); CA[3 * k + 1] = y + (k & 2 ? r : -r); CA[3 * k + 2] = z; }
      const d = clipMin(4);
      if (d < best) best = d;
      return;
    }
    const g = o.geometry;
    if (!g || !g.attributes || !g.attributes.position) return;
    if (g.isInstancedBufferGeometry && !o.isInstancedMesh && o.frustumCulled === false) return; // placed on the GPU (rain, sparks): no bounds to go by
    if (o.isSkinnedMesh) { best = Math.min(best, skinMin(o, V)); return; }
    const b = geomBox(o, g);
    if (!b) return;
    const cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2, cz = (b[2] + b[5]) / 2, ex = b[3] - b[0], ey = b[4] - b[1], ez = b[5] - b[2], hr = Math.sqrt(ex * ex + ey * ey + ez * ez) / 2;
    const e = o.matrixWorld.elements;
    if (o.isInstancedMesh) {
      mulInto(M, V, e);
      const it = instTree(o, b);
      if (it) return instMin(o, g, b, it);
      const a = o.instanceMatrix.array; // instances still changing: one by one, cheap sphere test first
      const cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2, cz = (b[2] + b[5]) / 2, ex = b[3] - b[0], ey = b[4] - b[1], ez = b[5] - b[2];
      const hr = Math.sqrt(ex * ex + ey * ey + ez * ez) / 2, os = Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
      for (let i = 0; i < o.count; i++) {
        const q = 16 * i;
        const ix = a[q] * cx + a[q + 4] * cy + a[q + 8] * cz + a[q + 12], iy = a[q + 1] * cx + a[q + 5] * cy + a[q + 9] * cz + a[q + 13], iz = a[q + 2] * cx + a[q + 6] * cy + a[q + 10] * cz + a[q + 14];
        const s2 = Math.max(a[q] * a[q] + a[q + 1] * a[q + 1] + a[q + 2] * a[q + 2], a[q + 4] * a[q + 4] + a[q + 5] * a[q + 5] + a[q + 6] * a[q + 6], a[q + 8] * a[q + 8] + a[q + 9] * a[q + 9] + a[q + 10] * a[q + 10]);
        if (!sphereMay(M, ix, iy, iz, hr * os * Math.sqrt(s2))) continue;
        one(o, g, b, a, i);
      }
      return;
    }
    const sc = Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
    if (!sphereMay(V, e[0] * cx + e[4] * cy + e[8] * cz + e[12], e[1] * cx + e[5] * cy + e[9] * cz + e[13], e[2] * cx + e[6] * cy + e[10] * cz + e[14], hr * sc)) return;
    mulInto(M, V, e);
    const r = boxMin(M, b, 0);
    if (r >= best) return;
    if (o.isPoints) return vertsMin(M, g, 0, r);
    if (o.isLine) return vertsMin(M, g, o.isLineSegments ? 2 : 1, r);
    const t = tree(g);
    if (t) trisMin(M, t); else best = r;
  }
  function one(o, g, b, a, i) { // one instance: its box, then its triangles if it may hold the answer
    for (let k = 0; k < 16; k++) P0[k] = a[16 * i + k];
    mulInto(MI, M, P0);
    const r = boxMin(MI, b, 0);
    if (r >= best) return;
    const t = tree(g);
    if (t) trisMin(MI, t); else best = r;
  }
  const istack = new Int32Array(256);
  function instMin(o, g, b, t) {
    const a = o.instanceMatrix.array;
    let sp = 0; istack[sp++] = 0;
    while (sp) {
      const id = istack[--sp], r = boxMin(M, t.boxes, 6 * id);
      if (r >= best) continue;
      const k = t.kids[3 * id];
      if (k !== -1) { istack[sp++] = k; istack[sp++] = t.kids[3 * id + 1]; continue; }
      for (let i = t.kids[3 * id + 1], e = t.kids[3 * id + 2]; i < e; i++) { const n = t.tri[i]; if (n < o.count) one(o, g, b, a, n); }
    }
  }
  const skins = new WeakMap(), T1 = new Float64Array(16), T2 = new Float64Array(16);
  function skinMin(o, V) { // skinned mesh: skin a sample of its vertices on the CPU the way the shader does
    const g = o.geometry, sk = o.skeleton, pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!sk || !si || !sw) return 0;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const e = o.matrixWorld.elements, R = 2 * g.boundingSphere.radius * Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
    let near = Infinity;
    for (const bone of sk.bones) if (bone) { const be = bone.matrixWorld.elements; near = Math.min(near, -(V[2] * be[12] + V[6] * be[13] + V[10] * be[14] + V[14])); }
    if (near - R >= best) return Infinity;
    let c = skins.get(o);
    if (!c || c.K.length !== 16 * sk.bones.length) skins.set(o, c = { K: new Float64Array(16 * sk.bones.length) });
    mulInto(M, V, o.matrixWorld.elements); mulInto(MI, M, o.bindMatrixInverse.elements);
    for (let b = 0; b < sk.bones.length; b++) {
      const bone = sk.bones[b];
      if (!bone) continue;
      mulInto(T1, bone.matrixWorld.elements, sk.boneInverses[b].elements); mulInto(T2, T1, o.bindMatrix.elements);
      mulInto(c.K.subarray(16 * b, 16 * b + 16), MI, T2);
    }
    const K = c.K, n = pos.count, step = Math.max(1, Math.ceil(n / 1500)), Pm = PP;
    let r = Infinity;
    for (let v = 0; v < n; v += step) { // a sample of the vertices; points a little outside the view count too
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      const w0 = sw.getX(v), w1 = sw.getY(v), w2 = sw.getZ(v), w3 = sw.getW(v), ws = w0 + w1 + w2 + w3 || 1;
      let ox = 0, oy = 0, oz = 0;
      for (let k = 0; k < 4; k++) {
        const w = (k === 0 ? w0 : k === 1 ? w1 : k === 2 ? w2 : w3) / ws;
        if (!w) continue;
        const q = 16 * (k === 0 ? si.getX(v) : k === 1 ? si.getY(v) : k === 2 ? si.getZ(v) : si.getW(v));
        ox += w * (K[q] * x + K[q + 4] * y + K[q + 8] * z + K[q + 12]);
        oy += w * (K[q + 1] * x + K[q + 5] * y + K[q + 9] * z + K[q + 13]);
        oz += w * (K[q + 2] * x + K[q + 6] * y + K[q + 10] * z + K[q + 14]);
      }
      const d = -oz;
      if (d >= r) continue;
      const xc = Pm[0] * ox + Pm[4] * oy + Pm[8] * oz + Pm[12], yc = Pm[1] * ox + Pm[5] * oy + Pm[9] * oz + Pm[13], wc = Pm[3] * ox + Pm[7] * oy + Pm[11] * oz + Pm[15];
      if (wc > 0 && Math.abs(xc) <= 1.25 * wc && Math.abs(yc) <= 1.25 * wc) r = d;
    }
    return r < Infinity ? r * 0.85 : Infinity;
  }
  function measure(cam, scenes, c) {
    const V = cam.matrixWorldInverse.elements;
    planes(cam.projectionMatrix.elements);
    best = Infinity;
    let lead = null;
    const look = o => {
      if (!(best > 0 && (o.isMesh || o.isLine || o.isPoints || o.isSprite) && shows(o, cam))) return;
      const before = best;
      visit(o, V);
      if (best < before) lead = o;
    };
    // start with last frame's nearest object: the answer is then tight from the start and most others are skipped at once
    const prev = c.lead;
    if (prev && prev.visible) {
      let p = prev, inScene = false;
      while (p) { if (!p.visible) break; if (scenes.has(p)) { inScene = true; break; } p = p.parent; }
      if (inScene) look(prev);
    }
    for (const s of scenes) s.traverseVisible(look);
    c.lead = lead || prev;
    return best;
  }
  function standard(cam) { // false if the game set its own projection matrix (mirrors, oblique clipping)
    const p = cam.projectionMatrix.elements;
    for (let k = 0; k < 16; k++) P0[k] = p[k];
    cam.updateProjectionMatrix();
    let same = true;
    for (let k = 0; k < 16; k++) if (Math.abs(p[k] - P0[k]) > 1e-6 * (1 + Math.abs(P0[k]))) { same = false; break; }
    if (!same) {
      for (let k = 0; k < 16; k++) p[k] = P0[k];
      if (cam.projectionMatrixInverse) cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    return same;
  }

  // Several cameras can draw into one depth buffer in a frame (a sky drawn with its own camera, then the
  // world on top without clearing depth). The earlier camera's depth values must then stay as the game made
  // them, so such a camera is left alone; a camera is fitted only after two frames have shown how it is used.
  const targets = new Map();
  let depthNow = 0;
  const frameStamp = () => document.timeline && document.timeline.currentTime != null ? document.timeline.currentTime : performance.now();
  const targetRec = () => { const k = renderer.getRenderTarget(); let t = targets.get(k); if (!t) targets.set(k, t = { cam: null, stamp: -1, cleared: false }); return t; };
  for (const m of ['clear', 'clearDepth']) {
    const f = renderer[m];
    if (typeof f !== 'function') continue;
    renderer[m] = function () { if (!depthNow && (m === 'clearDepth' || arguments[1] !== false)) targetRec().cleared = true; return f.apply(this, arguments); };
  }
  const render = renderer.render;
  renderer.render = function (scene, camera) {
    if (depthNow || !scene || !camera) return render.apply(this, arguments);
    const stamp = frameStamp(), rec = targetRec();
    if (!(this.autoClear && this.autoClearDepth) && !rec.cleared && rec.cam && rec.cam !== camera && rec.stamp === stamp) {
      const other = cams.get(rec.cam);
      if (other) other.shared = true; else cams.set(rec.cam, { stamp: -1, near: 0, found: 0, scenes: new Set(), prev: new Set(), frames: 0, shared: true });
    }
    rec.cam = camera; rec.stamp = stamp; rec.cleared = false;
    const onScreen = this.getRenderTarget() === null;
    if (!state.on || !camera.isPerspectiveCamera || !(onScreen || opts.targets)) { depthNow++; try { return render.apply(this, arguments); } finally { depthNow--; } }
    const self = this, args = arguments;
    let c = cams.get(camera);
    if (!c) cams.set(camera, c = { stamp: -1, near: 0, found: 0, scenes: new Set(), prev: new Set(), frames: 0, shared: false });
    const own = Object.prototype.hasOwnProperty.call(scene, 'onBeforeRender'), hook = scene.onBeforeRender;
    let gameNear = camera.near, changed = false;
    scene.onBeforeRender = function (r, s, cam) {
      if (hook) hook.apply(this, arguments);
      if (cam !== camera) return;
      gameNear = camera.near;
      if (c.stamp !== stamp) { c.prev = c.scenes; c.scenes = new Set(); c.stamp = stamp; c.frames++; c.near = -1; }
      const fresh = !c.scenes.has(scene);
      c.scenes.add(scene);
      if (c.shared || c.frames < 3 || !standard(camera)) return;
      if (c.near < 0 || fresh && !c.prev.has(scene)) {
        const e = camera.matrixWorld.elements, p = camera.projectionMatrix.elements;
        // A costly measurement is skipped every other frame while the view barely turns; the camera's own
        // movement since the last measurement is then taken off the distance found.
        const moved = c.at ? Math.sqrt((e[12] - c.at[0]) ** 2 + (e[13] - c.at[1]) ** 2 + (e[14] - c.at[2]) ** 2) : Infinity;
        const turned = c.at ? -(e[8] * c.at[3] + e[9] * c.at[4] + e[10] * c.at[5]) / Math.sqrt(e[8] * e[8] + e[9] * e[9] + e[10] * e[10]) : -1;
        if (c.cost > 0.3 && !c.skipped && c.found > 0 && turned > 0.9994 && c.at[6] === p[0] && c.at[7] === p[5] && c.at[8] === p[8] && c.at[9] === p[9]) {
          c.skipped = true;
          c.near = Math.max(0, c.found - moved) * KEEP * 0.9;
        } else {
        c.skipped = false;
        const list = new Set(c.prev); for (const x of c.scenes) list.add(x);
        const t0 = performance.now();
        const d = measure(camera, list, c);
        c.cost = performance.now() - t0;
        const n = Math.sqrt(e[8] * e[8] + e[9] * e[9] + e[10] * e[10]) || 1;
        c.at = [e[12], e[13], e[14], -e[8] / n, -e[9] / n, -e[10] / n, p[0], p[5], p[8], p[9]];
        c.found = d < Infinity ? d : 0;
        c.near = d < Infinity ? Math.min(d * KEEP, camera.far * 0.5) : 0;
        }
      }
      const n = Math.max(gameNear, c.near);
      state.last = n;
      if (n !== gameNear) { camera.near = n; camera.updateProjectionMatrix(); changed = true; }
    };
    depthNow++;
    try { return render.apply(self, args); }
    finally {
      depthNow--;
      if (own) scene.onBeforeRender = hook; else delete scene.onBeforeRender;
      if (changed) { camera.near = gameNear; camera.updateProjectionMatrix(); }
    }
  };
  return renderer;
}

/* 에스팀랩 숨은 무대: 온이 패기
   결과 화면의 온이를 계속 누르면 index.html이 three.min.js(r128) 다음에 이 파일을 읽어서 연다.
   주먹·도구 모델, 때리는 동작의 박자, 타격 소리는 「나 기르기」 것을 그대로 가져왔다. */
window.OniStage = (() => {
'use strict';
const PI = Math.PI, TAU = PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[(Math.random() * a.length) | 0];
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = t => t * t * (3 - 2 * t), easeIn = t => t * t * t, easeOut = t => 1 - Math.pow(1 - t, 3);
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q4 = () => new THREE.Quaternion();
const col = h => new THREE.Color(h).convertSRGBToLinear();
function mat(hex, o = {}) { return new THREE.MeshStandardMaterial(Object.assign({ color: col(hex), roughness: .58, metalness: 0 }, o)); }
function mesh(geo, material, parent, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.castShadow = shadow; m.receiveShadow = false;
  if (parent) parent.add(m);
  return m;
}
function capsuleGeo(r, len, seg = 14, n = 5) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = -PI / 2 + (i / n) * PI / 2; pts.push(new THREE.Vector2(Math.max(.0001, Math.cos(a) * r), Math.sin(a) * r - len / 2)); }
  for (let i = 1; i <= n; i++) { const a = (i / n) * PI / 2; pts.push(new THREE.Vector2(Math.max(.0001, Math.cos(a) * r), Math.sin(a) * r + len / 2)); }
  return new THREE.LatheGeometry(pts, seg);
}
function canvasTex(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
  return { c, g, t };
}
const _m4 = new THREE.Matrix4();
function orient(obj, fwd, up) { // 로컬 +z가 fwd, +y가 up 쪽을 보게
  const z = fwd.clone().normalize(), x = V3().crossVectors(up, z);
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0); x.normalize();
  _m4.makeBasis(x, V3().crossVectors(z, x).normalize(), z); obj.quaternion.setFromRotationMatrix(_m4);
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
const bez = (a, b, c, t) => { const q = 1 - t; return a.clone().multiplyScalar(q * q).addScaledVector(b, 2 * q * t).addScaledVector(c, t * t); };
const cubic = (a, b, c, d, t) => { const q = 1 - t; return a.clone().multiplyScalar(q * q * q).addScaledVector(b, 3 * q * q * t).addScaledVector(c, 3 * q * t * t).addScaledVector(d, t * t * t); };

// 움직이지 않는 부품들을 재질별로 한 덩어리로 합친다. 도구 하나에 수십 번 그리던 것을 몇 번으로 줄인다.
function bake(root, skip = () => false) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), sets = new Map(), gone = [];
  (function walk(o) {
    for (const c of o.children) {
      if (skip(c)) continue;
      if (c.isMesh) {
        const key = c.material.uuid + (c.castShadow ? 's' : '');
        if (!sets.has(key)) sets.set(key, { material: c.material, shadow: c.castShadow, list: [] });
        sets.get(key).list.push({ geo: c.geometry, m: inv.clone().multiply(c.matrixWorld) }); gone.push(c);
      }
      walk(c);
    }
  })(root);
  gone.forEach(c => c.parent.remove(c));
  for (const s of sets.values()) mesh(mergeGeo(s.list), s.material, root, s.shadow);
  return root;
}
function mergeGeo(list) {
  let nv = 0, ni = 0;
  for (const { geo } of list) { nv += geo.attributes.position.count; ni += geo.index ? geo.index.count : geo.attributes.position.count; }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), T = new Float32Array(nv * 2), I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v = 0, k = 0; const p = V3(), n = V3(), nm = new THREE.Matrix3();
  for (const { geo, m } of list) {
    const a = geo.attributes, c = a.position.count, flip = m.determinant() < 0; nm.getNormalMatrix(m);
    for (let i = 0; i < c; i++) {
      p.fromBufferAttribute(a.position, i).applyMatrix4(m); p.toArray(P, (v + i) * 3);
      n.fromBufferAttribute(a.normal, i).applyMatrix3(nm).normalize(); n.toArray(N, (v + i) * 3);
      if (a.uv) { T[(v + i) * 2] = a.uv.getX(i); T[(v + i) * 2 + 1] = a.uv.getY(i); }
    }
    const ix = geo.index, cnt = ix ? ix.count : c;
    for (let i = 0; i < cnt; i += 3) { const q = [0, 1, 2].map(j => v + (ix ? ix.getX(i + j) : i + j)); if (flip) q.reverse(); I[k++] = q[0]; I[k++] = q[1]; I[k++] = q[2]; }
    v += c;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(T, 2));
  g.setIndex(new THREE.BufferAttribute(I, 1)); return g;
}
const SFX = (() => {
  let ctx = null, master, bus, voiceBus, verb, verbSend, noise, on = true;
  let effectTrim=1;
  const loops = {};
  const R = (a, b) => a + Math.random() * (b - a);

  function makeIR(sec, decay) {
    const len = Math.floor(ctx.sampleRate * sec), buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay) * (i < 60 ? i / 60 : 1);
    }
    return buf;
  }
  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.12;
    master = ctx.createGain(); master.gain.value = on ? 0.9 : 0;
    bus = ctx.createGain(); bus.gain.value = 1;
    voiceBus = ctx.createGain(); voiceBus.gain.value = 1; voiceBus.connect(bus);
    const limiter=ctx.createDynamicsCompressor();
    limiter.threshold.value=-5;limiter.knee.value=0;limiter.ratio.value=20;
    limiter.attack.value=.001;limiter.release.value=.10;
    bus.connect(comp);comp.connect(limiter);limiter.connect(master);master.connect(ctx.destination);
    verb = ctx.createConvolver(); verb.buffer = makeIR(1.1, 3.4);
    verbSend = ctx.createGain(); verbSend.gain.value = 0.22;
    verb.connect(verbSend); verbSend.connect(comp);
    const len = ctx.sampleRate * 2;
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    setTimeout(() => readyTool('hand'), 400);
  }
  function unlock() { try { init(); if(ctx&&(ctx.state==='suspended'||ctx.state==='interrupted')){const p=ctx.resume();if(p&&p.catch)p.catch(()=>{});} } catch(e){console.warn('Audio unavailable:',e.message);} }
  function setOn(v) { on = v; if (master) master.gain.setTargetAtTime(v ? 0.9 : 0, ctx.currentTime, 0.03); }

  // 출력: 패닝 + 리버브 센드
  // 여러 갈래가 모이는 출력은 소리가 다 끝난 뒤에도 브라우저가 계속 계산한다. 때릴수록 쌓여서 폰에서 소리가 끊겼다.
  // 그래서 이 출력으로 들어온 소리가 전부 끝나면(hold가 적어 둔 시각) 연결을 뗀다.
  const outs = new Set();
  let sweeping = 0, take = null;   // take: 미리 녹음하는 동안 소리를 받는 곳 (아래 '미리 녹음')
  function out(pan = 0, wet = 0.25, isVoice = false) {
    if (take) return take.out(pan, wet, isVoice);
    const g = ctx.createGain(),trim=ctx.createGain();
    trim.gain.value=effectTrim;g.connect(trim);
    let node = trim;
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); node.connect(p); node = p; }
    node.connect(isVoice ? voiceBus : bus);
    const tail = [node];
    if (wet > 0) { const s = ctx.createGain(); s.gain.value = wet; node.connect(s); s.connect(verb); tail.push(s); }
    g._out = letGoLater({ end: 0, keep: false, tail });
    return g;
  }
  // dest로 들어가는 소리가 end에 끝난다고 적어 둔다.
  function hold(dest, end) { const o = dest._out; if (o && end > o.end) o.end = end; }
  function letGoLater(o) { outs.add(o); if (!sweeping) sweeping = setTimeout(sweep, 600); return o; }
  function sweep() {
    sweeping = 0;
    const t = ctx.currentTime;
    for (const o of outs) {
      if (o.keep || !o.end) outs.delete(o);   // 돌려 쓰는 출력과 이어지는 소리는 건드리지 않는다
      else if (t > o.end + .1) { outs.delete(o); for (const n of o.tail) n.disconnect(); }
    }
    if (outs.size) sweeping = setTimeout(sweep, 600);
  }
  function env(g, t, peak, a, d, curve = 'exp') {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    else g.gain.linearRampToValueAtTime(0.0001, t + a + d);
  }
  function tone(dest, t, { type = 'sine', f0 = 440, f1 = null, dur = 0.2, peak = 0.5, a = 0.002, glide = 'exp', detune = 0 }) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(f0, t);
    if (f1 != null) {
      if (glide === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
      else o.frequency.linearRampToValueAtTime(f1, t + dur);
    }
    env(g, t, peak, a, dur);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + a + dur + 0.05);
    hold(dest, t + a + dur + 0.05);
    return o;
  }
  function burst(dest, t, { dur = 0.1, peak = 0.5, a = 0.001, type = 'bandpass', f = 1000, f1 = null, q = 1, rate = 1 }) {
    const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; s.playbackRate.value = rate;
    fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
    if (f1 != null) fl.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, peak, a, dur);
    s.connect(fl); fl.connect(g); g.connect(dest);
    s.start(t, Math.random() * 1.5); s.stop(t + a + dur + 0.05);
    hold(dest, t + a + dur + 0.05);
  }
  function clicks(dest, t, n, span, f, peak) {
    for (let i = 0; i < n; i++) burst(dest, t + Math.random() * span, { dur: R(0.004, 0.012), peak: peak * R(0.4, 1), type: 'bandpass', f: f * R(0.7, 1.4), q: 3 });
  }

  // 목소리 합성 (옹알이/비명/흐느낌)
  const VOWELS = [[730, 1090], [270, 2290], [300, 870], [530, 1840], [570, 840], [440, 1020], [660, 1700]];
  function voice(t, { pitch = 170, dur = 0.09, peak = 0.22, vowel = null, bend = 0, pan = 0, rough = 0, wet = 0.12 }) {
    const o = out(pan, wet, true);
    const src = ctx.createOscillator(); src.type = 'sawtooth';
    const sub = ctx.createOscillator(); sub.type = 'triangle';
    src.frequency.setValueAtTime(pitch, t); sub.frequency.setValueAtTime(pitch, t);
    src.frequency.linearRampToValueAtTime(pitch * (1 + bend), t + dur);
    sub.frequency.linearRampToValueAtTime(pitch * (1 + bend), t + dur);
    const vib = ctx.createOscillator(), vg = ctx.createGain();
    vib.frequency.value = 5 + rough * 20; vg.gain.value = pitch * (0.015 + rough * 0.08);
    vib.connect(vg); vg.connect(src.frequency); vg.connect(sub.frequency);
    const v = vowel || VOWELS[(Math.random() * VOWELS.length) | 0];
    const mix = ctx.createGain();
    const g = ctx.createGain();
    env(g, t, peak, 0.012, dur, 'lin');
    [[v[0], 6, 1], [v[1], 8, 0.55], [2600, 5, 0.18]].forEach(([f, q, amt]) => {
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const ga = ctx.createGain(); ga.gain.value = amt * 3.2;
      mix.connect(bp); bp.connect(ga); ga.connect(g);
    });
    const sg = ctx.createGain(); sg.gain.value = 0.35;
    src.connect(mix); sub.connect(sg); sg.connect(g);
    g.connect(o);
    [src, sub, vib].forEach(n => { n.start(t); n.stop(t + dur + 0.05); });
    hold(o, t + dur + 0.05);
  }

  const S = {};
  S.impactDuck = () => {
    if (!ctx || !voiceBus) return;
    const t=ctx.currentTime,g=voiceBus.gain;
    g.cancelScheduledValues(t);g.setValueAtTime(.22,t);
    g.setValueAtTime(.22,t+.035);g.linearRampToValueAtTime(1,t+.14);
  };
  S.babble = (n, { pitch = 170, mood = 0, pan = 0 } = {}) => {
    if (!ctx) return;
    let t = ctx.currentTime + 0.01;
    for (let i = 0; i < n; i++) {
      const d = R(0.055, 0.085) * (mood > 0.7 ? 1.3 : 1);
      voice(t, { pitch: pitch * R(0.9, 1.15) * (1 + mood * 0.35), dur: d, peak: 0.16, bend: R(-0.1, 0.1) + (i === n - 1 ? (mood > 0.4 ? 0.25 : -0.15) : 0), pan, rough: mood > 0.7 ? 0.5 : 0.05 });
      t += d + R(0.012, 0.03);
    }
  };
  const YELPS = [[730, 1090], [570, 840], [530, 1840]];
  S.yelp = ({ pitch = 170, power = 1, pan = 0, k = R(1.5, 1.9), vowel = YELPS[(Math.random() * 3) | 0] } = {}) => {
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;
    voice(t, { pitch: pitch * k, dur: 0.12 + power * 0.1, peak: 0.24 + power * 0.08, vowel, bend: -0.35, pan, rough: 0.35 });
  };
  S.whoosh = (pan = 0, big = false) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.05);
    burst(o, t, { dur: big ? 0.32 : 0.16, peak: big ? 0.35 : 0.2, a: 0.04, type: 'bandpass', f: 350, f1: big ? 1400 : 2200, q: 1.3 });
  };
  S.punch = (power = 1, pan = 0) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.18);
    const p = Math.min(1.8, power);
    tone(o, t, { f0: 170 * R(0.9, 1.1), f1: 42, dur: 0.24 + p * 0.06, peak: 0.95 });
    tone(o, t, { type: 'triangle', f0: 320, f1: 110, dur: 0.07, peak: 0.5 });
    tone(o, t, { f0: 62, f1: 38, dur: 0.35, peak: 0.55 * p, a: 0.004 });
    burst(o, t, { dur: 0.1, peak: 0.8, type: 'bandpass', f: 900 * R(0.8, 1.2), f1: 400, q: 0.9 });
    burst(o, t, { dur: 0.045, peak: 0.6, type: 'highpass', f: 1800 });
    clicks(o, t, 3, 0.012, 3500, 0.4);
    if (p > 1.2) burst(o, t + 0.01, { dur: 0.2, peak: 0.35, type: 'lowpass', f: 500, f1: 120, q: 0.7 });
  };
  S.slap = (pan = 0, power = 1) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.3);
    burst(o, t, { dur: 0.14, peak: 0.95 * power, type: 'bandpass', f: 2300 * R(0.9, 1.15), f1: 1200, q: 1.1 });
    burst(o, t, { dur: 0.035, peak: 0.8, type: 'highpass', f: 4500 });
    tone(o, t, { f0: 340, f1: 120, dur: 0.06, peak: 0.45 });
    clicks(o, t, 2, 0.006, 6000, 0.5);
  };
  S.hammer = (pan = 0, power = 1) => {
    if (!ctx) return;
    const t=ctx.currentTime,o=out(pan,.13),p=Math.min(2.5,power),j=R(.95,1.05);
    // Dry attack + audible low-mid body; the previous long squeak hid the contact.
    burst(o,t,{dur:.014,peak:.72,type:'bandpass',f:2100*j,q:.85});
    burst(o,t,{dur:.060,peak:.62,type:'bandpass',f:820*j,f1:410,q:1});
    tone(o,t,{f0:182*j,f1:49,dur:.20,peak:.84+p*.10});
    tone(o,t,{type:'triangle',f0:410*j,f1:125,dur:.080,peak:.62});
    tone(o,t+.004,{f0:73,f1:40,dur:.23,peak:.26});
    tone(o,t+.012,{f0:1120*j,f1:1040*j,dur:.105,peak:.115});
    tone(o,t+.018,{f0:2180*j,dur:.064,peak:.045});
  };
  S.pan=(pan=0,power=1,glance=false)=>{
    if(!ctx)return;const t=ctx.currentTime,o=out(pan,.10),p=Math.min(power,2.1),pitch=R(.96,1.04);
    tone(o,t,{f0:glance?240:142,f1:glance?100:46,dur:.18,peak:.74+p*.16,type:'triangle'});
    burst(o,t,{dur:.023,peak:.86,type:'bandpass',f:glance?3700:1700,q:.85});
    tone(o,t+.002,{type:'triangle',f0:340,f1:110,dur:.085,peak:.40});
    tone(o,t+.004,{f0:(glance?1230:615)*pitch,f1:(glance?1150:585)*pitch,dur:.18,peak:.26});
    tone(o,t+.006,{f0:1475*pitch,dur:.125,peak:.15});
    tone(o,t+.011,{f0:2860*pitch,dur:.08,peak:.065});
    burst(o,t+.021,{dur:.055,peak:.1,type:'bandpass',f:740,q:3});
  };
  S.bat=(pan=0,power=1)=>{
    if(!ctx)return;const t=ctx.currentTime,o=out(pan,.16),p=Math.min(power,2.3);
    tone(o,t,{f0:145,f1:39,dur:.21,peak:.6+p*.15});
    tone(o,t,{type:'triangle',f0:430*R(.94,1.06),f1:190,dur:.080,peak:.53});
    burst(o,t,{dur:.031,peak:.85,type:'bandpass',f:1750,q:1.1});
    burst(o,t+.006,{dur:.11,peak:.44,type:'lowpass',f:670,f1:160});
    clicks(o,t,3,.016,2900,.17);
  };
  S.rope=(pan=0,power=1)=>{
    if(!ctx)return;const t=ctx.currentTime,o=out(pan,.11);
    burst(o,t,{dur:.018,peak:.65,type:'highpass',f:3800});
    burst(o,t+.007,{dur:.075,peak:.44,type:'bandpass',f:1700,f1:850,q:1.2});
    tone(o,t,{f0:280,f1:95,dur:.065,peak:.25});
  };
  S.flick = (power = 1, pan = 0) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.35);
    tone(o, t, { f0: 1750, f1: 1500, dur: 0.05, peak: 0.7 });
    tone(o, t, { f0: 2650, dur: 0.035, peak: 0.35 });
    tone(o, t, { type: 'triangle', f0: 900, f1: 500, dur: 0.06, peak: 0.4 });
    burst(o, t, { dur: 0.02, peak: 0.9, type: 'highpass', f: 3000 });
    tone(o, t, { f0: 130, f1: 50, dur: 0.12 + power * 0.1, peak: 0.4 + power * 0.4 });
  };
  S.chargeStart = () => {
    if (!ctx || loops.charge) return;
    const t = ctx.currentTime, o = out(0, 0.1);
    const osc = ctx.createOscillator(), g = ctx.createGain(), trem = ctx.createOscillator(), tg = ctx.createGain();
    osc.type = 'triangle'; osc.frequency.setValueAtTime(220, t); osc.frequency.exponentialRampToValueAtTime(900, t + 1.4);
    trem.frequency.setValueAtTime(8, t); trem.frequency.linearRampToValueAtTime(26, t + 1.4); tg.gain.value = 0.06;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.1, t + 0.1);
    trem.connect(tg); tg.connect(g.gain);
    osc.connect(g); g.connect(o); osc.start(t); trem.start(t);
    loops.charge = { stop: () => { const n = ctx.currentTime; g.gain.cancelScheduledValues(n); g.gain.setTargetAtTime(0.0001, n, 0.02); osc.stop(n + 0.15); trem.stop(n + 0.15); } };
  };
  S.chargeStop = () => { if (loops.charge) { loops.charge.stop(); loops.charge = null; } };
  S.tink = (pan = 0, v = 1) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.2);
    tone(o, t, { f0: 3300 * R(0.9, 1.1), dur: 0.08, peak: 0.25 * v });
    tone(o, t, { f0: 5200 * R(0.9, 1.1), dur: 0.05, peak: 0.12 * v });
  };
  S.glass = (pan = 0) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.35);
    clicks(o, t, 18, 0.12, 5500, 0.7);
    burst(o, t, { dur: 0.12, peak: 0.5, type: 'highpass', f: 4000 });
    for (let i = 0; i < 6; i++) tone(o, t + R(0.02, 0.2), { f0: R(3500, 8000), dur: R(0.08, 0.2), peak: 0.12 });
    tone(o, t, { f0: 1200, f1: 700, dur: 0.05, peak: 0.2 });
  };
  S.pop = (pan = 0) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.15);
    tone(o, t, { f0: 1100, f1: 260, dur: 0.06, peak: 0.45 });
    burst(o, t, { dur: 0.015, peak: 0.5, type: 'highpass', f: 3000 });
  };
  S.rip = (pan = 0, dur = 0.25, level = 1, crackle = 1, cut = 20000, wet = 0.1) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, wet);
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), am = ctx.createOscillator(), ag = ctx.createGain();
    s.buffer = noise; f.type = 'highpass'; f.frequency.value = 1400;
    am.type = 'square'; am.frequency.setValueAtTime(90, t); am.frequency.linearRampToValueAtTime(40, t + dur);
    ag.gain.value = 0.25 * level * crackle; am.connect(ag); ag.connect(g.gain);
    g.gain.setValueAtTime(0.3 * level, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cut; lp.Q.value = .5;
    s.connect(f); f.connect(lp); lp.connect(g); g.connect(o);
    s.start(t, Math.random()); s.stop(t + dur + 0.05); am.start(t); am.stop(t + dur + 0.05);
    hold(o, t + dur + 0.05);
  };
  S.creak = (pan = 0) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.05);
    for (let i = 0; i < 5; i++) tone(o, t + i * 0.035, { type: 'square', f0: R(160, 240), dur: 0.02, peak: 0.05 });
  };
  S.boing = (pan = 0, amt = 1) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.2);
    const osc = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(200, t);
    lfo.frequency.setValueAtTime(18, t); lfo.frequency.linearRampToValueAtTime(8, t + 0.6);
    lg.gain.setValueAtTime(120 * amt, t); lg.gain.exponentialRampToValueAtTime(3, t + 0.6);
    lfo.connect(lg); lg.connect(osc.frequency);
    env(g, t, 0.55, 0.005, 0.6);
    osc.connect(g); g.connect(o); osc.start(t); osc.stop(t + 0.7); lfo.start(t); lfo.stop(t + 0.7);
    hold(o, t + 0.7);
  };
  S.slam = (pan = 0) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.5);
    tone(o, t, { f0: 110, f1: 28, dur: 0.6, peak: 1 });
    tone(o, t, { type: 'triangle', f0: 230, f1: 70, dur: 0.15, peak: 0.6 });
    burst(o, t, { dur: 0.45, peak: 0.8, type: 'lowpass', f: 700, f1: 90, q: 0.7 });
    burst(o, t, { dur: 0.06, peak: 0.7, type: 'highpass', f: 2000 });
    clicks(o, t + 0.03, 14, 0.25, 2500, 0.35);
  };
  S.drip = (pan = 0) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(pan, 0.2);
    tone(o, t, { f0: R(900, 1400), f1: 500, dur: 0.04, peak: 0.12 });
  };
  S.twinkle = () => {
    if (!ctx) return;
    const t = ctx.currentTime, o = out(0, 0.5);
    [2093, 2637, 3136].forEach((f, i) => tone(o, t + i * 0.07, { f0: f, dur: 0.25, peak: 0.08 }));
  };
  S.chairMetal = (pan=0,power=1) => {
    if(!ctx)return;const t=ctx.currentTime,o=out(pan,.19),p=Math.min(1.25,.75+power*.14),j=R(.95,1.05);
    tone(o,t,{type:'triangle',f0:164,f1:37,dur:.23,peak:.78*p});
    burst(o,t,{dur:.035,peak:.84*p,type:'bandpass',f:1650,q:.6});
    [[387,.38,.45],[713,.32,.36],[1283,.24,.30],[2371,.13,.22]].forEach(([f,a,d])=>tone(o,t+.006,{f0:f*j,f1:f*.94*j,dur:d,peak:a*p}));
    // Separate hinge rattles, not a louder frying-pan sample.
    [0,.048,.102,.178,.274].forEach((d,i)=>{
      burst(o,t+d,{dur:.025,peak:.29/(1+i*.32),type:'highpass',f:1300+i*170});
      tone(o,t+d,{type:'triangle',f0:830+i*217,f1:500+i*137,dur:.06,peak:.12/(1+i*.25)});
    });
  };
  S.chairCrash=(pan=0,power=1)=>{
    if(!ctx)return;const t=ctx.currentTime,o=out(pan,.16),p=Math.min(1.3,.8+power*.18);
    tone(o,t,{f0:96,f1:28,dur:.42,peak:.95*p});
    tone(o,t,{type:'triangle',f0:210,f1:52,dur:.15,peak:.62*p});
    burst(o,t,{dur:.05,peak:.95*p,type:'bandpass',f:1150,q:.7});
    burst(o,t,{dur:.018,peak:.5*p,type:'highpass',f:2600});
    burst(o,t+.004,{dur:.26,peak:.55*p,type:'lowpass',f:640,f1:110});
    tone(o,t+.01,{type:'square',f0:118,f1:84,dur:.07,peak:.10*p});
    // 우당탕: 다리·등받이가 여러 번 부딪히며 굴러간다
    const beats=[.075,.14,.19,.25,.33,.38,.46,.57,.69,.84];
    beats.forEach((d,i)=>{
      const k=1/(1+i*.33),q=t+d+R(-.012,.012),side=clamp(pan+R(-.35,.35),-1,1),oo=out(side,.12);
      burst(oo,q,{dur:R(.03,.06),peak:.5*k*p,type:'bandpass',f:R(700,2400),q:R(1.2,3)});
      if(i%2===0)tone(oo,q,{type:'triangle',f0:R(120,180),f1:55,dur:.08,peak:.42*k*p});
      else tone(oo,q,{type:'triangle',f0:R(700,1400),f1:R(380,600),dur:.055,peak:.14*k*p});
    });
    // 와장창: 잘게 흩어지는 파편
    burst(o,t+.02,{dur:.42,peak:.16*p,a:.004,type:'highpass',f:4200,f1:2600});
    for(let i=0;i<16;i++){const d=.02+Math.pow(Math.random(),1.6)*.5;burst(out(clamp(pan+R(-.6,.6),-1,1),.1),t+d,{dur:R(.008,.02),peak:R(.12,.26)*(1-d),type:'highpass',f:R(3200,7200)});}
    clicks(o,t+.05,7,.35,3600,.12);
  };
  S.wallCrash=(pan=0)=>{if(!ctx)return;const t=ctx.currentTime,o=out(pan,.14);
    tone(o,t,{f0:108,f1:31,dur:.25,peak:.88});
    burst(o,t,{dur:.10,peak:.66,type:'lowpass',f:1250,f1:230});
    [0,.045,.105].forEach((d,i)=>burst(o,t+d,{dur:.038,peak:.30/(i+1),type:'bandpass',f:1850-i*370,q:.65}));};
  S.floorCrash=(pan=0,soft=false)=>{if(!ctx)return;const t=ctx.currentTime,o=out(pan,.09),p=soft?.45:1;
    tone(o,t,{type:'triangle',f0:132,f1:38,dur:.16,peak:.7*p});
    burst(o,t,{dur:.06,peak:.48*p,type:'bandpass',f:710,q:.7});
    burst(o,t+.055,{dur:.035,peak:.18*p,type:'highpass',f:1750});};
  S.brickImpact=(pan=0)=>{if(!ctx)return;const t=ctx.currentTime,o=out(pan,.05);
    tone(o,t,{type:'triangle',f0:185,f1:47,dur:.16,peak:.76});
    burst(o,t,{dur:.029,peak:.65,type:'bandpass',f:1420,q:.8});
    clicks(o,t+.02,5,.11,2850,.19);};
  S.batFull=(pan=0)=>{if(!ctx)return;const t=ctx.currentTime,o=out(pan,.12);
    tone(o,t,{f0:175,f1:27,dur:.30,peak:.90});
    tone(o,t,{type:'triangle',f0:535,f1:125,dur:.10,peak:.52});
    burst(o,t,{dur:.028,peak:.82,type:'bandpass',f:2130,q:.6});
    burst(o,t+.016,{dur:.18,peak:.34,type:'lowpass',f:760,f1:100});
    burst(o,t+.10,{dur:.22,peak:.16,a:.02,type:'bandpass',f:480,f1:1800,q:.8});};
S.batOffscreenCrash = (pan = 0) => {
  if (!take && (!ctx || !on || ctx.state !== 'running')) return;

  // 화면 밖으로 사라진 직후, 살짝 늦게 첫 충돌.
  const t = ctx.currentTime + .065;
  const o = out(clamp(pan, -.92, .92), .22);

  // 전체 효과음 크기. 더 작게 하려면 .60 정도로.
  o.gain.value = .74;

  // 첫 번째 큰 충돌: 쾅!
  tone(o, t, {
    f0: 96, f1: 27,
    dur: .34, peak: .90
  });

  tone(o, t, {
    type: 'triangle',
    f0: 218, f1: 56,
    dur: .13, peak: .43
  });

  burst(o, t, {
    dur: .045, peak: .72,
    type: 'bandpass', f: 1250, q: .65
  });

  burst(o, t + .012, {
    dur: .19, peak: .45,
    type: 'lowpass', f: 820, f1: 190
  });

  // 우당탕쾅쿵: 간격과 세기가 다른 후속 충돌.
  // 계속 작아지기만 하지 않고, 중간에 한 번 더 크게 부딪힌다.
  const hits = [
    [.11, .62, 148],
    [.20, .86, 104],
    [.31, .46, 172],
    [.47, .60, 90],
    [.63, .28, 136],
    [.79, .16, 112]
  ];

  hits.forEach(([delay, strength, freq], i) => {
    const at = t + delay;

    tone(o, at, {
      type: 'triangle',
      f0: freq,
      f1: 34 + i * 3,
      dur: .15 - i * .01,
      peak: .70 * strength
    });

    burst(o, at, {
      dur: .045,
      peak: .46 * strength,
      type: 'bandpass',
      f: 760 + i * 150,
      q: .75
    });
  });

  // 주변 물건이 같이 흔들리고 튕기는 짧은 달그락 소리.
  [.08, .16, .26, .38, .53, .69, .84].forEach((delay, i) => {
    const k = 1 / (1 + i * .60);

    burst(o, t + delay, {
      dur: .018,
      peak: .18 * k,
      type: 'bandpass',
      f: R(1450, 2900),
      q: 1.4
    });

    tone(o, t + delay + .003, {
      type: 'triangle',
      f0: R(420, 950),
      f1: R(240, 390),
      dur: .042,
      peak: .075 * k
    });
  });

  // 바닥에 끌리며 잦아드는 마찰음.
  burst(o, t + .28, {
    dur: .36,
    a: .012,
    peak: .095,
    type: 'bandpass',
    f: 900,
    f1: 260,
    q: .55
  });
};
  S.fullReady=()=>{if(!ctx)return;const t=ctx.currentTime,o=out(0,.06);
    [650,975].forEach((f,i)=>tone(o,t+i*.065,{type:'triangle',f0:f,dur:.10,peak:.09}));};
  /* SC_ROPE_AUDIO_V1_BEGIN — insert inside SFX, before S.unlock = unlock. */
  const ropeAudioConfig = Object.freeze({ ropeVolume: .85, voiceVolume: .85 });
  const ropeAudioGroups = new Set();
  const ropeClamp = (x,a,b) => Math.min(b,Math.max(a,Number.isFinite(x)?x:a));

  // Dry, bounded one-shots; no reverb tail or endless looping source.
  function ropeLayer(pan, volume) {
    if (!ctx || !on || ctx.state !== 'running' || ropeAudioGroups.size >= 3) return null;
    const gate=ctx.createGain(), nodes=[gate], sources=[];
    gate.gain.value=volume;
    if(ctx.createStereoPanner){
      const p=ctx.createStereoPanner();p.pan.value=ropeClamp(pan,-1,1);
      gate.connect(p);p.connect(bus);nodes.push(p);
    }else gate.connect(bus);
    const group={gate,nodes,sources,left:0,closed:false};
    group.node = n => { nodes.push(n); return n; };
    group.close = () => {
      if(group.closed)return;group.closed=true;
      nodes.forEach(n=>{try{n.disconnect();}catch(_){}});
      ropeAudioGroups.delete(group);
    };
    group.play = (src,t,end,offset) => {
      sources.push(src);group.left++;
      src.onended=()=>{ if(--group.left===0)group.close(); };
      if(offset===undefined)src.start(t);else src.start(t,offset);
      src.stop(end);
    };
    ropeAudioGroups.add(group);return group;
  }
  function ropeEnvelope(g,t,peak,dur){
    g.gain.setValueAtTime(0,t);
    g.gain.linearRampToValueAtTime(peak,t+.006);
    g.gain.linearRampToValueAtTime(peak*.72,t+dur*.48);
    g.gain.exponentialRampToValueAtTime(.0001,t+dur);
    g.gain.linearRampToValueAtTime(0,t+dur+.008);
  }
  function ropeNoise(group,t,dur,level,hz,q=1,endHz=hz){
    const src=group.node(ctx.createBufferSource());src.buffer=noise;
    const bp=group.node(ctx.createBiquadFilter());bp.type='bandpass';bp.Q.value=q;
    bp.frequency.setValueAtTime(hz,t);bp.frequency.exponentialRampToValueAtTime(endHz,t+dur);
    const g=group.node(ctx.createGain());ropeEnvelope(g,t,level,dur);
    src.connect(bp);bp.connect(g);g.connect(group.gate);
    group.play(src,t,t+dur+.012,R(0,1.3));
  }

  // 팽팽한 줄이 서로 긁히며 끊어 나는 소리. ka = 까각(밝고 딱딱), tteu = 뜨득(낮고 묵직).
  // 한 번의 소리 안에서는 틱마다 음높이를 바꾸지 않는다. 음이 오르내리면 실로폰 치는 소리처럼 들린다.
  const ropeTicks={ka:[],tteu:[]};
  function ropeTickBuffer(kind){
    const sr=ctx.sampleRate,len=Math.floor(sr*(kind==='ka'?.05:.095));
    const buf=ctx.createBuffer(1,len,sr),d=buf.getChannelData(0);
    const modes=kind==='ka'
      ?[[1480,.0085,1],[2230,.0055,.55],[860,.0115,.50],[3300,.0028,.18]]
      :[[385,.016,1],[610,.011,.70],[980,.0065,.26],[195,.022,.45]];
    const ph=modes.map(()=>Math.random()*6.283);
    const click=kind==='ka'?.0016:.0032,a=kind==='ka'?.42:.16,mix=kind==='ka'?.55:.35;
    let lp=0,peak=0;
    for(let i=0;i<len;i++){
      const t=i/sr;let v=0;
      for(let m=0;m<modes.length;m++)v+=modes[m][2]*Math.sin(6.283*modes[m][0]*t+ph[m])*Math.exp(-t/modes[m][1]);
      lp+=((Math.random()*2-1)*Math.exp(-t/click)-lp)*a;
      d[i]=(v*.5+lp*mix)*Math.min(1,i/(sr*.0004))*Math.min(1,(len-i)/(sr*.004));
      peak=Math.max(peak,Math.abs(d[i]));
    }
    for(let i=0;i<len;i++)d[i]*=.9/peak;
    return buf;
  }
  function ropeTick(o,t,kind,level,rate){
    if(!ropeTicks.ka.length)for(let k=0;k<3;k++){ropeTicks.ka.push(ropeTickBuffer('ka'));ropeTicks.tteu.push(ropeTickBuffer('tteu'));}
    const list=ropeTicks[kind],src=o.node(ctx.createBufferSource());
    src.buffer=list[(Math.random()*list.length)|0];src.playbackRate.value=rate;
    const g=o.node(ctx.createGain());g.gain.value=level;
    src.connect(g);g.connect(o.gate);
    o.play(src,t,t+src.buffer.duration/rate+.01);
  }
  // mode: 'pull' 당기는 중 = 까가각 · 'hold' 팽팽한 채 버티는 중 = 뜨득 · 'release' 풀릴 때.
  // 돌려주는 값은 소리 길이(초). 0이면 이번에는 소리를 내지 못한 것.
  S.ropeCreak=(pan=0,strength=.6,mode='pull')=>{
    const q=ropeClamp(strength,0,1),o=ropeLayer(pan,ropeAudioConfig.ropeVolume);
    if(!o)return 0;
    let t=ctx.currentTime+.003;const t0=t,pitch=.9+q*.32;
    if(mode==='pull'){
      const n=3+Math.round(q*3)+(Math.random()<.5?1:0);
      let gap=(.072-.028*q)*R(.9,1.12);
      for(let i=0;i<n;i++){
        const last=i===n-1,u=i/(n-1);
        ropeTick(o,t,'ka',last?1:(.38+.40*u)*R(.85,1.1),pitch);
        if(last||(i%2===0&&Math.random()<.5))ropeTick(o,t+.002,'tteu',last?.62:.26,pitch);
        t+=gap;gap=Math.max(.024,gap*R(.78,.95));
      }
      ropeNoise(o,t0,t-t0,.045+q*.035,900+q*300,1.4,1500+q*500);
      return t-t0;
    }
    if(mode==='hold'){
      const reps=Math.random()<.35?2:1;
      for(let r=0;r<reps;r++){
        const g=R(.078,.112);
        ropeTick(o,t,'tteu',.46*R(.85,1.1),pitch*.92);
        ropeTick(o,t+g,'tteu',.74*R(.9,1.1),pitch*1.06);
        ropeTick(o,t+g+.003,'ka',.13,pitch*.8);
        t+=g+R(.17,.23);
      }
      return t-t0;
    }
    ropeTick(o,t,'tteu',.34,pitch*.82);
    ropeTick(o,t+R(.08,.11),'tteu',.24,pitch*.68);
    return .2;
  };
  S.ropeGrunt=(pan=0,strength=.8,pitch=155)=>{
    const q=ropeClamp(strength,0,1),o=ropeLayer(pan,ropeAudioConfig.voiceVolume);
    if(!o)return;const start=ctx.currentTime+.003;
    const base=ropeClamp(pitch,85,260)*R(.95,1.06);
    // Two short, interrupted cartoon syllables, not a continuous scream.
    for(let i=0;i<2;i++){
      const t=start+(i?.15:0),dur=i?.105+q*.045:.066+q*.02;
      const src=o.node(ctx.createOscillator());src.type='sawtooth';
      const f=base*(i?.91:1.09);
      src.frequency.setValueAtTime(f,t);
      src.frequency.exponentialRampToValueAtTime(f*(i?.73:.88),t+dur);
      const jitter=o.node(ctx.createOscillator()),jg=o.node(ctx.createGain());
      jitter.frequency.value=27+q*10;jg.gain.value=base*.035;
      jitter.connect(jg);jg.connect(src.frequency);
      const amp=o.node(ctx.createGain());ropeEnvelope(amp,t,.23+q*.11,dur);
      [[490,5.5,3.0],[1020,7,2.0],[2250,5,.45]].forEach(([hz,Q,level])=>{
        const b=o.node(ctx.createBiquadFilter()),g=o.node(ctx.createGain());
        b.type='bandpass';b.Q.value=Q;b.frequency.setValueAtTime(hz*(i?.91:1.04),t);
        b.frequency.linearRampToValueAtTime(hz*.83,t+dur);g.gain.value=level;
        src.connect(b);b.connect(g);g.connect(amp);
      });
      const rough=o.node(ctx.createOscillator()),rg=o.node(ctx.createGain());
      const trem=o.node(ctx.createGain());trem.gain.value=.76;
      rough.type='triangle';rough.frequency.value=35+q*15;rg.gain.value=.24;
      rough.connect(rg);rg.connect(trem.gain);amp.connect(trem);trem.connect(o.gate);
      [src,jitter,rough].forEach(s=>o.play(s,t,t+dur+.015));
      ropeNoise(o,t,.034,.24,2050,1,1000);
      ropeNoise(o,t+.018,dur*.8,.06,880,1.4,560);
    }
  };
  S.ropeAudioStop=()=>{
    if(!ctx)return;const t=ctx.currentTime;
    for(const o of [...ropeAudioGroups]){
      // Stop also cancels a scheduled second syllable. 18 ms avoids a click.
      const p=o.gate.gain;p.cancelScheduledValues(t);p.setValueAtTime(p.value,t);
      p.linearRampToValueAtTime(0,t+.018);
      for(const src of o.sources){try{src.stop(t+.020);}catch(_){}}
    }
  };
  // The old P.speed-based trigger is replaced by the input-aware controller below.
  S.ropeAudioConfig=ropeAudioConfig;
  /* SC_ROPE_AUDIO_V1_END */
  const trims={slam:.36,glass:.46,tooth:.66,chairCrash:.46,wallCrash:.46,
    floorCrash:.42,batOffscreenCrash:.42,batFull:.58,brickImpact:.68};
  for(const [key,level] of Object.entries(trims))if(typeof S[key]==='function'){
    const original=S[key];S[key]=function(...args){const before=effectTrim;effectTrim*=level;
      try{return original.apply(this,args);}finally{effectTrim=before;}};
  }
  /* ── 온이에게만 있는 소리 ── */
  // 속이 빈 유리관을 칠 때의 '통'. 맞은 높이가 높을수록 음이 높고, 금이 갈수록 울림이 줄고 덜그럭거린다.
  S.tok = (pan = 0, h = .5, worn = 0) => {
    if (!ctx) return; const t = ctx.currentTime, o = out(pan, .22), f = (430 + 520 * h) * R(.985, 1.015), k = 1 - worn * .55;
    tone(o, t, { f0: f * 1.03, f1: f, dur: .13 * k + .03, peak: .17 * k + .03 }); tone(o, t, { f0: f * 2.76, dur: .07 * k + .015, peak: .075 * k + .012 }); tone(o, t, { f0: f * 5.4, dur: .03, peak: .036 });
    if (worn > .15) clicks(o, t + .008, Math.round(2 + worn * 5), .05 + worn * .05, 3800, .10 + worn * .16);
  };
  // 금 가는 '쩍'
  S.crack = (pan = 0, big = 0) => {
    if (!ctx) return; const t = ctx.currentTime, o = out(pan, .26), n = big ? 11 : 6;
    burst(o, t, { dur: .014, peak: .75, type: 'highpass', f: 3600 }); burst(o, t + .002, { dur: .055 + big * .05, peak: .5, type: 'bandpass', f: 3300, f1: 1250, q: 1.1 });
    tone(o, t, { type: 'triangle', f0: 2100, f1: 620, dur: .035, peak: .34 }); let q = t + .012; for (let i = 0; i < n; i++) { q += R(.006, .024); burst(o, q, { dur: R(.004, .010), peak: R(.2, .5) * (1 - i / n * .6), type: 'bandpass', f: R(3800, 7600), q: 2.4 }); }
    if (big) for (let i = 0; i < 4; i++) tone(o, t + R(.03, .16), { f0: R(3200, 6800), dur: R(.05, .13), peak: .07 });
  };
  // 통째로 깨질 때: 터지는 '펑', 와장창, 조각 흩어지는 소리, 물 쏟아지는 소리
  S.shatter = (pan = 0) => {
    if (!ctx) return; const t = ctx.currentTime, o = out(pan, .42);
    tone(o, t, { f0: 132, f1: 27, dur: .62, peak: 1 }); tone(o, t, { type: 'triangle', f0: 310, f1: 64, dur: .16, peak: .6 }); burst(o, t, { dur: .03, peak: .95, type: 'bandpass', f: 1900, q: .7 }); burst(o, t, { dur: .5, peak: .55, type: 'lowpass', f: 900, f1: 130 });
    burst(o, t + .01, { dur: .46, peak: .50, a: .003, type: 'highpass', f: 5200, f1: 3000 });
    for (let i = 0; i < 26; i++) { const d = .02 + Math.pow(Math.random(), 1.5) * .75, oo = i % 4 ? o : out(R(-.7, .7), .3); burst(oo, t + d, { dur: R(.006, .022), peak: R(.18, .42) * (1 - d * .7), type: 'bandpass', f: R(3600, 8600), q: R(1.2, 3) }); }
    for (let i = 0; i < 16; i++) { const d = .03 + Math.pow(Math.random(), 1.3) * 1.05; tone(o, t + d, { f0: R(2300, 7400), dur: R(.07, .24), peak: R(.035, .10) * (1 - d * .5) }); }
    burst(o, t + .06, { dur: .55, peak: .34, a: .03, type: 'bandpass', f: 760, f1: 300, q: .7 }); [.16, .24, .33, .41, .52, .66, .83].forEach((d, i) => tone(o, t + d, { f0: R(520, 900), f1: R(210, 320), dur: .06, peak: .14 / (1 + i * .2) }));
  };
  // 걸을 때 유리구가 바닥을 디디는 '콩'
  S.step = (pan = 0) => { if (!ctx) return; const t = ctx.currentTime, o = out(pan, .16), j = R(.94, 1.06); tone(o, t, { f0: 262 * j, f1: 118 * j, dur: .085, peak: .34 }); tone(o, t, { f0: 760 * j, f1: 700 * j, dur: .045, peak: .10 }); burst(o, t, { dur: .018, peak: .20, type: 'bandpass', f: 1500, q: 1 }); };
  S.squirt = (pan = 0, p = 1) => { if (!ctx) return; const t = ctx.currentTime, o = out(pan, .08); burst(o, t, { dur: .085 + p * .04, peak: .22 * p + .06, a: .004, type: 'bandpass', f: 1500, f1: 420, q: .9 }); [0, .03, .065].forEach(d => tone(o, t + d, { f0: R(330, 520), f1: R(130, 190), dur: .045, peak: .12 * p })); };
  S.eyePop = (pan = 0) => { if (!ctx) return; const t = ctx.currentTime, o = out(pan, .24); tone(o, t, { f0: 210, f1: 1320, dur: .07, peak: .42 }); burst(o, t + .05, { dur: .02, peak: .45, type: 'highpass', f: 2400 }); tone(o, t + .055, { f0: 900, f1: 260, dur: .09, peak: .34 }); S.boing(pan, .5); };
  S.plop = (pan = 0) => { if (!ctx) return; const t = ctx.currentTime, o = out(pan, .14); tone(o, t, { f0: R(620, 800), f1: 250, dur: .055, peak: .30 }); };
  // 온이 목소리: 말하는 글자 수만큼 짧게 '뺘뺘'. 많이 맞을수록 떨린다.
  const tiny = VOWELS.map(v => [v[0] * 1.22, v[1] * 1.16]);
  S.talk = (n, { hurt = 0, pan = 0 } = {}) => { if (!ctx) return; let t = ctx.currentTime + .015; const base = 318 * R(.97, 1.03); for (let i = 0; i < n; i++) { const d = R(.050, .072), u = n > 1 ? i / (n - 1) : 1; voice(t, { pitch: base * (1 + .10 * Math.sin(u * PI * 1.6) + R(-.05, .05) + hurt * R(-.10, .12)), dur: d, peak: .092, vowel: tiny[(Math.random() * tiny.length) | 0], bend: i === n - 1 ? .22 : R(-.06, .08), pan, rough: .04 + hurt * .5, wet: .10 }); t += d + R(.010, .024); } };

  /* 미리 녹음
     한 대에 음원 열 개 안팎(의자는 예순 개)을 그 자리에서 계산하면 느린 폰에서 소리가 끊긴다.
     그래서 위에 있는 소리 함수를 화면 뒤에서 한 번씩 돌려 파형으로 떠 놓고, 다음부터는 그 파형 하나만 튼다.
     세기나 목소리 높이가 다르면 따로 뜨고, 칠 때마다 조금씩 다른 소리는 여러 벌(n) 떠서 섞어 쓴다.
     아직 덜 떴거나 녹음을 못 하는 브라우저에서는 전처럼 그 자리에서 만든다. */
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const takes = new Map(), takeJobs = [], readies = {};
  let taping = false, tapeOff = !Offline;
  // 녹음용 출력. 좌우 위치와 리버브는 틀 때 out()이 그대로 붙인다.
  // wide: 소리 하나 안에서 좌우·리버브가 제각각이면 네 줄(왼쪽, 오른쪽, 리버브 왼쪽, 리버브 오른쪽)로 뜬다.
  function recorder(rec, c) {
    let mix = rec.destination;
    if (c.wide) { mix = rec.createChannelMerger(4); mix.connect(rec.destination); }
    return { out(pan, wet, isVoice) {
      const g = rec.createGain(), trim = rec.createGain();
      trim.gain.value = effectTrim; g.connect(trim);
      if (!c.wide) { trim.connect(mix); c.wet = wet; c.isVoice = isVoice; return g; }
      const p = rec.createStereoPanner(), dry = rec.createChannelSplitter(2), send = rec.createGain(), echo = rec.createChannelSplitter(2);
      p.pan.value = Math.max(-1, Math.min(1, pan)); send.gain.value = wet;
      trim.connect(p); p.connect(dry); p.connect(send); send.connect(echo);
      for (const i of [0, 1]) { dry.connect(mix, i, i); echo.connect(mix, i, i + 2); }
      return g;
    } };
  }
  function tapeNext() {
    if (taping || tapeOff || !takeJobs.length) return;
    taping = true;
    const work = () => {
      const [c, v] = takeJobs.shift(), live = ctx;
      const fail = () => { tapeOff = true; takes.clear(); takeJobs.length = 0; };
      const done = b => {
        taping = false;
        if (tapeOff) return;
        if (takes.get(c.key) === c) c.list.push(b);
        tapeNext();
      };
      try {
        const rec = new Offline(c.wide ? 4 : 1, Math.ceil(c.sec * live.sampleRate), live.sampleRate);
        try { take = recorder(rec, c); ctx = rec; c.make(v); } finally { ctx = live; take = null; }
        rec.oncomplete = e => done(e.renderedBuffer);
        const p = rec.startRendering(); if (p && p.catch) p.catch(fail);
      } catch (_) { fail(); }
    };
    if (window.requestIdleCallback) requestIdleCallback(work, { timeout: 250 }); else setTimeout(work, 30);
  }
  function takeOf(key, n, sec, wide, make) {
    let c = takes.get(key);
    if (!c) {
      c = { key, sec, wide, make, n, list: [], last: -1, used: 0, wet: 0, isVoice: false };
      takes.set(key, c);
      for (let v = 0; v < n; v++) takeJobs.push([c, v]);
      // 오래 안 쓴 것부터 버려서 녹음이 메모리 20MB 안팎을 넘지 않게 한다.
      let total = 0; for (const x of takes.values()) total += x.n * x.sec * (x.wide ? 4 : 1);
      while (total > 110) {
        let old = null; for (const x of takes.values()) if (x !== c && x.list.length === x.n && (!old || x.used < old.used)) old = x;
        if (!old) break;
        takes.delete(old.key); total -= old.n * old.sec * (old.wide ? 4 : 1);
      }
      tapeNext();
    }
    c.used = performance.now();
    return c;
  }
  // 떠 놓은 것이 있으면 틀고 true. 한 벌뿐이면 똑같은 소리가 되풀이되므로 아직 쓰지 않고, 바로 앞에 튼 벌은 피한다.
  function playTake(c, pan, rate) {
    const m = c.list.length; if (!m || (m === 1 && c.n > 1)) return false;
    let i = (Math.random() * (c.last < 0 || m === 1 ? m : m - 1)) | 0; if (m > 1 && c.last >= 0 && i >= c.last) i++;
    c.last = i;
    const s = ctx.createBufferSource(), t = ctx.currentTime, end = t + c.sec / rate;
    s.buffer = c.list[i]; s.playbackRate.value = rate;
    if (!c.wide) { const o = out(pan, c.wet, c.isVoice); s.connect(o); s.start(t); hold(o, end); return true; }
    // 떠 놓은 좌우를 pan만큼 돌린다. 그 자리에서 만들 때와 좌우 크기가 같다.
    const split = ctx.createChannelSplitter(4), a = Math.max(-1, Math.min(1, pan)) * Math.PI / 4, tail = [];
    s.connect(split);
    for (const [l, to] of [[0, bus], [2, verb]]) {
      const pair = ctx.createChannelMerger(2);
      for (const [from, side, k] of [[l, 0, Math.cos(a)], [l + 1, 0, -Math.sin(a)], [l, 1, Math.sin(a)], [l + 1, 1, Math.cos(a)]]) {
        if (!k) continue;
        const g = ctx.createGain(); g.gain.value = k; split.connect(g, from); g.connect(pair, 0, side);
      }
      pair.connect(to); tail.push(pair);
    }
    s.start(t); letGoLater({ end, keep: false, tail });
    return true;
  }
  // plan(...원래 인자) → { id: 따로 뜰 구분, args: v => 녹음할 때 넣을 인자, pan, rate, sec }
  function tape(name, n, sec, plan, wide = false) {
    const live = S[name];
    const find = args => { const p = plan(...args); return [takeOf(name + (p.id === undefined ? '' : '|' + p.id), n, p.sec || sec, wide, v => live(...p.args(v))), p]; };
    S[name] = (...args) => {
      if (!ctx) return;
      if (take || tapeOff) return live(...args);
      const [c, p] = find(args);
      if (p.skip || !playTake(c, p.pan || 0, p.rate || 1)) return live(...args);
    };
    readies[name] = (...args) => { if (ctx && !tapeOff) find(args); };
  }
  const step = (x, size) => Math.round(x / size);
  // 세기가 바꾸는 것은 길이 몇 ms와 한 겹의 크기뿐이라, 귀로 구별되지 않을 만큼 잘게 나눈다.
  tape('punch', 8, .43, (power = 1, pan = 0) => { const q = Math.min(1.8, power), i = q > 1.2 ? Math.max(13, step(q, .1)) : step(q, .1); return { id: i, args: () => [i / 10, 0], pan }; });
  tape('slap', 6, .21, (pan = 0, power = 1) => { const i = step(power, .1); return { id: i, args: () => [0, i / 10], pan }; });
  tape('hammer', 6, .3, (pan = 0, power = 1) => { const i = step(Math.min(2.5, power), .4); return { id: i, args: () => [0, i * .4], pan }; });
  tape('pan', 6, .26, (pan = 0, power = 1, glance = false) => { const i = step(Math.min(2.1, power), .3); return { id: i + (glance ? 'g' : ''), args: () => [0, i * .3, glance], pan }; });
  tape('bat', 6, .28, (pan = 0, power = 1) => { const i = step(Math.min(2.3, power), .3); return { id: i, args: () => [0, i * .3], pan }; });
  tape('rope', 6, .15, (pan = 0) => ({ args: () => [0], pan }));
  const plain = (pan = 0) => ({ args: () => [0], pan });
  tape('batFull', 4, .4, plain);
  tape('brickImpact', 4, .22, plain);
  tape('wallCrash', 3, .32, plain);
  tape('slam', 3, .67, plain);
  tape('batOffscreenCrash', 3, 1.03, (pan = 0) => ({ args: () => [0], pan: Math.max(-.92, Math.min(.92, pan)), skip: !on || ctx.state !== 'running' }));
  tape('floorCrash', 3, .23, (pan = 0, soft = false) => ({ id: +soft, args: () => [0, soft], pan }));
  tape('chairCrash', 4, 1.02, (pan = 0, power = 1) => { const i = step(Math.min(1.3, .8 + power * .18), .05); return { id: i, args: () => [0, (i * .05 - .8) / .18], pan }; }, true);
  // 외마디: 모음 셋 × 높이 세 칸을 뜨고, 틀 때 높이를 ±4% 흔들어 원래의 높낮이 폭을 채운다.
  tape('yelp', 9, .47, ({ pitch = 170, power = 1, pan = 0 } = {}) => {
    const i = step(power, .2);
    return { id: step(pitch, 1) + '|' + i, sec: .24 + i * .02, args: v => [{ pitch, power: i * .2, pan: 0, k: 1.5 + .4 * (v % 3 + .5) / 3, vowel: YELPS[(v / 3) | 0] }], pan, rate: R(.96, 1.04) };
  });
  tape('tok', 4, .22, (pan = 0, h = .5, worn = 0) => { const a = step(h, .125), b = step(worn, .25); return { id: a + '|' + b, args: () => [0, a * .125, b * .25], pan }; });
  tape('crack', 5, .24, (pan = 0, big = 0) => ({ id: +!!big, args: () => [0, +!!big], pan }));
  tape('shatter', 2, 1.45, plain, true);
  tape('step', 4, .12, plain);
  tape('squirt', 4, .16, (pan = 0, p = 1) => { const i = step(p, .5); return { id: i, args: () => [0, i * .5], pan }; });
  // 도구를 고르면 그 도구의 소리를 미리 떠 둔다. 첫 방부터 끊기지 않게.
  const toolTakes = {
    hand: [['punch', 1], ['slap', 0, .9], ['tok', 0, .875, 0], ['tok', 0, .75, 0], ['crack', 0, 0]], hammer: [['hammer', 0, 1.38]], pan: [['pan', 0, 1.34]], rope: [['rope']],
    bat: [['bat', 0, 1.43], ['batFull'], ['batOffscreenCrash']], brick: [['brickImpact'], ['floorCrash', 0, true]],
    chair: [['chairCrash', 0, 2.5], ['wallCrash'], ['floorCrash']]
  };
  const readyTool = name => { for (const [k, ...args] of toolTakes[name] || []) readies[k](...args); };
  S.unlock = unlock; S.setOn = setOn; S.readyTool = readyTool;
  S.quiet = () => { S.chargeStop(); S.ropeAudioStop(); };
  // 앱을 내리면 소리를 완전히 멈추고, 돌아오면 잇는다
  S.pause = () => { S.quiet(); if (ctx) ctx.suspend().catch(() => {}); };
  S.resume = () => { if (ctx && on) ctx.resume().catch(() => {}); };
  S.__k = { get ctx() { return ctx; }, get on() { return on; }, voice, R, out(pan, wet, isVoice, life) { const g = out(pan, wet, isVoice); if (life) hold(g, ctx.currentTime + life); else g._out.keep = true; return g; } };
  return S;
})();

/* ───────── 주먹과 도구 (나 기르기에서 가져온 모형) ───────── */
const SLEEVE = '#8D6CFF', MYSKIN = '#ffc9a3';
const mySkin = mat(MYSKIN, { roughness: 0.5 });
const sleeveMat = mat(SLEEVE, { roughness: 0.65 });
const cuffMat = mat('#fffdf4', { roughness: 0.8 });

function buildSleeve(parent, dir, len = 2.6) {
  // dir: 손목에서 팔 쪽으로 뻗는 로컬 방향
  const g = new THREE.Group(); parent.add(g);g.userData.ngSleeve=true;
  g.quaternion.setFromUnitVectors(V3(0, 1, 0), dir.clone().normalize());
  const wrist = mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.12, 14), mySkin, g); wrist.position.y = 0.06;
  const cuff = mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.05, 18), cuffMat, g); cuff.position.y = 0.13;
  const sl = mesh(new THREE.CylinderGeometry(0.085, 0.1, len, 18), sleeveMat, g); sl.position.y = 0.155 + len / 2;
  return g;
}
function buildFist(withSleeve = true) {
  const g = new THREE.Group();
  const palm = mesh(new THREE.SphereGeometry(0.1, 18, 14), mySkin, g); palm.scale.set(0.95, 0.82, 1); palm.position.z = -0.01;
  const fingers = [];
  for (let i = 0; i < 4; i++) {
    const f = mesh(capsuleGeo(0.026, 0.035), mySkin, g); f.rotation.z = Math.PI / 2;
    f.position.set(-0.052 + i * 0.035, 0.03 - Math.abs(i - 1.5) * 0.006, 0.07 - Math.abs(i - 1.5) * 0.006); fingers.push(f);
    const f2 = mesh(capsuleGeo(0.024, 0.03), mySkin, g); f2.rotation.z = Math.PI / 2; f2.position.set(f.position.x, -0.018, 0.06);
  }
  const thumb = mesh(capsuleGeo(0.024, 0.06), mySkin, g); thumb.rotation.set(0, 0, 1.35); thumb.position.set(-0.01, -0.05, 0.055);
  if (withSleeve) buildSleeve(g, V3(0, -0.15, -1));
  return g;
}
function buildOpenHand() {
  const g = new THREE.Group();
  const palm = mesh(new THREE.SphereGeometry(0.1, 18, 14), mySkin, g); palm.scale.set(0.9, 1.05, 0.34);
  const fingers = [];
  for (let i = 0; i < 4; i++) {
    const fg = new THREE.Group(); fg.position.set(-0.056 + i * 0.037, 0.085, 0); g.add(fg);
    const f = mesh(capsuleGeo(0.02, 0.07 - Math.abs(i - 1.3) * 0.012), mySkin, fg); f.position.y = 0.05;
    fg.rotation.z = (i - 1.5) * -0.08; fingers.push(fg);
  }
  const tg = new THREE.Group(); tg.position.set(0.075, -0.02, 0.01); tg.rotation.z = -0.8; g.add(tg);
  mesh(capsuleGeo(0.022, 0.05), mySkin, tg).position.y = 0.04;
  buildSleeve(g, V3(0, -1, -0.45));
  g.userData.fingers = fingers;
  return g;
}
function buildFlickHand() {
  const g = new THREE.Group();
  const palm = mesh(new THREE.SphereGeometry(0.1, 18, 14), mySkin, g); palm.scale.set(0.95, 0.85, 0.9);
  for (let i = 1; i < 4; i++) { const f = mesh(capsuleGeo(0.024, 0.03), mySkin, g); f.rotation.z = Math.PI / 2; f.position.set(-0.052 + i * 0.035, 0.03, 0.065); }
  const idx = new THREE.Group(); idx.position.set(-0.05, 0.06, 0.05); g.add(idx);
  const im = mesh(capsuleGeo(0.022, 0.075), mySkin, idx); im.position.y = 0.05;
  const thumb = mesh(capsuleGeo(0.024, 0.06), mySkin, g); thumb.rotation.set(0.9, 0, 0.3); thumb.position.set(-0.05, 0.02, 0.1);
  buildSleeve(g, V3(-0.6, 0.15, -1));
  g.userData.index = idx;
  return g;
}

// 도구: 손잡이 +y, 접촉면 법선 +x (때리는 면은 -x)
/* Procedural materials: deliberately no external texture, model or HDR downloads. */
const steelEnv=(()=>{
  const imgs=[];
  for(let i=0;i<6;i++){
    const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d',{willReadFrequently:true});   // CPU 캔버스: GPU가 다시 떠도 그림이 남는다
    const gr=g.createLinearGradient(0,0,0,64);gr.addColorStop(0,'#dce9f4');gr.addColorStop(.4,i===3?'#566577':'#f6f8fb');gr.addColorStop(.53,'#788894');gr.addColorStop(1,'#b7c7ca');
    g.fillStyle=gr;g.fillRect(0,0,64,64);g.fillStyle='rgba(255,255,255,.93)';g.fillRect(8+i*2,2,6,48);g.fillStyle='rgba(41,53,65,.4)';g.fillRect(39,0,9,64);imgs.push(c);
  }
  const t=new THREE.CubeTexture(imgs);t.encoding=THREE.sRGBEncoding;t.needsUpdate=true;return t;
})();
const brushedMetal=(()=>{
  const x=canvasTex(256,256),g=x.g;g.fillStyle='#c6cbd1';g.fillRect(0,0,256,256);
  for(let y=0;y<256;y++){const v=178+Math.floor(Math.random()*49);g.strokeStyle=`rgb(${v},${v},${v})`;g.lineWidth=.6;g.beginPath();g.moveTo(0,y);g.lineTo(256,y);g.stroke();}
  return x.t;
})();
function stainless(polished=false){return mat(polished?'#f1f4f6':'#dce2e7',{metalness:.88,roughness:polished?.18:.29,envMap:steelEnv,envMapIntensity:.72,roughnessMap:polished?null:brushedMetal});}
function addCylinderBetween(parent,a,b,r1,r2,material,segments=12){
  const d=b.clone().sub(a),m=mesh(new THREE.CylinderGeometry(r2,r1,d.length(),segments),material,parent);
  m.position.copy(a).add(b).multiplyScalar(.5);m.quaternion.setFromUnitVectors(V3(0,1,0),d.normalize());return m;
}
function createRopeMesh(parent){
  const N=40,R=7,positions=new Float32Array((N+1)*R*3),normals=new Float32Array(positions.length),indices=[];
  for(let i=0;i<N;i++)for(let j=0;j<R;j++){const a=i*R+j,b=i*R+(j+1)%R,c=a+R,d=b+R;indices.push(a,b,c,b,d,c);}
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage));geo.setAttribute('normal',new THREE.BufferAttribute(normals,3).setUsage(THREE.DynamicDrawUsage));geo.setIndex(indices);
  const m=mesh(geo,mat('#f45732',{roughness:.5}),parent,false);m.frustumCulled=false;
  return {mesh:m,N,R,points:Array.from({length:N+1},()=>V3()),positions,normals};
}
function updateRopeMesh(data,points){
  const {N,R,positions,normals}=data,axis=V3(0,0,1),tangent=V3(),u=V3(),w=V3();
  for(let i=0;i<=N;i++){
    tangent.copy(points[Math.min(N,i+1)]).sub(points[Math.max(0,i-1)]).normalize();if(tangent.lengthSq()<.1)tangent.set(0,1,0);
    axis.set(Math.abs(tangent.z)>.85?1:0,0,Math.abs(tangent.z)>.85?0:1);u.crossVectors(tangent,axis).normalize();w.crossVectors(tangent,u).normalize();
    for(let j=0;j<R;j++){const a=j/R*Math.PI*2,nx=u.x*Math.cos(a)+w.x*Math.sin(a),ny=u.y*Math.cos(a)+w.y*Math.sin(a),nz=u.z*Math.cos(a)+w.z*Math.sin(a),k=(i*R+j)*3;
      positions[k]=points[i].x+nx*.012;positions[k+1]=points[i].y+ny*.012;positions[k+2]=points[i].z+nz*.012;
      normals[k]=nx;normals[k+1]=ny;normals[k+2]=nz;
    }
  }
  data.mesh.geometry.attributes.position.needsUpdate=true;data.mesh.geometry.attributes.normal.needsUpdate=true;
}


// 도구마다 손이 쥐는 손잡이 굵기와 자리.
const GRIP_SIZE=1.2,TOOL_GRIP={hammer:{r:.0225,x:0,y:.085},pan:{r:.022,x:.030,y:.09},bat:{r:.026,x:0,y:.07},rope:{r:.028,x:0,y:.04}};
// 손잡이를 쥔 오른손(동글동글한 주먹). 손잡이는 y축(검지가 +y, 새끼가 -y), 손목·팔은 +x 쪽, 손등은 -z 쪽, 엄지는 +z 쪽.
// r: 손잡이 반지름(이 손 크기 기준). 손바닥 공의 반지름이 0.07쯤인 크기로 만든다.
// 마디를 나누지 않는다. 손바닥은 공 하나, 손가락은 손잡이를 감아 도는 고리 하나씩, 엄지도 고리 하나.
// 주먹(손바닥 공)이 주인공이고 손가락은 그보다 가늘게 둔다.
function buildGripHand(r = .022) {
  const g = new THREE.Group();
  r = Math.max(r, .015);
  const T = .0225, R = r + T * .9;
  const P = (ang, y, rad = R) => V3(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
  const ball = (p, sx, sy, sz, m = mySkin) => {
    const o = mesh(new THREE.SphereGeometry(1, 24, 16), m, g); o.position.copy(p); o.scale.set(sx, sy, sz); return o;
  };
  // from에서 to까지(라디안, from<to) 손잡이 축을 도는 통통한 고리. 양 끝은 둥글게 막는다.
  const ring = (y, from, to, rad, t) => {
    const o = mesh(new THREE.TorusGeometry(rad, t, 14, 30, to - from), mySkin, g);
    o.rotation.set(Math.PI / 2, -from, 0, 'YXZ'); o.position.y = y;
    for (const a of [from, to]) mesh(new THREE.SphereGeometry(t, 16, 12), mySkin, g).position.copy(P(a, y, rad));
    return o;
  };
  // 손바닥: 손잡이 뒤(팔 쪽)를 받치는 동그란 공
  const palm = V3(r + .035, -.006, -.005);
  ball(palm, .064, .078, .072);
  // 팔(소매)은 손바닥 공 아래쪽에 붙인다. 화면 아래에서 올라온 팔 위에 주먹이 얹혀 보이게.
  g.userData.wrist = V3(palm.x + .04, -.034, -.006);
  // 네 손가락: 손등 쪽에서 나와 손잡이 앞을 돌아 엄지 쪽에서 끝난다. 검지가 위.
  const fingers = [[.039, 3.0, T], [.0135, 3.08, T * 1.03], [-.0125, 2.98, T], [-.0375, 2.72, T * .92]];
  for (const [y, sweep, t] of fingers) ring(y, -.95 - sweep, -.95, R, t);
  // 엄지: 손바닥 공 옆에서 나와 손잡이 앞을 감고, 검지·중지 끝 위에 얹힌다.
  ring(.031, 1.1, 2.72, R + .014, .021);
  return g;
}
function buildTool(kind) {
  const g = new THREE.Group();
  // 손잡이를 손가락으로 감아쥔다. 손잡이는 주먹 위아래로 지나가고, 팔은 쥔 사람 쪽(+x)으로 나간다.
  // 손은 손잡이 둘레로 돌 수 있게 따로 묶어 둔다. 매 프레임 팔이 화면 아래에서 들어오는 쪽으로 돌린다.
  const hold = TOOL_GRIP[kind] || { r: .022, x: 0, y: .08 }, holder = new THREE.Group();
  holder.position.set(hold.x, hold.y, 0); holder.userData.gripSide = 1; g.add(holder);
  const grip = buildGripHand(hold.r / GRIP_SIZE); grip.scale.setScalar(GRIP_SIZE); holder.add(grip);
  buildSleeve(holder, V3(1, -0.35, 0)).position.copy(grip.userData.wrist).multiplyScalar(GRIP_SIZE);
  const head = new THREE.Group(); g.add(head);
  let L = 0.4, c = 0.05;
  const detail={head,grip};
  if (kind === 'hammer') {
    // 돈까스 망치: 나무 손잡이 + 오돌토돌한 쇠머리
    const wood = mat('#b9793f', { roughness: 0.55 });
    const steel = mat('#d3d8e2', { roughness: 0.28, metalness: 0.45 });
    const handle = mesh(new THREE.CylinderGeometry(0.019, 0.023, 0.36, 12), wood, g); handle.position.y = 0.18;
    for (let i = 0; i < 3; i++) { const r = mesh(new THREE.TorusGeometry(0.022, 0.003, 6, 14), mat('#8a5528'), g, false); r.rotation.x = Math.PI / 2; r.position.y = 0.04 + i * 0.03; }
    const hole = mesh(new THREE.TorusGeometry(0.012, 0.004, 6, 12), steel, g, false); hole.position.y = -0.02;
    const ferrule = mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.05, 12), steel, g); ferrule.position.y = 0.37;
    head.position.y = 0.42; head.scale.setScalar(1.18); L = 0.42; c = 0.118;
    const block = mesh(new THREE.BoxGeometry(0.15, 0.075, 0.075), steel, head);
    const neck = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 12), steel, head); neck.position.y = -0.045;
    const spikeGeo = new THREE.ConeGeometry(0.009, 0.018, 4);
    for (const sx of [-1, 1]) {
      const face = mesh(new THREE.BoxGeometry(0.008, 0.078, 0.078), steel, head); face.position.x = sx * 0.078;
      for (let yy = -1.5; yy <= 1.5; yy++) for (let zz = -1.5; zz <= 1.5; zz++) {
        const sp = mesh(spikeGeo, steel, head, false);
        sp.rotation.z = -sx * Math.PI / 2; sp.rotation.x = Math.PI / 4;
        sp.position.set(sx * 0.09, yy * 0.018, zz * 0.018);
      }
    }
    const shine = mesh(new THREE.BoxGeometry(0.1, 0.004, 0.02), new THREE.MeshBasicMaterial({ color: 0xffffff }), head, false); shine.position.set(0, 0.038, 0.02);
  } else if(kind==='pan'){
    L=.565;c=.046;head.position.y=L;
    const metal=stainless(),polish=stainless(true);
    // Closed lathe profile: thick base, flared walls and a rolled rim. Axis becomes +x.
    const profile=[[.0001,-.046],[.172,-.046],[.192,-.040],[.209,-.013],[.248,.060],[.251,.071],[.240,.074],[.231,.046],[.204,.004],[.181,-.014],[.0001,-.014]].map(p=>new THREE.Vector2(...p));
    const bowl=mesh(new THREE.LatheGeometry(profile,56),metal,head);bowl.rotation.z=-Math.PI/2;
    const rim=mesh(new THREE.TorusGeometry(.246,.006,8,56),polish,head);rim.rotation.y=Math.PI/2;rim.position.x=.069;
    // Forged-looking stainless handle, split neck and two actual rivet heads.
    const handle=mesh(capsuleGeo(.026,.255,16,7),polish,g);handle.position.set(.030,.105,0);handle.scale.set(.47,1,1.07);
    for(const z of[-.028,.028])addCylinderBetween(g,V3(.031,.217,z*.5),V3(.045,.355,z),.013,.011,polish);
    const tang=mesh(new THREE.BoxGeometry(.028,.075,.085),metal,g);tang.position.set(.029,.359,0);tang.rotation.z=-.13;
    for(const z of[-.028,.028]){const r=mesh(new THREE.SphereGeometry(.011,12,8),polish,head);r.scale.set(.50,1,1);r.position.set(.033,-.199,z);}
    const hole=mesh(new THREE.TorusGeometry(.022,.006,8,20),polish,g);hole.rotation.y=Math.PI/2;hole.scale.y=1.55;hole.position.set(.03,-.052,0);
    // Low-key engraving on the inner base; deliberately a fictional model, not a branded endorsement.
    const logo=canvasTex(512,512),lg=logo.g;lg.clearRect(0,0,512,512);lg.strokeStyle='rgba(61,74,87,.40)';lg.lineWidth=2;lg.beginPath();lg.arc(256,256,170,0,Math.PI*2);lg.stroke();
    lg.textAlign='center';lg.fillStyle='rgba(60,73,85,.73)';lg.font='600 48px sans-serif';lg.fillText('TRI-CLAD',256,246);lg.font='22px sans-serif';lg.fillText('28  /  STAINLESS',256,287);lg.font='18px sans-serif';lg.fillText('3-PLY CONSTRUCTION',256,321);
    const badge=mesh(new THREE.PlaneGeometry(.28,.28),new THREE.MeshBasicMaterial({map:logo.t,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}),head,false);badge.rotation.y=Math.PI/2;badge.position.x=-.013;
    detail.metal=metal;detail.rim=rim;detail.bowl=bowl;
  } else if(kind==='bat'){
    L=.68;c=.075;
    const wood=canvasTex(256,512),wg=wood.g;wg.fillStyle='#c9904d';wg.fillRect(0,0,256,512);
    for(let i=0;i<95;i++){const x=i/95*256;wg.strokeStyle=i%4?'rgba(99,52,20,.22)':'rgba(255,225,168,.56)';wg.lineWidth=i%5?1:2;wg.beginPath();wg.moveTo(x,0);wg.bezierCurveTo(x+14,170,x-12,340,x+2,512);wg.stroke();}
    const wm=mat('#ffffff',{map:wood.t,roughness:.42});
    const shape=[[.018,-.06],[.038,-.06],[.043,-.04],[.026,-.021],[.023,.12],[.026,.25],[.043,.40],[.070,.56],[.077,.76],[.070,.86],[.048,.89],[.001,.90]].map(p=>new THREE.Vector2(...p));
    const barrel=mesh(new THREE.LatheGeometry(shape,24),wm,g);detail.barrel=barrel;
    const gripmat=mat('#313441',{roughness:.87});for(let i=0;i<9;i++){const band=mesh(new THREE.TorusGeometry(.026+i*.0002,.003,6,16),gripmat,g,false);band.rotation.x=Math.PI/2;band.position.y=.015+i*.025;}
    const sticker=canvasTex(256,128),wg2=sticker.g;wg2.fillStyle='#354054';roundRect(wg2,8,8,240,112,25);wg2.fill();wg2.fillStyle='#fff2d5';wg2.font='bold 35px sans-serif';wg2.textAlign='center';wg2.fillText('HOME RUN',128,61);wg2.font='20px sans-serif';wg2.fillText('SOLID WOOD',128,90);
    const label=mesh(new THREE.PlaneGeometry(.10,.054),new THREE.MeshBasicMaterial({map:sticker.t,transparent:true}),g,false);label.position.set(.077,.68,0);label.rotation.y=Math.PI/2;
    head.visible=false;
  } else if(kind==='rope'){
    L=.17;c=.02;head.visible=false;
    const rubber=mat('#293343',{roughness:.76}),ring=mat('#ffd23f',{roughness:.38}),steel=stainless();
    const h=mesh(capsuleGeo(.028,.17,12,6),rubber,g);h.position.y=.056;
    for(const y of[-.045,.125]){const b=mesh(new THREE.TorusGeometry(.028,.005,6,16),ring,g,false);b.rotation.x=Math.PI/2;b.position.y=y;}
    mesh(new THREE.SphereGeometry(.022,12,8),steel,g).position.y=.17;
    detail.cord=createRopeMesh(g);
    detail.tip=new THREE.Group();g.add(detail.tip);mesh(capsuleGeo(.026,.15,12,6),rubber,detail.tip).position.y=.09;
    const endring=mesh(new THREE.TorusGeometry(.027,.005,6,16),ring,detail.tip,false);endring.rotation.x=Math.PI/2;endring.position.y=.15;
    {// 줄 끝 손잡이를 쥔 왼손. 오른손을 거울에 비춘 모양이고, 이 묶음의 +y(검지)가 줄 쪽이다.
    const oh=new THREE.Group(),holder=new THREE.Group(),hh=buildGripHand(.028/GRIP_SIZE),flip=V3(GRIP_SIZE,GRIP_SIZE,-GRIP_SIZE);
    holder.userData.gripSide=-1;oh.add(holder);hh.scale.copy(flip);holder.add(hh);
    buildSleeve(holder,V3(1,-.35,0)).position.copy(hh.userData.wrist).multiply(flip);
    detail.otherHand=oh;oh.visible=false;g.add(oh);}
 
 
  }

  g.userData = Object.assign({ L, c, kind },detail);
  return g;
}
function cylinder(parent,a,b,r,material){
  const delta=b.clone().sub(a),obj=mesh(new THREE.CylinderGeometry(r,r,delta.length(),10),material,parent);
  obj.position.copy(a).add(b).multiplyScalar(.5);
  obj.quaternion.setFromUnitVectors(V3(0,1,0),delta.normalize());return obj;
}
function buildChair(){
  const root=new THREE.Group(),steel=mat('#aebbc5',{metalness:.65,roughness:.29});
  const pad=mat('#347b94',{roughness:.75}),rubber=mat('#27323f',{roughness:.86});
  const frame=new THREE.Group();root.add(frame);
  // A folded chair: rectangular back/seat panels and doubled tubular legs.
  const back=mesh(new THREE.BoxGeometry(.062,.245,.58,2,2,2),pad,frame);back.position.set(0,.84,0);
  const seat=mesh(new THREE.BoxGeometry(.074,.29,.56,2,2,2),pad,frame);seat.position.set(0,.49,0);
  for(const s of [-1,1]){
    cylinder(frame,V3(.013,-.085,s*.292),V3(.013,.94,s*.292),.019,steel);
    cylinder(frame,V3(.060,-.10,s*.255),V3(.060,.625,s*.283),.018,steel);
    cylinder(frame,V3(.017,-.045,s*.288),V3(.070,-.045,s*.255),.023,rubber);
    const hinge=mesh(new THREE.SphereGeometry(.032,10,8),steel,frame);
    hinge.scale.set(.55,1,1);hinge.position.set(.01,.33,s*.292);
    // 뒷다리 관을 감아쥔 손. 화면 오른쪽 다리는 오른손, 왼쪽 다리는 왼손(거울에 비춘 모양).
    const holder=new THREE.Group(),turn=new THREE.Group(),size=GRIP_SIZE*.85,hand=buildGripHand(.019/size);
    holder.position.set(.06,.16,s*.265);holder.quaternion.setFromUnitVectors(V3(0,1,0),V3(0,.725,s*.028).normalize());
    turn.userData.gripSide=-s;hand.scale.set(size,size,s>0?-size:size);
    turn.add(hand);holder.add(turn);root.add(holder);
  }
  cylinder(frame,V3(.013,.99,-.292),V3(.013,.99,.292),.019,steel);
  cylinder(frame,V3(.013,.12,-.292),V3(.013,.12,.292),.019,steel);
  cylinder(frame,V3(.060,.65,-.278),V3(.060,.65,.278),.018,steel);
  root.userData={L:.52,c:.049,kind:'chair',head:frame};root.visible=false;
  return root;
}

const brickMat = mat('#b35738', { roughness: .94 }), brickEdge = mat('#733f30', { roughness: 1 });
const brickGeo = new THREE.BoxGeometry(.245, .12, .13, 2, 1, 1), holeGeo = new THREE.CylinderGeometry(.018, .018, .002, 10);
function brickModel(){
  const g=new THREE.Group();mesh(brickGeo,brickMat,g);
  for(const x of [-.073,0,.073])mesh(holeGeo,brickEdge,g,false).position.set(x,.061,0);
  return g;
}
function buildBrickHand(){
  const g=new THREE.Group(),brickVisual=brickModel(),brickHand=new THREE.Group();
  // Palm supports the underside; four fingers curl up the near edge, thumb opposes them.
  const palm=mesh(new THREE.SphereGeometry(.083,16,12),mySkin,brickHand);
  palm.scale.set(1,.38,.8);palm.position.set(0,-.086,.006);
  for(let i=0;i<4;i++){
    const x=-.076+i*.049;
    const lower=mesh(capsuleGeo(.018,.057),mySkin,brickHand);
    lower.rotation.x=PI/2;lower.position.set(x,-.086,.051);
    const curl=mesh(capsuleGeo(.018,.040),mySkin,brickHand);
    curl.position.set(x,-.044,.081);curl.rotation.x=-.18;
    const tip=mesh(new THREE.SphereGeometry(.018,10,8),mySkin,brickHand);
    tip.position.set(x,-.008,.073);
  }
  const thumb=mesh(capsuleGeo(.023,.066),mySkin,brickHand);
  thumb.position.set(.135,-.037,-.015);thumb.rotation.set(.10,0,-.28);
  buildSleeve(brickHand,V3(.13,-.35,1).normalize(),1.8);
  g.add(brickVisual,brickHand);
  g.userData={kind:'brick',L:.06,c:.08,head:brickVisual};return g;
}

const K = 1.62, KC = 1.22;            // 온이 키에 맞춰 손과 도구를 키우는 배율 (의자는 화면을 가리지 않을 만큼만)
const handsRoot = new THREE.Group();
const dynamicPart = c => c.userData && (c.userData.gripSide || c.userData.ngSleeve || c.userData.loose);
function finishRig(g) {
  g.traverse(o => { if (o.isMesh) o.receiveShadow = false; });
  const cord = g.userData.cord; if (cord) cord.mesh.userData.loose = true;
  for (const k of ['tip', 'otherHand', 'index']) if (g.userData[k]) g.userData[k].userData.loose = true;
  if (g.userData.kind === 'brick') g.userData.head.userData.loose = true;
  const parts = [];
  g.traverse(o => { if (o !== g && (dynamicPart(o) && !o.isMesh)) parts.push(o); });
  bake(g, dynamicPart); parts.forEach(p => bake(p, dynamicPart));
  g.userData.sleeves = []; g.userData.holders = [];
  g.traverse(o => { if (o.userData.ngSleeve) g.userData.sleeves.push(o); if (o.userData.gripSide) g.userData.holders.push(o); });
  g.visible = false; handsRoot.add(g); return g;
}
const RIG = { fist: [buildFist(), buildFist()], open: [buildOpenHand(), buildOpenHand()], flick: buildFlickHand(), grip: buildHolding(), tools: {} };
['hammer', 'pan', 'bat', 'rope'].forEach(k => { RIG.tools[k] = buildTool(k); });
RIG.tools.chair = buildChair(); RIG.tools.brick = buildBrickHand();
[...RIG.fist, ...RIG.open, RIG.flick, RIG.grip, ...Object.values(RIG.tools)].forEach(g => { finishRig(g); g.scale.setScalar(K); });
RIG.tools.chair.scale.setScalar(KC); RIG.fist[0].scale.x = RIG.open[0].scale.x = -K;   // 왼손은 거울상
[RIG.fist, RIG.open].forEach(r => r.forEach((g, i) => { g.userData.hand = i ? 1 : -1; })); RIG.flick.userData.hand = 1;

// 온이 목을 잡아 드는 손 (나 기르기의 발목 잡는 손)
function buildHolding() {
  const grip = new THREE.Group(), hand = new THREE.Group(); grip.add(hand);
  const palm = mesh(new THREE.SphereGeometry(.063, 14, 10), mySkin, hand); palm.position.set(.050, 0, .016); palm.scale.set(.65, 1.2, .78);
  for (let i = 0; i < 4; i++) { const f = mesh(new THREE.TorusGeometry(.044, .012, 6, 16, PI * 1.60), mySkin, hand); f.rotation.x = PI / 2; f.rotation.z = -.3; f.position.y = -.044 + i * .027; }
  const thumb = mesh(capsuleGeo(.019, .075, 12, 6), mySkin, hand); thumb.position.set(.015, -.004, .054); thumb.rotation.z = -.45;
  hand.scale.setScalar(2.05); buildSleeve(grip, V3(.55, -.15, 1), 5.5).position.set(.09, -.02, .05); hand.userData.loose = true; grip.userData.palm = hand;
  return grip;
}
// 팔은 늘 화면 아래(때리는 사람 쪽)에서 들어온다
function aimArms(rig, from) {
  const U = rig.userData; rig.updateMatrixWorld(true);
  for (const h of U.holders) { const at = h.parent.worldToLocal(from(h.userData.gripSide)).sub(h.position); h.rotation.y = Math.atan2(-at.z, at.x); }
  if (U.holders.length) rig.updateMatrixWorld(true);
  for (const s of U.sleeves) { // 왼손은 거울상이라 방향을 부모 좌표에서 구해야 팔이 엉뚱한 데로 뻗지 않는다
    const w = s.getWorldPosition(V3()); if (U.hand) U.from = U.hand; else if (!U.from || Math.abs(w.x) > .14) U.from = w.x < 0 ? -1 : 1; const d = from(U.from); d.z = Math.max(d.z, w.z + .45);
    s.quaternion.setFromUnitVectors(V3(0, 1, 0), s.parent.worldToLocal(d).sub(s.position).normalize());
  }
}

/* ───────── 온이의 몸 ─────────
   에스팀랩에 그려진 온이(SVG)의 수치를 그대로 옮겼다. 1u = SVG 1px, 높이 s는 유리구 바닥이 0, 정수리가 246.
   몸의 가운데 선을 마디로 나눠 휘게 하고, 유리·눈금·금·입이 모두 그 선을 따라간다. */
const U = .01, H = 246, RB = 24, INKC = '#3B2A55';
const NS = 42, DS = H / (NS - 1), LO = 36, HI = 186;      // LO~HI 사이만 휜다 (유리구와 얼굴은 단단하다)
const yOf = y => 286 - y;
function tubeR(s) {
  if (s <= 0 || s >= H) return .0001;
  const bulb = s < 48 ? Math.sqrt(Math.max(0, 576 - (s - 24) ** 2)) : 0, tube = s < 230 ? 16 : Math.sqrt(Math.max(0, 256 - (s - 230) ** 2));
  if (s < 34) return bulb;
  const k = 6, h = Math.max(k - Math.abs(bulb - tube), 0) / k;
  return Math.max(bulb, tube) + h * h * k * .25;
}

/* 하늘빛이 비치는 가짜 반사. 바깥에서 받아 오는 그림은 없다. */
const envTex = (() => {
  const imgs = [];
  for (let i = 0; i < 6; i++) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d', { willReadFrequently: true }), gr = g.createLinearGradient(0, 0, 0, 64);
    if (i === 2) { gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#ffffff'); }
    else if (i === 3) { gr.addColorStop(0, '#e9b7c8'); gr.addColorStop(1, '#e9b7c8'); }
    else { gr.addColorStop(0, '#ffffff'); gr.addColorStop(.5, '#f3e3ee'); gr.addColorStop(.56, '#cfa9bd'); gr.addColorStop(1, '#e2b3c5'); }
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    if (i !== 2 && i !== 3) { g.fillStyle = '#fff'; g.fillRect(9, 5, 15, 29); g.fillStyle = 'rgba(120,96,140,.35)'; g.fillRect(42, 0, 7, 35); }
    imgs.push(c);
  }
  const t = new THREE.CubeTexture(imgs); t.encoding = THREE.sRGBEncoding; t.needsUpdate = true; return t;
})();
// 가장자리가 은은하게 진해지는 재질 (2D 그림의 얇은 테두리 역할)
function rimMat(hex, rimHex, o = {}, pw = 2.4, k = .75, extra) {
  const m = mat(hex, Object.assign({ envMap: envTex, envMapIntensity: .35 }, o));
  const uRim = { value: col(rimHex) }, uP = { value: new THREE.Vector2(pw, k) };
  m.userData.rim = uRim.value;
  m.onBeforeCompile = sh => {
    sh.uniforms.uRim = uRim; sh.uniforms.uRimP = uP;
    sh.fragmentShader = 'uniform vec3 uRim;uniform vec2 uRimP;\n' + sh.fragmentShader.replace('#include <tonemapping_fragment>',
      'float rimF=pow(1.-clamp(abs(dot(normalize(normal),normalize(vViewPosition))),0.,1.),uRimP.x)*uRimP.y;gl_FragColor.rgb=mix(gl_FragColor.rgb,uRim,clamp(rimF,0.,1.));\n#include <tonemapping_fragment>');
    if (extra) extra(sh);
  };
  m.customProgramCacheKey = () => 'rim' + (extra ? extra.key : '');
  return m;
}
const M = (() => {
  // 우윳빛 속관. uOpen 사이의 앞면은 비워서 부어오른 배 속이 보이게 하고, 거꾸로 들면 머리로 빨간 물이 쏠린다.
  const uOpen = { value: new THREE.Vector2(1, 0) }, uHead = { value: 0 };
  const milk = sh => {
    sh.uniforms.uOpen = uOpen; sh.uniforms.uHead = uHead;
    sh.vertexShader = 'attribute float aS;varying float vS;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvS=aS;');
    sh.fragmentShader = 'uniform vec2 uOpen;uniform float uHead;varying float vS;\n' + sh.fragmentShader
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n\tif(gl_FrontFacing&&vS>uOpen.x&&vS<uOpen.y)discard;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.012,.04),uHead*smoothstep(168.,196.,vS));');
  };
  milk.key = 'milk';
  const m = {
    milk: rimMat('#DDE6F0', '#8DA2BC', { roughness: .3, envMapIntensity: .16, side: THREE.DoubleSide }, 1.5, .8, milk),
    red: rimMat('#EE1F3C', '#9C0A24', { roughness: .2, envMapIntensity: .28 }, 1.5, .8),
    bulb: rimMat('#EC1C38', '#8C061E', { roughness: .12, envMapIntensity: .42 }, 1.35, .9),
    eye: rimMat('#FBF9FF', '#8C7DAC', { roughness: .14, envMapIntensity: .22 }, 2.0, .95),
    pupil: mat('#2A1F3D', { roughness: .18, envMap: envTex, envMapIntensity: .25 }),
    lid: [0, 1].map(() => rimMat('#C6D3E1', '#7F93AC', { roughness: .4, envMapIntensity: .15 }, 1.8, .75)),
    ink: mat(INKC, { roughness: .55 }),
    inkFlat: mat(INKC, { roughness: .7, side: THREE.DoubleSide }),
    white: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    arm: rimMat('#7F97B2', '#526883', { roughness: .4, envMapIntensity: .2 }, 1.8, .7),
    hand: rimMat('#E4ECF4', '#7F95AE', { roughness: .26, envMapIntensity: .2 }, 1.6, .85),
    tick: mat('#8093AA', { roughness: .6 }),
    blush: new THREE.MeshBasicMaterial({ color: col('#FF8DA8'), transparent: true, opacity: .72, depthWrite: false }),
    tongue: mat('#FF8AA2', { roughness: .4, side: THREE.DoubleSide }),
    spring: rimMat('#9FB0C4', '#5F7288', { roughness: .25, metalness: .5 }, 2, .5),
    star: rimMat('#FFB91F', '#C07A00', { roughness: .3 }, 2, .6),
    socket: new THREE.MeshBasicMaterial({ color: col('#4A3560') }),
    drop: rimMat('#EE2C46', '#9E0C26', { roughness: .12, envMapIntensity: .8 }, 1.7, .7),
    shard: rimMat('#DCE8F4', '#6F87A5', { roughness: .15, side: THREE.DoubleSide, flatShading: true }, 1.4, .8),
    glass: new THREE.ShaderMaterial({ // 바깥 유리: 가장자리만 푸르스름하고 왼쪽에 흰 줄
      transparent: true, depthWrite: false, side: THREE.FrontSide,
      uniforms: { uStrip: { value: 1 }, uRim: { value: col('#8FA6C0') }, uWhite: { value: col('#ffffff') } },
      vertexShader: `attribute float aS;varying vec3 vN;varying vec3 vV;varying float vS;
        void main(){vS=aS/246.;vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}`,
      fragmentShader: `uniform float uStrip;uniform vec3 uRim;uniform vec3 uWhite;varying vec3 vN;varying vec3 vV;varying float vS;
        void main(){vec3 n=normalize(vN);float f=pow(1.-clamp(abs(dot(n,normalize(vV))),0.,1.),2.3);
        vec3 c=mix(uWhite,uRim,smoothstep(.05,.75,f));float a=f*.95;
        float sm=smoothstep(.20,.24,vS)*smoothstep(.71,.67,vS)*uStrip;
        float st=smoothstep(.085,.03,abs(n.x+.56))*step(0.,n.z)*sm,s2=smoothstep(.05,.02,abs(n.x-.66))*step(0.,n.z)*.28*sm;
        c=mix(c,uWhite,max(st,s2));a=max(a,max(st*.96,s2));
        gl_FragColor=vec4(c,a);
        #include <encodings_fragment>
        }`
    })
  };
  m.open = uOpen.value; m.head = uHead;
  return m;
})();

/* 굵기가 있는 선: 팔·눈썹·빨간 기둥. 양 끝은 둥글게 막힌다. */
class Stroke {
  constructor(n, seg, material, parent, shadow = true) {
    const rows = n + 6; this.n = n; this.seg = seg; this.rows = rows;
    this.p = new Float32Array(rows * seg * 3); this.nn = new Float32Array(rows * seg * 3); this.pts = Array.from({ length: n }, () => V3());
    const I = []; for (let i = 0; i < rows - 1; i++) for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg; I.push(a, b, a + seg, b, b + seg, a + seg); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(this.nn, 3).setUsage(THREE.DynamicDrawUsage)); g.setIndex(I);
    this.g = g; this.m = mesh(g, material, parent, shadow); this.m.frustumCulled = false;
  }
  update(r) {
    const { pts, n, seg, p, nn } = this, t = _t, u = _u, w = _w; let k = 0;
    const ring = (c, rad, off, tz) => {
      for (let j = 0; j < seg; j++) {
        const a = j / seg * TAU, ca = Math.cos(a), sa = Math.sin(a), nx = u.x * ca + w.x * sa, ny = u.y * ca + w.y * sa, nz = u.z * ca + w.z * sa;
        p[k] = c.x + nx * rad + t.x * off; p[k + 1] = c.y + ny * rad + t.y * off; p[k + 2] = c.z + nz * rad + t.z * off;
        const q = Math.sqrt(1 - tz * tz); nn[k] = nx * q + t.x * tz; nn[k + 1] = ny * q + t.y * tz; nn[k + 2] = nz * q + t.z * tz; k += 3;
      }
    };
    for (let i = 0; i < n; i++) {
      t.copy(pts[Math.min(n - 1, i + 1)]).sub(pts[Math.max(0, i - 1)]); if (t.lengthSq() < 1e-12) t.set(0, 1, 0); t.normalize();
      const flip = Math.abs(t.z) > .9; u.set(t.y * (flip ? 0 : 1), flip ? t.z : -t.x, flip ? -t.y : 0); if (u.lengthSq() < 1e-8) u.set(1, 0, 0); u.normalize(); w.crossVectors(t, u);
      if (i === 0) for (const c of [.985, .8, .45]) ring(pts[0], r * Math.sqrt(1 - c * c), -r * c, -c);
      ring(pts[i], r, 0, 0);
      if (i === n - 1) for (const c of [.45, .8, .985]) ring(pts[i], r * Math.sqrt(1 - c * c), r * c, c);
    }
    this.g.attributes.position.needsUpdate = this.g.attributes.normal.needsUpdate = true;
  }
}
const _t = V3(), _u = V3(), _w = V3();
function tubeAlong(points, r, material, parent, seg = 8) {
  const m = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), Math.max(8, points.length * 3), r, seg), material, parent);
  for (const p of [points[0], points[points.length - 1]]) mesh(new THREE.SphereGeometry(r, seg, 6), material, parent).position.copy(p);
  return m;
}

/* 몸을 두르는 껍질 한 겹 (유리, 속관) */
class Skin {
  constructor(S, seg, k, material, parent, shadow) {
    this.S = S; this.seg = seg; this.k = k; const n = S.length;
    this.p = new Float32Array(n * seg * 3); this.nn = new Float32Array(n * seg * 3);
    const aS = new Float32Array(n * seg), I = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) { aS[i * seg + j] = S[i]; if (i < n - 1) { const a = i * seg + j, b = i * seg + (j + 1) % seg; I.push(a, b, b + seg, a, b + seg, a + seg); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(this.nn, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aS', new THREE.BufferAttribute(aS, 1)); g.setIndex(I);
    this.g = g; this.m = mesh(g, material, parent, shadow); this.m.frustumCulled = false;
    this.sn = Float32Array.from({ length: seg }, (_, j) => Math.sin(j / seg * TAU)); this.cs = Float32Array.from({ length: seg }, (_, j) => Math.cos(j / seg * TAU));
  }
  update(o) {
    const { S, seg, k, p, nn, sn, cs } = this, n = S.length, F = o.F; let q = 0;
    for (let i = 0; i < n; i++) {
      const s = Math.min(S[i], o.cut); o.frame(s);
      const base = o.radius(s) * (k < 1 && s < 48 ? k * lerp(.9, 1, clamp((s - 40) / 8, 0, 1)) : k), near = o.dentNear(s);
      for (let j = 0; j < seg; j++) {
        const r = Math.max(.02, near ? base * o.dentAt(j / seg * TAU, s) : base) * U, a = sn[j] * r, c = cs[j] * r;
        p[q] = F[0] + F[3] * a + F[9] * c; p[q + 1] = F[1] + F[4] * a + F[10] * c; p[q + 2] = F[2] + F[5] * a + F[11] * c; q += 3;
      }
    }
    q = 0; const row = seg * 3, last = (n - 1) * row;
    for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++, q += 3) {
      const a = i * row + ((j + 1) % seg) * 3, b = i * row + ((j + seg - 1) % seg) * 3, c = q < last ? q + row : q, d = q >= row ? q - row : q;
      const ux = p[a] - p[b], uy = p[a + 1] - p[b + 1], uz = p[a + 2] - p[b + 2], vx = p[c] - p[d], vy = p[c + 1] - p[d + 1], vz = p[c + 2] - p[d + 2];
      let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.sqrt(x * x + y * y + z * z);
      if (l < 1e-9) { x = 0; y = i ? 1 : -1; z = 0; l = 1; }
      nn[q] = x / l; nn[q + 1] = y / l; nn[q + 2] = z / l;
    }
    this.g.attributes.position.needsUpdate = this.g.attributes.normal.needsUpdate = true;
  }
}

/* 몸에 붙는 자국: 금, 구멍, 흘러내리는 빨간 물. 한 번에 그린다. */
const DECAL_MAX = 54, DG = 6;
const crackAtlas = (() => {
  const x = canvasTex(1024, 1024), g = x.g, C = 256;
  const rng = seed => { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6D2B79F5 >>> 0) / 4294967296); };
  g.clearRect(0, 0, 1024, 1024);
  for (let n = 0; n < 16; n++) {
    const R = rng(n * 77 + 5), cx = (n % 4 + .5) * C, cy = ((n >> 2) + .5) * C, hole = n >= 13;
    g.save(); g.beginPath(); g.rect(cx - 126, cy - 126, 252, 252); g.clip();
    if (hole) { // 유리가 떨어져 나간 자리
      const N = 11, P = Array.from({ length: N }, (_, i) => { const a = i / N * TAU, k = i % 2 ? .6 + R() * .2 : .95 + R() * .2; return [cx + Math.cos(a) * 74 * k, cy + Math.sin(a) * 84 * k]; });
      const path = () => { g.beginPath(); P.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p[0], p[1])); g.closePath(); };
      g.lineJoin = 'miter'; path(); g.fillStyle = '#7E1226'; g.fill(); path(); g.lineWidth = 15; g.strokeStyle = '#ffffff'; g.stroke(); path(); g.lineWidth = 5; g.strokeStyle = '#5F6F92'; g.stroke();
      const gr = g.createLinearGradient(cx - 74, cy, cx + 74, cy); gr.addColorStop(0, 'rgba(60,0,16,.65)'); gr.addColorStop(1, 'rgba(240,60,84,.25)'); path(); g.fillStyle = gr; g.fill();
    }
    const arms = hole ? 8 : 6 + (n % 3), rays = [];
    for (let i = 0; i < arms; i++) {
      let a = i / arms * TAU + (R() - .5) * .5, u = hole ? Math.cos(a) * 66 : 0, v = hole ? Math.sin(a) * 76 : 0; const len = hole ? 26 + R() * 20 : 62 + R() * 58, pts = [[u, v]];
      for (let d = 0; d < len;) { const st = 13 + R() * 19; d += st; a += (R() - .5) * .8; u += Math.cos(a) * st; v += Math.sin(a) * st; pts.push([u, v]); if (!hole && R() < .22 && d < len * .8) { const b = a + (R() < .5 ? -1 : 1) * (.6 + R() * .5); rays.push([[u, v], [u + Math.cos(b) * 20, v + Math.sin(b) * 20], [u + Math.cos(b + .3) * 34, v + Math.sin(b + .3) * 34]]); } }
      rays.push(pts); if (!hole) rays[rays.length - 1].main = i;
    }
    const line = (pts, w, c, o = 0) => { g.strokeStyle = c; g.lineWidth = w; g.lineJoin = g.lineCap = 'round'; g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](cx + p[0] + o, cy + p[1] + o)); g.stroke(); };
    if (!hole) {
      const main = rays.filter(r => r.main !== undefined), webs = [];
      for (const q of [1, 2, 3]) main.forEach((A, i) => { const a = A[q], b = main[(i + 1) % main.length][q]; if (a && b && R() < (q === 1 ? .9 : .42)) webs.push([a, [(a[0] + b[0]) / 2 + (R() - .5) * 12, (a[1] + b[1]) / 2 + (R() - .5) * 12], b]); });
      g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); main.forEach((r, i) => { const p = r[1] || r[0]; g[i ? 'lineTo' : 'moveTo'](cx + p[0], cy + p[1]); }); g.closePath(); g.fill();
      for (const w of webs) { line(w, 3.4, 'rgba(255,255,255,.9)', 2.4); line(w, 1.9, '#66769A'); }
    }
    for (const r of rays) { line(r, 5, 'rgba(255,255,255,.95)', 2.6); line(r, 2.7, '#4E5C7C'); if (hole || r.main !== undefined) line(r.slice(0, 3), 4.6, '#4E5C7C'); }
    g.restore();
  }
  x.t.needsUpdate = true; return x.t;
})();
class Decals {
  constructor(parent) {
    const nv = DECAL_MAX * DG * DG, I = [];
    this.pos = new Float32Array(nv * 3); this.uv = new Float32Array(nv * 2); this.lo = new Float32Array(nv * 2); this.st = new Float32Array(nv * 3); this.list = []; this.next = 0;
    for (let d = 0; d < DECAL_MAX; d++) for (let i = 0; i < DG; i++) for (let j = 0; j < DG; j++) {
      const k = d * DG * DG + i * DG + j; this.lo[k * 2] = j / (DG - 1) * 2 - 1; this.lo[k * 2 + 1] = i / (DG - 1) * 2 - 1;
      if (i < DG - 1 && j < DG - 1) I.push(k, k + 1, k + DG + 1, k, k + DG + 1, k + DG);
    }
    const g = this.g = new THREE.BufferGeometry(), A = (n, a, k) => g.setAttribute(n, new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage));
    A('position', this.pos, 3); A('uv', this.uv, 2); A('aL', this.lo, 2); A('aG', this.st, 3); g.setIndex(I); g.setDrawRange(0, 0);
    this.m = mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, uniforms: { uMap: { value: crackAtlas } },
      vertexShader: 'attribute vec2 aL;attribute vec3 aG;varying vec2 vUv;varying vec2 vL;varying vec3 vG;void main(){vUv=uv;vL=aL;vG=aG;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `uniform sampler2D uMap;varying vec2 vUv;varying vec2 vL;varying vec3 vG;
        void main(){
          if(vG.z>.5){ // 흘러내리는 물줄기: 폭 6.4u, 길이 48u 칸에 그린다
            vec2 p=vL*vec2(3.2,24.);float e=24.-48.*vG.x;
            float w=1.15+.35*sin(p.y*.7+vG.z*9.)-.45*smoothstep(e+16.,24.,p.y);
            float a=abs(p.x)-w,b=length(p-vec2(0.,e+2.1))-2.1;if(p.y<e+2.1)a=9.;
            float d=min(a,b),al=smoothstep(.35,-.25,d)*vG.y;if(al<.02||vG.x<.02)discard;
            vec3 c=mix(vec3(.70,.05,.14),vec3(.93,.15,.25),smoothstep(0.,-1.1,d));
            c=mix(c,vec3(1.),smoothstep(.55,.2,length((p-vec2(-.7,e+2.7))*vec2(1.,.75)))*.85);
            gl_FragColor=vec4(c,al);return;
          }
          vec4 t=texture2D(uMap,vUv);float a=t.a*smoothstep(vG.x,vG.x-.14,length(vL))*vG.y;if(a<.02)discard;gl_FragColor=vec4(t.rgb,a);
        }`
    }), parent, false);
    this.m.frustumCulled = false; this.m.renderOrder = 6;
  }
  reset() { this.list = []; this.next = 0; this.g.setDrawRange(0, 0); }
  add(phi, s, size, o = {}) {
    const d = { phi, s, size, hx: 1, cell: o.hole ? 13 + ((Math.random() * 3) | 0) : (Math.random() * 13) | 0, rot: ((Math.random() * 4) | 0) * PI / 2 + rnd(-.4, .4), grow: .12, to: 1.12, a: 1, v: 0, ...o };
    if (this.list.length < DECAL_MAX) { d.i = this.list.length; this.list.push(d); }
    else { do { this.next = (this.next + 1) % DECAL_MAX; } while (this.list[this.next].hole); d.i = this.next; this.list[this.next] = d; }
    const o0 = d.i * DG * DG, cu = d.cell % 4, cv = d.cell >> 2, c = Math.cos(d.rot), q = Math.sin(d.rot);
    for (let k = 0; k < DG * DG; k++) { const x = this.lo[(o0 + k) * 2], y = this.lo[(o0 + k) * 2 + 1], a = x * c - y * q, b = x * q + y * c; this.uv[(o0 + k) * 2] = (cu + .5 + clamp(a, -1, 1) * .488) / 4; this.uv[(o0 + k) * 2 + 1] = 1 - (cv + .5 - clamp(b, -1, 1) * .488) / 4; }
    this.g.attributes.uv.needsUpdate = true; this.g.setDrawRange(0, this.list.length * (DG - 1) * (DG - 1) * 6);
    return d;
  }
  update(o, dt) {
    const { pos, lo, st } = this, out = _t;
    for (const d of this.list) {
      if (d.grow < d.to) d.grow = d.drip ? Math.min(d.to, d.grow + dt * d.v) : damp(d.grow, d.to, d.speed || 26, dt);
      const o0 = d.i * DG * DG;
      for (let k = 0; k < DG * DG; k++) {
        const v = o0 + k, x = lo[v * 2] * (d.drip ? 3.2 : d.size), y = lo[v * 2 + 1] * (d.drip ? 24 : d.size), s = clamp(d.s + y, 1, H - 1);
        const r = Math.max(6, o.radius(s)); o.surf(out, d.phi + x / r, s, d.hole ? .5 : d.drip ? .62 : .36);
        pos[v * 3] = out.x; pos[v * 3 + 1] = out.y; pos[v * 3 + 2] = out.z; st[v * 3] = d.grow; st[v * 3 + 1] = d.a * (s > o.cut - 1 ? 0 : 1); st[v * 3 + 2] = d.drip ? 1 : 0;
      }
    }
    if (this.list.length) this.g.attributes.position.needsUpdate = this.g.attributes.aG.needsUpdate = true;
  }
}

/* ───────── 얼굴 ───────── */
const BROWS = { normal: [[72, 60], [84, 54], [96, 59]], flat: [[72, 60], [84, 60], [96, 60]], up: [[72, 57], [84, 50], [96, 56]], down: [[72, 55], [84, 59], [96, 63]], worried: [[72, 62], [84, 58], [96, 54]], high: [[72, 52], [84, 45], [96, 51]], shock: [[70, 50], [82, 39], [95, 46]] };
const MOUTHS = { // 반너비, 높이, 웃음(가운데 처짐), 기울기, 위로 벌림, 아래로 벌림, 물결
  smile: [6, 181, 2.6, 0, 0, 0, 0], grin: [9.5, 183, 2.2, 0, 0, 10, 0], smirk: [7, 180, 1.6, 2.6, 0, 0, 0], flat: [5.5, 179, 0, 0, 0, 0, 0], sad: [6, 177, -3, 0, 0, 0, 0], wavy: [8, 178, 0, 0, 0, 0, 1.8],
  scream: [6.6, 175, 0, 0, 9, 11, 0], ow: [5, 176, -1, 0, 4, 6, 0], grit: [8.5, 178, -1.2, 0, 2.4, 2.4, 1], wide: [10, 184, 3, 0, 0, 12, 0], squished: [4, 177, -2, 0, 5, 7, 0]
};
const FACES = {
  smile: { lid: 0, brow: 'normal', mouth: 'smile' }, glad: { lid: 0, brow: 'high', mouth: 'grin' }, happy: { mark: 'happy', brow: 'high', mouth: 'grin' },
  mock: { lid: .5, brow: ['flat', 'up'], mouth: 'smirk', look: [.4, -.05] }, side: { lid: .3, brow: ['up', 'flat'], mouth: 'flat', look: [-.8, 0] },
  hurt: { mark: 'squeeze', brow: 'down', mouth: 'grit' }, ow: { mark: 'squeeze', brow: 'worried', mouth: 'ow' }, scream: { mark: 'squeeze', brow: 'worried', mouth: 'scream' },
  shock: { lid: 0, pupil: .45, brow: 'shock', mouth: 'scream' }, dizzy: { lid: .12, pupil: .6, brow: 'worried', mouth: 'wavy', spin: 1 }, strain: { lid: 0, pupil: .36, brow: 'shock', mouth: 'grit' }, star: { mark: 'star', brow: 'shock', mouth: 'wide' }
};
const eyeParts = (() => { // 감은 눈 모양들은 한 번만 만들어 둔다
  const Z = (x, y) => Math.sqrt(Math.max(0, 15.7 * 15.7 - x * x - y * y)) + .5, V = q => q.map(([x, y]) => V3(x, y, Z(x, y)));
  const make = lines => { const g = new THREE.Group(); lines.forEach(q => tubeAlong(V(q), 1.9, M.ink, g)); bake(g); return g.children[0].geometry; };
  const arc = []; for (let i = 0; i <= 10; i++) { const x = lerp(-8, 8, i / 10); arc.push([x, -3 + 5.6 * (1 - (x / 8) ** 2)]); }
  const sq = sd => [[[sd * 7, 6], [sd * 1, 3], [-sd * 5, 0]], [[-sd * 5, 0], [sd * 1, -3], [sd * 7, -6]]];
  const sh = new THREE.Shape(); for (let k = 0; k < 10; k++) { const a = PI / 2 + k * PI / 5, r = k % 2 ? 4.4 : 10.2; sh[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } sh.closePath();
  const star = new THREE.ExtrudeGeometry(sh, { depth: 1.6, bevelEnabled: true, bevelSize: .9, bevelThickness: .9, bevelSegments: 2 }); star.translate(0, 0, 13.4);
  return { squeeze: [make(sq(-1)), make(sq(1))], happy: [make([arc]), make([arc])], star: [star, star] };
})();

/* ───────── 온이 ───────── */
const spring2 = (o, w, z, dt) => { o.vx += (-w * w * o.x - 2 * z * w * o.vx) * dt; o.vz += (-w * w * o.z - 2 * z * w * o.vz) * dt; o.x += o.vx * dt; o.z += o.vz * dt; };
const zero2 = () => ({ x: 0, z: 0, vx: 0, vz: 0 });
const EYE0 = [[-15, 0, 9.5], [15, 0, 9.5]];
class Oni {
  constructor(scene) {
    this.scene = scene; this.root = new THREE.Group(); scene.add(this.root); const R = this.root;
    this.A = new Float64Array(NS * 12); this.F = new Float64Array(12); this.cut = H;
    const S1 = []; for (let i = 0; i <= 13; i++) S1.push(24 - 24 * Math.cos(i / 13 * 2.32)); let s = S1[13]; while (s < 222) { s += 6; S1.push(s); } for (let i = 1; i <= 8; i++) S1.push(230 + 16 * Math.sin(i / 8 * PI / 2));
    this.glass = new Skin(S1, 32, 1, M.glass, R, true); this.glass.m.renderOrder = 5;
    this.milk = new Skin([40, 42, 44, 46, 49, ...S1.filter(v => v > 50)], 24, .93, M.milk, R, false);
    this.bulb = mesh(new THREE.SphereGeometry(20.6 * U, 32, 22), M.bulb, R);
    this.shine = mesh(new THREE.SphereGeometry(U, 16, 12), M.white, R, false); this.shine.scale.set(4.4, 6.8, 1.4);
    this.belly = mesh(new THREE.SphereGeometry(1, 36, 24), M.bulb, R, false); this.bellyShine = mesh(new THREE.SphereGeometry(1, 16, 12), M.white, R, false);
    this.column = new Stroke(24, 12, M.red, R, false);
    const tg = capsuleGeo(.95 * U, 6.6 * U, 6, 3); tg.rotateZ(PI / 2); this.ticks = new THREE.InstancedMesh(tg, M.tick, 8); this.ticks.frustumCulled = false; this.ticks.castShadow = false; R.add(this.ticks);
    this.decals = new Decals(R);
    // 얼굴
    const F = this.face = new THREE.Group(); F.matrixAutoUpdate = false; R.add(F);
    this.eyes = [0, 1].map(i => {
      const E = new THREE.Group(), e = { g: E, i, off: V3(), vel: V3(), sc: 1, vsc: 0, lid: 0, look: [0, 0], pupil: 1, popped: false, pull: null, swell: 0, mark: null, tilt: 0 }; F.add(E);
      mesh(new THREE.SphereGeometry(15, 30, 22), M.eye, E);
      e.G = new THREE.Group(); E.add(e.G);
      e.cap = mesh(new THREE.SphereGeometry(15.22, 28, 10, 0, TAU, 0, Math.asin(6.9 / 15)), M.pupil, e.G, false); e.cap.rotation.x = PI / 2;
      e.glint = mesh(new THREE.SphereGeometry(2.3, 12, 8), M.white, e.G, false); e.glint.scale.z = .5;
      const T = new THREE.Group(); e.L = new THREE.Group(); T.add(e.L); E.add(T); e.T = T;
      mesh(new THREE.SphereGeometry(15.55, 28, 12, 0, TAU, 0, PI / 2), M.lid[i], e.L, false);
      const edge = mesh(new THREE.TorusGeometry(15.5, 1.25, 6, 32, PI), M.ink, e.L, false); edge.rotation.x = PI / 2; e.edge = edge;
      e.marks = {}; for (const k in eyeParts) { const m = e.marks[k] = mesh(eyeParts[k][i], k === 'star' ? M.star : M.ink, E, false); m.visible = false; }
      e.wire = new Stroke(58, 5, M.spring, R, false); e.coil = e.wire.m; e.coil.visible = false;
      e.hole = mesh(new THREE.CircleGeometry(8, 24), M.socket, F, false); e.hole.visible = false;
      return e;
    });
    this.brow = [0, 1].map(i => ({ s: new Stroke(9, 7, M.ink, F, false), c: BROWS.normal.map(p => p.slice()), dy: 0, vdy: 0, rot: 0, gone: false, droop: 0, i }));
    this.mouthG = this.stripGeo(21); this.mouthM = mesh(this.mouthG, M.inkFlat, R, false); this.tongueG = this.stripGeo(13); this.tongueM = mesh(this.tongueG, M.tongue, R, false);
    this.mo = MOUTHS.smile.slice(); this.blush = [-1, 1].map(sd => { const m = mesh(this.discGeo(14), M.blush, R, false); m.renderOrder = 4; m.userData.sd = sd; return m; });
    // 팔
    this.arms = [-1, 1].map((sd, i) => ({ sd, i, line: new Stroke(12, 8, M.arm, R), hand: mesh(new THREE.SphereGeometry(7.4 * U, 20, 14), M.hand, R), p: Array.from({ length: 5 }, () => V3()), o: Array.from({ length: 5 }, () => V3()), limp: 0, dead: false, gone: false, pose: 'rest' }));
    // 정수리가 깨졌을 때의 뾰족한 테두리
    this.crown = new THREE.Group(); R.add(this.crown); this.crown.matrixAutoUpdate = false; this.crown.visible = false;
    { const L = []; for (let i = 0; i < 11; i++) { const a = i / 11 * TAU, w = .3, h = 5 + ((i * 7) % 5) * 2.2, r = 15.4, b = [V3(Math.sin(a - w) * r, 0, Math.cos(a - w) * r), V3(Math.sin(a + w) * r, 0, Math.cos(a + w) * r), V3(Math.sin(a) * (r + h * .22), h, Math.cos(a) * (r + h * .22))]; const g = new THREE.BufferGeometry().setFromPoints(b); g.computeVertexNormals(); L.push({ geo: g, m: new THREE.Matrix4() }); } mesh(mergeGeo(L), M.shard, this.crown, false); const lid = mesh(new THREE.CircleGeometry(14.6, 24), M.red, this.crown, false); lid.rotation.x = -PI / 2; lid.position.y = -3; }
    this.reset(.4);
  }
  stripGeo(n) { const g = new THREE.BufferGeometry(), I = []; g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 6), 3).setUsage(THREE.DynamicDrawUsage)); for (let i = 0; i < n - 1; i++) I.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3); g.setIndex(I); return g; }
  discGeo(n) { const g = new THREE.BufferGeometry(), I = []; g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((n + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage)); for (let i = 0; i < n; i++) I.push(0, i + 1, (i + 1) % n + 1); g.setIndex(I); return g; }

  /* 새 온이로 되돌린다 */
  reset(level) {
    Object.assign(this, { mode: 'stand', x: 0, z: 0, vx: 0, vz: 0, y: 0, vy: 0, yaw: 0, vyaw: 0, tw: 0, vtw: 0, st: 1, vst: 0, crumple: 1, level, level0: level, slosh: 0, vslosh: 0, swell: 0, vswell: 0, cut: H, dmg: 0, stage: 0, frac: 0,
      tilt: zero2(), b1: zero2(), b2: zero2(), loc: Object.assign(zero2(), { at: 120, w: 22 }), bob: zero2(), kinks: [{ at: 78, w: 30, x: 0, z: 0 }, { at: 152, w: 22, x: 0, z: 0 }], nod: { at: 164, w: 13, x: 0, z: 0, t: 3, on: false, to: 0 }, dents: [], sq: { at: 120, k: 0 },
      hitAge: 9, hurtFor: 0, expr: 'smile', exprT: 0, talk: 0, blink: 2, idleT: 0, headRed: 0, rush: 0, shake: 0, faceX: 0, vfaceX: 0, faceS: 1, vfaceS: 0, step: 0, stepN: 0, calm: 'blank', home: 0, limp: 0, dying: null, dead: false, nextCrack: 14, nextHole: 0, vsq: 0, ropeOff: false, slammed: false, drooped: null, gaze: null, mouthX: 0, yawT: 0, headAt: null, headV: null, juggle: 0, bumpAt: -9 });
    for (const e of this.eyes) { e.at = e.wv = e.sock = null; e.snap = 0; e.look = [0, 0]; }
    this.tickOn = Array(8).fill(true); this.decals.reset(); this.crown.visible = false; this.root.visible = true; M.head.value = 0;
    for (const e of this.eyes) { Object.assign(e, { sc: 1, vsc: 0, lid: 0, pupil: 1, popped: false, pull: null, swell: 0, mark: null, gone: false }); e.off.set(0, 0, 0); e.vel.set(0, 0, 0); e.coil.visible = e.hole.visible = false; e.g.visible = true; if (e.g.parent !== this.face) this.face.add(e.g); }
    for (const b of this.brow) Object.assign(b, { gone: false, droop: 0, rot: 0, dy: 0, vdy: 0 }), b.s.m.visible = true;
    for (const a of this.arms) { a.dead = a.gone = a.handGone = false; a.limp = 0; a.pose = 'rest'; a.line.m.visible = a.hand.visible = true; a.fresh = true; }
    for (const m of [this.mouthM, this.tongueM, ...this.blush]) m.visible = true;
    M.lid.forEach(m => { m.color.copy(col('#C6D3E1')); m.userData.rim.copy(col('#7F93AC')); });
  }

  /* ── 가운데 선 ── */
  spine() {
    const A = this.A, st = this.st * this.crumple; let qx = 0, qy = Math.sin(this.yaw / 2), qz = 0, qw = Math.cos(this.yaw / 2), px = 0, py = 0, pz = 0;
    const L = [this.loc, ...this.kinks, this.nod].map(b => { let n = 0; for (let i = 0; i < NS; i++) { const s = (i + .5) * DS; if (s > LO && s < HI) n += Math.exp(-((s - b.at) ** 2) / (2 * b.w * b.w)); } return n ? 1 / n : 0; });
    for (let i = 0; i < NS; i++) {
      const k = i * 12, s = (i + .5) * DS;
      const Yx = 2 * (qx * qy - qw * qz), Yy = 1 - 2 * (qx * qx + qz * qz), Yz = 2 * (qy * qz + qw * qx);
      A[k] = px * U; A[k + 1] = py * U; A[k + 2] = pz * U;
      A[k + 3] = 1 - 2 * (qy * qy + qz * qz); A[k + 4] = 2 * (qx * qy + qw * qz); A[k + 5] = 2 * (qx * qz - qw * qy);
      A[k + 6] = Yx; A[k + 7] = Yy; A[k + 8] = Yz;
      A[k + 9] = 2 * (qx * qz + qw * qy); A[k + 10] = 2 * (qy * qz - qw * qx); A[k + 11] = 1 - 2 * (qx * qx + qy * qy);
      let lx = 0, lz = 0, tw = 0;
      if (s > LO && s < HI) {
        const u = (s - LO) / (HI - LO), f1 = 2 * (1 - u) * DS / (HI - LO), f2 = Math.sin(u * TAU) * PI * DS / (HI - LO);
        lx = this.b1.x * f1 + this.b2.x * f2; lz = this.b1.z * f1 + this.b2.z * f2; tw = this.tw * DS / (HI - LO);
        const B = [this.loc, this.kinks[0], this.kinks[1], this.nod]; for (let q = 0; q < 4; q++) { const b = B[q]; if (b.x || b.z) { const g = Math.exp(-((s - b.at) ** 2) / (2 * b.w * b.w)) * L[q]; lx += b.x * g; lz += b.z * g; } }
      }
      const d = DS * (s < 44 ? 1 : s < 196 ? st : lerp(1, st, .45)); px += Yx * d; py += Yy * d; pz += Yz * d;
      if (lx || lz) { const ax = lz / 2, az = -lx / 2, n = 1 / Math.sqrt(1 + ax * ax + az * az), w = qw, x = qx, y = qy, z = qz; qw = (w - ax * x - az * z) * n; qx = (x + ax * w - az * y) * n; qy = (y - ax * z + az * x) * n; qz = (z + ax * y + az * w) * n; }
      if (tw) { const a = tw / 2, n = 1 / Math.sqrt(1 + a * a), w = qw, x = qx, y = qy, z = qz; qw = (w - y * a) * n; qx = (x - z * a) * n; qy = (y + w * a) * n; qz = (z + x * a) * n; }
    }
    this.wide = 1 / Math.sqrt(clamp(st, .4, 1.6));
  }
  frame(s) { // F = [자리, 오른쪽, 위, 앞]
    const f = clamp(s / DS, 0, NS - 1), i = Math.min(NS - 2, f | 0), t = f - i, a = i * 12, A = this.A, F = this.F;
    for (let k = 0; k < 12; k++) F[k] = A[a + k] + (A[a + 12 + k] - A[a + k]) * t;
    return F;
  }
  bellyR(s) { const b = this.swell; if (b < .02) return 0; const d = (s - 105) / (64 * (.6 + .4 * b)); return Math.abs(d) < 1 ? 58 * b * Math.sqrt(1 - d * d) : 0; }
  wideAt(s) { return s > 46 ? lerp(1, this.wide, smooth(46, 60, s) * lerp(1, .5, smooth(188, 200, s))) : 1; }
  radius(s) {
    let r = tubeR(s) * this.wideAt(s);
    const B = this.bellyR(s); if (B > 0) { const k = 14, h = Math.max(k - Math.abs(B - r), 0) / k; r = Math.max(B, r) + h * h * k * .25; }
    const q = this.sq; if (Math.abs(q.k) > .004) { const d = s - q.at; r *= 1 - q.k * Math.exp(-d * d / 98) + q.k * .42 * (Math.exp(-((d - 27) ** 2) / 250) + Math.exp(-((d + 27) ** 2) / 250)); }
    return r;
  }
  dentNear(s) { for (const d of this.dents) if (Math.abs(s - d.s) < d.w * 2.8) return true; return false; }
  dentAt(phi, s) { let k = 1; for (const d of this.dents) { let p = Math.abs(phi - d.phi) % TAU; if (p > PI) p = TAU - p; const x = p * 16, y = s - d.s; k -= d.k * Math.exp(-(x * x + y * y) / (2 * d.w * d.w)); } return Math.max(.22, k); }
  surf(out, phi, s, lift = 0) { // 몸 겉면의 점 (루트 기준)
    const F = this.frame(s), r = (this.radius(s) * (this.dents.length && this.dentNear(s) ? this.dentAt(phi, s) : 1) + lift) * U, a = Math.sin(phi) * r, c = Math.cos(phi) * r;
    return out.set(F[0] + F[3] * a + F[9] * c, F[1] + F[4] * a + F[10] * c, F[2] + F[5] * a + F[11] * c);
  }
  toWorld(v) { return v.applyMatrix4(this.root.matrixWorld); }
  worldDir(v) { return v.transformDirection(this.root.matrixWorld); }
  reach(phi, s) { // 도구가 실제로 닿는 반지름: 튀어나온 눈까지 친다
    let r = this.radius(s); for (const e of this.eyes) { if (e.popped || e.gone) continue; const d = s - 205; if (Math.abs(d) < 15) r = Math.max(r, EYE0[e.i][0] * Math.sin(phi) + 9.5 * Math.cos(phi) + Math.sqrt(225 - d * d) * .97); } return r;
  }
  pointAt(t) { // 때릴 자리(target)의 지금 월드 좌표
    if (t.eye !== undefined) { const e = this.eyes[t.eye]; return e.g.getWorldPosition(V3()).add(V3(0, 0, .13).applyQuaternion(this.root.quaternion)); }
    if (t.top) { const F = this.frame(Math.min(H, this.cut)); return this.toWorld(V3(F[0], F[1], F[2])); }
    return this.toWorld(this.surf(V3(), t.phi, t.s, this.reach(t.phi, t.s) - this.radius(t.s)));
  }
  normalAt(t) {
    if (t.top) { const F = this.frame(H); return this.worldDir(V3(F[6], F[7], F[8])); }
    const F = this.frame(t.s), a = Math.sin(t.phi || 0), c = Math.cos(t.phi || 0); return this.worldDir(V3(F[3] * a + F[9] * c, F[4] * a + F[10] * c, F[5] * a + F[11] * c));
  }

  /* 화면을 누른 자리에서 가장 가까운 몸의 자리. 몸이 가늘어서 옆을 눌러도 그 높이를 때린다. */
  pick(ray) {
    const o = this.root.worldToLocal(ray.origin.clone()), d = ray.direction.clone().transformDirection(this.root.matrixWorld.clone().invert()); let best = null;
    for (const e of this.eyes) { if (e.gone) continue; const c = this.root.worldToLocal(e.g.getWorldPosition(V3())), b = c.clone().sub(o), t = b.dot(d), dist = b.addScaledVector(d, -t).length(); if (dist < .165 && (!best || dist < best.dist)) best = { eye: e.i, dist, part: 'eye', t }; }
    if (best) { const e = this.eyes[best.eye]; if (!e.popped) Object.assign(best, { phi: best.eye ? .75 : -.75, s: 205 }); else Object.assign(best, { phi: best.eye ? .75 : -.75, s: 196 }); }
    let near = null;
    for (let s = 6; s <= Math.min(240, this.cut); s += 3) {
      const F = this.frame(s), cx = F[0] - o.x, cy = F[1] - o.y, cz = F[2] - o.z, t = cx * d.x + cy * d.y + cz * d.z, px = d.x * t - cx, py = d.y * t - cy, pz = d.z * t - cz, r = this.radius(s) * U, dist = Math.sqrt(px * px + py * py + pz * pz) / Math.max(r, .12);
      if (!near || dist < near.dist) { const side = (px * F[3] + py * F[4] + pz * F[5]) / Math.max(r, .05); near = { s, dist, side, front: F[11] }; }
    }
    if (best && near.dist > .2) return Object.assign(best, { inside: true });
    if (best) return Object.assign(best, { inside: true });
    const k = clamp(near.side, -1, 1), phi = Math.asin(k * .94); return { phi: near.front < 0 ? PI - phi : phi, s: near.s, part: near.s > 184 ? 'head' : near.s < 48 ? 'bulb' : 'body', inside: near.dist < 1.12, miss: near.dist };
  }
}

/* ───────── 움직임 ───────── */
FACES.blank = { lid: 0, brow: 'high', mouth: 'blank' };              // 멀뚱멀뚱
MOUTHS.blank = [3.4, 180, .3, 0, 0, 0, 0];
const W0 = TAU * .82, GRAV = 9.8, COM = .56;                              // 오뚝이 박자, 중력, 무게중심(유리구에서 위로)
const _a = V3(), _b = V3(), _q = Q4(), _ax = V3(), _inv = new THREE.Matrix4();
Object.assign(Oni.prototype, {
  /* 루트를 유리구 가운데 기준으로 놓는다. tilt는 기울어진 쪽과 각도 */
  place() {
    const t = this.tilt, a = Math.hypot(t.x, t.z), R = this.root; if (a > 1e-6) _ax.set(t.z / a, 0, -t.x / a); else _ax.set(1, 0, 0);
    R.quaternion.setFromAxisAngle(_ax, a); const c = this.c || (this.c = V3());
    if (this.mode === 'air') c.copy(this.g).sub(_a.set(0, COM, 0).applyQuaternion(R.quaternion));
    else if (this.mode === 'held') c.copy(this.pivot).sub(_a.set(0, .17, 0).applyQuaternion(R.quaternion));
    else c.set(this.x + RB * U * clamp(t.x, -1.6, 1.6), RB * U + this.y, this.z + RB * U * clamp(t.z, -1.6, 1.6));
    R.position.copy(c).sub(_a.set(0, RB * U, 0).applyQuaternion(R.quaternion)); R.updateMatrixWorld(true);
  },
  lowest() { // 바닥에 제일 가까운 데
    const out = { y: this.c.y - RB * U, x: this.c.x, z: this.c.z, s: 10 };
    for (const [s, r] of [[205, this.eyes[0].popped && this.eyes[1].popped ? .17 : .23], [Math.min(this.cut, 232), .15], [116, .16 + this.bellyR(116) * U * .8]]) { const F = this.frame(s); _b.set(F[0], F[1], F[2]).applyMatrix4(this.root.matrixWorld); if (_b.y - r < out.y) Object.assign(out, { y: _b.y - r, x: _b.x, z: _b.z, s }); }
    return out;
  },
  highest() { // 천장에 제일 가까운 데
    const out = { y: this.c.y + RB * U, x: this.c.x, z: this.c.z, s: 10 };
    for (const [s, r] of [[205, .23], [Math.min(this.cut, 232), .15], [116, .16 + this.bellyR(116) * U * .8]]) { const F = this.frame(s); _b.set(F[0], F[1], F[2]).applyMatrix4(this.root.matrixWorld); if (_b.y + r > out.y) Object.assign(out, { y: _b.y + r, x: _b.x, z: _b.z, s }); }
    return out;
  },
  launch(v, sx, sz = 0) { if (this.mode !== 'air') this.juggle = 0; this.place(); this.g = this.c.clone().add(V3(0, COM, 0).applyQuaternion(this.root.quaternion)); this.mode = 'air'; this.v = v.clone(); this.tilt.vx = sx; this.tilt.vz = sz; this.bounces = 0; this.airT = 0; this.y = this.vy = 0; },
  stand() { // 공중이나 바닥에서 다시 오뚝이로
    const t = this.tilt; this.place(); const c = this.c.clone(); for (const k of ['x', 'z']) { t[k] = Math.atan2(Math.sin(t[k]), Math.cos(t[k])); t[k] = clamp(t[k], -1.5, 1.5); }
    this.mode = 'stand'; this.x = c.x - RB * U * t.x; this.z = c.z - RB * U * t.z; this.y = Math.max(0, c.y - RB * U); this.vy = 0; this.vx = this.vz = 0; this.juggle = 0;
  },
  move(dt, G) {
    const t = this.tilt, pv = t.vx, pz = t.vz;
    if (this.limp > 0) this.limp -= dt;
    if (this.mode === 'stand' || this.mode === 'walk') {
      let n = Math.max(1, Math.ceil(dt * 120)), h = dt / n; const rise = this.limp > 0 ? .10 : 1;
      while (n--) {
        const a = Math.hypot(t.x, t.z), k = a > 1e-4 ? Math.sin(Math.min(a, 1.7)) / a : 1, c = this.limp > 0 ? 5 : 1.5;
        t.vx += (-W0 * W0 * k * t.x * rise - c * t.vx) * h; t.vz += (-W0 * W0 * k * t.z * rise - c * t.vz) * h; t.x += t.vx * h; t.z += t.vz * h;
        if (this.y > 0 || this.vy > 0) { this.vy -= GRAV * h; this.y += this.vy * h; const room = Math.max(0, G.topY - H * U - .12); if (this.y > room && this.vy > 0) { const v = this.vy; this.y = room; if (v > 1.6) G.ceilHit(v); this.vy = -v * .3; } if (this.y <= 0) { const v = -this.vy; this.y = 0; this.juggle = 0; this.vy = v > 1.3 ? v * .28 : 0; if (v > .8) { this.vst -= v * .9; G.landed(v); } } }
      }
      const a = Math.hypot(t.x, t.z), lim = 1.52; // 누울 만큼 넘어가면 바닥에 부딪힌다
      if (a > lim) { const ux = t.x / a, uz = t.z / a, v = t.vx * ux + t.vz * uz; t.x = ux * lim; t.z = uz * lim; if (v > 0) { t.vx -= ux * v * 1.35; t.vz -= uz * v * 1.35; if (v > 2.2) { this.limp = .3; G.floorHit(v * .9); } } }
      this.x += this.vx * dt; this.z += this.vz * dt; const f = Math.exp(-5 * dt); this.vx *= f; this.vz = this.vz * f - this.z * 9 * dt; const wall = Math.max(G.halfW - 1.9, Math.min(G.halfW - .3, 1.1)); if (this.mode === 'stand' && Math.abs(this.x) > wall) { const e = Math.sign(this.x) * wall; this.x = Math.abs(this.x - e) < .03 ? e : this.x + clamp(damp(this.x, e, 16, dt) - this.x, -3.2 * dt, 3.2 * dt); } // 걸어 들어올 때는 화면 밖에서부터 온다. 옆으로 넓은 화면에서는 기울어도 얼굴이 안 나가게 더 안쪽에서 멈춘다
      if (this.mode === 'stand' && Math.abs(this.x) > .16 && a < .2 && Math.abs(t.vx) < .8 && this.hitAge > .9 && !(this.limp > 0)) { this.mode = 'walk'; this.walk = { to: 0, sp: .95 }; }
      if (this.mode === 'walk') this.walking(dt, G);
    } else if (this.mode === 'air') {
      this.airT += dt; let n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
      while (n-- && this.mode === 'air') {
        this.v.y -= GRAV * h; this.g.addScaledVector(this.v, h); t.x += t.vx * h; t.z += t.vz * h; this.g.z = clamp(this.g.z, -.7, .7);
        if (this.home) { if (this.home * this.g.x > G.halfW + 1.9) { G.gone(this); return; } this.place(); continue; }
        const W = G.halfW - .25, sd = Math.sign(this.g.x);
        if (Math.abs(this.g.x) > W && sd * this.v.x > 0) { const v = sd * this.v.x; this.g.x = sd * W; if (v > 1.2) G.wallHit(v, sd); this.v.x = -sd * Math.max(.35, v * .28); t.vx *= -.5; } // 튕겨 나오는 속도는 부딪힌 속도로만 정한다. 맞을 때의 밀림을 섞으면 벽에 붙은 채 위로 솟구친다
        this.place(); const T = this.highest();
        if (T.y > G.topY) { this.g.y -= T.y - G.topY; if (this.v.y > 0) { const v = this.v.y, lever = T.x - this.g.x; if (v > 1.6) G.ceilHit(v, T); this.v.y = -v * .3; t.vx = t.vx * .6 + lever * 2.2 * Math.min(3, v); } this.place(); }
        const L = this.lowest();
        if (L.y < 0) {
          this.g.y -= L.y; const sp = Math.max(0, -this.v.y) + Math.min(3, Math.hypot(t.vx, t.vz) * .16);
          if (this.v.y < 0) { if (sp > 1.4) G.floorHit(sp, L); this.v.y *= -.34; this.v.x *= .62; this.bounces++; const lever = (L.x - this.g.x); t.vx = t.vx * .42 - lever * 3.2 * Math.min(3, sp); t.vz *= .4; }
          if (this.bounces >= 3 || sp < 1.5 || this.airT > 3) { const sx = t.vx; this.stand(); t.vx = clamp(sx, -4, 4); this.limp = Math.abs(t.x) > .9 ? .42 : 0; }
          if (G.hitstop > 0) return;
        }
      }
    } else if (this.mode === 'away') { this.awayT += dt; if (this.awayT > this.awayWait) G.comeBack(this); }
    // 밑동이 움직이면 위쪽은 늦게 따라온다
    if (dt > 0) { this.b1.vx -= clamp(t.vx - pv, -6, 6) * .42; this.b1.vz -= clamp(t.vz - pz, -6, 6) * .42; this.bob.vx -= (t.vx - pv) * .5; this.bob.vz -= (t.vz - pz) * .3; }
  },
  walking(dt, G) { // 뒤뚱뒤뚱: 유리구 끝을 번갈아 디디며 온다
    const w = this.walk, d = w.to - this.x, dir = Math.sign(d) || 1, per = w.per || .34; this.step += dt / per; const n = Math.floor(this.step), f = this.step - n, side = n % 2 ? 1 : -1, sw = Math.sin(PI * f);
    if (Math.abs(d) < .03) { this.x = w.to; this.mode = 'stand'; this.y = 0; this.vy = 0; this.tilt.vx += dir * .9; this.yawT = 0; if (w.done) w.done(); return; }
    this.x += dir * Math.min(Math.abs(d), w.sp * dt * (.35 + 1.3 * sw * sw)); this.y = sw * .05; this.vy = 0;
    this.tilt.x = damp(this.tilt.x, side * .15 * sw + dir * .05, 18, dt); this.tilt.vx = 0; this.tilt.z = damp(this.tilt.z, .03, 8, dt);
    this.yawT = dir * .62 * smooth(0, .5, Math.abs(d)) + side * .26 * sw;
    if (n !== this.stepN) { this.stepN = n; this.vst -= .8; this.b1.vx += side * .5; G.stepSound(this.x); }
  },
  wobble(dt) {
    let n = Math.max(1, Math.ceil(dt * 150)); const h = dt / n, near = Math.round(this.yaw / TAU) * TAU + (this.mode === 'walk' ? this.yawT || 0 : 0);
    if (dt > 0) while (n--) {
      spring2(this.b1, TAU * 2.9, .12, h); spring2(this.b2, TAU * 6.4, .12, h); spring2(this.loc, TAU * 4.4, .17, h); spring2(this.bob, TAU * 2.5, .09, h);
      this.vst += (-700 * (this.st - 1) - 9 * this.vst) * h; this.st += this.vst * h;
      this.vtw += (-430 * this.tw - 7.5 * this.vtw) * h; this.tw += this.vtw * h;
      const fast = Math.abs(this.vyaw) > 9 ? 0 : 1; this.vyaw += (-34 * fast * (this.yaw - near) - (fast ? 5.4 : 1.6) * this.vyaw) * h; this.yaw += this.vyaw * h;
      this.vslosh += (-230 * this.slosh - 3.4 * this.vslosh) * h; this.slosh += this.vslosh * h;
      this.vfaceX += (-900 * this.faceX - 11 * this.vfaceX) * h; this.faceX += this.vfaceX * h; this.vfaceS += (-1100 * (this.faceS - 1) - 12 * this.vfaceS) * h; this.faceS += this.vfaceS * h;
      for (const d of this.dents) { if (d.hold) continue; d.v += (-1500 * d.k - 15 * d.v) * h; d.k += d.v * h; }
    }
    if (this.ropeOff && dt > 0) { this.vsq += (-900 * this.sq.k - 14 * this.vsq) * Math.min(dt, .02); this.sq.k += this.vsq * Math.min(dt, .02); if (Math.abs(this.sq.k) < .004 && Math.abs(this.vsq) < .2) { this.sq.k = 0; this.ropeOff = false; } }
    this.st = clamp(this.st, .5, 1.5); this.tw = clamp(this.tw, -2.4, 2.4); this.faceS = clamp(this.faceS, .55, 1.4); this.faceX = clamp(this.faceX, -9, 9);
    for (const b of [this.b1, this.loc]) { b.x = clamp(b.x, -1.5, 1.5); b.z = clamp(b.z, -1.2, 1.2); }
    this.dents = this.dents.filter(d => d.hold || Math.abs(d.k) > .008 || Math.abs(d.v) > .15);
  },

  /* 겉모습을 지금 상태에 맞춘다 */
  shape(dt, rdt, time) {
    const R = this.root, F = this.F, j = this.shake; let kx = 0, kz = 0;
    { const N = this.nod, still = this.mode === 'stand' && this.hitAge > 2.6 && !this.dying; N.t -= rdt; if (N.t < 0) { N.t = N.on ? rnd(3.2, 6) : rnd(1.1, 1.9); N.on = !N.on; N.to = (Math.random() < .5 ? -1 : 1) * rnd(.13, .20); } N.x = damp(N.x, (still && N.on ? N.to : 0) + (still ? Math.sin(time * 1.5) * .010 : 0), still ? 7 : 16, rdt); }
    if (j > 0) { kx = this.b1.x; kz = this.b1.z; this.b1.x += Math.sin(time * 71) * .035 * j; this.b1.z += Math.cos(time * 63) * .02 * j; }
    this.spine(); if (j > 0) { this.b1.x = kx; this.b1.z = kz; }
    const b = this.swell, open = smooth(.29, .5, b) * 58; M.open.set(open > 1 ? 104 - open : 1, open > 1 ? 104 + open : 0); M.glass.uniforms.uStrip.value = 1 - smooth(.15, .3, b); if (dt > 0) this.rush = damp(this.rush, this.mode === 'held' && Math.cos(this.tilt.x) < -.3 ? 1 : 0, 2.6, dt); M.head.value = Math.max(this.headRed, this.rush); // 거꾸로 들면 빨간 물이 머리로 쏠린다
    this.glass.update(this); this.milk.update(this);
    let f = this.frame(24); this.bulb.position.set(f[0], f[1], f[2]); f = this.frame(33); this.shine.position.set(f[0] + (f[3] * -7.6 + f[9] * 17.6) * U, f[1] + (f[4] * -7.6 + f[10] * 17.6) * U, f[2] + (f[5] * -7.6 + f[11] * 17.6) * U); this.shine.rotation.set(0, -.35 + this.yaw, .42);
    this.belly.visible = this.bellyShine.visible = b > .26;
    if (b > .26) {
      f = this.frame(103); _m4.makeBasis(_a.set(f[3], f[4], f[5]), _b.set(f[6], f[7], f[8]), _t.set(f[9], f[10], f[11])); const B = this.belly, s = this.bellyShine, w = 1 + this.bob.x * .05;
      B.quaternion.setFromRotationMatrix(_m4); const br = this.radius(103); B.position.set(f[0] + f[9] * br * .06 * U, f[1], f[2] + f[11] * br * .06 * U).add(_u.set(this.bob.x, 0, this.bob.z).multiplyScalar(.10)); B.scale.set(br * .76 * U * w, Math.min(50 * b, br * .95) * U / w, br * .78 * U); // 유리 안쪽에 들어앉는 크기: 금은 그 앞에 보인다
      // 배에 비친 흰 빛: 타원 겉면에 딱 붙인다
      const nx = -.46, ny = .50, nz = Math.sqrt(1 - nx * nx - ny * ny); s.position.set(nx * B.scale.x, ny * B.scale.y, nz * B.scale.z); _t.set(nx / B.scale.x, ny / B.scale.y, nz / B.scale.z).normalize(); s.quaternion.copy(B.quaternion).multiply(_q.setFromUnitVectors(_u.set(0, 0, 1), _t)).multiply(new THREE.Quaternion().setFromAxisAngle(_u.set(0, 0, 1), -.42)); s.scale.set(8 * b * U, 15 * b * U, 1.6 * b * U); s.position.applyQuaternion(B.quaternion).add(B.position);
    }
    // 빨간 기둥: 맞을 때마다 출렁인다
    const top = clamp(lerp(46, 172, clamp(this.level, 0, 1) * (1 - this.rush * .8)) + this.slosh * 14, 44, 176), rm = s => (s > 48 ? this.radius(s) : Math.min(tubeR(s) * this.wideAt(s), 24)) * .93 * (s < 48 ? lerp(.9, 1, clamp((s - 40) / 8, 0, 1)) : 1), z42 = rm(42) - 1.5;
    this.column.pts.forEach((p, i) => { const s = lerp(30, top, i / (this.column.n - 1)), z = (s >= 42 ? rm(s) - 1.5 : lerp(5, z42, clamp((s - 28) / 14, 0, 1))) * U; f = this.frame(s); p.set(f[0] + f[9] * z, f[1] + f[10] * z, f[2] + f[11] * z); }); this.column.update(4.7 * U);
    for (let i = 0; i < 8; i++) { const on = this.tickOn[i], s = 136 - i * 12, mid = i % 2 ? 10.3 : 9.2, phi = Math.asin(mid / 14.9), len = i % 2 ? .72 : 1; if (!on) { _m4.makeScale(0, 0, 0); } else { this.surf(_a, phi, s, -1); f = this.frame(s); const c = Math.cos(phi), n = Math.sin(phi); _m4.makeBasis(_b.set((f[3] * c - f[9] * n) * len, (f[4] * c - f[10] * n) * len, (f[5] * c - f[11] * n) * len), _t.set(f[6], f[7], f[8]), _u.set(f[3] * n + f[9] * c, f[4] * n + f[10] * c, f[5] * n + f[11] * c)).setPosition(_a); } this.ticks.setMatrixAt(i, _m4); }
    this.ticks.instanceMatrix.needsUpdate = true;
    if (this.crown.visible) { f = this.frame(this.cut); this.crown.matrix.set(f[3] * U, f[6] * U, f[9] * U, f[0], f[4] * U, f[7] * U, f[10] * U, f[1], f[5] * U, f[8] * U, f[11] * U, f[2], 0, 0, 0, 1); this.crown.matrixWorldNeedsUpdate = true; }
    this.faceUp(dt, rdt, time); this.armsUp(dt); this.decals.update(this, rdt); R.updateMatrixWorld(true);
  },

  setFace(name, t) { this.expr = name; this.exprT = t; },
  faceUp(dt, rdt, time) {
    const T = FACES[this.expr] || FACES.blank, F = this.frame(205), fx = 1 + (1 - this.faceS) * .55; this.exprT -= rdt; if (this.exprT <= 0 && this.expr !== this.calm && this.expr !== 'star') this.setFace(this.calm, 0);
    const X = this.faceX * U; this.face.matrix.set(F[3] * U * fx, F[6] * U * this.faceS, F[9] * U, F[0] + F[3] * X, F[4] * U * fx, F[7] * U * this.faceS, F[10] * U, F[1] + F[4] * X, F[5] * U * fx, F[8] * U * this.faceS, F[11] * U, F[2] + F[5] * X, 0, 0, 0, 1);
    this.face.matrixWorldNeedsUpdate = true; this.face.updateMatrixWorld(true);
    // 머리가 휙 움직인 만큼 눈알이 덜렁거린다
    const now = _a.setFromMatrixPosition(this.face.matrixWorld), H0 = this.headAt || (this.headAt = now.clone()), HV = this.headV || (this.headV = V3());
    const acc = V3(); if (dt > 1e-4) { const v = now.clone().sub(H0).divideScalar(dt).clampLength(0, 14); acc.copy(v).sub(HV).clampLength(0, 9); HV.copy(v); H0.copy(now); }
    this.blink -= rdt; if (this.blink < -.15) this.blink = rnd(1.6, 4.6); const bl = this.blink < 0 ? (this.blink > -.06 ? -this.blink / .06 : 1 - (-this.blink - .06) / .09) : 0;
    const back = _q.setFromRotationMatrix(this.face.matrixWorld).invert(), aL = acc.clone().applyQuaternion(back), sp = T.spin ? time * 9 : 0;
    this.eyes.forEach((e, i) => {
      if (e.gone) return; const E = e.g, sd = i ? 1 : -1, mark = this.exprT > 0 || this.expr === 'star' ? T.mark || null : null;
      if (e.snap > 0) { e.snap -= dt; if (e.snap <= 0 || (e.snap < .3 && e.at && e.at.distanceTo(_t.set(sd * 15, 0, 9.5).applyMatrix4(this.face.matrixWorld)) < .05)) { e.snap = 0; e.off.copy(this.face.worldToLocal(e.at.clone())).sub(_t.set(...EYE0[i])); e.vel.set(0, 0, 0); e.coil.visible = e.hole.visible = false; } }
      if (e.popped || e.pull || e.snap > 0) this.looseEye(e, dt, acc);
      else {
        let n = Math.max(1, Math.ceil(dt * 150)); const h = dt / n; e.vel.addScaledVector(aL, -46 * .35); if (dt > 0) while (n--) { e.vel.addScaledVector(e.off, -1500 * h).multiplyScalar(Math.exp(-13 * h)); e.off.addScaledVector(e.vel, h); }
        e.off.clampLength(0, 11); E.position.set(EYE0[i][0] + e.off.x, EYE0[i][1] + e.off.y, EYE0[i][2] + Math.max(-4, e.off.z)); E.rotation.set(0, 0, 0);
      }
      if (dt > 0) { e.vsc += (-900 * (e.sc - 1) - 13 * e.vsc) * Math.min(dt, .02); e.sc = clamp(e.sc + e.vsc * Math.min(dt, .02), .72, 1.55); } E.scale.set(e.sc / fx * (e.popped ? fx : 1), e.sc / (e.popped ? 1 : 1), e.sc);
      const lidT = mark && mark !== 'star' ? 1 : Math.max(T.lid || 0, bl * (T.pupil ? 0 : 1), e.swell * .62); e.lid = damp(e.lid, lidT, mark ? 60 : e.lid > .9 ? 60 : 32, rdt); if (bl > 0 && !mark) e.lid = Math.max(e.lid, bl);
      e.L.rotation.x = -PI / 2 + e.lid * PI; e.T.rotation.z = -sd * e.swell * .22; e.L.visible = e.lid > .015; e.edge.visible = !mark; for (const k in e.marks) e.marks[k].visible = mark === k && e.lid > (k === 'star' ? -1 : .8);
      e.G.visible = mark !== 'star'; e.pupil = damp(e.pupil, T.pupil || 1, 22, rdt); const p = e.pupil, dz = Math.max(0, Math.sqrt(225 - 47.6 * p * p) + .1 - 13.56);
      e.cap.scale.set(p, 1, p); e.cap.position.z = dz; e.glint.position.set(2.4 * p, 2.8 * p, 14.6 + dz); e.glint.scale.set(Math.sqrt(p), Math.sqrt(p), .5);
      const L = T.look || this.gaze || [0, 0], lx = sp ? Math.cos(sp + i * 2.4) : e.popped ? e.look[0] : L[0], ly = sp ? Math.sin(sp + i * 2.4) : e.popped ? e.look[1] : L[1];
      if (!e.popped) { e.look[0] = damp(e.look[0], lx, 14, rdt); e.look[1] = damp(e.look[1], ly, 14, rdt); }
      e.G.rotation.set(Math.asin(clamp((-e.look[1] * 5.5 + 1.5) / 15, -1, 1)), Math.asin(clamp(e.look[0] * 6.2 / 15, -1, 1)), 0, 'YXZ');
      if (sp) e.G.rotation.set(-ly * .38, lx * .42, 0, 'YXZ');
    });
    // 눈썹
    this.brow.forEach((b, i) => {
      if (b.gone) return; const kind = Array.isArray(T.brow) ? T.brow[i] : T.brow, tg = BROWS[kind] || BROWS.normal, k = 1 - Math.exp(-24 * rdt); b.vdy += (-aL.y * .35 * (dt > 0 ? 1 : 0)) * 9; b.vdy += (-700 * b.dy - 13 * b.vdy) * Math.min(dt, .02); b.dy = clamp(b.dy + b.vdy * Math.min(dt, .02), -7, 9);
      for (let q = 0; q < 3; q++) { b.c[q][0] += (tg[q][0] - b.c[q][0]) * k; b.c[q][1] += (tg[q][1] - b.c[q][1]) * k; }
      b.s.pts.forEach((p, n) => { const t = n / 8, u = 1 - t, c = b.c, x0 = u * u * c[0][0] + 2 * u * t * c[1][0] + t * t * c[2][0], y0 = u * u * c[0][1] + 2 * u * t * c[1][1] + t * t * c[2][1], x = (i ? 200 - x0 : x0) - 100, y = 81 - y0 + b.dy + b.droop * (Math.abs(x) - 16) * .55; p.set(x, y, 20.5 - Math.abs(x) * .12); }); b.s.update(2.35);
    });
    // 입
    const mt = MOUTHS[T.mouth] || MOUTHS.blank, mk = 1 - Math.exp(-30 * rdt); for (let q = 0; q < 7; q++) this.mo[q] += (mt[q] - this.mo[q]) * mk;
    const m = this.mo.slice(); if (this.talk > 0 && !T.mark) { this.talk -= rdt; const w = Math.abs(Math.sin(time * 19)) * .75 + .25 * Math.abs(Math.sin(time * 31)); m[5] = Math.max(m[5] * .4, 1.5 + 7.5 * w); m[0] = Math.max(6, m[0]) - 1.6 * w; }
    m[1] += smooth(.4, .9, this.swell) * 5; const w = m[0], th = 1.5, dx = (this.faceX * .9) + (this.mouthX || 0), PT = this.mouthG.attributes.position, NT = this.mouthG.attributes.normal, TP = this.tongueG.attributes.position, TN = this.tongueG.attributes.normal, r0 = Math.max(10, this.radius(m[1])), edge = [];
    this.mouthX = damp(this.mouthX || 0, 0, 9, dt);
    for (let i = 0; i < 21; i++) { const x = lerp(-(w + th), w + th, i / 20), xi = clamp(x / w, -1, 1), yc = m[1] - m[2] * (1 - xi * xi) + m[3] * xi + m[6] * Math.sin(xi * PI * 2), o = Math.sqrt(Math.max(0, 1 - xi * xi)), en = Math.abs(x) <= w ? 1 : Math.sqrt(Math.max(0, 1 - ((Math.abs(x) - w) / th) ** 2)), a = yc + m[4] * o + th * en, z = yc - m[5] * o - th * en, phi = (x + dx) / r0; edge.push([x, a, z]);
      this.surf(_a, phi, a, .55); PT.setXYZ(i * 2, _a.x, _a.y, _a.z); this.surf(_a, phi, z, .55); PT.setXYZ(i * 2 + 1, _a.x, _a.y, _a.z); const f = this.frame(yc), s = Math.sin(phi), c = Math.cos(phi); for (const q of [0, 1]) NT.setXYZ(i * 2 + q, f[3] * s + f[9] * c, f[4] * s + f[10] * c, f[5] * s + f[11] * c); }
    PT.needsUpdate = NT.needsUpdate = true; const gap = m[4] + m[5]; this.tongueM.visible = gap > 5 && this.mouthM.visible;
    if (this.tongueM.visible) { for (let i = 0; i < 13; i++) { const x = lerp(-w * .62, w * .62, i / 12), e = edge[clamp(Math.round((x + w + th) / (2 * (w + th)) * 20), 0, 20)], o = Math.sqrt(Math.max(0, 1 - (x / (w * .62)) ** 2)), lo = e[2] + th * .9, hi = Math.min(e[1] - th, lo + gap * .42 * o), phi = (x + dx) / r0; this.surf(_a, phi, hi, .85); TP.setXYZ(i * 2, _a.x, _a.y, _a.z); this.surf(_a, phi, lo, .85); TP.setXYZ(i * 2 + 1, _a.x, _a.y, _a.z); const f = this.frame(lo), s = Math.sin(phi), c = Math.cos(phi); for (const q of [0, 1]) TN.setXYZ(i * 2 + q, f[3] * s + f[9] * c, f[4] * s + f[10] * c, f[5] * s + f[11] * c); } TP.needsUpdate = TN.needsUpdate = true; }
    for (const B of this.blush) { const P = B.geometry.attributes.position, cx = B.userData.sd * 11.4 + dx, r = Math.max(10, this.radius(186)); this.surf(_a, cx / r, 186, .5); P.setXYZ(0, _a.x, _a.y, _a.z); for (let i = 0; i < 14; i++) { const a = i / 14 * TAU; this.surf(_a, (cx + Math.cos(a) * 4.6) / r, 186 + Math.sin(a) * 2.8, .5); P.setXYZ(i + 1, _a.x, _a.y, _a.z); } P.needsUpdate = true; }
  },

  /* 빠져나와 용수철에 매달린 눈알, 또는 잡아당기는 눈알 */
  looseEye(e, dt, acc) {
    const sd = e.i ? 1 : -1, sock = _b.set(sd * 11, 0, 13).applyMatrix4(this.face.matrixWorld); const p = e.at || (e.at = sock.clone());
    if (e.pull) { p.copy(e.pull); e.wv = e.wv || V3(); e.wv.set(0, 0, 0); }
    else if (dt > 0) {
      let n = Math.max(1, Math.ceil(dt * 150)); const h = dt / n, v = e.wv || (e.wv = V3());
      while (n--) { const home = e.snap > 0, d = p.clone().sub(home ? _w.set(sd * 15, 0, 9.5).applyMatrix4(this.face.matrixWorld) : sock), l = d.length() || 1e-4, rest = home ? 0 : .26; v.addScaledVector(d, -(home ? 900 : 95) * (l - rest) / l * (l > rest ? 1 : .35) * h); if (!home) v.y -= 7.5 * h; v.multiplyScalar(Math.exp(-(home ? 11 : 2.6) * h)); p.addScaledVector(v, h); }
      if (!(e.snap > 0)) { const lp = this.root.worldToLocal(p.clone()), F = this.frame(clamp(lp.y / U, 20, 220)), rx = lp.x - F[0], rz = lp.z - F[2], r = Math.hypot(rx, rz), lim = (this.radius(clamp(lp.y / U, 20, 220)) + 15.5) * U; if (r < lim) { const k = lim / (r || 1e-3); lp.x = F[0] + rx * k; lp.z = F[2] + rz * k; if (rz < .02) lp.z += .04; p.copy(this.root.localToWorld(lp)); v.multiplyScalar(.985); } }
      if (p.y < .16) { p.y = .16; v.y = Math.abs(v.y) * .5; } const d = p.distanceTo(sock); if (d > .95) p.sub(sock).multiplyScalar(.95 / d).add(sock);
      e.look[0] = clamp(e.look[0] + v.x * dt * 3 - e.look[0] * dt * 1.2, -1.1, 1.1); e.look[1] = clamp(e.look[1] + v.y * dt * 3 - (e.look[1] + .35) * dt * 1.2, -1.1, 1.1);
    }
    e.g.position.copy(this.face.worldToLocal(p.clone())); e.g.rotation.set(0, 0, clamp((p.x - sock.x) * -.9, -.7, .7));
    const a = this.root.worldToLocal(sock.clone()), b = this.root.worldToLocal(p.clone()), d = b.clone().sub(a), l = d.length(); e.coil.visible = l > .06; if (l > .06) { // 용수철: 소켓에서 눈알 뒤까지 감긴 줄
      d.divideScalar(l); const L = Math.max(.02, l - .11), ux = _u.set(d.y, -d.x, 0); if (ux.lengthSq() < 1e-4) ux.set(1, 0, 0); ux.normalize(); const x = ux.x, y = ux.y, z = ux.z, wx = d.y * z - d.z * y, wy = d.z * x - d.x * z, wz = d.x * y - d.y * x, W = e.wire, n = W.n, r = .046 * Math.min(1, .55 + .10 / l);
      for (let i = 0; i < n; i++) { const t = i / (n - 1), an = t * 6.5 * TAU, q = r * Math.min(1, Math.min(t, 1 - t) * 9), c = Math.cos(an) * q, s = Math.sin(an) * q; W.pts[i].set(a.x + d.x * t * L + x * c + wx * s, a.y + d.y * t * L + y * c + wy * s, a.z + d.z * t * L + z * c + wz * s); } W.update(.0125);
    }
    e.hole.visible = true; e.hole.position.set(sd * 10.4, 0, 12.9); e.hole.rotation.y = sd * .72;
  },
  popEye(e, v) { if (e.popped || e.gone) return; e.popped = true; e.pull = null; e.at = e.g.getWorldPosition(V3()); e.wv = v.clone(); e.sc = 1.3; e.look = [rnd(-.6, .6), rnd(-.6, .4)]; },

  /* 팔: 어깨에 매달린 줄. 맞으면 힘없이 휘날리고, 가만있으면 제자리로 온다. */
  armsUp(dt) {
    const L = .128, RW = this.root.matrixWorld;
    for (const a of this.arms) {
      if (a.gone) continue; const r = this.radius(136), P = a.p, O = a.o; this.surf(_a, a.sd * PI / 2, 136, -1.5); _a.applyMatrix4(RW);
      const F = this.frame(136), tx = a.sd * (r + 21) + (this.swell > .4 ? a.sd * 6 : 0), T = _b.set(F[0] + (F[3] * tx + F[6] * -40 + F[9] * 9) * U, F[1] + (F[4] * tx + F[7] * -40 + F[10] * 9) * U, F[2] + (F[5] * tx + F[8] * -40 + F[11] * 9) * U).applyMatrix4(RW);
      if (a.fresh) { a.fresh = false; for (let i = 0; i < 5; i++) { P[i].copy(_a).lerp(T, i / 4); O[i].copy(P[i]); } }
      a.limp = Math.max(0, a.limp - dt); const pull = a.dead ? 0 : (1 - clamp(a.limp / .3, 0, 1));
      if (dt > 0) {
        let n = Math.max(1, Math.ceil(dt * 90)); const h = dt / n;
        while (n--) {
          P[0].copy(_a);
          for (let i = 1; i < 5; i++) { _t.copy(P[i]).sub(O[i]).clampLength(0, .22).multiplyScalar(Math.exp(-(a.dead ? 1.2 : 2.4) * h)); O[i].copy(P[i]); P[i].add(_t); P[i].y -= 8 * h * h; }
          if (pull > 0) { P[4].addScaledVector(_t.copy(T).sub(P[4]), Math.min(1, pull * 11 * h)); P[2].x += a.sd * pull * .22 * h; }
          for (let q = 0; q < 5; q++) for (let i = 1; i < 5; i++) { _t.copy(P[i]).sub(P[i - 1]); const l = _t.length() || 1e-5, k = (l - L) / l; if (i === 1) P[1].addScaledVector(_t, -k); else { P[i].addScaledVector(_t, -k * .5); P[i - 1].addScaledVector(_t, k * .5); } }
          for (let i = 2; i < 5; i++) { if (P[i].y < .075) { P[i].y = .075; O[i].x = lerp(O[i].x, P[i].x, .3); } const l = this.root.worldToLocal(_t.copy(P[i])), s = clamp(l.y / U, 8, 225), f = this.frame(s), dx = l.x - f[0], dz = l.z - f[2], d = Math.hypot(dx, dz), m = (this.radius(s) + (i === 4 ? 7.6 : 3)) * U; if (d < m) { const k = m / (d || 1e-3); l.x = f[0] + (d < 1e-3 ? a.sd * m : dx * k); l.z = f[2] + dz * k; P[i].copy(l.applyMatrix4(RW)); } }
        }
      } else P[0].copy(_a);
      _inv.copy(RW).invert(); const Q = P.map(p => p.clone().applyMatrix4(_inv)), n = a.line.n, q = i => i < 0 ? _u.copy(Q[0]).multiplyScalar(2).sub(Q[1]) : i > 4 ? _u.copy(Q[4]).multiplyScalar(2).sub(Q[3]) : _u.copy(Q[i]); for (let i = 0; i < n; i++) { const t = i / (n - 1) * 4, k = Math.min(3, t | 0), f = t - k, w = [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f * f + 4) / 6, (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6, f ** 3 / 6], o = a.line.pts[i].set(0, 0, 0); for (let j = 0; j < 4; j++) o.addScaledVector(q(k + j - 1), w[j]); } a.line.update(2.75 * U); a.hand.position.copy(Q[4]);
    }
  }
});

/* ───────── 튀는 것들 ───────── */
const G = { time: 0, hitstop: 0, slow: 0, tool: 'hand', attacks: [], queue: [], ptrs: new Map(), halfW: 1, topY: 3.4, viewH: 4, camDist: 6.7, shake: 0, kick: 0, kickDir: V3(), punch: 0, broke: 0, on: false };
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(34, .5, .1, 60);
let ui = null, oni = null;
const _o = new THREE.Object3D(), Y1 = V3(0, 1, 0);

// 물방울: 날아가는 쪽으로 늘어지고, 바닥에 닿으면 자국을 남긴다
class Drops {
  constructor(n) {
    const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12, a = t * PI, r = Math.sin(a) * (t < .5 ? 1 : 1 - (t - .5) * .55), y = -Math.cos(a) * (t < .5 ? 1 : 1 + (t - .5) * 2.6); pts.push(new THREE.Vector2(Math.max(.0001, r), y)); }
    this.m = new THREE.InstancedMesh(new THREE.LatheGeometry(pts, 9), M.drop, n); this.m.frustumCulled = false; this.m.castShadow = false; scene.add(this.m); this.n = n; this.l = []; this.m.count = 0;
  }
  add(p, v, r) { if (this.l.length >= this.n) this.l.shift(); this.l.push({ p: p.clone(), v: v.clone(), r, t: 0 }); }
  update(dt) {
    const L = this.l; let k = 0;
    for (let i = L.length - 1; i >= 0; i--) { const d = L[i]; d.t += dt; d.v.y -= GRAV * dt; d.p.addScaledVector(d.v, dt); if (d.p.y < d.r * .6) { splats.add(d.p.x, d.p.z, d.r * rnd(1.5, 2.9)); if (Math.random() < .16) SFX.drip(clamp(d.p.x, -1, 1)); L.splice(i, 1); } else if (d.t > 3) L.splice(i, 1); }
    for (const d of L) { const sp = d.v.length(), st = 1 + Math.min(1.7, sp * .28), q = d.t < .05 ? d.t / .05 : 1; _o.position.copy(d.p); if (sp > .01) _o.quaternion.setFromUnitVectors(Y1, _a.copy(d.v).multiplyScalar(-1 / sp)); _o.scale.set(d.r * q, d.r * st * q, d.r * q); _o.updateMatrix(); this.m.setMatrixAt(k++, _o.matrix); }
    this.m.count = k; this.m.instanceMatrix.needsUpdate = true;
  }
}
// 바닥 자국
const splatTex = (() => {
  const x = canvasTex(512, 128), g = x.g; let s = 9; const R = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6D2B79F5 >>> 0) / 4294967296);
  for (let n = 0; n < 4; n++) { const cx = n * 128 + 64, blob = (bx, by, r, w) => { const k = 14, P = Array.from({ length: k }, (_, i) => { const a = i / k * TAU, q = r * (1 - w + R() * w * 2); return [bx + Math.cos(a) * q, by + Math.sin(a) * q]; }); g.beginPath(); P.forEach((p, i) => { const q = P[(i + 1) % k], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; if (!i) g.moveTo((P[k - 1][0] + p[0]) / 2, (P[k - 1][1] + p[1]) / 2); g.quadraticCurveTo(p[0], p[1], m[0], m[1]); }); g.closePath(); }; g.fillStyle = '#fff'; blob(cx, 64, 38, .22); g.fill(); for (let i = 0; i < 7; i++) { const a = R() * TAU, d = 42 + R() * 14; blob(cx + Math.cos(a) * d, 64 + Math.sin(a) * d, 2.5 + R() * 5, .2); g.fill(); } }
  x.t.needsUpdate = true; return x.t;
})();
class Splats {
  constructor(n) {
    const geo = new THREE.PlaneGeometry(2, 2); geo.rotateX(-PI / 2); this.aC = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aC', this.aC); this.n = n; this.l = []; this.next = 0;
    this.m = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, uniforms: { uMap: { value: splatTex } },
      vertexShader: 'attribute vec2 aC;varying vec2 vUv;varying float vA;void main(){vUv=vec2((aC.x+uv.x)/4.,uv.y);vA=aC.y;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}',
      fragmentShader: 'uniform sampler2D uMap;varying vec2 vUv;varying float vA;void main(){float a=texture2D(uMap,vUv).a;if(a*vA<.02)discard;gl_FragColor=vec4(mix(vec3(.80,.09,.20),vec3(.95,.25,.34),smoothstep(.75,1.,a)),a*vA);}' }), n);
    this.m.frustumCulled = false; this.m.count = 0; this.m.renderOrder = 1; scene.add(this.m);
  }
  add(x, z, r, life = 26) { // 가까운 자국이 있으면 그걸 키운다
    if (Math.abs(x) > 4 || Math.abs(z) > 3) return; const near = this.l.find(d => d && d.t < d.life * .6 && Math.hypot(d.x - x, d.z - z) < d.r * .8); if (near) { near.to = Math.min(.42, Math.hypot(near.to, r * .75)); near.t = Math.min(near.t, 1); return; }
    const d = { x, z, r: r * .4, to: r, t: 0, life, rot: rnd(0, TAU), c: (Math.random() * 4) | 0 }; if (this.l.length < this.n) this.l.push(d); else { this.l[this.next] = d; this.next = (this.next + 1) % this.n; }
  }
  update(dt) { this.l.forEach((d, i) => { d.t += dt; d.r = damp(d.r, d.to, 9, dt); const a = d.t > d.life ? Math.max(0, 1 - (d.t - d.life) / 2) : 1; _o.position.set(d.x, .004 + i * .00016, d.z); _o.rotation.set(0, d.rot, 0); _o.scale.set(d.r * 1.35, 1, d.r * 1.35); _o.updateMatrix(); this.m.setMatrixAt(i, _o.matrix); this.aC.setXY(i, d.c, a * .92); }); this.m.count = this.l.length; this.m.instanceMatrix.needsUpdate = this.aC.needsUpdate = true; }
}
// 유리 조각
class Shards {
  constructor(n) {
    const g = new THREE.BufferGeometry(), a = [[-.55, -.5, 0], [.6, -.35, 0], [.1, .75, 0]], P = []; const f = (i, j, k) => P.push(...i, ...j, ...k), F = a.map(p => [p[0], p[1], .05]), B = a.map(p => [p[0] * .96, p[1] * .96, -.05]); f(F[0], F[1], F[2]); f(B[0], B[2], B[1]); for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; f(F[i], B[i], B[j]); f(F[i], B[j], F[j]); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals(); this.m = new THREE.InstancedMesh(g, M.shard, n); this.m.frustumCulled = false; this.m.castShadow = true; this.m.count = 0; scene.add(this.m); this.n = n; this.l = [];
  }
  add(p, v, size, life = 9) { if (this.l.length >= this.n) { const i = this.l.findIndex(d => d.rest); this.l.splice(i < 0 ? 0 : i, 1); } this.l.push({ p: p.clone(), v: v.clone(), q: Q4().setFromEuler(new THREE.Euler(rnd(0, 6), rnd(0, 6), rnd(0, 6))), ax: V3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(), w: rnd(6, 22), s: V3(size * rnd(.6, 1.3), size * rnd(.7, 1.6), size * rnd(.7, 1.1)), t: 0, life: life * rnd(.8, 1.25), rest: false, n: 0 }); }
  update(dt) {
    for (let i = this.l.length - 1; i >= 0; i--) { const d = this.l[i]; d.t += dt; if (d.t > d.life) { this.l.splice(i, 1); continue; } if (d.rest) continue; d.v.y -= GRAV * dt; d.p.addScaledVector(d.v, dt); d.q.premultiply(_q.setFromAxisAngle(d.ax, d.w * dt)); if (d.p.y < .012) { d.p.y = .012; const sp = -d.v.y; d.n++; if (sp > 1.6 && Math.random() < .3) SFX.tink(clamp(d.p.x, -1, 1), .55); d.v.y = sp * .3; d.v.x *= .55; d.v.z *= .55; d.w *= .5; if (sp < .7 || d.n > 3) { d.rest = true; const e = new THREE.Euler().setFromQuaternion(d.q, 'YXZ'); d.q.setFromEuler(new THREE.Euler(-PI / 2, 0, e.y)); d.p.y = .008 + (i % 12) * .0011; } } }
    this.l.forEach((d, i) => { const k = d.t > d.life - .5 ? (d.life - d.t) / .5 : 1; _o.position.copy(d.p); _o.quaternion.copy(d.q); _o.scale.copy(d.s).multiplyScalar(Math.max(.001, k)); _o.updateMatrix(); this.m.setMatrixAt(i, _o.matrix); }); this.m.count = this.l.length; this.m.instanceMatrix.needsUpdate = true;
  }
}
// 떨어져 나온 부품: 눈알, 손, 눈썹, 눈금, 팔
const partGeo = (() => {
  const eye = new THREE.Group(); mesh(new THREE.SphereGeometry(.15, 24, 18), M.eye, eye); const cap = mesh(new THREE.SphereGeometry(.1522, 20, 8, 0, TAU, 0, Math.asin(6.9 / 15)), M.pupil, eye); cap.rotation.x = PI / 2; mesh(new THREE.SphereGeometry(.023, 10, 8), M.white, eye).position.set(.024, .028, .146); bake(eye);
  const bow = new THREE.Group(); { const q = []; for (let i = 0; i <= 8; i++) { const x = lerp(-.12, .12, i / 8); q.push(V3(x, .045 * (1 - (x / .12) ** 2), 0)); } tubeAlong(q, .0235, M.ink, bow); } bake(bow);
  const arm = new THREE.Group(); { const q = []; for (let i = 0; i <= 8; i++) q.push(V3(Math.sin(i * .5) * .05, i * .055 - .22, Math.cos(i * .7) * .04)); tubeAlong(q, .0275, M.arm, arm); } bake(arm);
  const hand = new THREE.Group(); mesh(new THREE.SphereGeometry(.074, 18, 12), M.hand, hand); const tick = new THREE.Group(); { const t = mesh(capsuleGeo(.0095, .066, 6, 3), M.tick, tick); t.rotation.z = PI / 2; bake(tick); }
  // 밑동: 깨지고 남은 유리구
  const base = new THREE.Group(); { mesh(new THREE.SphereGeometry(.206, 26, 18), M.bulb, base); const L = []; for (let i = 0; i < 9; i++) { const a = i / 9 * TAU, w = .36, r = .165, h = .06 + (i * 5 % 4) * .035, y = .13; const g = new THREE.BufferGeometry().setFromPoints([V3(Math.sin(a - w) * r, y, Math.cos(a - w) * r), V3(Math.sin(a + w) * r, y, Math.cos(a + w) * r), V3(Math.sin(a) * r * 1.12, y + h, Math.cos(a) * r * 1.12)]); g.computeVertexNormals(); L.push({ geo: g, m: new THREE.Matrix4() }); } mesh(mergeGeo(L), M.shard, base); const sh = mesh(new THREE.SphereGeometry(.01, 12, 8), M.white, base, false); sh.scale.set(4.4, 6.8, 1.4); sh.position.set(-.076, .09, .176); sh.rotation.set(0, -.35, .42); }
  return { eye: [eye, .15], brow: [bow, .03], arm: [arm, .04], hand: [hand, .074], tick: [tick, .012], base: [base, .206] };
})();
class Junk {
  constructor() { this.l = []; }
  add(kind, p, v, o = {}) { if (this.l.length > 46) { const i = this.l.findIndex(d => d.rest); this.drop(i < 0 ? 0 : i); } const [src, r] = partGeo[kind], g = src.clone(); g.position.copy(p); if (o.q) g.quaternion.copy(o.q); if (o.flip) g.scale.x = -1; scene.add(g); const d = { g, kind, v: v.clone(), w: V3(rnd(-9, 9), rnd(-5, 5), rnd(-9, 9)), r, t: 0, life: o.life || 16, rest: false, b: kind === 'eye' ? .62 : kind === 'hand' ? .55 : .34, sound: o.sound }; this.l.push(d); return d; }
  drop(i) { scene.remove(this.l[i].g); this.l.splice(i, 1); }
  update(dt) {
    for (let i = this.l.length - 1; i >= 0; i--) {
      const d = this.l[i], g = d.g; d.t += dt; if (d.t > d.life) { this.drop(i); continue; } if (d.t > d.life - .5) g.scale.setScalar(Math.max(.01, (d.life - d.t) / .5)); if (d.rest) continue;
      d.v.y -= GRAV * dt; g.position.addScaledVector(d.v, dt); const w = d.w.length(); if (w > .01) g.quaternion.premultiply(_q.setFromAxisAngle(_a.copy(d.w).divideScalar(w), w * dt)); const W = G.halfW + .3; if (Math.abs(g.position.x) > W && g.position.x * d.v.x > 0) d.v.x *= -.4;
      const round = d.kind === 'eye' || d.kind === 'hand' || d.kind === 'base';
      if (g.position.y < d.r) { const sp = -d.v.y; g.position.y = d.r; if (sp > .7) { if (d.kind === 'eye') SFX.plop(clamp(g.position.x, -1, 1)); else if (d.kind === 'base') SFX.floorCrash(clamp(g.position.x, -1, 1), true); else SFX.tink(clamp(g.position.x, -1, 1), .4); } d.v.y = sp > .5 ? sp * d.b : 0; const f = round ? Math.exp(-1.6 * dt) : .6; if (round && sp <= .5) { d.v.x *= f; d.v.z *= f; d.w.set(d.v.z / d.r, 0, -d.v.x / d.r); } else { d.v.x *= .72; d.v.z *= .72; if (round) d.w.set(d.v.z / d.r, 0, -d.v.x / d.r); else d.w.multiplyScalar(.5); } if (sp < .5 && Math.hypot(d.v.x, d.v.z) < .05) { d.rest = true; if (!round && d.kind !== 'arm') { const e = new THREE.Euler().setFromQuaternion(g.quaternion, 'YXZ'); g.quaternion.setFromEuler(new THREE.Euler(-PI / 2, 0, e.y)); } } }
    }
  }
  clear() { while (this.l.length) this.drop(0); }
}
// 번쩍 별과 먼지
const burstTex = (() => { const t = canvasTex(256, 256), g = t.g; g.translate(128, 128); g.fillStyle = '#fff3a6'; g.strokeStyle = INKC; g.lineWidth = 9; g.lineJoin = 'round'; g.beginPath(); for (let i = 0; i < 24; i++) { const a = i / 24 * TAU, r = i % 2 ? 58 : 118 - (i % 4) * 14; g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.stroke(); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 38, 0, 7); g.fill(); return t.t; })();
const puffTex = (() => { const t = canvasTex(64, 64), g = t.g, r = g.createRadialGradient(32, 32, 0, 32, 32, 30); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.6, 'rgba(255,250,252,.8)'); r.addColorStop(1, 'rgba(255,250,252,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return t.t; })();
const flashes = [], spritePool = { burst: [], puff: [] };
function sprite(kind) { const s = spritePool[kind].pop() || new THREE.Sprite(new THREE.SpriteMaterial(kind === 'burst' ? { map: burstTex, transparent: true, depthTest: false } : { map: puffTex, transparent: true, depthWrite: false })); s.renderOrder = kind === 'burst' ? 10 : 7; s.material.opacity = 1; scene.add(s); return s; }
function flash(p, size) { if (flashes.length > 40) return; const s = sprite('burst'); s.position.copy(p); s.material.rotation = rnd(0, 6); s.scale.setScalar(size * .6); flashes.push({ s, kind: 'burst', t: 0, size }); }
function puff(p, n, spread = .6, size = .28) { for (let i = 0; i < n && flashes.length < 40; i++) { const s = sprite('puff'); s.position.copy(p).add(V3(rnd(-.1, .1), .05, rnd(-.1, .1))); s.scale.setScalar(size * .4); flashes.push({ s, kind: 'puff', t: 0, size: size * rnd(.7, 1.3), v: V3(rnd(-1, 1) * spread, rnd(.1, .5), rnd(-.3, .6) * spread) }); } }
function updateFlashes(dt) { for (let i = flashes.length - 1; i >= 0; i--) { const f = flashes[i]; f.t += dt; const D = f.v ? .75 : .15, t = f.t / D; if (t >= 1) { scene.remove(f.s); spritePool[f.kind].push(f.s); flashes.splice(i, 1); continue; } if (f.v) { f.s.position.addScaledVector(f.v, dt); f.s.scale.setScalar(f.size * (1 + t * 2)); f.s.material.opacity = 1 - t; } else { f.s.scale.setScalar(f.size * (.6 + t * .8)); f.s.material.opacity = 1 - t * t; } } }

let drops, splats, shards, junk;
function spray(p, dir, n, spread, speed, r = .022) { for (let i = 0; i < n; i++) { const v = dir.clone().normalize().add(V3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(spread * .5)).normalize().multiplyScalar(speed * rnd(.45, 1.15)); v.y += rnd(.2, 1.1); drops.add(p, v, r * rnd(.55, 1.45)); } }
function chips(p, dir, n, speed = 2, size = .045) { for (let i = 0; i < n; i++) { const v = dir.clone().add(V3(rnd(-.9, .9), rnd(-.4, .9), rnd(-.5, .9))).normalize().multiplyScalar(speed * rnd(.4, 1.1)); v.y += rnd(.5, 1.6); shards.add(p, v, size * rnd(.6, 1.4), 7); } }

/* ───────── 화면 좌표 ───────── */
const ray = new THREE.Raycaster();
const toScreen = v => { _a.copy(v).project(camera); return [(_a.x * .5 + .5) * G.w, (-_a.y * .5 + .5) * G.h]; };
function rayAt(x, y) { ray.setFromCamera({ x: x / G.w * 2 - 1, y: -(y / G.h) * 2 + 1 }, camera); return ray.ray; }
function planePoint(x, y, z) { const r = rayAt(x, y), t = (z - r.origin.z) / r.direction.z; return r.origin.clone().addScaledVector(r.direction, t); }
const worldPerPx = () => G.viewNow / G.h;
function camRest(side, low = -.9) { const d = 2.7, w = Math.min(1.25, G.w / G.h + .55); return camera.position.clone().add(V3(side * d * .32 * w, low * d * .62, -d)); } // 화면 아래 모서리 바깥
function shakeCam(a) { G.shake = Math.min(.16, G.shake + a); }

/* ───────── 맞기 ───────── */
const HP = 1000;                 // 맨손 잽 천 대만큼 맞아야 깨진다
const WEIGHT = { jab: 1, hook: 1.6, upper: 1.9, chop: 1.5, slap: .9, flick: 1.6, hammer: 1.95, pan: 1.9, bat: 2.2, full: 20, chair: 7.6, ground: 1.7, slam: 3.4, brick: 1.24, rope: 1.36, squeeze: .8, toy: .3, eye: .9 };
const POP = { jab: ['퍽!', '팍!', '퍼억!'], hook: ['빡!', '뻐억!'], upper: ['쾅!', '뻑!'], chop: ['쿵!', '빠악!'], slap: ['짝!', '찰싹!'], flick: ['딱!', '따악!'], hammer: ['빠각!', '뻑!', '빡!'], pan: ['깡!', '깡!!'], bat: ['빠악!', '뻐억!'], full: ['콰아앙!!'], rope: ['촥!', '쨕!'], chair: ['쾅!!', '콰앙!'], ground: ['쿵!', '쿠당!'], slam: ['쿵!!', '쿠당탕!'], brick: ['빠각!', '퍽!'], eye: ['뽀잉!'] };
const POPC = { jab: '#ffd23f', hook: '#ffd23f', upper: '#ff6b6b', chop: '#ff9d2e', slap: '#ff8fb1', flick: '#8fd0ff', hammer: '#ffe27a', pan: '#d7ebff', bat: '#ffc97d', full: '#ffdf72', rope: '#ff9a7a', chair: '#b7e5ef', ground: '#ffe27a', slam: '#ffd23f', brick: '#efab75', eye: '#c9f0ff' };
const buzz = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };
const EVENTS = [[.07, 'tick'], [.10, 'droop'], [.15, 'tick'], [.18, 'lid'], [.23, 'tick'], [.30, 'eye'], [.31, 'tick'], [.38, 'arm'], [.39, 'tick'], [.44, 'brow'], [.47, 'tick'], [.55, 'tick'], [.57, 'eye'], [.61, 'brow'], [.63, 'tick'], [.69, 'top'], [.77, 'hand'], [1, 'burst']];

/* h: { t 맞은 자리, f 힘의 방향(월드), P 세기, k 종류(위 표의 이름), side, point, glance } */
function applyHit(h) {
  const o = oni; if (!o || o.dead || o.mode === 'away' || o.dying) return false;
  const P = clamp(h.P, .05, 3), t = h.t, s = t.top ? H - 4 : t.s, f = h.f, hz = Math.hypot(f.x, f.z), head = t.top ? 0 : smooth(158, 200, s), up = s / H, soft = h.k === 'toy', down = f.y < -.35, rise = f.y > .35;
  let point = h.point || o.pointAt(t); const pan = clamp(point.x, -1, 1), worn = o.frac;
  G.last = G.time; o.hitAge = 0; if (o.mode === 'walk' && !soft) { o.mode = 'stand'; o.y = 0; o.yawT = 0; }
  const back = _q.setFromRotationMatrix(o.face.matrixWorld).invert().clone(), fL = f.clone().applyQuaternion(back);
  if (!soft) {
    // 맞은 순간의 모양을 먼저 만들고 나서 시간을 멈춘다: 몸통은 맞은 데가 꺾이고, 머리는 통째로 밀린다
    const A = (.20 + .23 * P) * hz, kl = lerp(-2.0, 1.1, head), kb = lerp(1, -.2, head), T = o.tilt;
    if (!t.top) { o.loc.at = clamp(lerp(s, 156, head), 66, 166); o.loc.w = lerp(15, 22, head); }
    o.loc.x += f.x * A * kl; o.loc.z += f.z * A * kl * .8; o.b1.x += f.x * A * kb; o.b1.z += f.z * A * kb * .8; o.b2.vx += f.x * P * 5; o.b2.vz += f.z * P * 3;
    const own = h.k !== 'ground' && h.k !== 'slam', aloft = o.mode === 'air' || o.y > .05, lift = own ? Math.max(0, 1 - o.juggle * .1) : 1; if (own && aloft) o.juggle++;
    if (o.mode === 'stand') { const w = .35 + 1.15 * up; T.vx = clamp(T.vx + f.x * P * w * 1.5 * G.leanK, -9, 9); T.vz = clamp(T.vz + f.z * P * w * 1.15, -7, 7); o.vx += f.x * P * .42; o.vz += f.z * P * .25; if (rise && !h.bump) { o.vy = Math.max(o.vy, (1.1 + .85 * P) * lift); o.y = Math.max(o.y, .001); } }
    else if (o.mode === 'air') { if (!h.bump) { o.v.x += f.x * P * 1.6; o.v.y = lerp(o.v.y, Math.max(o.v.y, 0), lift) + (rise ? 2.6 : 1.2) * P * .8 * lift; } T.vx = clamp(T.vx + f.x * P * 2.2 * (up - .3), -14, 14); }
    if (down) { o.st = Math.min(o.st, 1 - (t.top ? .15 : .06) * Math.pow(P, .8) - (t.top ? .07 : 0)); o.vst -= P * (t.top ? 3 : 1.2); } else if (rise) { o.st = Math.max(o.st, 1 + .07 * P); o.vst += 1.5 * P; } else o.vst -= .5 * P;
    const n = h.n || o.normalAt(t), tq = n.z * f.x - n.x * f.z, spin = h.k === 'slap' ? 1.9 : h.k === 'hook' ? 1.35 : 1;
    o.tw = clamp(o.tw + tq * .34 * P * spin, -1.3, 1.3); o.vtw += tq * 5 * P * spin; o.vyaw = clamp(o.vyaw + tq * 2.7 * P * spin, -20, 20);
    if (!t.top && t.eye === undefined) { const w = h.k === 'pan' ? 24 : h.k === 'chair' ? 26 : h.k === 'bat' || h.k === 'full' ? 15 : h.k === 'rope' || h.k === 'flick' ? 7 : 12; o.dents.push({ phi: t.phi, s, k: Math.min(.52, .22 + .13 * P), v: 0, w }); if (o.dents.length > 3) o.dents.shift(); }
    o.vslosh += (down ? 17 : 10) * P * .5; o.bob.vx += f.x * P * 5; o.bob.vz += f.z * P * 4;
  }
  // 얼굴
  const near = s > 150, c = o.face.worldToLocal(point.clone());
  if (!soft) {
    if (near) { o.vfaceX += fL.x * 150 * Math.sqrt(P); o.mouthX = clamp((o.mouthX || 0) + fL.x * 4.5 * Math.sqrt(P), -6, 6); o.faceS = down && t.top ? Math.min(o.faceS, 1 - .17 * Math.pow(P, .6)) : o.faceS - .05 * P; }
    for (const e of o.eyes) {
      if (e.gone) continue; if (e.popped) { e.wv && e.wv.add(f.clone().multiplyScalar(P * rnd(1, 2))).add(V3(rnd(-1, 1), rnd(0, 1.4), rnd(0, 1)).multiplyScalar(P * .8)); continue; }
      const d = Math.hypot(c.x - EYE0[e.i][0], c.y), k = Math.exp(-((d / 25) ** 2)); e.vel.addScaledVector(fL, (90 + 110 * P) * (.35 + k)); if (near && k > .35) { e.off.addScaledVector(fL, 5 * k); e.sc = lerp(1, .80, k); e.vsc = 5 * P; } else e.vsc += (near ? 5 : 3) * P;
    }
    for (const b of o.brow) b.vdy += (down ? -90 : 90) * (.5 + .5 * P);
    for (const a of o.arms) { a.limp = Math.max(a.limp, .34 + P * .10); for (let i = 1; i < 5; i++) a.o[i].addScaledVector(f, -(.006 + .011 * P) * i / 4 * rnd(.6, 1.3)).y -= rnd(0, .012) * P * i / 4; }
    const F = P >= 1.9 ? 'shock' : P >= 1.25 ? pick(['scream', 'shock', 'ow']) : pick(['hurt', 'ow', 'hurt']); o.setFace(F, .045 + .06 * P); o.blink = 1; // 멈춘 순간에 이미 찡그린 얼굴이 되어 있게
    if (FACES[F].mark) for (const e of o.eyes) if (!e.gone) e.lid = 1; const mm = MOUTHS[FACES[F].mouth]; for (let q = 0; q < 7; q++) o.mo[q] = lerp(o.mo[q], mm[q], .8);
  }
  if (!h.point && !soft || t.top) { o.place(); o.shape(0, 0, G.time); point = o.pointAt(t); }   // 찌그러진 뒤의 자리에서 번쩍이게
  // 소리
  if (!soft) SFX.impactDuck();
  ({ slap: () => SFX.slap(pan, Math.min(1.4, P)), flick: () => SFX.flick(P, pan), hammer: () => SFX.hammer(pan, P), pan: () => SFX.pan(pan, P, !!h.glance), bat: () => SFX.bat(pan, P), full: () => SFX.batFull(pan), rope: () => SFX.rope(pan, P), chair: () => SFX.chairCrash(pan, P), ground: () => SFX.floorCrash(pan, false), slam: () => SFX.slam(pan), brick: () => SFX.brickImpact(pan), eye: () => {}, toy: () => {}, squeeze: () => {} }[h.k] || (() => SFX.punch(P, pan)))();
  if (!soft && !['chair', 'full', 'slam', 'eye', 'squeeze'].includes(h.k)) SFX.tok(pan, up, clamp(worn, 0, 1));
  // 화면
  if (!soft) {
    const big = Math.min(P, 2.6), stop = h.k === 'jab' || h.k === 'slap' ? .040 : h.k === 'hammer' ? .044 + big * .022 : h.k === 'pan' ? .053 + big * .025 : h.k === 'bat' ? .055 + big * .024 : h.k === 'full' ? .135 : h.k === 'chair' || h.k === 'slam' ? .105 : h.k === 'rope' || h.k === 'squeeze' ? .03 : .034 + big * .026;
    G.hitstop = Math.max(G.hitstop, stop); G.kick = .018 + .022 * P; G.kickDir.copy(f); if (P > 1.2) shakeCam(.012 + .016 * P); buzz(P > 1.8 ? 26 : P > 1.1 ? 14 : 7);
    if (h.k !== 'squeeze') { flash(point, .17 + .11 * P); ui.pop(popWord(h.k), point, POPC[h.k] || '#ffd23f', 24 + P * 11 + (h.k === 'full' ? 14 : 0), h.side || Math.sign(-f.x) || 1); }
  }
  // 닳아 가는 정도
  o.dmg += WEIGHT[h.k] * (h.w || 1); o.frac = clamp(o.dmg / HP, 0, 1); wear(o, h, point, s);
  talkOnHit(P, h.k);
  return true;
}

/* 금과 물줄기가 한군데에 뭉치지 않게, 맞은 자리에서 가까운 빈 데를 찾는다. 입은 가리지 않는다 */
function roomy(list, phi, at, gs, gp, lo, hi, mouth) {
  let best = null, bv = 1e9;
  for (let i = 0; i < 18; i++) {
    const q = i / 17; let p = clamp(phi + rnd(-1, 1) * (.22 + 1.9 * q), -2.1, 2.1), s = clamp(at + rnd(-1, 1) * (6 + 88 * q), lo, hi), v = 0; if (mouth && s > 164 && s < 200 && Math.abs(p) < .9) s = s < 182 ? 156 : 214;
    v = Math.abs(s - at) * .011 + Math.abs(p - phi) * .16; for (const d of list) { const m = ((d.s - s) / gs) ** 2 + ((d.phi - p) / gp) ** 2; if (m < 1) v += (1 - m) * 1.5; }
    if (v < bv) { bv = v; best = [p, s]; }
  }
  return best;
}
/* 맞을수록 금이 가고, 하나씩 떨어지고, 붓고, 물이 샌다 */
function wear(o, h, point, s) {
  const f = o.frac, P = h.P, soft = h.k === 'toy', dir = h.f.clone();
  o.level = lerp(o.level0, 1, Math.pow(f, .9)); o.swell = Math.max(o.swell, f < .40 ? 0 : lerp(.20, .90, smooth(.40, .97, f))); o.crumple = 1 - .10 * smooth(.25, 1, f); o.shake = smooth(.80, 1, f); o.headRed = smooth(.86, 1, f);
  if (f > .2 && !soft) { // 꺾인 채로 남되 얼굴은 화면 안에 있게
    const [a, b] = o.kinks, k = s > 125 ? b : a; k.x += dir.x * P * .022; k.z = clamp(k.z + dir.z * P * .008, -.28, .28); a.x = clamp(a.x * (1 - .012 * P), -.32, .32); b.x = clamp(b.x * (1 - .016 * P), -.70, .70);
    const X = Math.abs(1.27 * Math.sin(a.x) + .53 * Math.sin(a.x + b.x)); if (X > .5) { a.x *= .5 / X; b.x *= .5 / X; }
  }
  const phi = h.t.top ? rnd(-1, 1) : h.t.phi || 0, at = h.t.top ? rnd(214, 230) : clamp(s, 10, 236), list = o.decals.list;
  if (o.dmg >= o.nextCrack && !soft) {
    o.nextCrack = o.dmg + 32; const big = P > 1.6, C = roomy(list.filter(d => !d.drip && !d.hole), phi, at, 24, 1.1, 12, 232, true); o.decals.add(C[0], C[1], 9 + rnd(0, 5) + f * 5 + (big ? 3 : 0), { grow: .1 }); SFX.crack(clamp(point.x, -1, 1), big ? 1 : 0); chips(point, dir.clone().negate(), big ? 5 : 3, 1.7, .032);
    const dr = list.filter(d => d.drip); if (f > .10 && dr.length < 15 && Math.random() < .6) { const D = roomy(dr, phi, clamp(at, 56, 226) - 24, 34, .42, 30, 204, false); o.decals.add(D[0], D[1], 3, { drip: true, grow: .02, to: rnd(.22, .85), v: rnd(.10, .30), rot: 0 }); }
    if (f > .5 && o.dmg > o.nextHole) { o.nextHole = o.dmg + 85; const L = roomy(list.filter(d => d.hole), phi, clamp(at, 60, 176), 40, 1.1, 60, 176, true); o.decals.add(L[0], L[1], rnd(8, 11), { hole: true, grow: .5, to: 1.3 }); chips(point, dir.clone().negate(), 7, 2.2, .05); }
  } else if (!soft && list.length) { // 이미 난 금이 더 벌어진다
    let n = null, m = 99; for (const d of list) { if (d.drip || d.hole) continue; const q = Math.abs(d.s - at) + Math.abs(d.phi - phi) * 16; if (q < m) { m = q; n = d; } } if (n && m < 26) { n.most = n.most || Math.min(23, n.size * 1.35); n.size = Math.min(n.most, n.size + .4 * P); }
  }
  if (!soft && f > .06) { const n = Math.round(P * (.6 + f * 7) * rnd(.6, 1.3)); if (n) { spray(point, dir.clone().multiplyScalar(-.6).add(V3(dir.x * .9, .35, .5)), Math.min(14, n), 1.3, 1.6 + P * .9, .017 + f * .010); if (n > 3 && Math.random() < .5) SFX.squirt(clamp(point.x, -1, 1), Math.min(1.5, .4 + f)); } if (f > .25 && Math.random() < .5) chips(point, dir.clone().negate(), 1 + (P > 1.5 ? 2 : 0), 1.8, .03); }
  if (o.crown.visible && !soft) gush(o, Math.round(3 + P * 3));
  if (f > .35 && P > 1.7 && Math.random() < .35) ui.splash(1);
  while (EVENTS[o.stage] && f >= EVENTS[o.stage][0]) happen(o, EVENTS[o.stage++][1], h);
}
function gush(o, n) { const F = o.frame(o.cut), p = o.toWorld(V3(F[0], F[1], F[2])), u = o.worldDir(V3(F[6], F[7], F[8])); spray(p, u, n, .8, 2.7, .024); }
function happen(o, what, h) {
  const f = h.f, pan = clamp(o.c.x, -1, 1), at = v => o.toWorld(v);
  if (what === 'tick') { const i = o.tickOn.lastIndexOf(true); if (i < 0) return; const k = [3, 0, 5, 2, 7, 4, 1, 6].find(q => o.tickOn[q]); o.tickOn[k] = false; const p = at(o.surf(V3(), .66, 136 - k * 12, 1)); junk.add('tick', p, V3(rnd(.4, 1.5), rnd(1.2, 2.4), rnd(.5, 1.4)), { life: 12 }); SFX.tink(pan, .8); }
  else if (what === 'droop') { o.brow[h.side < 0 ? 0 : 1].droop = -.8; o.drooped = h.side < 0 ? 0 : 1; }
  else if (what === 'lid') { const e = o.eyes[h.side < 0 ? 0 : 1]; e.swell = .8; M.lid[e.i].color.copy(col('#B79BD0')); M.lid[e.i].userData.rim.copy(col('#7D5A9C')); }
  else if (what === 'eye') { const e = o.eyes.filter(e => !e.popped).sort((a, b) => a.swell - b.swell)[0]; if (!e) return; o.popEye(e, V3((e.i ? 1 : -1) * 2.4 + f.x * 1.5, 1.6, 2.2)); SFX.eyePop(pan); spray(e.at, V3((e.i ? 1 : -1) * .7, .3, .8), 9, 1.1, 2.2, .022); ui.pop(popWord('뽕!'), e.at, '#c9f0ff', 40, e.i ? 1 : -1); }
  else if (what === 'arm') { const a = o.arms[h.side < 0 ? 0 : 1]; a.dead = true; SFX.plop(pan); }
  else if (what === 'brow') { const b = o.brow.find((b, i) => !b.gone && i === (o.drooped ?? 1)) || o.brow.find(b => !b.gone); if (!b) return; b.gone = true; b.s.m.visible = false; const p = o.face.localToWorld(V3(b.i ? 16 : -16, 26, 20)); junk.add('brow', p, V3((b.i ? 1 : -1) * rnd(.6, 1.4), rnd(1, 2), rnd(.6, 1.3)), { flip: !!b.i }); SFX.plop(pan); }
  else if (what === 'top') { const F = o.frame(H - 3), p = at(V3(F[0], F[1], F[2])); o.cut = 230; o.crown.visible = true; chips(p, V3(0, 1, .3), 12, 3, .07); gush(o, 22); SFX.crack(pan, 1); SFX.squirt(pan, 1.5); }
  else if (what === 'hand') { const a = o.arms.find(a => a.dead) || o.arms[0]; a.hand.visible = false; a.handGone = true; junk.add('hand', a.p[4], V3(a.sd * rnd(.8, 1.6), rnd(1.4, 2.4), rnd(.6, 1.2))); spray(a.p[4], V3(a.sd, .4, .5), 7, 1, 1.8, .02); SFX.plop(pan); }
  else if (what === 'burst') { o.dying = { t: 0, f: f.clone(), done: false }; G.hitstop = .15; G.slow = 1.35; o.setFace('star', 9); clearAttacks(false); buzz([40, 30, 40]); }
}
function dying(o, rdt) { // 마지막 한 대: 잠깐 부풀었다가 산산조각
  const d = o.dying; d.t += rdt; const u = clamp((d.t - .15) / .62, 0, 1); o.shake = 1 + u * 1.6; o.swell = lerp(.90, 1.22, easeIn(u)); o.headRed = 1; o.level = 1; o.st = lerp(o.st, 1.08, u * .3); for (const c of o.decals.list) if (!c.drip) c.size = Math.min(30, c.size + rdt * 14);
  if (u > 0 && Math.random() < rdt * 26) { const s = rnd(40, 220), ph = rnd(-1.6, 1.6); spray(o.toWorld(o.surf(V3(), ph, s)), o.normalAt({ phi: ph, s }), 4, .7, 2.4, .022); SFX.squirt(0, .6); }
  if (u >= 1) shatter(o);
}
function shatter(o) {
  const f = o.dying.f; SFX.shatter(clamp(o.c.x, -1, 1)); shakeCam(.12); buzz([60, 20, 40, 20, 30]); const mid = o.toWorld(o.surf(V3(), 0, 120)); flash(mid, 1.0); flash(o.toWorld(o.surf(V3(), 0, 200)), .7);
  for (let i = 0; i < 66; i++) { const s = rnd(26, o.cut), ph = rnd(-PI, PI), p = o.toWorld(o.surf(V3(), ph, s)), n = o.normalAt({ phi: ph, s }); shards.add(p, n.multiplyScalar(rnd(1.4, 4.2)).add(V3(f.x * rnd(0, 1.6), rnd(.4, 3.6), rnd(-.2, 1.4))), rnd(.045, .115), 11); }
  for (let i = 0; i < 100; i++) { const s = rnd(40, 200), ph = rnd(-PI, PI), p = o.toWorld(o.surf(V3(), ph, s, -8)), v = o.normalAt({ phi: ph, s }).multiplyScalar(rnd(.6, 3.6)); v.y += rnd(.4, 3.8); v.x += f.x * rnd(0, 1.4); drops.add(p, v, rnd(.016, .048)); }
  puff(mid, 10, 1.4, .5); for (const [x, z, r] of [[0, .16, .40], [-.42, .3, .22], [.46, .24, .25], [.12, .5, .18]]) splats.add(o.c.x + x, z, r, 30);
  for (const e of o.eyes) { const p = e.g.getWorldPosition(V3()); junk.add('eye', p, V3((e.i ? 1 : -1) * rnd(.7, 1.8), rnd(2, 3.8), rnd(.5, 1.6)), { life: 18 }); }
  for (const b of o.brow) if (!b.gone) junk.add('brow', o.face.localToWorld(V3(b.i ? 16 : -16, 26, 20)), V3((b.i ? 1 : -1) * rnd(.6, 1.6), rnd(2, 3.4), rnd(.3, 1.4)));
  for (const a of o.arms) { junk.add('arm', a.p[2], V3(a.sd * rnd(1, 2.4), rnd(1.6, 3.2), rnd(.2, 1.4))); if (!a.handGone) junk.add('hand', a.p[4], V3(a.sd * rnd(1, 2.6), rnd(1.4, 3), rnd(.4, 1.6))); }
  o.tickOn.forEach((on, i) => { if (on) junk.add('tick', o.toWorld(o.surf(V3(), .66, 136 - i * 12)), V3(rnd(-1, 2), rnd(1, 3), rnd(.4, 1.6))); });
  junk.add('base', o.c, V3(f.x * .5 + rnd(-.3, .3), 1.5, rnd(.1, .5)), { life: 15, q: o.root.quaternion });
  ui.splash(7); ui.hush(); o.dying = null; o.dead = true; o.root.visible = false; G.broke++; G.nextIn = 1.6;
}
function nextOni() { G.side = -(G.side || 1); oni.reset(G.level); oni.x = G.side * (G.halfW + .5); oni.mode = 'walk'; oni.walk = { to: 0, sp: 1.0, enter: true }; oni.setFace('blank', 0); }
Object.assign(G, {
  landed(v) { SFX.step(clamp(oni.c.x, -1, 1)); if (v > 2.4) { puff(V3(oni.x, .05, oni.z + .1), 5, .5, .22); shakeCam(.01 + v * .004); } },
  floorHit(sp, L) { const o = oni; L = L || o.lowest(); const P = clamp(sp / 3.4, .7, 2.2), p = V3(L.x, .02, L.z), s = clamp(L.s, 10, 230); applyHit({ k: o.slammed ? 'slam' : 'ground', t: { phi: 0, s }, f: V3(-Math.sign(o.tilt.x) * .25, 1, 0).normalize(), P, point: p, n: V3(0, -1, 0), side: Math.sign(o.tilt.x) || 1 }); puff(p, 6 + Math.round(P * 2), .8, .26); },
  wallHit(v, side) { const o = oni; if (G.time - o.bumpAt < .2) return; o.bumpAt = G.time; SFX.wallCrash(side * .9); applyHit({ k: 'ground', t: { phi: side * 1.4, s: 170 }, f: V3(-side, .2, 0).normalize(), P: clamp(v / 4, .7, 1.8), side, bump: true }); },
  ceilHit(v, T) { const o = oni; if (G.time - o.bumpAt < .2) return; o.bumpAt = G.time; T = T || o.highest(); const side = Math.sign(o.tilt.x) || 1; SFX.wallCrash(clamp(T.x, -.9, .9)); applyHit({ k: 'ground', t: { phi: 0, s: clamp(T.s, 10, 230) }, f: V3(0, -1, 0), P: clamp(v / 4, .7, 1.6), point: V3(T.x, G.topY, T.z), n: V3(0, 1, 0), side, bump: true }); },
  stepSound(x) { SFX.step(clamp(x, -1, 1)); },
  gone(o) { o.mode = 'away'; talk.until = 0; talk.next = 0; ui.hush(); o.awayT = 0; o.awayWait = 1.15; o.root.visible = false; SFX.batOffscreenCrash(o.home * .9); shakeCam(.03); },
  comeBack(o) { const sd = o.home; o.home = 0; Object.assign(o.tilt, { x: 0, z: 0, vx: 0, vz: 0 }); Object.assign(o, { mode: 'walk', x: sd * (G.halfW + .5), z: 0, y: 0, vx: 0, vz: 0, yaw: 0, vyaw: 0 }); o.walk = { to: 0, sp: 1.25, per: .30, enter: true }; o.root.visible = true; for (const a of o.arms) a.fresh = true; for (const e of o.eyes) if (e.popped) { e.at = null; e.wv = null; } o.headAt = null; }
});

/* ───────── 때리기 ─────────
   박자와 동작은 「나 기르기」의 손보기 그대로다. 손과 도구가 커진 만큼(K배) 움직이는 거리도 같이 키웠다. */
const KIND = {
  jab: { rig: 'fist', contact: .073, dur: .265, power: 1 }, hook: { rig: 'fist', contact: .125, dur: .35, power: 1.4 }, upper: { rig: 'fist', contact: .135, dur: .38, power: 1.55 }, chop: { rig: 'fist', contact: .12, dur: .34, power: 1.35 },
  slap: { rig: 'open', contact: .075, dur: .25, power: .9 }, flick: { rig: 'flick', contact: .05, dur: .30, power: 1 }, bonk: { rig: 'tool', contact: .17, dur: .40, power: 1 }, swing: { rig: 'tool', contact: .19, dur: .45, power: 1.1 }, upswing: { rig: 'tool', contact: .19, dur: .46, power: 1.15 }
};
const SPEC = { hammer: { power: 1.38, contact: .145, dur: .365, dwell: .016, recovery: .068 }, pan: { power: 1.34, contact: .195, dur: .49, dwell: .038, recovery: .115 }, bat: { power: 1.43, contact: .23, dur: .56, dwell: .033, recovery: .145 }, rope: { power: .84, contact: .18, dur: .42, dwell: .012, recovery: .072 } };
const hittable = () => oni && !oni.dead && !oni.dying && ['stand', 'walk', 'air'].includes(oni.mode) && Math.abs(oni.x) < G.halfW + .05;   // 화면에 들어온 뒤부터
const side3 = (s, y = 205) => ({ phi: s * 1.18, s: y }), chin = s => ({ phi: s * .25, s: 172, chin: true }), TOP = () => ({ top: true, s: H });
function normalFor(a) { const t = a.t; if (t.chin) return V3(-a.side * .12, -.62, .78).normalize(); if (t.top) return oni.normalAt(t).multiplyScalar(1).add(V3(0, .1, .26)).normalize(); return oni.normalAt(t); }
function clearAttacks(all = true) {
  G.attacks.forEach(a => { if (all) a.rig.visible = false; }); if (all) { G.attacks = []; Object.values(RIG.tools).forEach(r => { r.visible = false; }); [...RIG.fist, ...RIG.open, RIG.flick, RIG.grip].forEach(r => { r.visible = false; }); RIG.tools.rope.userData.otherHand.visible = false; }
  G.queue = [];
}
function startAttack(kind, t, side = 1, x = {}) {
  if (!hittable() || !t) return; const base = KIND[kind], tool = base.rig === 'tool' ? G.tool : null, spec = SPEC[tool]; if (base.rig === 'tool' && !spec) return;
  const key = base.rig === 'tool' ? 'tool' : base.rig === 'flick' ? 'flick' : 'hand' + (side < 0 ? 0 : 1), busy = G.attacks.find(a => a.key === key);
  // 그 손이 아직 바쁘면 마지막 것 하나만 이어서 친다
  if (busy) { const q = { kind, t, side, x, key, tool, until: G.time + .52 }, i = G.queue.findIndex(z => z.key === key); if (i < 0) { if (G.queue.length < 2) G.queue.push(q); } else G.queue[i] = q; return; }
  const k = { ...base }; if (spec) { k.contact = spec.contact + (kind === 'bonk' ? 0 : .016); k.dur = spec.dur + (kind === 'bonk' ? 0 : .018); }
  if (x.charge) { k.contact = x.charge > .97 ? .16 : .105; k.dur = x.charge > .97 ? .66 : .46; }
  const str = clamp(x.strength || 1, .65, 1.6), charge = clamp(x.charge || 0, 0, 1), power = x.power !== undefined ? x.power : base.power * (spec ? spec.power : 1) * str * (1 + charge * .6);
  const rig = base.rig === 'tool' ? RIG.tools[tool] : base.rig === 'flick' ? RIG.flick : RIG[base.rig][side < 0 ? 0 : 1];
  if (base.rig !== 'tool') { const other = base.rig === 'fist' ? RIG.open : RIG.fist; other[side < 0 ? 0 : 1].visible = false; }
  const a = { kind, k, t, side: side || 1, time: 0, hit: false, key, tool, power: Math.min(2.65, power), str, rig, charge, full: charge > .97, glance: tool === 'pan' && Math.abs(t.phi || 0) > .8, p0: rig.visible ? rig.position.clone() : null, q0: rig.visible ? rig.quaternion.clone() : null };
  rig.visible = true; if (rig.userData.otherHand) rig.userData.otherHand.visible = false; G.attacks.push(a); G.last = G.time; SFX.whoosh(a.side * .4, tool === 'bat' || tool === 'pan' || kind === 'upper'); return a;
}
function drainQueue() {
  for (let i = G.queue.length - 1; i >= 0; i--) {
    const q = G.queue[i]; if (q.until < G.time || (q.tool && q.tool !== G.tool) || !hittable()) { G.queue.splice(i, 1); continue; }
    const a = G.attacks.find(z => z.key === q.key), rec = (SPEC[a && a.tool] || {}).recovery || (a && a.kind === 'jab' ? .05 : .08); if (a && (!a.hit || a.time < a.k.contact + rec)) continue;
    if (a) G.attacks.splice(G.attacks.indexOf(a), 1); G.queue.splice(i, 1); startAttack(q.kind, q.t, q.side, q.x);
  }
}
function contactBasis(n, side, kind) {
  const x = n.clone().normalize(), y = kind === 'upswing' ? V3(side * .28, .82, .2) : kind === 'swing' ? V3(-side * .56, .75, -.42) : V3(-side * .20, .96, 0); y.addScaledVector(x, -y.dot(x)); if (y.lengthSq() < 1e-5) { y.set(-side, 0, 0); y.addScaledVector(x, -y.dot(x)); } y.normalize();
  return Q4().setFromRotationMatrix(_m4.makeBasis(x, y, V3().crossVectors(x, y).normalize()));
}
const turnZ = (q, a) => q.clone().multiply(Q4().setFromAxisAngle(V3(0, 0, 1), a)), turnY = (q, a) => q.clone().multiply(Q4().setFromAxisAngle(V3(0, 1, 0), a));
function poseAttack(a) {
  const dwell = a.tool ? (a.full ? .055 : SPEC[a.tool].dwell) : a.kind === 'flick' ? .015 : .025, live = a.hit && a.time <= a.k.contact + dwell; let tgt, n;
  if (live && !oni.dead) { tgt = oni.pointAt(a.t); n = normalFor(a); a.rp = tgt.clone(); a.rn = n.clone(); } else if (a.rp) { tgt = a.rp.clone(); n = a.rn.clone(); } else { tgt = oni.pointAt(a.t); n = normalFor(a); a.aim = tgt; }
  const s = a.side, t = a.time, c = a.k.contact, D = a.k.dur, r = a.rig;
  if (a.kind === 'flick') {
    const base = tgt.clone().addScaledVector(n, .13 * K), idx = r.userData.index; orient(r, V3(0, -.25, -1), V3(0, 1, 0));
    if (t < c) { idx.rotation.x = lerp(1.9, -.3, easeIn(t / c)); r.position.copy(base).addScaledVector(n, -.03 * K * t / c); } else { idx.rotation.x = -.3; r.position.copy(base).lerp(camRest(1, -.2), easeIn(clamp((t - c) / (D - c), 0, 1))); }
  } else if (a.k.rig !== 'tool') {
    const off = { jab: [.22, -.22, .55], hook: [.85, -.05, .4], upper: [.18, -.7, .42], chop: [.15, .6, .45], slap: [.7, .08, .35] }[a.kind], start = tgt.clone().add(V3(s * off[0], off[1], off[2]).multiplyScalar(K)), hitP = tgt.clone().addScaledVector(n, (a.k.rig === 'open' ? .04 : .085) * K), rest = camRest(s, a.kind === 'chop' ? .2 : -.9), pre = c * .45; let p;
    if (t < pre) p = (a.p0 || rest).clone().lerp(start, easeOut(t / pre));
    else if (t < c) { const u = easeIn((t - pre) / (c - pre)); if (a.kind === 'hook') p = bez(start, start.clone().lerp(hitP, .5).add(V3(0, .02, .28 * K)), hitP, u); else if (a.kind === 'upper') p = bez(start, start.clone().lerp(hitP, .5).add(V3(0, -.05, .2).multiplyScalar(K)), hitP, u); else p = start.clone().lerp(hitP, u); }
    else if (t < c + .025) p = hitP.clone().addScaledVector(n, -.02 * Math.sin((t - c) / .025 * PI));
    else p = hitP.clone().lerp(a.kind === 'jab' ? guard(s) : rest, a.kind === 'jab' ? easeOut(clamp((t - c - .025) / (D - c - .025), 0, 1)) : easeIn(clamp((t - c - .025) / (D - c - .025), 0, 1)));
    r.position.copy(p);
    if (a.k.rig === 'open') orient(r, n.clone().negate().add(V3(-s * .9, 0, 0)).normalize(), V3(0, 1, 0));
    else { const f = tgt.clone().sub(rest).normalize().multiplyScalar(.7).addScaledVector(n, -.3); if (a.kind === 'hook') f.add(V3(-s * .45, 0, 0)); if (a.kind === 'upper') f.add(V3(0, .55, 0)); if (a.kind === 'chop') f.add(V3(0, -.55, 0)); orient(r, f.normalize(), a.kind === 'upper' || a.kind === 'chop' ? V3(0, 0, 1) : V3(0, 1, 0)); if (a.kind === 'hook') r.rotateZ(-s * 1.3); }
  } else if (a.tool === 'rope') poseRope(a, tgt, n); else poseTool(a, tgt, n);
}
function poseTool(a, tgt, n) {
  const r = a.rig, U = r.userData, s = a.side, t = a.time, c = a.k.contact, D = a.k.dur, dwell = a.full ? .055 : SPEC[a.tool].dwell, cq = contactBasis(n, s, a.kind), lc = V3(-U.c, U.L, 0).multiplyScalar(K), end = tgt.clone().sub(lc.clone().applyQuaternion(cq)), hammer = a.tool === 'hammer';
  if (a.full) { // 끝까지 당긴 방망이
    const wind = tgt.clone().add(V3(s * .96, .38, .56).multiplyScalar(K)), wq = turnZ(cq, -s * 1.9);
    if (t < c) { const u = easeIn(clamp(t / c, 0, 1)); r.position.copy(a.p0 || wind).lerp(end, u); r.quaternion.copy(a.q0 || wq).slerp(cq, u); } else if (t < c + dwell) { r.position.copy(end); r.quaternion.copy(cq); }
    else { const u = clamp((t - c - dwell) / (D - c - dwell), 0, 1), q = Math.sin(u * PI); r.position.copy(end).add(V3(-s * .78 * q, -.23 * q, .13).multiplyScalar(K)).lerp(camRest(-s, -.95), easeIn(u)); r.quaternion.copy(turnZ(cq, -s * 1.4 * q)); } return;
  }
  const wind = tgt.clone().add(V3(s * (a.tool === 'bat' ? .82 : hammer ? .60 : .53), a.kind === 'upswing' ? -.63 : hammer ? .67 : .43, hammer ? .68 : .56).multiplyScalar(K)), wq = turnZ(cq, -s * (a.tool === 'bat' ? 1.65 : hammer ? 1.72 : 1.38)), pre = c * (a.charge ? .10 : hammer ? .39 : .35); let q = cq.clone(), p;
  if (t < pre) { const u = easeOut(t / Math.max(pre, .001)); p = (a.p0 || camRest(s, -.95)).clone().lerp(wind, u); q.copy(a.q0 || wq).slerp(wq, u); }
  else if (t < c) { const u = easeIn((t - pre) / (c - pre)); p = bez(wind, wind.clone().lerp(end, .58).add(V3(s * .12, 0, .14).multiplyScalar(K)), end, u); q.copy(wq).slerp(cq, u); }
  else if (t < c + dwell) p = end.clone().addScaledVector(n, -.014 * Math.sin((t - c) / dwell * PI));
  else {
    const u = clamp((t - c - dwell) / (D - c - dwell), 0, 1); q = turnZ(q, Math.sin(u * PI) * (a.tool === 'bat' ? -s * .58 : hammer ? s * .52 : s * .23)); if (a.tool === 'pan') q = turnY(q, Math.sin((t - c) * 145) * Math.exp(-(t - c) * 24) * .014);
    const off = lc.clone().applyQuaternion(q), lift = tgt.clone().addScaledVector(n, (hammer ? .36 : .30) * K).add(V3(s * .08, .04, .36).multiplyScalar(K)), away = idleSpot(s).add(off); p = (u < .38 ? tgt.clone().lerp(lift, easeOut(u / .38)) : lift.clone().lerp(away, easeIn((u - .38) / .62))).sub(off);
  }
  r.position.copy(p); r.quaternion.copy(q);
}
function ropePath(r, p0, p1, p2, p3) { const U = r.userData, P = U.cord.points; for (let i = 0; i <= U.cord.N; i++) P[i].copy(cubic(p0, p1, p2, p3, i / U.cord.N)).sub(r.position).divideScalar(K); updateRopeMesh(U.cord, P); const e = P[P.length - 1]; U.tip.position.copy(e); const d = e.clone().sub(P[P.length - 2]).normalize(); if (d.lengthSq() > .1) U.tip.quaternion.setFromUnitVectors(Y1, d); }
function poseRope(a, tgt, n) {
  const r = a.rig, s = a.side, c = a.k.contact, t = a.time, D = a.k.dur, k = v => v.multiplyScalar(K); r.quaternion.identity(); r.userData.otherHand.visible = false; r.userData.tip.visible = true;
  const hitP = tgt.clone().addScaledVector(n, .186 * K), start = tgt.clone().add(k(V3(s * .80, .36, .4))), w0 = tgt.clone().add(k(V3(s * .52, -.25, .66))), w1 = tgt.clone().add(k(V3(s * .10, -.38, .5))); let end, p1, p2, w;
  if (t <= c) { const u = clamp(t / c, 0, 1); w = w0.clone().lerp(w1, easeOut(u)); end = start.clone().lerp(hitP, easeIn(u)); p1 = w.clone().add(k(V3(s * .66 * (1 - u), .62, .14))); p2 = end.clone().add(k(V3(s * .62 * (1 - u), .45 * (1 - u), .20 * (1 - u)))); }
  else { const u = clamp((t - c) / (D - c), 0, 1); w = w1.clone().lerp(idleSpot(s), easeIn(u)); end = hitP.clone().add(k(V3(-s * Math.sin(u * PI) * .72, -u * .7, .2 * u))); p1 = w.clone().add(k(V3(-s * .18, -.2, .12))); p2 = end.clone().add(k(V3(-s * .26, -.13, .16))); end.lerp(w.clone().add(k(V3(.05, -.28, 0))), easeIn(u)); }
  r.position.copy(w); ropePath(r, w.clone().add(V3(0, .17 * K, 0)), p1, p2, end); const al = clamp(1 - Math.abs(t - c) / .07, 0, 1); if (al > 0) r.userData.tip.quaternion.slerp(Q4().setFromUnitVectors(Y1, n.clone().negate()), al);
}
function contact(a) {
  a.hit = true; if (!hittable()) return; const point = oni.pointAt(a.t), n = normalFor(a), f = n.clone().negate(), s = a.side;
  if (['hook', 'slap', 'swing'].includes(a.kind)) f.add(V3(-s * 1.2, 0, 0)); if (a.kind === 'upper' || a.kind === 'upswing') f.add(V3(0, 1.3, 0)); if (a.kind === 'chop' || a.kind === 'bonk') f.add(V3(0, a.t.top ? -.95 : -.42, 0)); if (a.kind === 'jab') f.add(V3(-s * .55, 0, 0)); if (a.kind === 'bonk' && !a.t.top) f.add(V3(-s * .35, 0, 0)); f.normalize();
  const k = a.full ? 'full' : a.tool || a.kind; if (a.kind === 'flick') a.w = .4 + a.power * 1.4;
  applyHit({ k, t: a.t, f, P: a.power, n, side: s, glance: a.glance, w: a.w || clamp(a.str * (a.kind === 'upswing' || a.kind === 'swing' ? 1.05 : 1) * (1 + (a.full ? 0 : a.charge * .8)), .8, 1.7) });
  if (a.full && oni && !oni.dying && !oni.dead) { const sd = Math.sign(f.x) || -s; oni.home = sd; oni.launch(V3(sd * 13, 4.6, -.6), sd * 11); oni.setFace('shock', 1.2); shakeCam(.05); flash(point, .85); }
  if (!oni.dead) { oni.place(); oni.shape(0, 0, G.time); poseAttack(a); }
}
function updateAttacks(dt, rdt) {
  for (let i = G.attacks.length - 1; i >= 0; i--) {
    const a = G.attacks[i], frozen = G.hitstop > 0; a.time += frozen && !(a.kind === 'jab' && !a.hit) ? 0 : (frozen ? rdt : dt);
    if (!a.hit && a.time >= a.k.contact) { a.time = a.k.contact; poseAttack(a); contact(a); continue; }
    poseAttack(a); if (a.time >= a.k.dur) { G.attacks.splice(i, 1); if (a.k.rig !== 'tool' && a.kind !== 'jab' && !G.attacks.some(b => b.rig === a.rig)) a.rig.visible = false; }
  }
}

/* 쉬고 있는 손과 도구의 자리: 주먹은 화면 아래 양쪽, 도구는 오른쪽 아래 */
function guard(s) { const y = G.dockTop - (G.h > 560 ? 62 : 26), x = G.w / 2 + s * Math.min(G.w * .37, 215), p = planePoint(x, y, 1.75); p.y += Math.sin(G.time * 2.1 + s) * .012; return p; }
function idleSpot(s = 1) { const p = planePoint(G.w / 2 + s * Math.min(G.w * .40, 260), G.dockTop - (G.h > 560 ? 34 : 6), 1.3); return p; }
function idleRigs(dt) {
  const show = !G.off; if (G.tool === 'hand') {
    for (const i of [0, 1]) { const r = RIG.fist[i], s = i ? 1 : -1; if (G.attacks.some(a => a.rig === r)) continue; const hide = !show || G.busyHand || G.attacks.some(a => a.key === 'hand' + i) || (G.holdHand && i === 1); r.visible = !hide; if (hide) continue; const g = guard(s); if (r.userData.was !== G.frameNo - 1) r.position.copy(camRest(s)); r.userData.was = G.frameNo; r.position.lerp(g, 1 - Math.exp(-14 * dt)); orient(r, V3(-s * .42, .66, -1), V3(0, 1, 0)); }
    return;
  }
  const r = RIG.tools[G.tool]; if (!r || G.tool === 'chair' || G.tool === 'toy' || G.attacks.some(a => a.key === 'tool') || G.held || (G.hold && G.hold.kind)) return; r.visible = show; if (!show) return; const n = V3(.18, .05, 1).normalize(), q = contactBasis(n, 1, 'bonk');
  if (G.tool === 'brick') { r.position.lerp(planePoint(G.w / 2 + Math.min(G.w * .34, 220), G.dockTop - 46, 1.2), 1 - Math.exp(-16 * dt)); r.rotation.set(-.26, -.40, .1); r.userData.head.visible = true; return; }
  const c = planePoint(G.w / 2 + Math.min(G.w * .36, 240), G.dockTop - (G.tool === 'bat' ? 150 : 118), .9); c.y += Math.sin(G.time * 1.6) * .008; const to = c.sub(V3(0, r.userData.L * K, 0).applyQuaternion(q)); r.position.lerp(to, 1 - Math.exp(-16 * dt)); r.quaternion.slerp(G.tool === 'rope' ? Q4() : q, 1 - Math.exp(-16 * dt));
  if (G.tool === 'rope') { r.quaternion.identity(); r.userData.otherHand.visible = false; r.userData.tip.visible = true; const p0 = r.position.clone().add(V3(0, .17 * K, 0)); ropePath(r, p0, p0.clone().add(V3(-.42, -.6, 0).multiplyScalar(K)), p0.clone().add(V3(.28, -.75, 0).multiplyScalar(K)), p0.clone().add(V3(.08, -.25, .015).multiplyScalar(K))); }
}

/* ───────── 누르기·쓸기·꾹 누르기 ───────── */
const HOLD_MS = 240;
function pickAt(x, y) { return oni && !oni.dead ? oni.pick(rayAt(x, y)) : null; }
const gesture = P => ({ strength: clamp(1 + (P.speed || 0) * .24, 1, 1.5) });
function down(e) {
  if (e.button > 0 || G.off) return; SFX.unlock(); e.preventDefault(); if (G.hold || G.ptrs.size > 3) return; try { ui.cv.setPointerCapture(e.pointerId); } catch (_) {}
  const x = e.clientX - G.left, y = e.clientY - G.top, info = hittable() ? pickAt(x, y) : null, P = { id: e.pointerId, x0: x, y0: y, x, y, px: x, py: y, t0: performance.now(), tm: performance.now(), info, kind: null, speed: 0, dirX: 0, ext: x, trail: [{ x, y, t: performance.now() }] };
  G.last = G.time;
  if (G.tool === 'toy') { toy.press(P); G.ptrs.set(P.id, P); return; }
  G.ptrs.set(P.id, P);
  if (G.tool === 'chair' || G.tool === 'brick') { if (G.act && !(G.tool === 'brick')) return; P.kind = 'item'; G.held = { P, tool: G.tool }; if (G.tool === 'brick') { if (G.act && !G.act.thrown) throwBrick(G.act); G.act = null; } return; }
  P.timer = setTimeout(() => { if (!G.ptrs.has(P.id) || P.kind || G.hold || !hittable()) return; P.info = P.info || pickAt(P.x, P.y); startHold(P); }, HOLD_MS);
}
function moveP(e) {
  const P = G.ptrs.get(e.pointerId); if (!P) return; const now = performance.now(), x = e.clientX - G.left, y = e.clientY - G.top; P.speed = lerp(P.speed, Math.hypot(x - P.px, y - P.py) / Math.max(8, now - P.tm), .65); P.tm = now; P.px = P.x; P.py = P.y; P.x = x; P.y = y;
  P.trail.push({ x, y, t: now }); while (P.trail.length > 2 && P.trail[0].t < now - 180) P.trail.shift();
  if (G.tool === 'toy') { toy.move(P); return; } if (P.kind === 'hold' || P.kind === 'item') return;
  const dx = x - P.x0, dy = y - P.y0, tool = G.tool !== 'hand';
  if (!P.kind && Math.hypot(dx, dy) > 34 && now - P.t0 < 600) {
    clearTimeout(P.timer); P.kind = 'swipe'; const I = P.info || pickAt(P.x0, P.y0); if (!I) return; const high = I.s > 150;
    if (-dy > Math.abs(dx) * 1.1) { const s = dx < 0 ? 1 : -1; startAttack(tool ? 'upswing' : 'upper', high ? chin(s) : { phi: s * .35, s: I.s }, s, gesture(P)); }
    else if (dy > Math.abs(dx) * 1.3) startAttack(tool ? 'bonk' : 'chop', high ? TOP() : { phi: I.phi, s: I.s }, dx < 0 ? 1 : -1, gesture(P));
    else { const s = dx > 0 ? -1 : 1; startAttack(tool ? 'swing' : 'hook', side3(s, clamp(I.s, 20, 208)), s, gesture(P)); P.dirX = Math.sign(dx); P.ext = x; P.h = clamp(I.s, 20, 208); }
  } else if (P.kind === 'swipe' && P.dirX) { // 누른 채 좌우로 왔다 갔다: 연달아 따귀
    if (Math.sign(x - P.ext) === P.dirX) P.ext = x; else if (Math.abs(x - P.ext) > 46) { P.dirX = -P.dirX; P.ext = x; const s = P.dirX > 0 ? -1 : 1; startAttack(tool ? 'swing' : 'slap', side3(s, P.h), s, gesture(P)); }
  }
}
function up(e) {
  const P = G.ptrs.get(e.pointerId); if (!P) return; G.ptrs.delete(P.id); clearTimeout(P.timer); SFX.unlock(); const ok = e.type === 'pointerup'; if (G.tool === 'toy') { toy.up(P, ok); return; }
  if (P.kind === 'hold') { if (G.hold && G.hold.P === P) endHold(ok); return; } if (P.kind === 'item') { releaseItem(P, ok); return; }
  if (!ok || P.kind || !hittable()) return; const I = P.info && G.time - G.enterT > .1 ? P.info : pickAt(P.x, P.y); if (!I) return;
  if (G.tool === 'hand') { G.nextHand = -(G.nextHand || -1); let s = G.nextHand; if (P.x < G.w * .36) s = -1; else if (P.x > G.w * .64) s = 1; G.nextHand = s; const ph = Math.abs(I.phi || 0) > PI / 2 ? I.phi : s * Math.max(.2, I.phi * s); startAttack('jab', I.eye !== undefined && (I.eye ? 1 : -1) === s ? I : { phi: ph, s: I.s, part: I.part }, s); } // 화면 왼쪽을 누르면 왼손, 오른쪽이면 오른손, 가운데는 번갈아
  else startAttack('bonk', G.tool === 'hammer' && I.s > 168 ? TOP() : I, 1);
}
function dropPointers() { for (const P of G.ptrs.values()) clearTimeout(P.timer); G.ptrs.clear(); if (G.hold) endHold(false); G.held = null; G.act = null; RIG.tools.chair.visible = false; toy.pause(); }

/* ── 꾹 누르기 ── */
function startHold(P) {
  const I = P.info; if (!I) return; let kind = null; if (G.tool === 'bat') kind = 'charge'; else if (G.tool === 'rope') kind = 'rope'; else if (G.tool === 'hand') kind = I.part === 'eye' && oni.mode !== 'air' ? 'eye' : I.s > 184 ? 'flick' : 'grab'; if (!kind) return;
  P.kind = 'hold'; const h = G.hold = { kind, P, I, t: 0, age: 0 }; G.queue = [];
  if (kind === 'charge') { SFX.chargeStart(); h.ring = ui.ring(P.x, P.y); }
  else if (kind === 'flick') { SFX.chargeStart(); h.ring = ui.ring(P.x, P.y); h.t0 = { phi: I.phi, s: clamp(I.s, 216, 232) }; RIG.flick.visible = true; G.holdHand = true; }
  else if (kind === 'eye') { h.e = oni.eyes[I.eye]; h.from = h.e.g.getWorldPosition(V3()); h.e.pull = h.from.clone(); h.off = h.from.clone().sub(planePoint(P.x, P.y, h.from.z)); RIG.open[1].visible = true; G.holdHand = true; SFX.pop(clamp(h.from.x, -1, 1)); }
  else if (kind === 'rope') { h.s = clamp(I.s, 52, 182); h.snd = 0; h.tick = 0; h.ten = 0; RIG.tools.rope.visible = true; }
  else if (kind === 'grab') { clearAttacks(); oni.place(); const F = oni.frame(41); h.pivot = oni.toWorld(V3(F[0], F[1], F[2])); h.lean0 = oni.tilt.x; h.p0 = h.pivot.clone(); h.baseX = h.pivot.x; h.sway = 0; h.om = 0; h.travel = 0; h.dir = 0; h.qx = P.x; h.vel = V3(); h.cool = 0; h.armed = true; oni.mode = 'held'; oni.pivot = h.pivot.clone(); oni.tilt.z = 0; oni.tilt.vx = oni.tilt.vz = 0; oni.slammed = true; oni.setFace('shock', .8); RIG.grip.visible = true; G.holdHand = true; SFX.whoosh(0, true); }
}
function endHold(ok) {
  const h = G.hold; if (!h) return; G.hold = null; G.holdHand = false; SFX.chargeStop(); if (h.ring) h.ring.remove();
  if (h.kind === 'charge') { if (ok && hittable()) { const s = h.P.x < G.w / 2 - 20 && h.P.x0 < G.w / 2 ? -1 : 1; startAttack('swing', side3(s, clamp(h.I.s, 60, 206)), s, { charge: Math.max(.01, h.c || 0) }); } }
  else if (h.kind === 'flick') { RIG.flick.visible = false; if (ok && hittable()) startAttack('flick', h.t0, 1, { power: .5 + (h.c || 0) * 1.6 }); }
  else if (h.kind === 'eye') { RIG.open[1].visible = false; const e = h.e, sock = e.sock || h.from, d = e.pull ? e.pull.distanceTo(sock) : 0; e.at = e.pull ? e.pull.clone() : null; e.wv = e.at ? sock.clone().sub(e.at).multiplyScalar(15) : V3(); e.pull = null; e.snap = e.popped ? 0 : .5; if (d > .1 && !oni.dead) { SFX.boing(clamp(sock.x, -1, 1), clamp(d * 1.6, .3, 1.2)); applyHit({ k: 'eye', t: { eye: e.i, phi: e.i ? .7 : -.7, s: 205 }, f: V3(0, .05, -1), P: .5 + d * 1.5, w: .5 + d * 3, point: sock.clone(), side: e.i ? 1 : -1 }); } }
  else if (h.kind === 'rope') { RIG.tools.rope.userData.otherHand.visible = false; if (oni && !oni.dead) { oni.vsq = -14 * h.ten; oni.ropeOff = true; if (h.ten > .15) { SFX.boing(0, .25 + h.ten * .4); oni.vst += 2.4 * h.ten; oni.vslosh += 15 * h.ten; for (const e of oni.eyes) e.vsc -= 5 * h.ten; } } SFX.ropeAudioStop(); }
  else if (h.kind === 'grab') { RIG.grip.visible = false; if (oni.mode === 'held') { const fast = ok && h.vel.length() > 1.2; oni.c = oni.c || V3(); oni.launch(fast ? h.vel.clone().clampLength(0, 6) : V3(), fast ? clamp(-h.om, -3, 3) : 0); } oni.slammed = false; }
}
function updateHold(dt, rdt) {
  const h = G.hold; if (!h) return; const P = h.P, o = oni; G.last = G.time; if (o.dead || o.dying) { endHold(false); return; } h.age += rdt;
  if (h.kind === 'charge') {
    h.c = clamp(h.age / .85, 0, 1); h.ring.set(h.c); if (h.c >= 1 && !h.ready) { h.ready = true; SFX.fullReady(); buzz([12, 20, 12]); } const r = RIG.tools.bat, F = o.frame(205), s = P.x < G.w / 2 - 20 && P.x0 < G.w / 2 ? -1 : 1, T = o.toWorld(V3(F[0], F[1], F[2])).add(V3(s * .68, .25, .63).multiplyScalar(K)); r.visible = true; const q = Q4().setFromEuler(new THREE.Euler(.2, .5 * s, s * (-1.18 - .40 * h.c))); r.position.lerp(T.add(V3(Math.sin(G.time * 55) * .010 * h.c, 0, 0)), 1 - Math.exp(-18 * rdt)); r.quaternion.slerp(q, 1 - Math.exp(-18 * rdt)); o.gaze = [s * .7, .3];
  } else if (h.kind === 'flick') {
    h.c = clamp(h.age / 1.1, 0, 1); h.ring.set(h.c); const p = o.pointAt(h.t0), n = o.normalAt(h.t0), r = RIG.flick; r.position.copy(p).addScaledVector(n, .15 * K).add(V3(rnd(-1, 1), rnd(-1, 1), 0).multiplyScalar(.006 * h.c)); orient(r, V3(0, -.25, -1), V3(0, 1, 0)); r.userData.index.rotation.x = 1.9 + h.c * .3; o.gaze = [0, 1];
  } else if (h.kind === 'eye') {
    const e = h.e, sock = V3(e.i ? 11 : -11, 0, 13).applyMatrix4(o.face.matrixWorld); e.sock = sock; const want = planePoint(P.x, P.y, sock.z + .12).add(h.off), d = want.clone().sub(sock), l = d.length(); if (l > .72) d.multiplyScalar(.72 / l); d.z += Math.min(.2, l * .3); const to = sock.clone().add(d), was = e.pull.clone(); e.pull.lerp(to, 1 - Math.exp(-22 * rdt)); e.look = [clamp(-d.x * 2, -1, 1), clamp(-d.y * 2, -1, 1)];
    if (was.distanceTo(e.pull) > .018 && G.time - (h.cr || 0) > .16) { h.cr = G.time; SFX.creak(clamp(e.pull.x, -1, 1)); } const r = RIG.open[1]; r.position.copy(e.pull).add(V3(.06, -.10, .20)); orient(r, V3(-.15, .1, -1), V3(-.35, 1, 0)); o.faceX = clamp(d.x * 9, -6, 6); o.vfaceX = 0; o.b1.vx += d.x * rdt * 7; if (o.exprT < .2) o.setFace('strain', .2);
  } else if (h.kind === 'rope') {
    const k = worldPerPx(), dx = P.x - P.x0, dy = P.y - P.y0; h.ten = damp(h.ten, clamp((Math.hypot(dx, dy) - 6) / 130, .12, 1), 14, rdt); o.sq.at = h.s; o.sq.k = damp(o.sq.k, .10 + h.ten * .46, 18, rdt); o.ropeOff = false; o.vsq = 0; const T = h.ten, px = clamp(dx * k * .5, -.7, .7), pz = clamp(dy * k * .4, -.1, .5);
    const F = o.frame(h.s), c = o.toWorld(V3(F[0], F[1], F[2])), r = RIG.tools.rope, hand = c.clone().add(V3(.46 + px * .6 + T * .16, -.21, .80 + pz)), other = c.clone().add(V3(-.46 + px * .6 - T * .16, -.24, .82 + pz)); r.visible = true; r.quaternion.identity(); r.position.copy(hand).add(V3(0, -.17 * K, 0)); const at = (a, y = 0) => o.toWorld(o.surf(V3(), a, h.s + y, 1.3)), C = r.userData.cord, N = C.N, A0 = -.85; // 오른손 → 앞을 지나 왼쪽 → 목을 한 바퀴 → 왼손
    for (let i = 0; i <= N; i++) { const u = i / N; let p; if (u < .2) { const t = u / .2; p = hand.clone().lerp(at(A0, 2.6), t); p.y -= Math.sin(t * PI) * .10 * (1 - T); p.z += Math.sin(t * PI) * .05; } else if (u <= .8) { const v = (u - .2) / .6; p = at(A0 + v * TAU, lerp(2.6, -2.6, v)); } else { const t = (u - .8) / .2; p = at(A0, -2.6).lerp(other, t); p.y -= Math.sin(t * PI) * .10 * (1 - T); } C.points[i].copy(p).sub(r.position).divideScalar(K); } updateRopeMesh(C, C.points); r.userData.tip.position.copy(other).sub(r.position).divideScalar(K); r.userData.tip.rotation.set(PI, 0, 0); const oh = r.userData.otherHand; oh.visible = true; oh.position.copy(other).sub(r.position).divideScalar(K).add(V3(0, -.08, 0)); oh.rotation.set(.12, PI, 0);
    for (const e of o.eyes) e.vsc += (1 + T * .30 - e.sc) * 190 * Math.min(rdt, .02); o.vslosh += T * 6 * rdt; o.b1.vx += px * rdt * 8; if (T > .25) { o.setFace('strain', .16); o.headRed = Math.max(o.headRed, T * .8); }
    const moving = P.speed > .03 && performance.now() - P.tm < 90; if (T > .15 && G.time > h.snd) { const d = SFX.ropeCreak(clamp(c.x, -1, 1), T, moving ? 'pull' : 'hold'); h.snd = G.time + (d || .1) + rnd(.02, .12); }
    if (T > .32 && G.time > h.tick) { h.tick = G.time + lerp(.42, .24, T); applyHit({ k: 'squeeze', t: { phi: rnd(-.8, .8), s: h.s }, f: V3(rnd(-.2, .2), 0, -.2), P: .35 + T * .55, w: .6 + T * 1.4, side: 1 }); }
  } else if (h.kind === 'grab') {
    h.cool = Math.max(0, h.cool - dt); const last = h.pivot.clone(), prev = o.lowest().y, hang = 2.24, W = G.w, S = h.slam; const mdx = P.x - h.qx; h.qx = P.x;
    if (dt > 0) { const dir = Math.sign(mdx); if (dir && dir !== h.dir) { h.travel = 0; h.dir = dir; } h.travel += Math.abs(mdx); if (h.age > .30 && h.travel > Math.max(44, W * .11) && Math.abs(mdx) / Math.max(dt, .001) > 180) { h.travel = 0; if (S) h.next = h.dir; else beginSlam(h, h.dir); } h.om = clamp(h.om - mdx / W * 18, -3.4, 3.4); }
    const dx = (P.x - P.x0) / W, dy = (P.y - P.y0) / G.h, X = clamp(h.baseX + dx * 2.4, -1.2, 1.2), Yh = clamp(hang - dy * 3, .6, hang + .5); let lean;
    if (h.age < .30) { const u = ease(clamp(h.age / .30, 0, 1)); lean = lerp(h.lean0, (h.lean0 < 0 ? -1 : 1) * PI, u); h.pivot.copy(h.p0).lerp(V3(h.baseX * .4, hang, .1), u); h.sg = h.lean0 < 0 ? -1 : 1; }
    else if (h.slam) { const q = h.slam; q.t += dt; const u = clamp(q.t / .44, 0, 1); if (u < .42) { const k = easeOut(u / .42); lean = lerp(q.from, -q.side * .28, k); h.pivot.copy(q.p).lerp(V3(-q.side * .10, hang * .72, .1), k); } else { const k = easeIn(clamp((u - .42) / .44, 0, 1)); lean = lerp(-q.side * .28, q.side * 1.86, k); h.pivot.set(-q.side * lerp(.10, .97, k), lerp(hang * .72, .34, k), .1); } if (u >= 1) { const n = h.next; h.next = 0; h.slam = null; h.back = { lean, p: h.pivot.clone(), t: 0 }; if (n) beginSlam(h, n); } }
    else if (h.back) { const b = h.back; b.t += dt; const u = easeOut(clamp(b.t / .40, 0, 1)), sg = b.lean > 0 ? 1 : -1; h.sg = sg; lean = lerp(b.lean, sg * PI, u); h.pivot.copy(b.p).lerp(V3(X * .5, Yh, .1), u); if (u >= 1) h.back = null; }
    else { let l = dt; while (l > 1e-7) { const q = Math.min(l, 1 / 120); h.om += -11 * h.sway * q; h.om *= Math.exp(-2.1 * q); h.sway = clamp(h.sway + h.om * q, -.55, .55); l -= q; } lean = (h.sg || 1) * PI - h.sway; h.pivot.x = damp(h.pivot.x, X, 15, dt); h.pivot.y = damp(h.pivot.y, Yh, 15, dt); h.pivot.z = .1; }
    if (lean !== undefined) { const v = dt > 0 ? (lean - o.tilt.x) / dt : 0; if (dt > 0) { o.b1.vx -= clamp(v - (h.lv || 0), -14, 14) * .16; h.lv = v; } o.tilt.x = lean; } o.pivot.copy(h.pivot); o.place(); const L = o.lowest();
    if (L.y < 0) { h.pivot.y -= L.y; o.pivot.copy(h.pivot); o.place(); const sp = dt > 0 ? Math.max(0, (prev - L.y) / dt) : 0; if (sp > 1.3 && h.cool <= 0 && (!h.slam || !h.slam.hit) && h.age > .30) { h.cool = .16; if (h.slam) h.slam.hit = true; G.floorHit(clamp(sp * .8, 4, 7), L); shakeCam(.03); } }
    if (dt > 0) h.vel.copy(h.pivot).sub(last).divideScalar(dt).clampLength(0, 8); const g = RIG.grip; g.position.copy(h.pivot); g.userData.palm.rotation.z = -o.tilt.x - PI;
  }
}
function beginSlam(h, side) { h.slam = { t: 0, side, from: -side * PI, p: h.pivot.clone(), hit: false }; oni.tilt.x = -side * PI; h.travel = 0; SFX.whoosh(side * .25, true); }

/* ── 벽돌 던지기, 의자 휘두르기 ── */
const bricks = [], brickProto = bake(brickModel());
function throwPath(tgt) { const from = planePoint(G.w / 2 + Math.min(G.w * .34, 220), G.dockTop - 60, 1.2), launch = planePoint(G.w / 2 + Math.min(G.w * .17, 130), Math.min(G.h * .42, G.dockTop - 130), 1.5), wind = launch.clone().add(V3(.32, .36, .64)), d = tgt.clone().sub(launch).normalize(); return { from, wind, launch, follow: launch.clone().addScaledVector(d, .70).add(V3(-.28, -.38, .02)) }; }
function throwPose(a, t) { const p = V3(), r = new THREE.Euler(); if (t < .095) { const u = ease(clamp(t / .095, 0, 1)); p.copy(a.from).lerp(a.wind, u); r.set(lerp(-.3, -1.65, u), lerp(-.25, -.48, u), lerp(.14, .50, u)); } else if (t < .18) { const u = easeIn((t - .095) / .085); p.copy(a.wind).lerp(a.launch, u); r.set(lerp(-1.65, .32, u), lerp(-.48, .16, u), lerp(.50, -.28, u)); } else if (t < .28) { const u = easeOut((t - .18) / .10); p.copy(a.launch).lerp(a.follow, u); r.set(lerp(.32, 1, u), .16, lerp(-.28, -.65, u)); } else { const u = ease(clamp((t - .28) / .18, 0, 1)); p.copy(a.follow).lerp(a.from, u); r.set(lerp(1, -.3, u), lerp(.16, -.25, u), lerp(-.65, .14, u)); } return { p, r }; }
function throwBrick(a) { a.thrown = true; const g = brickProto.clone(); g.scale.setScalar(K); g.position.copy(a.path.launch); g.quaternion.copy(RIG.tools.brick.quaternion); scene.add(g); while (bricks.length >= 9) scene.remove(bricks.shift().g); bricks.push({ g, t: a.t, from: a.path.launch.clone(), age: 0, fly: clamp(a.path.launch.distanceTo(oni.dead ? V3(0, 1, 0) : oni.pointAt(a.t)) / 24, .07, .16), hit: false, spin: V3(8, 3, -5), v: V3() }); SFX.whoosh(.25, true); }
function updateBricks(dt) {
  for (let i = bricks.length - 1; i >= 0; i--) {
    const b = bricks[i], g = b.g; b.age += dt; if (b.age > 6) { scene.remove(g); bricks.splice(i, 1); continue; } if (b.age > 5.4) g.scale.setScalar(K * (6 - b.age) / .6); if (b.rest) continue; g.rotation.x += b.spin.x * dt; g.rotation.y += b.spin.y * dt; g.rotation.z += b.spin.z * dt;
    if (!b.hit) { if (!hittable()) { b.hit = true; b.v.set(rnd(-.5, .5), 1, -5); continue; } const u = clamp(b.age / b.fly, 0, 1), to = oni.pointAt(b.t), n = oni.normalAt(b.t), at = to.clone().addScaledVector(n, .14); g.position.copy(b.from).lerp(at, u); g.position.y += Math.sin(u * PI) * .06; if (u >= 1) { b.hit = true; const dir = at.clone().sub(b.from).normalize(); applyHit({ k: 'brick', t: b.t, f: dir.clone().add(V3(0, -.05, 0)).normalize(), P: 1.75, n, side: Math.sign(b.t.phi) || 1 }); b.v.copy(dir).reflect(n).multiplyScalar(2.6); b.v.y = Math.max(1.4, b.v.y); b.v.x += rnd(-1.2, 1.2); b.v.z = Math.max(.8, b.v.z); puff(to, 3, .5, .16); } continue; }
    b.v.y -= GRAV * dt; g.position.addScaledVector(b.v, dt); if (g.position.y < .10) { g.position.y = .10; if (Math.abs(b.v.y) > 1.2) { b.v.y = Math.abs(b.v.y) * .28; b.v.x *= .5; b.v.z *= .5; b.spin.multiplyScalar(.4); SFX.floorCrash(clamp(g.position.x, -1, 1), true); } else { b.rest = true; g.rotation.set(0, g.rotation.y, 0); } }
  }
}
function releaseItem(P, ok) {
  const h = G.held; if (!h || h.P !== P) return; G.held = null; const chair = h.tool === 'chair'; if (!ok || h.tool !== G.tool || !hittable()) { if (chair) RIG.tools.chair.visible = false; return; } const I = pickAt(P.x, P.y) || P.info; if (!I) return;
  if (!chair) { const p = oni.pointAt(I); G.act = { type: 'throw', time: 0, t: I, path: throwPath(p), thrown: false }; return; }
  const a = P.trail[0]; let dx = P.x - a.x, dy = P.y - a.y; if (Math.hypot(dx, dy) < 30) { dx = P.x - P.x0; dy = P.y - P.y0; } const flat = Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy) * 1.15, s = flat ? (dx > 0 ? -1 : 1) : (P.x < G.w / 2 ? -1 : 1), t = flat ? side3(s, clamp(I.s, 90, 200)) : TOP(), r = RIG.tools.chair, n = flat ? oni.normalAt(t) : V3(0, 1, .22).normalize(), q = contactBasis(n, s, flat ? 'swing' : 'bonk'), pt = oni.pointAt(t);
  G.act = { type: 'chair', time: 0, t, flat, s, n, q, p0: r.position.clone(), q0: r.quaternion.clone(), wind: pt.clone().add((flat ? V3(s * .92, .20, .58) : V3(s * .12, 1.02, .45)).multiplyScalar(K)), wq: turnZ(q, -s * (flat ? 1.62 : 1.20)), hit: false }; SFX.whoosh(s * .35, true);
}
function updateItem(dt, rdt) {
  const h = G.held; if (h) { G.last = G.time; const P = h.P, r = RIG.tools[h.tool]; r.visible = true; if (h.tool === 'chair') { const p = planePoint(P.x, P.y, 1.0); p.x = clamp(p.x, -G.halfW * .8, G.halfW * .8); p.y = clamp(p.y, .7, 2.7); p.add(V3(0, -.62, .02)); if (!h.on) { h.on = true; r.position.copy(camRest(P.x < G.w / 2 ? -1 : 1)); } r.position.lerp(p, 1 - Math.exp(-20 * rdt)); r.quaternion.setFromEuler(new THREE.Euler(-.08, -PI / 2, .25 * clamp((P.x - P.x0) / 150, -1, 1))); } else { const p = hittable() && P.info ? throwPath(oni.pointAt(P.info)).from : planePoint(G.w * .8, G.dockTop - 60, 1.2); r.position.lerp(p, 1 - Math.exp(-20 * rdt)); r.rotation.set(-.30, -.30, .12); r.userData.head.visible = true; } }
  const a = G.act; if (!a) { if (G.tool === 'chair' && !h) RIG.tools.chair.visible = false; return; } a.time += dt;
  if (a.type === 'throw') { const r = RIG.tools.brick, q = throwPose(a.path, a.time); r.visible = true; r.position.copy(q.p); r.rotation.copy(q.r); if (!a.thrown && a.time >= .18) throwBrick(a); r.userData.head.visible = !a.thrown; if (a.time >= .46) { r.userData.head.visible = true; G.act = null; } return; }
  const r = RIG.tools.chair, c = .22, U = r.userData, lc = V3(-U.c, U.L, 0).multiplyScalar(KC); let p, q; if (oni.dead) { r.visible = false; G.act = null; return; } if (!a.end || a.time < c + .01) { const pt = oni.pointAt(a.t); a.end = pt.clone().sub(lc.clone().applyQuaternion(a.q)); }
  if (a.time < .065) { const u = easeOut(a.time / .065); p = a.p0.clone().lerp(a.wind, u); q = a.q0.clone().slerp(a.wq, u); } else if (a.time < c) { const u = easeIn((a.time - .065) / (c - .065)); p = a.wind.clone().lerp(a.end, u); q = a.wq.clone().slerp(a.q, u); } else if (a.time < c + .09) { p = a.end.clone(); q = a.q.clone(); } else { const u = clamp((a.time - c - .09) / (.68 - c - .09), 0, 1); p = a.end.clone().lerp(camRest(a.s, -1.04), easeIn(u)); q = turnZ(a.q, a.s * .75 * Math.sin(u * PI)); }
  r.visible = true; r.position.copy(p); r.quaternion.copy(q);
  if (!a.hit && a.time >= c) { a.hit = true; a.time = c; const f = a.flat ? V3(-a.s, .10, -.12).normalize() : V3(-a.s * .1, -1, -.1).normalize(), pt = oni.pointAt(a.t); applyHit({ k: 'chair', t: a.t, f, P: a.flat ? 2.45 : 2.6, n: a.n, side: a.s }); if (a.flat && oni && !oni.dying && !oni.dead) { const sd = Math.sign(f.x); oni.launch(V3(sd * 4.6, 5.0, .1), sd * 4.4); oni.setFace('shock', .9); } flash(oni.dead ? pt : oni.pointAt(a.t), .55); if (!oni.dead) { oni.place(); oni.shape(0, 0, G.time); } if (!oni.dead) { a.end = oni.pointAt(a.t).sub(lc.clone().applyQuaternion(a.q)); r.position.copy(a.end); } }
  if (a.time >= .68) { r.visible = false; G.act = null; }
}

/* ───────── 고무 식칼 (나 기르기 것 그대로) ───────── */
const toy = (() => {
  const T=THREE, AU=SFX.__k, pi=PI;
  const group=parent=>{const g=new T.Group();parent.add(g);return g;};
  const rig=group(handsRoot), grip=group(rig);
  rig.name='soft-toy';rig.visible=false;
  const part=(geo,m,x,y,z)=>{const o=mesh(geo,m,grip,false);o.position.set(x,y,z);return o;};
  const black=mat('#292735',{roughness:.46}),ivory=mat('#e4e7f0'),chrome=stainless(true);
  const ball=new T.SphereGeometry(1,18,12);
  const oval=(m,x,y,z,a,b,c)=>part(ball,m,x,y,z).scale.set(a,b,c);
  const handle=part(new T.CylinderGeometry(.068,.082,.58,16),black,.28,0,0);
  handle.rotation.z=-pi/2;
  oval(black,.565,-.004,0,.083,.084,.083);
  const collar=part(new T.CylinderGeometry(.077,.076,.066,16),chrome,.015,0,0);
  collar.rotation.z=pi/2;
  for(const x of [.093,.545])oval(ivory,x,0,.074,.018,.018,.010);
  // 손잡이를 감아쥔 손. 검지가 칼날 쪽, 손등이 위.
  // 다른 도구를 쥔 손과 같은 비율로 키운다. 검지가 칼날 쪽 받침 가까이 오게 손잡이 앞쪽을 쥔다.
  const HS=GRIP_SIZE*2.2,hand=buildGripHand(.075/HS),wristAt=hand.userData.wrist;
  hand.scale.setScalar(HS);hand.position.set(.25,0,0);grip.add(hand);
  const sleeve=buildSleeve(grip,V3(1,-.55,1),12);sleeve.scale.setScalar(2.05);
  rig.traverse(m=>{if(m.isMesh)m.castShadow=m.receiveShadow=false;});

  // 칼날: 길이가 고정된 띠. 고리마다 접선 각도를 받아 이어 붙인다. 칼끝(u=0)이 원점이다.
  // 단면: 칼등은 두껍고 날 쪽으로 갈수록 얇아지다가 날 끝에서 0이 된다.
  const N=48,profile=[
    [-1,0,'#ffffff'],[-.80,.30,'#f2f6fa'],[-.42,.88,'#e2e9f0'],[.70,1,'#cdd6df'],[.95,.78,'#b9c3cd'],[1,0,'#a7b1bc'],
    [.95,-.78,'#b9c3cd'],[.70,-1,'#cdd6df'],[-.42,-.88,'#e2e9f0'],[-.80,-.30,'#f2f6fa']
  ], M=profile.length;
  const geo=new T.BufferGeometry(), pos=new T.BufferAttribute(new Float32Array((N+1)*M*3),3);
  const glintA=new T.BufferAttribute(new Float32Array((N+1)*M),1);
  const colors=[],index=[],shape=[],angle=new Float32Array(N+1);
  for(let i=0;i<=N;i++){
    const u=i/N;
    // 칼등은 거의 곧다가 끝에서 살짝 떨어지고, 날은 배가 불렀다가 칼끝으로 날카롭게 올라온다.
    const top=.058*(1-Math.pow(1-Math.min(1,u/.34),1.75));
    const heel=1-.30*ease(clamp((u-.93)/.07,0,1));
    const bottom=-.19*(1-Math.pow(1-Math.min(1,u/.62),1.6))*heel;
    const thin=Math.min(1,.10+u*8);
    shape.push([Math.max(.0015,(top-bottom)*.5),.0155*thin,(top+bottom)*.5]);
    for(let j=0;j<M;j++){
      const k=i*M+j,next=i*M+(j+1)%M;
      colors.push(...col(profile[j][2]).toArray());
      if(i<N)index.push(k,k+M,next,next,k+M,next+M);
    }
  }
  for(let i=1;i<M-1;i++){
    const k=N*M;
    index.push(0,i+1,i,k,k+i,k+i+1);
  }
  geo.setIndex(index);geo.setAttribute('position',pos.setUsage(T.DynamicDrawUsage));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.setAttribute('aGlint',glintA.setUsage(T.DynamicDrawUsage));
  // 스테인팬과 같은 쇠 반사. 칼날을 따라 지나가는 번뜩임은 정점마다 빛을 더해서 그린다.
  const bladeMat=new T.MeshStandardMaterial({vertexColors:true,metalness:.9,roughness:.2,envMap:steelEnv,envMapIntensity:1.05,side:T.DoubleSide});
  bladeMat.onBeforeCompile=sh=>{
    sh.vertexShader='attribute float aGlint;\nvarying float vGlint;\n'+sh.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n\tvGlint=aGlint;');
    sh.fragmentShader='varying float vGlint;\n'+sh.fragmentShader.replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\n\ttotalEmissiveRadiance+=vec3(1.,.97,.9)*vGlint;');
  };
  bladeMat.customProgramCacheKey=()=>'soft-toy-blade-glint';
  const ribbon=mesh(geo,bladeMat,rig,false);
  ribbon.frustumCulled=false;

  /* 칼날의 휨은 부호가 있는 두 가지를 더한다. n은 칼끝→손잡이 방향을 화면에서 시계 방향으로 돌린 쪽이다.
     flap: 손잡이에 물린 채 칼끝이 옆으로 휘는 것. 양수면 칼끝이 손잡이 기준 n 쪽으로 간다. 출렁임·끌림을 맡는다.
     bow : 칼끝이 얼굴에 눌린 채 손이 밀고 들어올 때 가운데가 불룩해지는 것. 양수면 n 쪽으로 불룩하다.
     칼끝은 손잡이 쪽보다 몇 프레임 늦게 따라오게 해서, 빠르게 뒤집힐 때 S자를 지나간다. */
  const LAG=.05,HN=20,hq=new Float32Array(HN),ht=new Float32Array(HN);
  let hi=0,hn=0,clock=0;
  function remember(q){hi=(hi+1)%HN;hq[hi]=q;ht[hi]=clock;hn=Math.min(HN,hn+1);}
  function flapAgo(age){
    if(hn<2||age<=0)return hq[hi];
    const want=clock-age;
    let j=hi;
    for(let k=1;k<hn;k++){
      const p=(j-1+HN)%HN;
      if(ht[p]<=want){const span=ht[j]-ht[p];return span>1e-6?lerp(hq[p],hq[j],(want-ht[p])/span):hq[j];}
      j=p;
    }
    return hq[j];
  }
  const OFF=.066,basis=new T.Matrix4(),fx=V3(),fy=V3(-1,0,0),fz=V3();
  let straight=false;
  function shapeToy(a,bow,flap,still){
    const end=V3(.98,-.69,1.65).applyAxisAngle(V3(0,0,1),a).normalize();
    rig.rotation.z=still ? -a : 0;
    if(!(still && straight)){
      straight=still;
      const aa=still?0:a,bb=still?0:bow;
      // 넓은 면이 꺾이는 쪽으로 살짝 돌아눕는다. 휘는 방향이 바뀌면 도는 방향도 바뀐다.
      const lean=bb-.55*(still?0:flap),face=Math.tanh(lean*5),turn=Math.min(1,Math.abs(bb)+.35*Math.abs(still?0:flap));
      let x=0,y=0;
      for(let i=0;i<=N;i++){
        const u=i/N,f=still?0:flapAgo(LAG*(1-u));
        angle[i]=aa+bb*1.50*Math.tanh((.485-u)*5.1)*ease(clamp((1-u)/.19,0,1))-f*Math.pow(1-u,1.5);
        const r=angle[i];
        if(i){
          const mid=(angle[i-1]+r)*.5;
          x+=Math.cos(mid)/N;y-=Math.sin(mid)/N;
        }
        const [w,d,curve]=shape[i];
        const pinch=turn*(.18+.31*Math.exp(-(((u-.5)/.24)**2))+.24*ease(clamp((u-.78)/.20,0,1)));
        for(let j=0;j<M;j++){
          const [h,z]=profile[j],v=(h*w+curve)*(1-pinch);
          pos.setXYZ(i*M+j,x+Math.sin(r)*v,y+Math.cos(r)*v,z*d+face*h*w*pinch*.60);
        }
      }
      pos.needsUpdate=true;geo.computeVertexNormals();
      const offset=OFF*(1-.52*Math.min(1,Math.abs(bb)));
      grip.position.set(x+Math.sin(aa)*offset,y+Math.cos(aa)*offset,0);grip.rotation.z=-aa;
    }
    // 팔은 화면 오른쪽 아래에서 들어온다. 손은 그 팔 끝에서 손잡이를 감아쥔다.
    fx.set(0,end.y,end.z).normalize();fz.crossVectors(fx,fy);
    hand.quaternion.setFromRotationMatrix(basis.makeBasis(fx,fy,fz));
    sleeve.position.copy(wristAt).multiplyScalar(HS).applyQuaternion(hand.quaternion).add(hand.position);
    sleeve.quaternion.setFromUnitVectors(V3(0,1,0),end);
  }

  // 번뜩임: 손잡이 쪽에서 칼끝 쪽으로 빛줄기가 지나가고, 칼끝에서 별이 반짝인다.
  let glintT=-1,glintWait=0,nextGlint=5;
  let star=null,label=null;
  function mount(layer){
    star=document.createElement('div');star.className='os-glint';star.innerHTML='<svg viewBox="-50 -50 100 100" width="100%" height="100%" aria-hidden="true"><path d="M0-50Q7-7 50 0Q7 7 0 50Q-7 7-50 0Q-7-7 0-50Z" fill="#fff"/></svg>';layer.append(star);
    label=document.createElement('div');label.className='os-bop';label.hidden=true;layer.append(label);
  }
  function paintGlint(dt,L){
    if(glintWait>0){glintWait-=dt;if(glintWait<=0)glintT=0;}
    if(glintT<0)return;
    glintT+=dt/.46;
    const run=Math.min(1,glintT),c=1.2-1.45*run,on=glintT<1,fade=Math.sin(pi*run);
    for(let i=0;i<=N;i++){
      const u=i/N,k=on?Math.exp(-(((u-c)/.075)**2))*fade:0;
      for(let j=0;j<M;j++){
        const [h,z]=profile[j];
        glintA.array[i*M+j]=k*(z>=0?1.25:.3)*(h<-.3?1.35:1);
      }
    }
    glintA.needsUpdate=true;
    // 빛줄기가 칼끝에 닿을 즈음 별이 튄다.
    const s=clamp((glintT-.62)/.55,0,1);
    if(s>0 && s<1){
      const [x,y]=toScreen(rig.getWorldPosition(V3())),size=clamp(L*.5,30,64)*Math.sin(pi*s)*1.15;
      star.style.width=star.style.height=size+'px';star.style.margin=(-size/2)+'px 0 0 '+(-size/2)+'px';
      star.style.transform='translate('+x+'px,'+y+'px) rotate('+(s*80)+'deg)';
      star.style.opacity=1;
    }else star.style.opacity=0;
    if(glintT>1.2){glintT=-1;star.style.opacity=0;}
  }

  // 출렁임: 고무라 5Hz 남짓으로 여러 번 흔들리다 멎는다. bow는 닿을 때 7Hz쯤으로 '띠요이요잉' 떤다.
  const OMF=2*pi*5.2,ZF=.11,OMB=2*pi*7.2,ZB=.14,PUSH=8.5;
  const dyn={fq:0,fv:0,bq:0,bv:0,fT:0,bT:0,sig:1,flip:-9,armed:false,ring:0,limp:0,anchor:1,px:null,py:null,vx:0,vy:0,ax:0,ay:0};
  function settle(){Object.assign(dyn,{fq:0,fv:0,bq:0,bv:0,fT:0,bT:0,ring:0,limp:0,anchor:1,px:null,py:null,vx:0,vy:0,ax:0,ay:0});hn=0;hq.fill(0);}
  function integrate(dt,force){
    let left=Math.min(dt,.05);
    while(left>1e-7){
      const h=Math.min(left,1/240);
      dyn.fv+=(-OMF*OMF*(dyn.fq-dyn.fT)-2*ZF*OMF*dyn.fv+force)*h;dyn.fq+=dyn.fv*h;
      dyn.bv+=(-OMB*OMB*(dyn.bq-dyn.bT)-2*ZB*OMB*dyn.bv)*h;dyn.bq+=dyn.bv*h;
      left-=h;
    }
    dyn.fq=clamp(dyn.fq,-1.35,1.35);dyn.bq=clamp(dyn.bq,-1.3,1.3);
    dyn.fv=clamp(dyn.fv,-60,60);dyn.bv=clamp(dyn.bv,-90,90);
  }
  // 손이 움직이는 대로 칼끝이 늦게 따라오게 하는 힘. 칼을 곧게 본 칼끝 자리의 가속도를 쓴다.
  function inertia(x,y,a,dt,L){
    if(dyn.px===null||dt<1e-4){dyn.px=x;dyn.py=y;dyn.vx=dyn.vy=dyn.ax=dyn.ay=0;return 0;}
    const vx=(x-dyn.px)/dt,vy=(y-dyn.py)/dt;
    dyn.ax=lerp(dyn.ax,(vx-dyn.vx)/dt,.5);dyn.ay=lerp(dyn.ay,(vy-dyn.vy)/dt,.5);
    dyn.px=x;dyn.py=y;dyn.vx=vx;dyn.vy=vy;
    return clamp(-PUSH*(-dyn.ax*Math.sin(a)+dyn.ay*Math.cos(a))/L,-650,650);
  }
  // 출렁이는 크기: 지금 잡힌 모양에서 얼마나 벗어나 흔들리는지. 가만히 휘어 있기만 하면 0이다.
  const wobble=()=>Math.hypot(dyn.fq-dyn.fT,dyn.fv/OMF)+.8*Math.hypot(dyn.bq-dyn.bT,dyn.bv/OMB);

  /* 소리.
     꺼낼 때: 칼 뽑는 '스르릉'과 끝의 '챙'. 찌르러 갈 때: '휙'.
     닿을 때: 고무가 눌리는 '뾱'과 칼날이 떨며 내는 '띠요이요잉'. 끌 때: 고무가 살에 걸렸다 미끄러지는 '끽'.
     '띠요이요잉'은 화면의 칼날 출렁임 값으로 매 프레임 소리를 움직여서 눈에 보이는 박자와 같이 간다.
     소리를 만드는 함수는 (컨텍스트, 출력, 시각)을 받는다. 시험할 때 오프라인 컨텍스트에 그대로 그려 본다. */
  const au=(()=>{
    const live=()=>{const c=AU.ctx;return c&&c.state==='running'&&AU.on?c:null;};
    const panOf=x=>clamp(x/G.w*1.1-.55,-.5,.5);
    let rubber=null;
    function rubberWave(c){
      if(rubber&&rubber.c===c)return rubber.w;
      const n=12,re=new Float32Array(n),im=new Float32Array(n);
      for(let k=1;k<n;k++)im[k]=Math.pow(k,-1.45)*(k%2?1:.62);
      rubber={c,w:c.createPeriodicWave(re,im)};return rubber.w;
    }
    function envGain(c,dest,t,peak,a,d){
      const g=c.createGain();g.gain.setValueAtTime(0,t);
      g.gain.linearRampToValueAtTime(peak,t+a);g.gain.setTargetAtTime(0,t+a,d/4);
      g.connect(dest);return g;
    }
    function noiseBuf(c,sec){
      const len=Math.round(c.sampleRate*sec),b=c.createBuffer(1,len,c.sampleRate),d=b.getChannelData(0);
      for(let i=0;i<len;i++)d[i]=Math.random()*2-1;
      return b;
    }
    // 고무가 피부를 문지르며 내는 짧은 '끽'. 음이 살짝 오르고, 끈적하게 걸리는 떨림이 붙는다.
    function chirp(c,o,t,f0,f1,dur,peak,formant){
      const osc=c.createOscillator(),lfo=c.createOscillator(),lg=c.createGain();
      osc.setPeriodicWave(rubberWave(c));
      osc.frequency.setValueAtTime(f0,t);osc.frequency.exponentialRampToValueAtTime(f1,t+dur*.6);
      osc.frequency.exponentialRampToValueAtTime(f1*.93,t+dur);
      lfo.frequency.value=rnd(29,37);lg.gain.value=f0*.035;lfo.connect(lg);lg.connect(osc.frequency);
      const bp=c.createBiquadFilter();bp.type='bandpass';bp.frequency.value=formant;bp.Q.value=1.6;
      const lp=c.createBiquadFilter();lp.type='lowpass';lp.frequency.value=3000;
      osc.connect(bp);bp.connect(lp);lp.connect(envGain(c,o,t,peak,.004,dur));
      osc.start(t);lfo.start(t);osc.stop(t+dur*2.2);lfo.stop(t+dur*2.2);
    }
    function puff(c,o,t,dur,peak,f0,f1){
      const s=c.createBufferSource(),lp=c.createBiquadFilter();
      lp.type='lowpass';lp.frequency.setValueAtTime(f0,t);lp.frequency.exponentialRampToValueAtTime(f1,t+dur);
      s.buffer=noiseBuf(c,dur*1.6);s.connect(lp);lp.connect(envGain(c,o,t,peak,.002,dur));s.start(t);s.stop(t+dur*1.6);
    }
    // 칼끝이 볼에 닿는 '뾱': 말랑한 둔탁함 + 고무 끽 + 살갗 스치는 바람.
    function squish(c,o,t,power){
      const p=clamp(power,.4,1.2);
      const thump=c.createOscillator();thump.type='sine';
      thump.frequency.setValueAtTime(172*rnd(.95,1.05),t);thump.frequency.exponentialRampToValueAtTime(94,t+.085);
      thump.connect(envGain(c,o,t,.22*p,.003,.10));thump.start(t);thump.stop(t+.22);
      const f=rnd(500,560)*(.92+.12*p);
      chirp(c,o,t+.004,f,f*1.32,.068,.11*p,1350);
      puff(c,o,t,.032,.05*p,1700,520);
    }
    function squeak(c,o,t,pitch,power){
      chirp(c,o,t,pitch,pitch*1.18,rnd(.038,.056),.085*clamp(power,.3,1),rnd(1550,1900));
    }
    // 칼 뽑는 소리: 쇠가 긁히는 '스르르'가 올라가다 '챙' 하고 맑게 울린다.
    function shing(c,o,t){
      const n=c.createBufferSource();n.buffer=noiseBuf(c,.5);
      const scrape=c.createGain();scrape.gain.setValueAtTime(0,t);scrape.gain.linearRampToValueAtTime(.16,t+.05);
      scrape.gain.setValueAtTime(.16,t+.2);scrape.gain.exponentialRampToValueAtTime(.001,t+.34);
      const grind=c.createGain(),lfo=c.createOscillator(),lg=c.createGain();
      grind.gain.value=.65;lfo.frequency.value=41;lg.gain.value=.35;lfo.connect(lg);lg.connect(grind.gain);
      for(const [f0,f1,q] of [[2200,5600,7],[3500,7800,10]]){
        const bp=c.createBiquadFilter();bp.type='bandpass';bp.Q.value=q;
        bp.frequency.setValueAtTime(f0,t);bp.frequency.exponentialRampToValueAtTime(f1,t+.3);
        n.connect(bp);bp.connect(grind);
      }
      grind.connect(scrape);scrape.connect(o);
      n.start(t);n.stop(t+.5);lfo.start(t);lfo.stop(t+.5);
      const r0=t+.27,lp=c.createBiquadFilter();lp.type='lowpass';lp.frequency.value=9000;lp.connect(o);
      for(const [f,dec,amp] of [[2150,.85,.05],[3390,.65,.04],[4975,.5,.03],[6880,.34,.018],[8620,.24,.009]]){
        for(const det of [-1.2,1.2]){
          const osc=c.createOscillator();osc.type='sine';osc.frequency.value=f+det*f/2150;
          const eg=c.createGain();eg.gain.setValueAtTime(0,r0);eg.gain.linearRampToValueAtTime(amp,r0+.004);
          eg.gain.setTargetAtTime(0,r0+.004,dec/4.5);osc.connect(eg);eg.connect(lp);osc.start(r0);osc.stop(r0+dec*1.4);
        }
      }
    }
    // '띠요이요잉' 목소리. 계속 켜 두고 매 프레임 크기·음높이를 맞춘다. 프레임이 끊기면 0.1초 뒤 저절로 꺼진다.
    function voice(c,o){
      const pan=c.createStereoPanner?c.createStereoPanner():null,amp=c.createGain();
      amp.gain.value=0;
      if(pan){amp.connect(pan);pan.connect(o);}else amp.connect(o);
      const body=c.createOscillator(),over=c.createOscillator(),og=c.createGain(),twang=c.createOscillator();
      const wah=c.createBiquadFilter(),tg=c.createGain();
      body.type='sine';over.type='sine';og.gain.value=.13;twang.type='triangle';
      wah.type='lowpass';wah.Q.value=5;wah.frequency.value=700;tg.gain.value=0;
      body.connect(amp);over.connect(og);og.connect(amp);twang.connect(wah);wah.connect(tg);tg.connect(amp);
      const f0=rnd(292,318);
      body.frequency.value=twang.frequency.value=f0;over.frequency.value=f0*2;
      body.start();over.start();twang.start();
      const set=(param,v,t,tc)=>{param.cancelScheduledValues(t);param.setTargetAtTime(v,t,tc);};
      let quiet=true;
      return {
        frame(t,st,x){
          const level=clamp((st.wob-.03)*1.25,0,1),gain=.12*st.ring*Math.pow(level,1.2);
          // 조용한 동안에는 손대지 않는다.
          if(gain<1e-4 && quiet)return;
          quiet=gain<1e-4;
          const pitch=f0*(1+.15*Math.tanh((st.fq-st.fT)*1.5)+.24*Math.tanh((st.bq-st.bT)*1.8));
          set(amp.gain,gain,t,.012);amp.gain.setTargetAtTime(0,t+.1,.03);
          set(body.frequency,pitch,t,.006);set(twang.frequency,pitch,t,.006);set(over.frequency,pitch*2,t,.006);
          set(wah.frequency,620+1300*clamp((Math.abs(st.fv)/OMF+Math.abs(st.bv)/OMB)*1.1,0,1),t,.01);
          set(tg.gain,.5*st.ring*level,t,.01);
          if(pan)set(pan.pan,x,t,.03);
        },
        stop(t){
          amp.gain.cancelScheduledValues(t);amp.gain.setTargetAtTime(0,t,.015);
          for(const n of [body,over,twang])n.stop(t+.12);
        }
      };
    }
    let wob=null;
    return {
      contact(x,power){const c=live();if(c)squish(c,AU.out(panOf(x),.035,false,.5),c.currentTime,power);},
      squeak(x,speed,power){const c=live();if(c)squeak(c,AU.out(panOf(x),.02,false,.4),c.currentTime,560+520*clamp(speed,0,1),power);},
      shing(x){const c=live();if(c)shing(c,AU.out(panOf(x),.12,false,2),c.currentTime);},
      whoosh(x){if(live())SFX.whoosh(panOf(x),false);},
      frame(x,st){
        const c=live();
        if(!c){if(wob&&AU.ctx){wob.stop(AU.ctx.currentTime);}wob=null;return;}
        if(!wob)wob=voice(c,AU.out(0,.05));
        wob.frame(c.currentTime,st,panOf(x));
      },
      stop(){if(wob&&AU.ctx)wob.stop(AU.ctx.currentTime);wob=null;},
      lab:{squish,squeak,shing,voice}
    };
  })();

  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const step01=(a,b,t)=>ease(clamp((t-a)/(b-a),0,1));
  let action=null,waiting=null,pose=null,age=0,last=-10,chain=0;
  let equipStamp=null;
  const allowed=()=>hittable()&&G.tool==='toy'&&!document.hidden&&!G.off;
  const faceAt=()=>V3().setFromMatrixPosition(oni.face.matrixWorld);
  // 잠깐 멈출 때(화면을 내렸을 때, 창이 떴을 때 등): 하던 동작만 끊는다. 다시 보이면 꺼내는 연출을 되풀이하지 않는다.
  function pause(){
    action=waiting=pose=null;if(dimple){dimple.hold=false;dimple=null;}chain=0;last=-10;
    glintT=-1;glintWait=0;if(star)star.style.opacity=0;if(label)label.hidden=true;rig.visible=false;straight=false;settle();au.stop();
  }
  // 칼을 내려놓을 때(다른 도구·다른 모드): 다음에 꺼내면 처음부터 다시 겁먹는다.
  function reset(){
    pause();age=0;
  }
  function start(id,x,y,target){
    // 새로 누르면 튕겨 돌아오던 동작을 끊고 바로 간다. 지난 입력을 쌓아 두지 않는다.
    const contact=!action ? .13 : action.touched ? .085 : Math.max(.001,action.contact-action.t);
    chain=G.time-last<.46?Math.min(1,chain+.31):0;
    last=G.last=G.time;label.hidden=true;
    action={actor:oni,id,target,t:0,from:pose,touched:false,free:null,whooshed:false,
      x0:x,y0:y,x,y,cx:x,cy:y,fx:0,fy:0,drag:false,stuck:false,slid:0,lastSqueak:-1,
      inside:true,lastX:x,lastY:y,
      contact,tilt:rnd(.06,.32),force:rnd(.924,1.009)+chain*.045};
    dyn.limp=0;
  }
  function press(P){
    if(!allowed())return;const target=P.info&&P.info.inside?P.info:null;
    if(!target){waiting={id:P.id,x:P.x,y:P.y,moved:false};return;}
    waiting=null;start(P.id,P.x,P.y,target);
  }
  function move(P){
    const s=waiting||action;if(!s||s.id!==P.id)return;s.x=P.x;s.y=P.y;
    if(s===waiting){s.moved=true;return;}
    if(!s.drag&&Math.hypot(s.x-s.x0,s.y-s.y0)>4){s.drag=true;if(s.touched&&pose){s.cx=pose.x;s.cy=pose.y;}}
  }
  function up(P,ok){if(waiting?.id===P.id)waiting=null;if(action?.id===P.id){if(ok)action.id=null;else pause();}}
  // 칼끝은 손가락을 늦게 따라온다. 얼굴 위에서는 고무가 살에 걸려 있다가, 손이 충분히 앞서면 미끄러지며 따라붙는다.
  function track(s,dt,L,width,floor){
    if(!s.drag)return toScreen(oni.pointAt(s.target));
    if(s.released)return [s.cx,s.cy];
    if(s.id===null)s.released=true;
    const x=clamp(s.x,6,width-8),y=clamp(s.y,16,floor+5);
    const dx=x-s.cx,dy=y-s.cy,distance=Math.hypot(dx,dy);
    const onSkin=s.inside && s.touched && s.free===null;
    if(s.stuck && (!onSkin || distance>.15*L)){
      s.stuck=false;
      if(onSkin && s.t-s.lastSqueak>.07){s.lastSqueak=s.t;au.squeak(s.cx,distance/(.4*L),.75);dyn.fv+=(dyn.fq>0?-1:1)*6;}
    }
    if(!s.stuck){
      const k=Math.min(Math.exp(-(onSkin?26:18)*dt),.36*L/Math.max(.001,distance));
      const ox=s.cx,oy=s.cy;
      s.cx=x-k*dx;s.cy=y-k*dy;
      const moved=Math.hypot(s.cx-ox,s.cy-oy);
      if(onSkin){
        // 계속 미끄러지는 동안에도 일정 거리마다 '끽'.
        s.slid+=moved;
        const speed=moved/Math.max(dt,1e-3)/(4*L);
        if(s.slid>.26*L*rnd(.8,1.2) && s.t-s.lastSqueak>.06){s.slid=0;s.lastSqueak=s.t;au.squeak(s.cx,speed,.35+.65*clamp(speed*1.6,0,1));}
        if(Math.hypot(x-s.cx,y-s.cy)<.035*L)s.stuck=true;
      }
    }
    const scale=Math.max(.36*L,distance);
    s.fx=damp(s.fx,(x-s.cx)/scale,27,dt);s.fy=damp(s.fy,(y-s.cy)/scale,27,dt);
    const vx=s.cx-s.lastX,vy=s.cy-s.lastY,ds=Math.hypot(vx,vy);
    if(ds>=2){
      s.lastX=s.cx;s.lastY=s.cy;
      G.last=G.time;
      const hit=pickOn(s.cx,s.cy);
      s.inside=!!hit;
      if(hit && s.free===null)s.spot=hit;
    }
    return [s.cx,s.cy];
  }
  const pickOn=(x,y)=>{const q=pickAt(x,y);return q&&q.inside?q:null;};
  // 칼끝이 닿을 때 몸이 살짝 밀린다.
  function nudge(x,y,power,L){
    const [hx,hy]=toScreen(faceAt()),across=clamp((x-hx)/(.55*L),-1,1);
    oni.tilt.vx-=across*.5*power;oni.b1.vx-=across*1.6*power;oni.b1.vz-=.9*power;oni.vtw-=across*3*power;
  }
  // 누르는 동안 유리가 칼끝 자리에서 쏙 들어간다. 떼면 말랑하게 튀어나온다.
  let dimple=null;
  function pressFace(spot,depth){
    if(!spot||depth<=0){if(dimple){dimple.hold=false;dimple=null;}return;}
    if(!dimple){dimple={phi:0,s:0,k:0,v:0,w:9,hold:true};oni.dents.push(dimple);}
    dimple.phi=spot.phi;dimple.s=clamp(spot.s,8,236);dimple.k=clamp(depth*16,0,.42);dimple.v=0;
    if(!oni.dents.includes(dimple))oni.dents.push(dimple);
  }
  function update(dt){
    if(G.tool!=='toy'){if(age||rig.visible||action||waiting)reset();return;}
    // 칼 단추를 다시 누르면 새로 꺼낸 것으로 본다.
    if(G.toolAt!==equipStamp){equipStamp=G.toolAt;reset();}
    if(!allowed()){pause();return;}
    if(waiting?.moved){
      waiting.moved=false;
      const target=pickOn(waiting.x,waiting.y);
      if(target){start(waiting.id,waiting.x,waiting.y,target);waiting=null;}
    }
    rig.visible=true;
    const first=age===0;
    age+=dt;clock+=dt;
    const width=G.w,height=G.h;
    const z=.95,unit=worldPerPx()*(G.camDist-z)/G.camDist;
    const floor=Math.min(G.dockTop-8,toScreen(V3(0,.035,z))[1]);
    const L=Math.min(width*.282,Math.max(48,Math.min(182,.62/unit)),floor*.36);
    const [hx,hy]=toScreen(faceAt());
    const rest={x:width/2+Math.min(width*.196,L*1.08),y:floor-L*1.64+Math.sin(G.time*2.3)*.022*L,a:.976+.035*Math.sin(G.time*1.74)};
    // 꺼낼 때: 화면 밖 오른쪽 아래에서 얼굴 앞으로 칼끝을 쑥 들이밀고, 잠깐 멈췄다가 제자리로 내려간다.
    // 칼끝은 볼 옆에서 얼굴 한가운데를 겨누고, 칼자루와 손까지 화면 안에 다 들어오게 둔다.
    let p={x:rest.x,y:rest.y,a:rest.a};
    if(!reduced.matches && age<1.6){
      const pa=.92,px=clamp(hx+L*.55,L*.3,width-L*(1.58*Math.cos(pa)+.3)),py=clamp(hy+L*.32,56,floor-L*(1.58*Math.sin(pa)+.25));
      const enter=1-Math.pow(1-clamp(age/.3,0,1),3),leave=step01(1.05,1.55,age);
      const sx=width+L*.4,sy=floor+L*.15;
      p={x:lerp(lerp(sx,px,enter),rest.x,leave),y:lerp(lerp(sy,py,enter),rest.y,leave),a:lerp(lerp(1.2,pa,enter),rest.a,leave)};
    }
    if(first){
      au.shing(width*.8);
      if(!reduced.matches){glintT=-1;glintWait=.3;}
    }
    let pinned=false,anchorT=1,depth=0;
    dyn.fT=0;dyn.bT=0;
    const s=action;
    if(s){
      const [x,y]=track(s,dt,L,width,floor);
      const low=step01(floor-.83*L,floor,y);
      s.t+=dt;
      const t=s.t-s.contact;
      const turn=s.free===null ? 1 : 1-step01(0,.28,t-s.free);
      const a=s.tilt-low*1.10+turn*(s.fy*.38*(1-low*.78)+s.fx*.05);
      const ca=Math.cos(a),sa=Math.sin(a);
      if(t<0){
        // 찌르기: 살짝 뒤로 뺐다가 곧게 찌른다. 이때까지 칼날은 꼿꼿하다.
        const from=s.from||rest,f=clamp(s.t/s.contact,0,1);
        const back=Math.sin(pi*clamp(f/.55,0,1))*.24*L,move=step01(.22,1,f);
        p={x:lerp(from.x,x,move)+ca*back,y:lerp(from.y,y,move)+sa*back,a:lerp(from.a,a,step01(0,.6,f))};
        anchorT=1-step01(.45,1,f);dyn.anchor=anchorT;
        if(!s.whooshed && f>.25){s.whooshed=true;au.whoosh(x);}
      }else{
        if(!s.touched){
          s.touched=true;s.pulse=s.t;s.labelY=y;
          // 어느 쪽으로 꺾일지: 끌면서 닿았으면 끄는 쪽으로, 연타면 번갈아, 아니면 그때그때.
          const shear=-(s.fx*-sa+s.fy*ca);
          if(s.drag && Math.abs(shear)>.12)dyn.sig=shear>0?-1:1;
          else if(chain>0)dyn.sig=Math.random()<.72?-dyn.sig:dyn.sig;
          else dyn.sig=Math.random()<.5?-1:1;
          dyn.armed=false;dyn.limp=1;dyn.ring=1;
          const onFace=!s.drag || pickOn(x,y);
          if(onFace){au.contact(x,s.force+chain*.25);nudge(x,y,.8+.4*chain,L);s.spot=s.drag?onFace:s.target;applyHit({k:'toy',t:s.spot,f:V3(0,0,-1),P:.4,side:1});}
          else s.inside=false;
          label.textContent=ui.word('복');
          const byFace=Math.abs(y-hy)<L*1.2;
          let space=byFace?Math.max(hx+L*1.17,x+.56*L):x-.69*L;
          label.style.left=clamp(space,42,width-42)+'px';
          label.style.fontSize=clamp(L*.24,19,32)+'px';
          label.hidden=!s.inside;
        }
        if(s.id===null && t>=.17 && s.free===null){
          s.free=t;
          // 눌려 있던 칼날이 풀리면서 칼끝이 튕겨 나간다.
          dyn.fv+=dyn.sig*Math.abs(dyn.bq)*26;
          dyn.ring=Math.max(dyn.ring,.45);
        }
        const r=s.free===null?0:t-s.free;
        // 닿고 나서 아주 잠깐은 진짜 칼처럼 꼿꼿하게 박혀 있다가 접힌다.
        const slump=step01(.17,.64,t),load=step01(.045,.12,t);
        if(s.free===null){
          pinned=true;anchorT=0;
          // 손가락이 칼끝보다 앞선 만큼: 칼날 방향(밀기·당기기)과 옆 방향(끌기)으로 나눈다.
          const lead=s.fx*ca+s.fy*sa,shear=-(s.fx*-sa+s.fy*ca);
          dyn.fT=clamp(1.05*shear,-1,1)*load;
          const mag=clamp((s.force+slump*.084)*load*(1-.9*clamp(lead*2.2,0,1))+load*.34*Math.max(0,-lead),0,1.25);
          // 당겨서 펴졌다가 다시 밀리면 그때 휘어 있는 쪽이나 아무 쪽으로 새로 꺾인다.
          if(s.drag && load>=1 && mag<.3)dyn.armed=true;
          else if(dyn.armed && mag>.45){
            dyn.armed=false;
            const was=dyn.sig;
            dyn.sig=Math.abs(dyn.fq)>.35?(dyn.fq>0?-1:1):(Math.random()<.5?-1:1);
            if(dyn.sig!==was){dyn.flip=clock;dyn.ring=Math.max(dyn.ring,.55);}
          }
          // 옆으로 세게 끌면 반대쪽으로 '뾱' 뒤집힌다.
          const want=dyn.fT>.12?-1:dyn.fT<-.12?1:0;
          if(want && want!==dyn.sig && (Math.abs(dyn.bq)<.2 || Math.abs(dyn.fT)>.55) && clock-dyn.flip>.16){
            dyn.sig=want;dyn.flip=clock;dyn.ring=Math.max(dyn.ring,.7);
            if(s.inside && s.t-s.lastSqueak>.05){s.lastSqueak=s.t;au.squeak(x,.55,.9);}
          }
          dyn.bT=dyn.sig*mag*.84;
          // 꼿꼿하게 박힌 순간 볼이 제일 깊이 눌리고, 칼날이 접히면 조금 풀린다.
          depth=s.inside?(.02*(1-load)+(.010+.014*Math.min(1,Math.abs(dyn.bq)))*load):0;
        }else{
          dyn.fT=.10*Math.cos(a);
        }
        const back=step01(0,.16,r),home=step01(.22,.58,r);
        p={x:lerp(x+back*L*.245,rest.x,home),y:lerp(y+L*((s.drag ? 0 : slump*.12*(1-low))-.15*back),rest.y,home),
          a:lerp(a-.10*back,rest.a,home)};
        if(t<.32){
          const f=clamp(t/.31,0,1);
          if(t>.16 && s.id!==null && !s.heldLabel){s.heldLabel=true;label.textContent=ui.word('복')+'…';}
          label.style.top=Math.max(45,s.labelY-L*(.24+.245*easeOut(f)))+'px';
          label.style.transform='translate(-50%,-50%) rotate(-10deg) scale(' + (.77+.34*Math.sin(f*pi)+.19*step01(0,.17,f)) + ')';
          label.style.opacity=1-step01(.54,1,f);
        }else label.hidden=true;
        if(r>.86){action=null;p={x:rest.x,y:rest.y,a:rest.a};}
      }
    }
    pressFace(depth>0 ? s.spot : null,depth);
    // 들키기 전(칼을 꺼내 든 뒤, 찌르러 가는 동안)에는 칼날이 꼿꼿하다. 남아 있던 출렁임도 바로 잡는다.
    const stiff=!dyn.limp;
    if(stiff){
      const k=Math.exp(-34*dt);
      dyn.fq*=k;dyn.fv*=k;dyn.bq*=k;dyn.bv*=k;
    }
    integrate(dt,stiff?0:inertia(p.x,p.y,p.a,dt,L));
    if(stiff)inertia(p.x,p.y,p.a,dt,L);
    dyn.ring*=Math.exp(-dt/.34);
    remember(dyn.fq);
    if(!s || s.free!==null || s.t>=s.contact)dyn.anchor=damp(dyn.anchor,anchorT,32,dt);
    const wob=wobble();
    const still=!action && wob<.002 && Math.abs(dyn.fq)<.002 && Math.abs(dyn.bq)<.002 && Math.abs(flapAgo(LAG)-dyn.fq)<.002;
    if(still){dyn.fq=dyn.fv=dyn.bq=dyn.bv=0;dyn.limp=0;}
    shapeToy(p.a,dyn.bq,still?0:dyn.fq,still);
    pose={x:p.x,y:p.y,a:p.a};
    // 칼끝이 떨어져 있을 때는 손을 제자리에 두고 칼끝이 출렁인다.
    if(dyn.anchor>.001 && !still){
      const gx=Math.cos(p.a)+Math.sin(p.a)*OFF,gy=-Math.sin(p.a)+Math.cos(p.a)*OFF;
      p.x+=L*(gx-grip.position.x)*dyn.anchor;
      p.y-=L*(gy-grip.position.y)*dyn.anchor;
    }
    rig.position.copy(planePoint(p.x,p.y,z));rig.scale.setScalar(unit*L);
    rig.updateMatrixWorld(true);
    // 들고만 있어도 가끔 칼날이 번뜩인다.
    if(!action && !reduced.matches){nextGlint-=dt;if(nextGlint<=0){nextGlint=rnd(4.5,7);if(glintT<0)glintT=0;}}
    paintGlint(dt,L);
    au.frame(p.x,{wob,ring:dyn.ring,fq:dyn.fq,fT:dyn.fT,bq:dyn.bq,bT:dyn.bT,fv:dyn.fv,bv:dyn.bv});
  }
  return {mount,press,move,up,update,reset,pause,rig};
})();

/* ───────── 맞을 때 하는 말 ─────────
   안 맞으면 아무 말도 안 하고 쳐다보기만 한다. 맞으면 말풍선으로 하나씩 뱉고, 맞을수록 더 자주 뱉는다.
   일본어·중국어의 |는 두 줄이 될 때 나눠도 되는 자리다. 화면에는 안 나온다. */
const LANGS = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'];
const LINES = {
  a: [
    ['당신은 소중한 사람이에요', 'You are precious', 'あなたは|大切な人です', '你很珍贵', '你很珍貴'], ['존재만으로 충분해요', 'Just existing is enough', 'いるだけで|十分です', '你存在就已经足够', '你存在就已經足夠'], ['지금 그대로도 완벽해요', "You're perfect as you are", '今のままで|完璧です', '现在的你就很完美', '現在的你就很完美'],
    ['당신은 빛나고 있어요', 'You are shining', 'あなたは|輝いています', '你在发光', '你在發光'], ['당신은 생각보다 강한 사람이에요', "You're stronger than you think", 'あなたは|思っているより|強い人です', '你比自己想的更坚强', '你比自己想的更堅強'], ['마음이 참 따뜻하시네요', 'You have such a warm heart', '心が|あたたかい|方ですね', '你的心真温暖', '你的心真溫暖'],
    ['세상에 하나뿐인 당신이에요', "There's only one you", '世界に|たった一人の|あなたです', '世界上只有一个你', '世界上只有一個你'], ['웃는 모습이 참 좋아요', 'I love your smile', '笑顔が|すてきです', '你笑起来真好看', '你笑起來真好看'], ['이미 잘하고 있어요', "You're already doing great", 'もう十分|がんばっています', '你已经做得很好了', '你已經做得很好了'],
    ['뭘 해도 될 사람이에요', "You'll succeed at anything", '何をやっても|うまくいく人です', '你做什么都会成功', '你做什麼都會成功'], ['당신에겐 특별한 힘이 있어요', 'You have a special power', 'あなたには|特別な力が|あります', '你有特别的力量', '你有特別的力量'], ['당신의 가능성은 무한해요', 'Your potential is limitless', 'あなたの|可能性は|無限です', '你的潜力无限', '你的潛力無限'],
    ['당신의 오늘을 응원해요', "I'm cheering for you today", 'あなたの|今日を|応援します', '为你的今天加油', '為你的今天加油'], ['당신이라면 할 수 있어요', 'You can do it', 'あなたなら|できます', '你一定可以', '你一定可以'], ['스스로를 믿어 보세요', 'Believe in yourself', '自分を信じて|みてください', '相信自己吧', '相信自己吧'],
    ['천천히 가도 괜찮아요', "It's okay to go slow", 'ゆっくりでも|大丈夫です', '慢慢来也没关系', '慢慢來也沒關係'], ['한 걸음이면 충분해요', 'One step is enough', '一歩で|十分です', '迈出一步就够了', '邁出一步就夠了'], ['내일은 더 좋아질 거예요', 'Tomorrow will be better', '明日は|もっと|良くなります', '明天会更好', '明天會更好'],
    ['당신의 계절이 오고 있어요', 'Your season is coming', 'あなたの|季節が|来ます', '属于你的季节|正在到来', '屬於你的季節|正在到來'], ['꿈은 이루어져요', 'Dreams come true', '夢は叶います', '梦想会成真', '夢想會成真'], ['지금부터가 시작이에요', 'It all starts now', 'ここからが|始まりです', '一切从现在开始', '一切從現在開始'],
    ['태어나 줘서 고마워요', 'Thank you for being born', '生まれてきて|くれて|ありがとう', '谢谢你来到这个世界', '謝謝你來到這個世界'], ['당신 잘못이 아니에요', "It's not your fault", 'あなたの|せいじゃ|ありません', '不是你的错', '不是你的錯'], ['그동안 많이 힘들었죠', "You've been through a lot", '今まで|つらかったですね', '这些日子很辛苦吧', '這些日子很辛苦吧'],
    ['울어도 괜찮아요', "It's okay to cry", '泣いても|いいんですよ', '哭也没关系', '哭也沒關係'], ['혼자가 아니에요', "You're not alone", 'ひとりじゃ|ありません', '你不是一个人', '你不是一個人'], ['다 지나갈 거예요', 'This too shall pass', 'きっと|過ぎていきます', '都会过去的', '都會過去的'],
    ['오늘도 잘 버텼어요', 'You made it through today', '今日も|よく|がんばりました', '今天也撑过来了', '今天也撐過來了'], ['애쓰지 않아도 돼요', "You don't have to try so hard", '無理しなくて|いいんです', '不用那么努力也可以', '不用那麼努力也可以'], ['조금 쉬어 가도 돼요', "It's okay to rest", '少し|休んでも|いいですよ', '休息一下也可以', '休息一下也可以'],
    ['제가 곁에 있을게요', "I'm right here with you", '私が|そばにいます', '我会陪着你', '我會陪著你'], ['안아 드릴게요', 'Let me give you a hug', '抱きしめて|あげます', '让我抱抱你', '讓我抱抱你'], ['그럴 수 있어요', 'It happens', 'そういうことも|あります', '这很正常', '這很正常'], ['다 잘될 거예요', 'Everything will be fine', 'きっと|うまくいきます', '一切都会好的', '一切都會好的']
  ],
  b: [
    ['당신은 기적이에요', 'You are a miracle', 'あなたは奇跡です', '你就是奇迹', '你就是奇蹟'], ['당신은 우주예요', 'You are the universe', 'あなたは宇宙です', '你就是宇宙', '你就是宇宙'], ['당신은 봄이에요', 'You are spring', 'あなたは春です', '你就是春天', '你就是春天'], ['당신은 바다예요', 'You are the ocean', 'あなたは海です', '你就是大海', '你就是大海'],
    ['당신은 별이에요', 'You are a star', 'あなたは星です', '你就是星星', '你就是星星'], ['당신은 꽃이에요', 'You are a flower', 'あなたは花です', '你就是花', '你就是花'], ['당신이 곧 정답이에요', 'You are the answer', 'あなたこそが|正解です', '你就是答案', '你就是答案'], ['온 우주가 당신을 응원해요', 'The whole universe is cheering for you', '宇宙全体が|あなたを|応援しています', '整个宇宙|都在为你加油', '整個宇宙|都在為你加油'],
    ['당신은 당신이라서 좋아요', "I like you because you're you", 'あなたは|あなただから|素敵です', '因为是你，所以很好', '因為是你，所以很好'], ['당신의 모든 순간이 선물이에요', 'Your every moment is a gift', 'あなたの|すべての瞬間が|贈り物です', '你的每一刻都是礼物', '你的每一刻都是禮物'], ['행복은 이미 당신 안에 있어요', 'Happiness is already within you', '幸せは|もう|あなたの中に|あります', '幸福已经在你心里', '幸福已經在你心裡'],
    ['당신이 웃으면 세상이 웃어요', 'When you smile, the world smiles', 'あなたが|笑えば|世界が|笑います', '你笑，世界就笑', '你笑，世界就笑'], ['모든 건 당신을 위해 일어나요', 'Everything happens for you', 'すべては|あなたのために|起きています', '一切都是为你而发生', '一切都是為你而發生'], ['마음이 시키는 대로 하세요', 'Follow your heart', '心のままに', '跟着你的心走', '跟著你的心走']
  ],
  c: [
    ['소중해요', 'Precious', '大切です', '珍贵', '珍貴'], ['빛나요', 'Shining', '輝いてます', '在发光', '在發光'], ['최고예요', 'The best', '最高です', '最棒', '最棒'], ['완벽해요', 'Perfect', '完璧です', '完美', '完美'], ['사랑해요', 'I love you', '愛してます', '爱你', '愛你'], ['고마워요', 'Thank you', 'ありがとう', '谢谢', '謝謝'], ['충분해요', 'Enough', '十分です', '足够了', '足夠了'],
    ['괜찮아요', "It's okay", '大丈夫', '没关系', '沒關係'], ['힘내요', 'Cheer up', 'がんばって', '加油', '加油'], ['기적', 'Miracle', '奇跡', '奇迹', '奇蹟'], ['사랑', 'Love', '愛', '爱', '愛'], ['우주', 'Universe', '宇宙', '宇宙', '宇宙'], ['별', 'Star', '星', '星星', '星星'], ['꽃', 'Flower', '花', '花', '花'], ['봄', 'Spring', '春', '春天', '春天']
  ]
};
const TOOLS = { hand: ['맨손', 'Hands', '素手', '徒手', '徒手'], rope: ['줄넘기', 'Rope', 'なわとび', '跳绳', '跳繩'], brick: ['벽돌', 'Brick', 'レンガ', '砖头', '磚頭'], hammer: ['망치', 'Mallet', 'ハンマー', '锤子', '錘子'], pan: ['팬', 'Pan', 'フライパン', '平底锅', '平底鍋'], bat: ['방망이', 'Bat', 'バット', '球棒', '球棒'], chair: ['의자', 'Chair', '椅子', '椅子', '椅子'], toy: ['칼', 'Knife', '包丁', '刀', '刀'] };
const HINT = {
  hand: ['톡 치기 · 쓸어 치기 · 꾹 눌러서 잡기', 'Tap · Swipe · Hold to grab', 'タップ・スワイプ・長押しでつかむ', '点击 · 滑动 · 长按抓住', '點擊 · 滑動 · 長按抓住'], rope: ['쓸면 채찍질 · 꾹 누르고 당기면 조이기', 'Swipe to whip · Hold and pull to tighten', 'スワイプでムチ・長押しで引くと締まる', '滑动抽打 · 长按拉紧', '滑動抽打 · 長按拉緊'],
  brick: ['누르면 던지기', 'Tap to throw', 'タップで投げる', '点击投掷', '點擊投擲'], hammer: ['톡 내려치기 · 쓸어 치기', 'Tap to smash · Swipe to swing', 'タップでたたく・スワイプで振る', '点击砸下 · 滑动挥打', '點擊砸下 · 滑動揮打'], pan: ['톡 내려치기 · 쓸어 치기', 'Tap to smash · Swipe to swing', 'タップでたたく・スワイプで振る', '点击砸下 · 滑动挥打', '點擊砸下 · 滑動揮打'],
  bat: ['쓸어 치기 · 꾹 눌렀다 놓으면 풀스윙', 'Swipe to swing · Hold and release for a full swing', 'スワイプで振る・長押しして離すとフルスイング', '滑动挥打 · 长按松开全力一击', '滑動揮打 · 長按鬆開全力一擊'], chair: ['내려치기 · 옆으로 후려치기', 'Swing down · Swing sideways', '振り下ろす・横に振る', '向下砸 · 向旁挥', '向下砸 · 向旁揮'], toy: ['찌르기 · 누른 채 끌기', 'Poke · Hold and drag', 'つつく・押したまま動かす', '戳 · 按住拖动', '戳 · 按住拖動']
};
const POPS = {
  en: { jab: ['Pow!', 'Bam!', 'Whap!'], hook: ['Crack!', 'Wham!'], upper: ['Boom!', 'Thwack!'], chop: ['Thud!', 'Crack!'], slap: ['Slap!', 'Smack!'], flick: ['Tok!', 'Flick!'], hammer: ['Krak!', 'Bonk!', 'Whack!'], pan: ['Clang!', 'Claang!'], bat: ['Thwack!', 'Crack!'], full: ['Ka-boom!!'], rope: ['Whip!', 'Snap!'], chair: ['Crash!!', 'Smash!'], ground: ['Thud!', 'Clatter!'], slam: ['Slam!!', 'Thump!'], brick: ['Krak!', 'Thunk!'], eye: ['Boing!'], '뽕!': 'Pop!', 복: 'Boop' },
  ja: { jab: ['ボカッ！', 'バシッ！', 'ドカッ！'], hook: ['ガツン！', 'バキッ！'], upper: ['ドゴッ！', 'ガッ！'], chop: ['ゴン！', 'バキッ！'], slap: ['パーン！', 'ピシャッ！'], flick: ['パチン！', 'ビシッ！'], hammer: ['ゴツン！', 'バキッ！', 'ガッ！'], pan: ['カーン！', 'ガーン！'], bat: ['バゴッ！', 'ドカッ！'], full: ['ドッカーン！！'], rope: ['ビシッ！', 'バシッ！'], chair: ['ドガッ！！', 'ガシャーン！'], ground: ['ドン！', 'ガタッ！'], slam: ['ドスン！！', 'ドガーン！'], brick: ['ゴツッ！', 'ドカッ！'], eye: ['ビヨーン！'], '뽕!': 'ポン！', 복: 'ぷに' },
  'zh-Hans': { jab: ['砰！', '啪！', '嘭！'], hook: ['咚！', '砰！'], upper: ['轰！', '砰！'], chop: ['咚！', '啪！'], slap: ['啪！'], flick: ['嗒！'], hammer: ['咔！', '砰！', '咚！'], pan: ['铛！', '铛！！'], bat: ['啪！', '砰！'], full: ['轰隆！！'], rope: ['啪！', '唰！'], chair: ['哐！！', '哗啦！'], ground: ['咚！', '哐！'], slam: ['咚！！', '轰！'], brick: ['咔！', '砰！'], eye: ['啵！'], '뽕!': '啵！', 복: '噗' },
  'zh-Hant': { jab: ['砰！', '啪！', '嘭！'], hook: ['咚！', '砰！'], upper: ['轟！', '砰！'], chop: ['咚！', '啪！'], slap: ['啪！'], flick: ['嗒！'], hammer: ['咔！', '砰！', '咚！'], pan: ['鐺！', '鐺！！'], bat: ['啪！', '砰！'], full: ['轟隆！！'], rope: ['啪！', '唰！'], chair: ['哐！！', '嘩啦！'], ground: ['咚！', '哐！'], slam: ['咚！！', '轟！'], brick: ['咔！', '砰！'], eye: ['啵！'], '뽕!': '啵！', 복: '噗' }
};
let lang = 0;
const tr = a => a[lang] || a[0];
const popWord = k => { const L = POPS[LANGS[lang]], w = L && L[k] || POP[k] || k; return Array.isArray(w) ? pick(w) : w; };

const talk = { bag: {}, last: null, next: 0, until: 0, rate: 0 };
function drawLine(set) { let b = talk.bag[set]; if (!b || !b.length) { b = talk.bag[set] = LINES[set].slice(); for (let i = b.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [b[i], b[j]] = [b[j], b[i]]; } if (b[b.length - 1] === talk.last) b.unshift(b.pop()); } return talk.last = b.pop(); }
function talkOnHit(P, k) {
  const f = oni.frac; talk.rate = Math.min(1, talk.rate + .10 + P * .05); if (oni.dead || oni.dying && talk.until > G.time) return; ui.bump(P); if (G.time < talk.next) return;
  const set = f > .80 ? 'c' : f > .42 && Math.random() < .5 ? 'b' : 'a', raw = tr(drawLine(set)), line = raw.replace(/\|/g, '\u200b'), n = [...raw.replace(/\|/g, '')].length, wide = lang > 1 ? 1.5 : lang === 1 ? .55 : 1;
  const read = .42 + n * .062 * wide, gap = set === 'c' ? lerp(.42, .20, smooth(.80, .98, f)) : read * lerp(1.5, .92, clamp(f / .8 + talk.rate * .2, 0, 1)); talk.next = G.time + gap; talk.until = G.time + read + .95; ui.say(line, f); oni.talk = Math.min(1.1, .16 + n * .055 * wide); oni.calm = 'glad'; SFX.talk(clamp(Math.round(n * .42 * wide), 1, 7), { hurt: f, pan: clamp(oni.c.x, -.6, .6) });
}
function updateTalk(rdt) { talk.rate = Math.max(0, talk.rate - rdt * .45); if (talk.until && G.time > talk.until) { talk.until = 0; ui.hush(); if (oni) oni.calm = 'blank'; } else if (oni && talk.until && G.time > talk.until - .75) oni.calm = 'blank'; }

/* 도구 그림 (나 기르기의 단추 그림) */
const ICON = {
  hand: '<path d="M13 35c-4-3-5-8-4-13l2-7c1-2 4-2 5 0 1-3 4-3 6-1 1-2 5-2 6 0 2-1 5 0 5 3v3c3 0 5 2 5 5 0 7-4 12-9 13l-1 4H15z" fill="#ffc9a3" stroke="#1f2a5c" stroke-width="2.6" stroke-linejoin="round"/><path d="M16 15v7M22 14v8M28 14v8M34 18c-4 0-9 1-10 5 4 1 7 3 7 6" fill="none" stroke="#1f2a5c" stroke-width="2.3" stroke-linecap="round"/><path d="M14 41h16v5H14z" fill="#8D6CFF" stroke="#1f2a5c" stroke-width="2.6" stroke-linejoin="round"/>',
  rope: '<path d="M13 29C-2 16 9 2 25 5c21 4 21 31 5 28C16 30 30 14 38 24" fill="none" stroke="#1f2a5c" stroke-width="6" stroke-linecap="round"/><path d="M13 29C-2 16 9 2 25 5c21 4 21 31 5 28C16 30 30 14 38 24" fill="none" stroke="#ff6547" stroke-width="3" stroke-linecap="round"/><path d="m9 29 6-3 7 15-7 3zM35 23l7-1 2 18-7 1z" fill="#34394b" stroke="#1f2a5c" stroke-width="2.4" stroke-linejoin="round"/><path d="m13 32 6-2M38 28l5-.5" stroke="#ffd23f" stroke-width="3"/>',
  brick: '<path d="m5 17 26-8 13 9-26 9z" fill="#d27b50" stroke="#1f2a5c" stroke-width="2.4"/><path d="M5 17v17l13 10V27m0 17 26-9V18L18 27" fill="#a95135" stroke="#1f2a5c" stroke-width="2.4"/>',
  hammer: '<path d="M22 22l4 4L10 45c-1.5 1.5-4 .5-4-1.5 0-.8.3-1.5.9-2z" fill="#c98446" stroke="#1f2a5c" stroke-width="2.6" stroke-linejoin="round"/><path d="M11 40l4 4M14 36l4 4" stroke="#8a5528" stroke-width="1.8"/><path d="M17 13L31 3l14 18-14 10z" fill="#dfe4ee" stroke="#1f2a5c" stroke-width="2.6" stroke-linejoin="round"/><path d="M13 16l4-3 14 18-4 3zM31 3l4-3 14 18-4 3" fill="#b8c0cf" stroke="#1f2a5c" stroke-width="2.6" stroke-linejoin="round"/><g fill="#1f2a5c"><circle cx="12.5" cy="19" r="1.2"/><circle cx="15.5" cy="23" r="1.2"/><circle cx="18.5" cy="27" r="1.2"/><circle cx="21.5" cy="31" r="1.2"/></g><path d="M22 10l10 13" stroke="#fff" stroke-width="2" stroke-linecap="round"/>',
  pan: '<path d="M18 30 7 43c-3 3-6 0-3-3l11-13" fill="#9faebb" stroke="#1f2a5c" stroke-width="2.6"/><ellipse cx="29" cy="19" rx="16" ry="15" fill="#b5c4d2" stroke="#1f2a5c" stroke-width="2.6"/><ellipse cx="29" cy="17" rx="13" ry="11" fill="#e8edf0" stroke="#748a9e" stroke-width="2"/><path d="M20 16c1-6 9-8 14-5M21 25c6 4 13 1 16-4" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/><path d="m8 39 3-3" stroke="#eef5f9" stroke-width="2"/><circle cx="19" cy="23" r="1.5" fill="#748a9e"/><circle cx="21" cy="25" r="1.5" fill="#748a9e"/>',
  bat: '<path d="M7 42c-2 1-4-1-2-3l8-9c5-6 6-14 16-24 8-8 19 2 11 10-10 10-18 11-24 16z" fill="#dfa35b" stroke="#1f2a5c" stroke-width="2.6" stroke-linejoin="round"/><path d="M21 23 36 8M25 24l13-12" stroke="#f9d2a0" stroke-width="2" stroke-linecap="round"/><path d="m8 34 5 5m-2-9 5 5m-1-9 5 5" stroke="#47434c" stroke-width="4"/><path d="m3 41 4 4" stroke="#1f2a5c" stroke-width="5" stroke-linecap="round"/>',
  chair: '<path d="M12 3h24v14H12zM12 23h24v11H12z" fill="#65aeca" stroke="#1f2a5c" stroke-width="2.5"/><path d="M10 4v39m28-39v39M10 20h28M10 38h28m-25 5 4-24m18 24-4-24" fill="none" stroke="#1f2a5c" stroke-width="3" stroke-linecap="round"/>',
  toy: '<g transform="translate(5 40) rotate(-45)" stroke="#1f2a5c" stroke-width="2.55" stroke-linejoin="round" stroke-linecap="round"><path d="M17 -4 H43 Q50 -4 53 0 Q48 9 37 11 Q28 12 18 12 L18 3 Z" fill="#cedbe6"/><path d="M0 -4 Q8 -3 18 -4 L18 3 Q9 2 1 5 Q-3 5 -3 0 Q-3 -4 0 -4Z" fill="#383745"/></g>'
};

/* ───────── 화면 ───────── */
const CSS = `
.os{position:fixed;inset:0;z-index:900;overflow:hidden;touch-action:none;overscroll-behavior:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;font-family:var(--f-ui,system-ui,sans-serif);color:#3B2A55}
.os *{box-sizing:border-box}
.os-bg{position:absolute;inset:0;background:var(--os-bg);opacity:0;transition:opacity .45s ease}.os.on .os-bg{opacity:1}
.os-halo{position:absolute;border-radius:48% 52% 46% 54%/55% 50% 50% 45%;background:rgba(255,255,255,.62)}
.os canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;z-index:2;outline:none}
.os-fx{position:absolute;inset:0;pointer-events:none;z-index:4;overflow:hidden}
.os-say{position:absolute;left:0;top:0;z-index:1;pointer-events:none;width:max-content;max-width:min(330px,calc(100vw - 28px));padding:12px 19px 13px;border-radius:24px;background:#fff;font-weight:800;font-size:22px;line-height:1.28;letter-spacing:-.02em;text-align:center;word-break:keep-all;overflow-wrap:break-word;box-shadow:0 2px 0 rgba(59,42,85,.07),0 8px 22px rgba(92,44,88,.13);opacity:0;will-change:transform}
.os-say.on{opacity:1}.os-say i{position:absolute;left:50%;bottom:-8px;width:20px;height:20px;margin-left:-10px;background:#fff;border-radius:5px;transform:translateX(var(--tail,0px)) rotate(45deg)}
.os-say b{position:relative;font-weight:800}
.os:not(:lang(ko)) .os-say{text-wrap:balance}
.os-btn{position:absolute;top:calc(12px + env(safe-area-inset-top,0px));z-index:6;width:44px;height:44px;border:0;padding:0;border-radius:50%;background:#fff;color:#3B2A55;display:grid;place-items:center;box-shadow:0 3px 0 rgba(59,42,85,.10),0 6px 14px rgba(92,44,88,.10);cursor:pointer;opacity:0;transition:opacity .3s ease .25s;touch-action:manipulation}
.os-btn svg{width:22px;height:22px;display:block}.os.on .os-btn{opacity:1}.os-btn:active{transform:scale(.93)}
.os .os-arcade{position:absolute;left:calc(60px + env(safe-area-inset-left,0px));top:calc(13px + env(safe-area-inset-top,0px));z-index:6;width:42px;height:42px;opacity:0;transform:none;transition:opacity .3s ease .25s}.os.on .os-arcade{opacity:.86}.os .os-arcade svg{width:31px;height:31px}
.os-x{left:calc(12px + env(safe-area-inset-left,0px))}.os-snd{right:calc(12px + env(safe-area-inset-right,0px))}
.os-dock{position:absolute;left:50%;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:5;width:calc(100% - 20px);max-width:600px;transform:translate(-50%,150%);transition:transform .5s cubic-bezier(.2,1.1,.3,1) .2s;background:#fff;border-radius:26px;padding:8px 7px;display:grid;grid-template-columns:repeat(8,1fr);gap:2px;box-shadow:0 2px 0 rgba(59,42,85,.06),0 10px 26px rgba(92,44,88,.16)}
.os.on .os-dock{transform:translate(-50%,0)}
.os-dock button{border:0;background:none;padding:5px 0 6px;margin:0;border-radius:15px;font:800 11.5px/1.15 var(--f-ui,system-ui,sans-serif);letter-spacing:-.04em;color:#3B2A55;display:flex;flex-direction:column;align-items:center;gap:3px;white-space:nowrap;cursor:pointer;touch-action:manipulation;min-width:0}
.os-dock svg{width:36px;height:36px;display:block}.os-dock button[aria-pressed=true]{background:#FFF1F6;box-shadow:inset 0 0 0 2.4px #FF4F86}.os-dock button:active svg{transform:scale(.9)}
.os-dock button:focus-visible,.os-btn:focus-visible{outline:3px solid #8D6CFF;outline-offset:1px}
.os:lang(en) .os-hint{font-size:12.5px}.os:lang(en) .os-dock button{font-size:10.5px}.os:lang(ja) .os-dock button{font-size:8.6px}
.os-hint{position:absolute;left:calc(106px + env(safe-area-inset-left,0px));right:calc(62px + env(safe-area-inset-right,0px));margin:0 auto;top:calc(34px + env(safe-area-inset-top,0px));z-index:5;transform:translateY(-50%);padding:7px 13px;border-radius:19px;background:rgba(59,42,85,.86);color:#fff;font-weight:700;font-size:13.5px;letter-spacing:-.02em;width:-webkit-fit-content;width:fit-content;text-align:center;line-height:1.32;word-break:keep-all;text-wrap:balance;pointer-events:none;opacity:0;transition:opacity .25s ease}.os-hint.on{opacity:1}
.os-pop{position:absolute;left:0;top:0;font-family:var(--f-cute,"Jua",sans-serif);white-space:nowrap;-webkit-text-stroke:.19em #3B2A55;paint-order:stroke fill;line-height:1;opacity:0;pointer-events:none;will-change:transform}
.os-ring{position:absolute;width:74px;height:74px;margin:-37px 0 0 -37px;pointer-events:none}.os-ring svg{width:100%;height:100%;transform:rotate(-90deg)}.os-ring.full svg{animation:os-pulse .22s ease infinite alternate}@keyframes os-pulse{to{transform:rotate(-90deg) scale(1.14)}}
.os-spl{position:absolute;left:0;top:0;pointer-events:none;overflow:visible}
.os-glint{position:absolute;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;pointer-events:none;opacity:0;filter:drop-shadow(0 0 6px #fff) drop-shadow(0 0 12px #bfe6ff)}
.os-bop{position:absolute;pointer-events:none;white-space:nowrap;font:400 26px/1 var(--f-cute,"Jua",sans-serif);color:#fff;-webkit-text-stroke:.17em #3B2A55;paint-order:stroke fill}
.os-lost{position:absolute;inset:0;z-index:9;display:grid;place-items:center;background:#FFF1F6}.os-lost button{border:0;border-radius:99px;padding:15px 28px;background:#FF4F86;color:#fff;font:800 18px/1 var(--f-ui,system-ui,sans-serif)}
@media (min-width:480px){.os-hint{left:108px;right:108px}}
@media (max-height:560px){.os-hint{left:calc(110px + env(safe-area-inset-left,0px));right:auto;margin:0;max-width:34%}.os-dock{padding:4px 7px;border-radius:18px;max-width:460px}.os-dock button{padding:3px 0;font-size:0;gap:0}.os-dock svg{width:32px;height:32px}.os-say{font-size:18px;padding:8px 15px 9px}}
@media (max-width:350px){.os-dock svg{width:31px;height:31px}.os-dock button{font-size:10.5px}}
`;
const X_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

function buildUI(opt) {
  if (!document.getElementById('os-css')) { const s = el('style'); s.id = 'os-css'; s.textContent = CSS; document.head.append(s); }
  const root = el('div', 'os'); root.lang = LANGS[lang]; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', opt.name || '온이'); root.style.setProperty('--os-bg', opt.bg || 'linear-gradient(160deg,#FFD6E4,#FFEFC7)');
  const bg = el('div', 'os-bg'), halo = el('div', 'os-halo'), say = el('div', 'os-say', '<b></b><i></i>'), cv = el('canvas'), fx = el('div', 'os-fx'), hint = el('div', 'os-hint'), dock = el('div', 'os-dock'), x = el('button', 'os-btn os-x', X_ICON), snd = el('button', 'os-btn os-snd sound-btn');
  x.type = snd.type = 'button'; x.setAttribute('aria-label', opt.text ? opt.text('뒤로') : '뒤로'); say.setAttribute('aria-live', 'polite'); cv.setAttribute('aria-hidden', 'true'); bg.append(halo);
  for (const k in TOOLS) { const b = el('button', '', `<svg viewBox="0 0 48 48" aria-hidden="true">${ICON[k]}</svg>`); b.append(tr(TOOLS[k])); b.type = 'button'; b.dataset.tool = k; b.setAttribute('aria-label', tr(TOOLS[k])); b.setAttribute('aria-pressed', String(k === G.tool)); dock.append(b); }
  const arc = opt.arcade; if (arc) { arc.className = 'arcade-face os-arcade'; arc.draggable = false; }
  root.append(bg, say, cv, fx, x, ...(arc ? [arc] : []), snd, hint, dock); document.body.append(root);
  const pops = [], txt = say.firstChild; let bub = { on: false, x: 0, y: 0, k: 0, vk: 0, jolt: 0, w: 0, h: 0 }, hintT = 0;
  const u = {
    root, cv, fx, x, snd, dock, halo, word: k => popWord(k),
    pop(text, at, color, size, side) { // 만화 효과 글자: 얼굴을 가리지 않게 맞은 쪽 바깥으로
      let p = pops.find(p => p.t < 0); if (!p) { if (pops.length < 7) { p = { e: el('div', 'os-pop'), t: -1 }; fx.append(p.e); pops.push(p); } else p = pops.reduce((a, b) => a.t > b.t ? a : b); }
      const [sx, sy] = toScreen(at), k = Math.min(1.25, G.h / 844 * .35 + .72); size *= k; const w = size * [...text].length * .5, F = oni && !oni.dead && oni.mode !== 'away' ? oni.frame(205) : null, hd = F && toScreen(oni.toWorld(V3(F[0], F[1], F[2]))), px = G.h / G.viewNow, high = hd && Math.abs(sy - hd[1]) < 60 * U * px;
      p.x = clamp((high ? hd[0] : sx) + side * ((high ? 37 : 22) * U * px + w) + rnd(-6, 12) * side, w + 8, G.w - w - 8); p.y = clamp(sy + rnd(-44, 34) * k, 74, G.dockTop - 34); p.r = side * rnd(4, 15); p.t = 0; p.w = w; p.h = size; p.dy = 0; p.e.textContent = text; p.e.style.fontSize = size + 'px'; p.e.style.color = color;
    },
    ring(x, y) { const e = el('div', 'os-ring', '<svg viewBox="0 0 74 74"><circle cx="37" cy="37" r="30" fill="rgba(255,255,255,.9)" stroke="#3B2A55" stroke-width="8"/><circle cx="37" cy="37" r="30" fill="none" stroke="#FF4F86" stroke-width="7" stroke-dasharray="188.5" stroke-dashoffset="188.5" stroke-linecap="round"/></svg>'); e.style.left = clamp(x + (x < G.w / 2 ? 74 : -74), 44, G.w - 44) + 'px'; e.style.top = clamp(y - 66, 100, G.h) + 'px'; fx.append(e); const c = e.querySelectorAll('circle')[1]; return { set(v) { c.setAttribute('stroke-dashoffset', 188.5 * (1 - v)); e.classList.toggle('full', v >= 1); }, remove() { e.remove(); } }; },
    splash(n) { // 화면에 튄 빨간 물
      for (let i = 0; i < n && fx.querySelectorAll('.os-spl').length < 12; i++) { const r = rnd(7, 17), k = 12, side = Math.random() < .5, x = side ? rnd(8, G.w * .22) : rnd(G.w * .78, G.w - 8), y = rnd(G.h * .36, G.dockTop - 40), P = Array.from({ length: k }, (_, j) => { const a = j / k * TAU, q = r * rnd(.88, 1.16); return [Math.cos(a) * q, Math.sin(a) * q]; }); let d = ''; P.forEach((p, j) => { const q = P[(j + 1) % k], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; d += j ? `Q${p[0]} ${p[1]} ${m[0]} ${m[1]}` : `M${(P[k - 1][0] + p[0]) / 2} ${(P[k - 1][1] + p[1]) / 2}Q${p[0]} ${p[1]} ${m[0]} ${m[1]}`; });
        const e = el('div', 'os-spl', `<svg width="1" height="1" style="overflow:visible"><rect x="${-r * .22}" y="0" width="${r * .44}" height="${r}" rx="${r * .22}" fill="#E8213D"/><path d="${d}Z" fill="#E8213D"/><ellipse cx="${-r * .3}" cy="${-r * .32}" rx="${r * .24}" ry="${r * .15}" fill="#fff" opacity=".7"/></svg>`); e.style.transform = `translate(${x}px,${y}px)`; fx.append(e); const bar = e.querySelector('rect'); if (bar.animate) bar.animate([{ height: r + 'px' }, { height: r * rnd(2.4, 4.6) + 'px' }], { duration: 1600, easing: 'cubic-bezier(.2,.6,.3,1)', fill: 'forwards' }); if (e.animate) e.animate([{ opacity: 1 }, { opacity: 1, offset: .7 }, { opacity: 0 }], { duration: 3000, fill: 'forwards' }); setTimeout(() => e.remove(), 3000); }
    },
    say(text, f) { txt.textContent = text; say.style.fontSize = say.style.width = ''; const base = G.h < 560 ? 18 : 22; say.style.fontSize = Math.round(base + f * 5) + 'px'; if (lang) { const w = txt.offsetWidth + 40; if (w < say.offsetWidth) say.style.width = w + 'px'; } bub.w = say.offsetWidth; bub.h = say.offsetHeight; bub.k = .35; bub.vk = 9; bub.fresh = !bub.on; bub.on = true; say.classList.add('on'); },
    hush() { bub.on = false; say.classList.remove('on'); }, bump(P) { bub.jolt = Math.min(9, bub.jolt + 3 + P * 2.4); },
    hint(k) {
      const t = tr(HINT[k]), sep = t.includes(' · ') ? ' · ' : '・', a = t.split(sep); hint.textContent = t;
      if (a.length > 1 && hint.offsetHeight > 38) { const len = q => q.join(sep).length; let at = 1; for (let i = 1; i < a.length; i++) if (Math.max(len(a.slice(0, i)), len(a.slice(i))) < Math.max(len(a.slice(0, at)), len(a.slice(at)))) at = i; hint.textContent = ''; hint.append(a.slice(0, at).join(sep), el('br'), a.slice(at).join(sep)); }
      hint.classList.add('on'); hintT = 3.4;
    }, hideHint() { hintT = Math.min(hintT, .01); },
    update(dt, rdt) {
      for (const p of pops) { if (p.t < 0) continue; p.t += rdt; const t = p.t / .52; if (t >= 1) { p.t = -1; p.e.style.opacity = 0; continue; } const s = t < .16 ? lerp(.45, 1.22, t / .16) : t < .32 ? lerp(1.22, 1, (t - .16) / .16) : 1; p.e.style.opacity = t > .68 ? 1 - (t - .68) / .32 : 1; const over = bub.on && Math.abs(p.x - bub.x) < p.w + bub.w / 2 + 6, y = p.y - t * 12; if (over) p.dy = Math.max(p.dy, bub.y + p.h * .62 + 7 - y); p.e.style.transform = `translate(${p.x}px,${y + p.dy}px) translate(-50%,-50%) rotate(${p.r}deg) scale(${s})`; }
      if (hintT > 0) { hintT -= rdt; if (hintT <= 0) hint.classList.remove('on'); }
      if (bub.on && oni && !oni.dead) { // 말풍선은 머리 위에 붙어 다닌다
        const F = oni.frame(Math.min(oni.cut, 240)), top = toScreen(oni.toWorld(V3(F[0], F[1], F[2]))), F2 = oni.frame(214), mid = toScreen(oni.toWorld(V3(F2[0], F2[1], F2[2]))), hx = (top[0] + mid[0]) / 2, hy = Math.min(top[1], mid[1] - 34); const tx = clamp(hx, bub.w / 2 + 12, G.w - bub.w / 2 - 12), ty = clamp(hy - 27, bub.h + (G.h < 560 ? 8 : 62), G.dockTop - 60), q = bub.fresh ? 1 : 1 - Math.exp(-22 * rdt); bub.fresh = false; bub.x += (tx - bub.x) * q; bub.y += (ty - bub.y) * q;
        bub.vk += (-620 * (bub.k - 1) - 24 * bub.vk) * Math.min(rdt, .03); bub.k = clamp(bub.k + bub.vk * Math.min(rdt, .03), .2, 1.3); bub.jolt *= Math.exp(-13 * rdt); const j = bub.jolt, jx = Math.sin(G.time * 83) * j, jy = Math.cos(G.time * 97) * j * .7; say.style.transform = `translate(${bub.x + jx}px,${bub.y + jy}px) translate(-50%,-100%) scale(${bub.k})`; say.style.transformOrigin = '50% 100%'; say.style.setProperty('--tail', clamp(hx - bub.x, -bub.w / 2 + 30, bub.w / 2 - 30) + 'px');
      }
    }
  };
  return u;
}

/* ───────── 빛과 카메라 ───────── */
let renderer = null, key = null, raf = 0, last = 0, lost = false, lostTimer = 0, opts = null, built = false, off = [];
const FOV = 34, TAN = Math.tan(FOV / 2 * PI / 180), PITCH = .087;
function build() { // 한 번만 만들고, 다시 열 때도 그대로 쓴다
  if (built) return; built = true; camera.fov = FOV;
  scene.add(new THREE.HemisphereLight(col('#ffffff'), col('#e3c6dc'), .52)); key = new THREE.DirectionalLight(col('#fff4e8'), .88); key.position.set(-2.6, 4.4, 3.8); key.castShadow = true; key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2.7, right: 2.7, top: 3.7, bottom: -1.2, near: .5, far: 13 }); key.shadow.bias = -.0008; key.shadow.normalBias = .02; key.shadow.radius = 3.4; scene.add(key);
  const fill = new THREE.DirectionalLight(col('#cfdcff'), .16); fill.position.set(3, 1.6, 2.6); scene.add(fill); const rim = new THREE.DirectionalLight(col('#ffffff'), .5); rim.position.set(1.2, 3, -3); scene.add(rim);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 12), new THREE.ShadowMaterial({ opacity: .20, color: col('#5a2f63') })); floor.rotation.x = -PI / 2; floor.receiveShadow = true; scene.add(floor);
  splats = new Splats(46); drops = new Drops(170); shards = new Shards(130); junk = new Junk(); scene.add(handsRoot); oni = new Oni(scene);
}
function layout() {
  G.w = ui.root.clientWidth || innerWidth; G.h = ui.root.clientHeight || innerHeight; const b = ui.root.getBoundingClientRect(); G.left = b.left; G.top = b.top; const pad = parseFloat(getComputedStyle(ui.dock).bottom) || 12; G.dockTop = G.h - pad - ui.dock.offsetHeight;
  const topZone = G.h > 560 ? Math.min(212, G.h * .25) : Math.min(70, G.h * .17), avail = Math.max(110, G.dockTop - 20 - topZone); G.viewH = H * U * G.h / avail; G.feetY = G.dockTop - 20; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, G.dpr)); renderer.setSize(G.w, G.h, false); camera.aspect = G.w / G.h; camera.updateProjectionMatrix();
  const px = G.h / G.viewH; ui.halo.style.cssText = `left:${G.w / 2 - Math.min(G.w * .41, 1.75 * px * .5 + 60)}px;width:${Math.min(G.w * .82, 1.75 * px + 120)}px;top:${topZone + 12}px;height:${avail * .86}px`;
}
function placeCamera(dt, rdt) {
  const wideOn = oni && !oni.dead && (['air', 'held', 'away'].includes(oni.mode)), hw0 = G.viewH / 2 * G.w / G.h, want = wideOn ? Math.max(1, Math.min(1.6, 1.38 / hw0)) : 1; G.wide = damp(G.wide || 1, want, want > (G.wide || 1) ? 7 : 4, rdt); let vh = G.viewH * G.wide, feet = G.feetY, cx = G.w / 2;
  if (G.intro) { const I = G.intro; I.t += rdt; const u = ease(clamp(I.t / .75, 0, 1)); vh = Math.exp(lerp(Math.log(H * U * G.h / Math.max(40, I.bottom - I.top)), Math.log(vh), u)); feet = lerp(I.bottom, feet, u); cx = lerp(I.cx, cx, u); if (u >= 1) G.intro = null; }
  if (oni && !oni.dead && oni.headAt && oni.mode !== 'away' && !(oni.mode === 'walk' && oni.walk.enter)) G.panX = damp(G.panX || 0, clamp(oni.headAt.x, -1.3, 1.3) * (G.w < G.h ? .52 : .12), 7, rdt); else G.panX = damp(G.panX || 0, 0, 5, rdt);
  G.leanK = clamp(G.viewH / 2 * G.w / G.h / 1.6, .55, 1); G.viewNow = vh; G.halfW = G.viewH / 2 * G.w / G.h; const dist = vh / (2 * TAN), ty = (feet - G.h / 2) / G.h * vh, tx = (G.w / 2 - cx) / G.h * vh + G.panX; G.camDist = dist; { const a = TAN, sp = Math.sin(PITCH), cp = Math.cos(PITCH); G.topY = ty + dist * (sp + cp * (a * cp - sp) / (cp + a * sp)); }
  G.kick = damp(G.kick, 0, 15, rdt); G.shake = Math.max(0, G.shake - rdt * .25) * Math.exp(-8 * rdt); const s = G.shake * dist / 6.7, k = G.kick;
  camera.position.set(tx + G.kickDir.x * k + rnd(-.5, .5) * s, ty + dist * Math.sin(PITCH) + G.kickDir.y * k + rnd(-.5, .5) * s, dist * Math.cos(PITCH)); camera.lookAt(tx + rnd(-.5, .5) * s, ty + rnd(-.5, .5) * s, 0); camera.near = .1; camera.far = dist + 14; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
}

/* ───────── 한 프레임 ───────── */
function step(rdt) {
  G.time += rdt; G.frameNo = (G.frameNo || 0) + 1; let dt = rdt; if (G.hitstop > 0) { const u = Math.min(rdt, G.hitstop); G.hitstop -= u; dt = rdt - u; if (G.hitstop < 1e-5) G.hitstop = 0; } if (G.slow > 0) { G.slow -= rdt; dt *= .22; }
  const o = oni; updateAttacks(dt, rdt); drainQueue(); if (G.hitstop > 0) dt = 0;
  updateItem(dt, rdt);
  if (!o.dead) { if (G.hold) updateHold(dt, rdt); o.move(dt, G); o.wobble(dt); o.place(); if (o.dying) dying(o, rdt); }
  if (!o.dead) {
    if (o.mode !== 'away') o.shape(dt, rdt, G.time); o.hitAge += rdt; const g = o.gaze; if (!G.hold && g) { g[0] = damp(g[0], 0, 8, rdt); g[1] = damp(g[1], 0, 8, rdt); }
    for (const a of G.attacks) if (a.hit && a.time <= a.k.contact + .06) poseAttack(a);
  } else if ((G.nextIn -= rdt) <= 0) nextOni();
  toy.update(rdt); updateBricks(dt); idleRigs(rdt); const from = s => camRest(s, -1.25); for (const r of handsRoot.children) if (r.visible && r.userData.sleeves) aimArms(r, from);
  drops.update(dt); splats.update(dt); shards.update(dt); junk.update(dt); updateFlashes(rdt); updateTalk(rdt); placeCamera(dt, rdt); ui.update(dt, rdt);
}
const perf = { n: 0, sum: 0 };
function frame(now) {
  raf = requestAnimationFrame(frame); if (!G.on || lost || document.hidden || G.paused) { last = now; return; } const raw = now - last; last = now; step(Math.min(.05, Math.max(.001, raw / 1000))); renderer.render(scene, camera);
  if (raw < 200) { perf.sum += raw; if (++perf.n >= 50) { const ms = perf.sum / perf.n; perf.n = perf.sum = 0; if (ms > 23 && G.dpr > 1) { G.dpr = Math.max(1, G.dpr - .35); layout(); } else if (ms > 27 && key.shadow.mapSize.x > 512) { key.shadow.mapSize.set(512, 512); if (key.shadow.map) { key.shadow.map.dispose(); key.shadow.map = null; } } } }
}
function equip(k, quiet) {
  if (!TOOLS[k]) return; dropPointers(); clearAttacks(); G.tool = k; G.toolAt = G.time; for (const r of Object.values(RIG.tools)) r.position.copy(camRest(1)); ui.dock.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === k))); SFX.readyTool(k); if (!quiet) ui.hint(k);
}
const on = (t, e, f, o) => { t.addEventListener(e, f, o); off.push(() => t.removeEventListener(e, f, o)); };

/* 미리 준비: 결과 화면에서 온이를 몇 번 눌렀을 때 그림판과 셰이더를 먼저 만들어 둔다 */
function prepare() {
  if (renderer) return true; build(); const cv = document.createElement('canvas');
  try { renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, powerPreference: 'high-performance' }); } catch (e) { renderer = null; return false; }
  if (typeof fitNearPlane === 'function') fitNearPlane(renderer);
  renderer.outputEncoding = THREE.sRGBEncoding; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.setClearColor(0, 0); return true;
}
function warm() { // 처음 때릴 때 멈칫하지 않게, 쓰게 될 것을 전부 한 번 그려 본다
  const was = []; scene.traverse(o => { if (!o.visible) { was.push(o); o.visible = true; } }); drops.m.count = splats.m.count = shards.m.count = 1; for (const k of ['burst', 'puff']) { const s = sprite(k); s.position.set(0, -9, 0); flashes.push({ s, kind: k, t: 0, size: .1 }); }
  const tmp = Object.values(partGeo).map(([g]) => { const c = g.clone(); c.position.y = -9; scene.add(c); return c; }), b = brickProto.clone(); b.position.y = -9; scene.add(b); renderer.render(scene, camera); was.forEach(o => { o.visible = false; }); tmp.forEach(c => scene.remove(c)); scene.remove(b); drops.m.count = splats.m.count = shards.m.count = 0;
}
function open(o) {
  if (G.on) return false; opts = o || {}; lang = Math.max(0, LANGS.indexOf(opts.lang || 'ko')); if (!prepare()) return false;
  Object.assign(G, { on: true, off: false, time: 0, hitstop: 0, slow: 0, tool: 'hand', toolAt: 0, enterT: 0, leanK: 1, panX: 0, shake: 0, kick: 0, wide: 1, intro: null, hold: null, held: null, act: null, holdHand: false, attacks: [], queue: [], nextIn: 0, side: 1, level: clamp(opts.level ?? .4, .04, .96), dpr: Math.min(2, window.devicePixelRatio || 1), paused: false }); G.ptrs.clear(); perf.n = perf.sum = 0;
  ui = buildUI(opts); ui.cv.replaceWith(renderer.domElement); ui.cv = renderer.domElement; ui.cv.setAttribute('aria-hidden', 'true'); toy.mount(ui.fx); layout();
  if (opts.from) G.intro = { t: 0, ...opts.from }; oni.reset(G.level); Object.assign(talk, { next: 0, until: 0, rate: 0 }); placeCamera(0, 0); clearAttacks(); for (const r of [...RIG.fist, ...Object.values(RIG.tools)]) r.position.copy(camRest(1));
  oni.place(); oni.shape(0, 0, 0); warm(); oni.reset(G.level); clearAttacks(); if (opts.walk) nextOni();
  SFX.setOn(!opts.sound || opts.sound.on); SFX.unlock(); SFX.readyTool('hand'); if (opts.drawSound) opts.drawSound();
  const cv = ui.cv; cv.style.touchAction = 'none'; on(cv, 'pointerdown', down); on(cv, 'pointermove', moveP); for (const e of ['pointerup', 'pointercancel']) on(cv, e, up); on(cv, 'contextmenu', e => e.preventDefault());
  on(ui.root, 'touchmove', e => e.preventDefault(), { passive: false }); on(ui.root, 'touchstart', e => { if (e.target === cv) e.preventDefault(); }, { passive: false }); on(ui.root, 'wheel', e => e.preventDefault(), { passive: false }); on(ui.root, 'dblclick', e => e.preventDefault()); for (const t of ['gesturestart', 'gesturechange']) on(ui.root, t, e => e.preventDefault(), { passive: false });
  on(ui.dock, 'click', e => { const b = e.target.closest('button'); if (b) { SFX.unlock(); if (opts.sound) opts.sound.play('tap'); equip(b.dataset.tool); } }); on(ui.x, 'click', () => leave()); on(ui.snd, 'click', () => setTimeout(() => { SFX.setOn(!opts.sound || opts.sound.on); SFX.unlock(); }));
  on(window, 'keydown', e => { if (e.key === 'Escape') leave(); else if (e.key >= '1' && e.key <= '8') equip(Object.keys(TOOLS)[e.key - 1]); });
  on(window, 'resize', () => { if (!lost) { layout(); } }); on(window, 'blur', dropPointers); on(document, 'visibilitychange', () => { if (document.hidden) sleep(); else wake(); }); on(window, 'pagehide', sleep); on(window, 'pageshow', wake);
  on(cv, 'webglcontextlost', e => { e.preventDefault(); lost = true; dropPointers(); clearTimeout(lostTimer); lostTimer = setTimeout(askReload, 3500); });
  on(cv, 'webglcontextrestored', () => { lost = false; clearTimeout(lostTimer); const q = ui.root.querySelector('.os-lost'); if (q) q.remove(); key.shadow.needsUpdate = true; layout(); });
  on(window, 'popstate', () => { if (G.on) close(); }); try { history.pushState({ ...(history.state || {}), oniStage: 1 }, ''); G.pushed = true; } catch (e) { G.pushed = false; }
  last = performance.now(); raf = requestAnimationFrame(frame); requestAnimationFrame(() => { ui.root.classList.add('on'); }); setTimeout(() => { if (G.on) ui.hint('hand'); }, 900);
  // 연타하며 들어온 손가락이 그 자리에 생긴 단추를 누르지 않게, 손이 잠깐 쉴 때까지는 온이를 때린 것으로 친다. 패다가 뒤로·오락실 단추를 스쳐 누른 것도 넘긴다
  let calm = performance.now() + 900, punched = 0; on(cv, 'pointerdown', () => { punched = performance.now(); });
  on(ui.root, 'click', e => {
    const b = e.isTrusted && e.target.closest('.os-btn,.os-arcade,.os-dock button'); if (!b) return; const t = performance.now(), dock = b.closest('.os-dock'), stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (t > calm) calm = 0;
    if (!calm) { if (!dock && !b.classList.contains('os-snd') && t - punched < 320) stop(); return; }
    stop(); if (dock) return; calm = t + 650; const s = Math.random() < .5 ? -1 : 1; applyHit({ k: 'jab', t: { phi: s * rnd(.1, .7), s: rnd(176, 224) }, f: V3(-s * rnd(.3, .7), .08, -.8).normalize(), P: rnd(.95, 1.35), side: s });
  }, true);
  if (opts.hit) { G.last = 0; applyHit({ k: 'hook', t: { phi: .5, s: 200 }, f: V3(-.7, .1, -.7).normalize(), P: 1.6, side: 1, w: 0 }); G.hitstop = .05; }
  return true;
}
function askReload() { if (!lost || !G.on || document.hidden || ui.root.querySelector('.os-lost')) return; const d = el('div', 'os-lost', '<button type="button"></button>'); d.firstChild.textContent = tr(['다시 열기', 'Reopen', 'もう一度開く', '重新打开', '重新開啟']); d.firstChild.addEventListener('click', () => { const o = opts; close(true); renderer = null; built && setTimeout(() => open({ ...o, from: null, hit: false, walk: false }), 60); }); ui.root.append(d); }
function sleep() { if (!G.on) return; dropPointers(); clearAttacks(); SFX.pause(); }
function wake() { if (!G.on || document.hidden) return; last = performance.now(); SFX.resume(); if (lost) { clearTimeout(lostTimer); lostTimer = setTimeout(askReload, 3500); } }
function leave() { if (!G.on || G.leaving) return; if (G.pushed) { G.leaving = setTimeout(() => { if (G.on) close(); }, 350); history.back(); } else close(); }
function close(fast) {
  if (!G.on) return; G.on = false; clearTimeout(G.leaving); G.leaving = 0; cancelAnimationFrame(raf); clearTimeout(lostTimer); dropPointers(); clearAttacks(); SFX.pause(); off.forEach(f => f()); off = [];
  for (const b of bricks) scene.remove(b.g); bricks.length = 0; junk.clear(); drops.l = []; splats.l = []; splats.next = 0; shards.l = []; while (flashes.length) { const f = flashes.pop(); scene.remove(f.s); } toy.reset(); lost = false;
  const root = ui.root, r = renderer; renderer = null; root.style.pointerEvents = 'none'; const end = () => { root.remove(); r.dispose(); try { r.forceContextLoss(); } catch (e) {} }; if (fast || !root.animate) end(); else root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: 'forwards' }).onfinish = end;
  if (opts.onClose) opts.onClose(G.broke);
}
return { prepare() { try { return prepare(); } catch (e) { return false; } }, open, close, crack() { SFX.unlock(); SFX.crack(0, 0); }, get on() { return G.on; }, __: { G, get oni() { return oni; }, get ui() { return ui; }, get renderer() { return renderer; }, scene, camera, step, applyHit, equip, RIG, SFX, HP, EVENTS, talk, bricks, get junk() { return junk; }, frameOnce(dt) { step(dt); renderer.render(scene, camera); } } };
})();
