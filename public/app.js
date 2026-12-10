/* =====================================================================
   BINDU · DRONE SHOW
   Sequence (same story as the reference video):
     1. "My brain at 2am"  -> code screen
     2. "And somehow it turned interesting.." -> night skyline,
        drones take off, swarm, form a rotating sphere, scatter,
        then fly into BINDU's portrait + her name, with fireworks.
   Everything is drawn on one full-screen <canvas>. No libraries.
   Change the CONFIG block to customise.
   Tip: add ?t=12 to the URL to jump straight to second 12 of the show.
   ===================================================================== */
'use strict';

const CONFIG = {
  name: 'BINDU',
  photo: 'assets/bindu.jpg',          // your picture
  mask: 'assets/bindu-mask.png',      // white = person, black = background
  music: 'assets/music.mp3',          // optional: drop a file here and it will play instead of the built-in score
  faceDrones: 4300,                   // drones used for the portrait
  captionA: ['My brain at 2am', "let's do something unnecessary.."],
  captionB: ['And somehow', 'it turned interesting..'],
  codeSceneSeconds: 3.8,
  timeline: {                         // seconds from the start of the drone scene
    swarm: 0.9, sphere: 3.4, chaos: 7.8, portrait: 9.2
  }
};

/* ------------------------------ helpers ------------------------------ */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const easeIO = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function rng(seed) { // small deterministic PRNG
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Cannot load ' + src)); i.src = src; });

/* ------------------------------ state ------------------------------ */
const cv = $('sky');
const ctx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1;
let N = 0;                      // total drones
let stage = null;               // portrait + name points in "stage units"
let bgCanvas = null;            // pre-rendered sky + skyline
let ready = false, running = false, sceneStart = 0, sceneOffset = 0, lastNow = 0;
let showT = 0;

// per-drone typed arrays
let cx, cy, cz, fx, fy, fz, px, py, ox, oy, ang, rad, spd, ph, dly, ux, uy, uz, gx, gy, perm, bright, rBase;
let txp, typ;                   // portrait targets in screen px (indexed by drone)
let segIdx = -1;
let bucketSprites = [];
const BUCKETS = 8;
const pointer = { x: -999, y: -999, on: false };

/* ------------------------------ sprites ------------------------------ */
function makeSprite(r, g, b) {
  const s = 64, c = document.createElement('canvas'); c.width = c.height = s;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, `rgba(${Math.min(255, r + 40)},${Math.min(255, g + 40)},${Math.min(255, b + 40)},1)`);
  gr.addColorStop(0.30, `rgba(${r},${g},${b},1)`);
  gr.addColorStop(0.36, `rgba(${r},${g},${b},.55)`);
  gr.addColorStop(0.6, `rgba(${r},${g},${b},.12)`);
  gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = gr; x.fillRect(0, 0, s, s);
  return c;
}
function buildSprites() {
  bucketSprites = [];
  for (let i = 0; i < BUCKETS; i++) {
    const t = i / (BUCKETS - 1);                       // dark -> bright
    const r = Math.round(lerp(150, 255, t)), g = Math.round(lerp(88, 218, t)), b = Math.round(lerp(88, 196, t));
    bucketSprites.push(makeSprite(r, g, b));
  }
}

/* ------------------------------ portrait sampling ------------------------------ */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {                       // horizontal
    let sum = 0, o = y * w;
    for (let x = -r; x <= r; x++) sum += src[o + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = sum / (2 * r + 1);
      sum += src[o + clamp(x + r + 1, 0, w - 1)] - src[o + clamp(x - r, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {                       // vertical
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / (2 * r + 1);
      sum += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
    }
  }
  return out;
}

async function buildStage() {
  const [img, mimg] = await Promise.all([loadImg(CONFIG.photo), loadImg(CONFIG.mask)]);
  const w = img.naturalWidth, h = img.naturalHeight;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const pd = g.getImageData(0, 0, w, h).data;
  g.clearRect(0, 0, w, h);
  g.drawImage(mimg, 0, 0, w, h);
  const md = g.getImageData(0, 0, w, h).data;
  const L = new Float32Array(w * h), M = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    L[i] = (0.2126 * pd[i * 4] + 0.7152 * pd[i * 4 + 1] + 0.0722 * pd[i * 4 + 2]) / 255;
    M[i] = md[i * 4 + 3] < 250 ? md[i * 4 + 3] / 255 : md[i * 4] / 255;
  }
  const Lb = boxBlur(L, w, h, 16);
  const Mb = boxBlur(M, w, h, 3);

  const at = (arr, x, y) => arr[clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1)];
  const grid = (s, cb) => {
    const rowH = s * 0.866; let n = 0, row = 0;
    for (let y = s; y < h - s; y += rowH, row++) {
      const off = (row & 1) ? s / 2 : 0;
      for (let x = s + off; x < w - s; x += s) if (at(Mb, x, y) > 0.55) { n++; if (cb) cb(x, y, row, Math.round(x / s)); }
    }
    return n;
  };
  let lo = 4, hi = 40;
  for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; if (grid(mid) > CONFIG.faceDrones) lo = mid; else hi = mid; }
  const s = (lo + hi) / 2;

  const pts = [];
  grid(s, (x, y, row, col) => {
    const l = at(L, x, y), d = l - at(Lb, x, y);
    let b = 0.50 + (l - 0.34) * 1.25 + d * 2.4;
    b = clamp(b, 0, 1);
    // dark areas (hair / features) are drawn sparser, like the reference portrait
    if (b < 0.30 && ((row + col) & 1)) return;
    if (b < 0.12 && (col % 3)) return;
    pts.push({ x, y, b });
  });
  const facePts = pts.length;

  // ---- name made of drones, placed under the portrait ----
  const nm = document.createElement('canvas');
  const fontPx = 150, spacing = 30;
  const nctx = nm.getContext('2d', { willReadFrequently: true });
  try { await document.fonts.load(`600 ${fontPx}px Montserrat`); } catch (e) {}
  nctx.font = `600 ${fontPx}px Montserrat, 'Segoe UI', Arial, sans-serif`;
  const letters = CONFIG.name.toUpperCase().split('');
  const widths = letters.map((ch) => nctx.measureText(ch).width);
  const totalW = widths.reduce((a, b) => a + b, 0) + spacing * (letters.length - 1);
  nm.width = Math.ceil(totalW + 40); nm.height = fontPx + 60;
  nctx.font = `600 ${fontPx}px Montserrat, 'Segoe UI', Arial, sans-serif`;
  nctx.fillStyle = '#fff'; nctx.textBaseline = 'alphabetic';
  let xx = 20; letters.forEach((ch, i) => { nctx.fillText(ch, xx, fontPx); xx += widths[i] + spacing; });
  const nd = nctx.getImageData(0, 0, nm.width, nm.height).data;
  const sn = s * 0.92, rowN = sn * 0.866;
  const offX = w / 2 - nm.width / 2, offY = h + s * 4.6;       // under the picture
  let row = 0;
  for (let y = 4; y < nm.height - 4; y += rowN, row++) {
    const off = (row & 1) ? sn / 2 : 0;
    for (let x = 4 + off; x < nm.width - 4; x += sn) {
      if (nd[(Math.round(y) * nm.width + Math.round(x)) * 4 + 3] > 140) pts.push({ x: offX + x, y: offY + y - fontPx * 0.78, b: 1, name: true });
    }
  }
  // bounding box of everything
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  return { pts, facePts, s, minX, maxX, minY, maxY };
}

/* ------------------------------ layout / background ------------------------------ */
function renderBackground() {
  const c = document.createElement('canvas'); c.width = Math.round(W * DPR); c.height = Math.round(H * DPR);
  const g = c.getContext('2d'); g.scale(DPR, DPR);
  // sky
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#000'); sky.addColorStop(0.55, '#02010a'); sky.addColorStop(0.82, '#12042a'); sky.addColorStop(1, '#2a0b4d');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  // horizon glow
  const hg = g.createRadialGradient(W * 0.3, H * 0.93, 0, W * 0.3, H * 0.93, Math.max(W, H) * 0.7);
  hg.addColorStop(0, 'rgba(150,40,200,.38)'); hg.addColorStop(0.5, 'rgba(70,20,130,.16)'); hg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = hg; g.fillRect(0, 0, W, H);
  // stars
  const r = rng(7);
  for (let i = 0; i < Math.round(W * H / 5200); i++) {
    const x = r() * W, y = r() * H * 0.8, a = 0.15 + r() * 0.5;
    g.fillStyle = `rgba(255,255,255,${a})`; g.fillRect(x, y, r() < 0.12 ? 1.6 : 1, r() < 0.12 ? 1.6 : 1);
  }
  // skyline
  const base = H, rb = rng(21);
  const buildings = [];
  let x = -10;
  while (x < W + 20) {
    const bw = (18 + rb() * 46) * Math.max(0.8, W / 900);
    const bh = (H * 0.035) + rb() * rb() * H * 0.13 * (0.6 + 0.4 * Math.sin(x / W * 5));
    buildings.push([x, bw, bh]); x += bw + rb() * 6;
  }
  g.fillStyle = '#04000b';
  for (const [bx, bw, bh] of buildings) {
    g.fillRect(bx, base - bh, bw, bh);
    if (rb() < 0.25) g.fillRect(bx + bw * 0.45, base - bh - 10 - rb() * 18, 2, 18);        // antenna
  }
  for (const [bx, bw, bh] of buildings) {                                                    // tiny lit windows
    for (let k = 0; k < bw * bh / 260; k++) {
      if (rb() < 0.5) continue;
      g.fillStyle = `rgba(255,${200 + (rb() * 40) | 0},${120 + (rb() * 60) | 0},${0.25 + rb() * 0.5})`;
      g.fillRect(bx + 3 + rb() * (bw - 6), base - bh + 4 + rb() * (bh - 6), 1.6, 1.6);
    }
  }
  bgCanvas = c;
}

function layout() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
  renderBackground();
  if (!stage) return;
  // map stage units -> screen
  const sw = stage.maxX - stage.minX, sh = stage.maxY - stage.minY;
  const sc = Math.min((W * 0.94) / sw, (H * 0.73) / sh);
  const cxs = W / 2 - ((stage.minX + stage.maxX) / 2) * sc;
  const top = H * 0.145 + (H * 0.73 - sh * sc) / 2;
  const cys = top - stage.minY * sc;
  stage.sc = sc;
  for (let i = 0; i < N; i++) {
    const p = stage.pts[perm[i]];
    txp[i] = cxs + p.x * sc; typ[i] = cys + p.y * sc;
  }
  for (let i = 0; i < N; i++) {                         // ground positions along the skyline
    gx[i] = (i * 0.61803 % 1) * W;
    gy[i] = H - 4 - ((i * 0.7548 % 1) * H * 0.045);
  }
  rBase = Math.max(0.9, stage.s * sc * 0.255);
}

/* ------------------------------ drones init ------------------------------ */
function allocDrones() {
  N = stage.pts.length;
  const F = (n) => new Float32Array(n);
  cx = F(N); cy = F(N); cz = F(N); fx = F(N); fy = F(N); fz = F(N); px = F(N); py = F(N); ox = F(N); oy = F(N);
  ang = F(N); rad = F(N); spd = F(N); ph = F(N); dly = F(N); ux = F(N); uy = F(N); uz = F(N); gx = F(N); gy = F(N);
  txp = F(N); typ = F(N); bright = F(N);
  perm = new Uint32Array(N);
  const r = rng(99);
  for (let i = 0; i < N; i++) perm[i] = i;
  for (let i = N - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    ang[i] = r() * Math.PI * 2; rad[i] = Math.sqrt(r()); spd[i] = 0.5 + r() * 0.9; ph[i] = r() * 6.283;
    dly[i] = r();
    const y = 1 - (i + 0.5) / N * 2, rr = Math.sqrt(1 - y * y), a = i * ga;
    ux[i] = Math.cos(a) * rr; uy[i] = y; uz[i] = Math.sin(a) * rr;
    bright[i] = stage.pts[perm[i]].b;
  }
}

/* ------------------------------ fireworks ------------------------------ */
const sparks = [];
const PALETTES = [
  [[255, 90, 200], [255, 150, 230]], [[80, 200, 255], [150, 230, 255]], [[255, 190, 60], [255, 230, 120]],
  [[120, 255, 120], [220, 255, 80]], [[255, 110, 70], [255, 190, 90]], [[190, 120, 255], [255, 120, 220]]
];
let nextFw = 0;
function burst(x, y, kind, big) {
  const pal = PALETTES[(Math.random() * PALETTES.length) | 0];
  const R = Math.min(W, H) * (0.07 + Math.random() * 0.06) * (big || 1);
  const n = kind === 'ring' ? 56 : kind === 'double' ? 44 : 90;
  const tilt = Math.random() * 1.2, rot = Math.random() * 6.28;
  for (let layer = 0; layer < (kind === 'double' ? 2 : 1); layer++) {
    for (let i = 0; i < n; i++) {
      let vx, vy, sp;
      if (kind === 'peony') { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()); sp = R * (0.25 + r * 0.9); vx = Math.cos(a) * sp; vy = Math.sin(a) * sp; }
      else { const a = (i / n) * 6.283; sp = R * (layer ? 0.55 : 1); vx = Math.cos(a) * sp; vy = Math.sin(a) * sp * Math.cos(tilt);
        const xr = vx * Math.cos(rot) - vy * Math.sin(rot); vy = vx * Math.sin(rot) + vy * Math.cos(rot); vx = xr; }
      const col = pal[(Math.random() * pal.length) | 0];
      sparks.push({ x, y, vx, vy, life: 0, max: 1.3 + Math.random() * 0.8, c: col, s: 1 + Math.random() * 1.1 });
    }
  }
  if (sparks.length > 2600) sparks.splice(0, sparks.length - 2600);
  sfx.boom(x / W, R / Math.min(W, H));
}
function scheduleFireworks(t) {
  if (t < nextFw) return;
  const side = Math.random();
  let x, y;
  if (side < 0.38) { x = W * (0.05 + Math.random() * 0.17); y = H * (0.18 + Math.random() * 0.5); }
  else if (side < 0.76) { x = W * (0.78 + Math.random() * 0.17); y = H * (0.18 + Math.random() * 0.5); }
  else { x = W * (0.15 + Math.random() * 0.7); y = H * (0.04 + Math.random() * 0.1); }
  const k = ['peony', 'ring', 'double', 'peony'][(Math.random() * 4) | 0];
  burst(x, y, k, t > 13 ? 1.15 : 1);
  nextFw = t + (t > 13 ? 0.9 : 1.4) + Math.random() * 1.5;
}
function drawSparks(dt) {
  ctx.globalCompositeOperation = 'lighter';
  for (let i = sparks.length - 1; i >= 0; i--) {
    const p = sparks[i]; p.life += dt;
    if (p.life > p.max) { sparks.splice(i, 1); continue; }
    const drag = Math.pow(0.15, dt); p.vx *= drag; p.vy = p.vy * drag + 38 * dt;
    const ox_ = p.x, oy_ = p.y; p.x += p.vx * dt; p.y += p.vy * dt;
    const a = Math.pow(1 - p.life / p.max, 1.3);
    ctx.strokeStyle = `rgba(${p.c[0]},${p.c[1]},${p.c[2]},${a * 0.6})`;
    ctx.lineWidth = p.s * 0.8; ctx.beginPath(); ctx.moveTo(ox_, oy_); ctx.lineTo(p.x, p.y); ctx.stroke();
    ctx.fillStyle = `rgba(${p.c[0]},${p.c[1]},${p.c[2]},${a})`;
    ctx.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
  }
  ctx.globalCompositeOperation = 'source-over';
}

/* ------------------------------ timeline ------------------------------ */
function segments() {
  const T = CONFIG.timeline;
  return [
    { id: 'ground', t: 0, trans: 0, spread: 0 },
    { id: 'swarm', t: T.swarm, trans: 2.2, spread: 0.9 },
    { id: 'sphere', t: T.sphere, trans: 1.8, spread: 0.6 },
    { id: 'chaos', t: T.chaos, trans: 1.1, spread: 0.5 },
    { id: 'portrait', t: T.portrait, trans: 3.0, spread: 1.4 }
  ];
}
let SEGS = segments();
const PORTRAIT_DONE = () => SEGS[4].t + SEGS[4].trans + SEGS[4].spread;

function target(id, i, t, out) {
  const m = Math.min(W, H), cx0 = W / 2, cy0 = H * 0.5;
  switch (id) {
    case 'ground': out[0] = gx[i]; out[1] = gy[i]; out[2] = 0; return;
    case 'swarm':
    case 'chaos': {
      const big = id === 'swarm';
      const a = ang[i] + t * spd[i] * (big ? 0.55 : 1.25);
      const R1 = m * (big ? 0.46 : 0.40) * (W > H ? 1.1 : 1), R2 = m * (big ? 0.2 : 0.32);
      const ex = Math.cos(a) * R1 * rad[i], ey = Math.sin(a) * R2 * rad[i];
      const tl = big ? -0.5 : 0.25 + Math.sin(t * 0.6) * 0.3, ct = Math.cos(tl), st = Math.sin(tl);
      const wob = Math.sin(t * 1.7 + ph[i]) * m * 0.015;
      const cxm = cx0 + (big ? Math.sin(t * 0.8) * W * 0.06 : 0), cym = cy0 + (big ? H * 0.08 : 0);
      out[0] = cxm + ex * ct - ey * st + wob; out[1] = cym + ex * st + ey * ct + Math.cos(t * 1.3 + ph[i]) * m * 0.015;
      out[2] = Math.sin(a) * rad[i]; return;
    }
    case 'sphere': {
      const th = t * 0.6, c1 = Math.cos(th), s1 = Math.sin(th);
      let x = ux[i] * c1 + uz[i] * s1, z = -ux[i] * s1 + uz[i] * c1, y = uy[i];
      const tl = 0.32, c2 = Math.cos(tl), s2 = Math.sin(tl);
      const y2 = y * c2 - z * s2, z2 = y * s2 + z * c2;
      const R = m * (W > H ? 0.27 : 0.30), pf = 1 + z2 * 0.1;
      out[0] = cx0 + x * R * pf; out[1] = H * 0.46 + y2 * R * pf; out[2] = z2; return;
    }
    default: out[0] = txp[i]; out[1] = typ[i]; out[2] = 0;
  }
}

/* ------------------------------ main frame ------------------------------ */
const tmp = [0, 0, 0];
function frame(now) {
  requestAnimationFrame(frame);
  if (!ready) return;
  const dtRaw = Math.min((now - lastNow) / 1000, 0.05); lastNow = now;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalAlpha = 1;
  ctx.drawImage(bgCanvas, 0, 0, W, H);
  if (!running) return;

  showT = (now - sceneStart) / 1000 + sceneOffset;
  const t = showT;
  // active segment & snapshot on change
  let si = 0; for (let k = 0; k < SEGS.length; k++) if (t >= SEGS[k].t) si = k;
  if (si !== segIdx) {
    if (si > 0) { fx.set(cx); fy.set(cy); fz.set(cz); }
    segIdx = si;
    if (SEGS[si].id === 'swarm') sfx.whoosh();
    if (SEGS[si].id === 'portrait') sfx.rise();
  }
  const seg = SEGS[si];
  const portraitK = si === 4;

  // fireworks schedule (a few tiny ones early, bigger later)
  if (t > 0.4) scheduleFireworks(t);

  const mx = pointer.x, my = pointer.y, pr = Math.min(W, H) * 0.09;
  const sprites = bucketSprites;
  ctx.globalCompositeOperation = 'lighter';
  const sphereAmt = 1;
  for (let i = 0; i < N; i++) {
    target(seg.id, i, t, tmp);
    let e = 1;
    if (si > 0) e = easeIO(clamp((t - seg.t - dly[i] * seg.spread) / seg.trans, 0, 1));
    let x, y, z;
    if (si === 0) { x = tmp[0]; y = tmp[1]; z = 0; }
    else { x = fx[i] + (tmp[0] - fx[i]) * e; y = fy[i] + (tmp[1] - fy[i]) * e; z = fz[i] + (tmp[2] - fz[i]) * e; }
    cx[i] = x; cy[i] = y; cz[i] = z;

    // pointer interaction (repels drones, they spring back)
    if (pointer.on && portraitK && e > 0.98) {
      const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
      if (d2 < pr * pr) { const d = Math.sqrt(d2) + 0.01, f = (1 - d / pr) * pr * 0.35; ox[i] += dx / d * f * 0.25; oy[i] += dy / d * f * 0.25; }
    }
    ox[i] *= 0.92; oy[i] *= 0.92;
    const dx_ = x + ox[i], dy_ = y + oy[i];

    // look
    let bIdx, r, alpha;
    if (si <= 3) {
      bIdx = si === 2 ? 4 : 5;
      const dep = si === 2 ? 0.4 + 0.5 * ((z + 1) / 2) : si === 3 ? 0.75 : 0.8;
      r = rBase * (si === 2 ? 0.62 + 0.3 * (z + 1) / 2 : 0.8);
      alpha = si === 0 ? 0.35 + 0.35 * Math.sin(t * 3 + ph[i]) * Math.sin(t * 3 + ph[i]) : dep;
      if (si === 1 && e < 1) alpha = 0.55 + 0.45 * e;
    } else {
      const b = bright[i], q = e;
      bIdx = Math.round(lerp(5, b * (BUCKETS - 1), q));
      r = rBase * lerp(0.85, 0.45 + 0.65 * b, q);
      alpha = lerp(0.85, 0.55 + 0.45 * b, q) * (0.88 + 0.12 * Math.sin(t * 2.4 + ph[i] * 3));
    }
    // motion streaks while flying
    const vx = dx_ - px[i], vy = dy_ - py[i];
    const sp = vx * vx + vy * vy;
    if (sp > 2.2 && px[i] !== 0) {
      ctx.globalAlpha = alpha * 0.55;
      ctx.strokeStyle = (si === 1 || si === 3) ? 'rgb(255,190,160)' : 'rgb(255,210,190)';
      ctx.lineWidth = r * 0.9;
      ctx.beginPath(); ctx.moveTo(px[i] - vx * 1.2, py[i] - vy * 1.2); ctx.lineTo(dx_, dy_); ctx.stroke();
    }
    px[i] = dx_; py[i] = dy_;
    const d = r * 2 / 0.36;
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(sprites[clamp(bIdx, 0, BUCKETS - 1)], dx_ - d / 2, dy_ - d / 2, d, d);
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  drawSparks(dtRaw);
  if (t > PORTRAIT_DONE() - 0.6 && !finished) { finished = true; sfx.chime(); }
}
let finished = false;

/* ------------------------------ scene control ------------------------------ */
const flashEl = document.createElement('div'); flashEl.id = 'flash'; document.body.appendChild(flashEl);
const capEl = $('caption'), capT = $('capTitle'), capS = $('capSub');
function setCaption(a, b, swap) {
  capT.textContent = a; capS.textContent = b;
  capEl.classList.remove('hidden', 'swap'); void capEl.offsetWidth;
  if (swap) capEl.classList.add('swap');
}
const CODE = [
  ['c', '// drone-show.js  (2:07 am)\n'], ['k', 'const '], ['v', 'drones'], ['', ' = '], ['k', 'new '], ['f', 'Float32Array'], ['', '('], ['n', '4700'], ['', ');\n'],
  ['k', 'function '], ['f', 'sphere'], ['', '(i, t){\n  '], ['k', 'const '], ['v', 'a'], ['', ' = i * '], ['n', '2.39996'], ['', ';\n  '],
  ['k', 'return '], ['', '[Math.'], ['f', 'cos'], ['', '(a)*R, Math.'], ['f', 'sin'], ['', '(a)*R];\n}\n'],
  ['k', 'for '], ['', '(let i=0; i<N; i++){\n  '], ['v', 'x'], ['', '[i] += ('], ['v', 'tx'], ['', '[i]-'], ['v', 'x'], ['', '[i])*'], ['n', '0.08'], ['', ';\n  '],
  ['v', 'y'], ['', '[i] += ('], ['v', 'ty'], ['', '[i]-'], ['v', 'y'], ['', '[i])*'], ['n', '0.08'], ['', ';\n}\n'],
  ['c', '// make them fly in a face shape\n'], ['f', 'photoToDrones'], ['', '('], ['s', '"bindu.jpg"'], ['', ');\n'],
  ['f', 'fireworks'], ['', '('], ['n', '12'], ['', ');  '], ['c', '// why not']
];
function typeCode(dur) {
  const el = $('code'); el.innerHTML = '';
  const total = CODE.reduce((a, p) => a + p[1].length, 0); const t0 = performance.now();
  const step = () => {
    const k = Math.floor(clamp((performance.now() - t0) / (dur * 700), 0, 1) * total);
    let used = 0, html = '';
    for (const [c, s] of CODE) {
      if (used >= k) break;
      const part = s.slice(0, k - used); used += s.length;
      html += `<span class="${c}">${part.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`;
    }
    el.innerHTML = html + '<span class="cursor"></span>';
    if (running === false && !$('codeScene').classList.contains('hidden')) requestAnimationFrame(step);
  };
  step();
}
let timers = [];
function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
function clearTimers() { timers.forEach(clearTimeout); timers = []; }

function resetShow() {
  segIdx = -1; finished = false; sparks.length = 0; nextFw = 0.5;
  for (let i = 0; i < N; i++) { px[i] = 0; py[i] = 0; ox[i] = 0; oy[i] = 0; cx[i] = gx[i]; cy[i] = gy[i]; cz[i] = 0; }
}
function startDrones(offset) {
  $('codeScene').classList.add('hidden');
  setCaption(...CONFIG.captionB, true);
  resetShow();
  sceneOffset = offset || 0; sceneStart = performance.now(); running = true;
  sfx.startScore();
  const c = $('controls'); c.classList.remove('hidden'); c.classList.add('show');
}
function playShow(skipTo) {
  clearTimers(); running = false;
  $('start').classList.add('gone');
  if (skipTo > 0) { startDrones(skipTo); return; }
  // scene 1: code at 2am
  $('codeScene').classList.remove('hidden'); $('codeScene').style.opacity = 1;
  setCaption(...CONFIG.captionA, true);
  typeCode(CONFIG.codeSceneSeconds);
  sfx.typing(CONFIG.codeSceneSeconds);
  later(() => { flashEl.style.opacity = 1; }, (CONFIG.codeSceneSeconds - 0.4) * 1000);
  later(() => { startDrones(0); flashEl.style.opacity = 0; }, CONFIG.codeSceneSeconds * 1000);
}

/* ------------------------------ sound ------------------------------ */
const sfx = (() => {
  let ac = null, master = null, muted = false, scoreTimer = null, musicEl = null, useFile = false, step = 0;
  const chords = [[110, 164.8, 220, 261.6], [87.3, 130.8, 174.6, 220], [130.8, 196, 261.6, 329.6], [98, 146.8, 196, 246.9]];
  const arp = [0, 2, 3, 2, 1, 2, 3, 2];
  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    ac = new A(); master = ac.createGain(); master.gain.value = muted ? 0 : 0.55;
    const comp = ac.createDynamicsCompressor(); master.connect(comp); comp.connect(ac.destination);
    fetch(CONFIG.music, { method: 'HEAD' }).then((r) => { useFile = r.ok && /audio|mpeg|octet/.test(r.headers.get('content-type') || ''); }).catch(() => {});
  }
  function env(g, t0, a, d, peak) { g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + a); g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d); }
  function tone(f, t0, a, d, peak, type, dest) {
    const o = ac.createOscillator(), g = ac.createGain(); o.type = type || 'sine'; o.frequency.value = f; env(g, t0, a, d, peak);
    o.connect(g); g.connect(dest || master); o.start(t0); o.stop(t0 + a + d + 0.05);
  }
  function noise(dur) {
    const b = ac.createBuffer(1, ac.sampleRate * dur, ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = ac.createBufferSource(); s.buffer = b; return s;
  }
  function pad(ch, t0) {
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.connect(master);
    ch.forEach((f) => { tone(f, t0, 1.2, 3.2, 0.05, 'triangle', lp); tone(f * 1.005, t0, 1.4, 3.0, 0.03, 'sawtooth', lp); });
  }
  function tick() {
    if (!ac || muted) return;
    const now = ac.currentTime + 0.05, ch = chords[Math.floor(step / 8) % 4];
    if (step % 8 === 0) pad(ch, now);
    if (running && showT > 2.6) {                               // sparkly arpeggio once the show gets going
      const f = ch[arp[step % 8]] * 4;
      tone(f, now, 0.01, 0.45, 0.045, 'sine'); if (step % 2 === 0) tone(ch[0] * 0.5, now, 0.02, 0.5, 0.09, 'sine');
    }
    step++;
  }
  return {
    init,
    startScore() {
      if (!ac) return;
      if (useFile) {
        if (!musicEl) { musicEl = new Audio(CONFIG.music); musicEl.loop = true; musicEl.volume = 0.8; }
        musicEl.muted = muted; musicEl.currentTime = 0; musicEl.play().catch(() => {}); return;
      }
      clearInterval(scoreTimer); step = 0; tick(); scoreTimer = setInterval(tick, 500);
    },
    typing(sec) {
      if (!ac || muted) return;
      for (let i = 0; i < sec * 14; i++) { const t0 = ac.currentTime + i / 14 + Math.random() * 0.03; tone(1800 + Math.random() * 900, t0, 0.002, 0.03, 0.025, 'square'); }
      const lo = ac.createOscillator(), g = ac.createGain(); lo.type = 'sine'; lo.frequency.value = 55; env(g, ac.currentTime, 0.8, sec, 0.18);
      lo.connect(g); g.connect(master); lo.start(); lo.stop(ac.currentTime + sec + 1);
    },
    whoosh() {
      if (!ac || muted) return;
      const s = noise(3), f = ac.createBiquadFilter(), g = ac.createGain(); f.type = 'bandpass'; f.Q.value = 0.8;
      f.frequency.setValueAtTime(200, ac.currentTime); f.frequency.exponentialRampToValueAtTime(2400, ac.currentTime + 2.4);
      env(g, ac.currentTime, 1.2, 1.6, 0.35); s.connect(f); f.connect(g); g.connect(master); s.start();
    },
    rise() {
      if (!ac || muted) return;
      const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sawtooth';
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
      o.frequency.setValueAtTime(110, ac.currentTime); o.frequency.exponentialRampToValueAtTime(660, ac.currentTime + 3.6);
      env(g, ac.currentTime, 2.4, 1.4, 0.12); o.connect(lp); lp.connect(g); g.connect(master); o.start(); o.stop(ac.currentTime + 4.2);
    },
    chime() {
      if (!ac || muted) return;
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, ac.currentTime + i * 0.09, 0.01, 1.8, 0.09, 'sine'));
    },
    boom(xn, size) {
      if (!ac || muted) return;
      const t0 = ac.currentTime + 0.12;
      const s = noise(1.4), f = ac.createBiquadFilter(), g = ac.createGain(), pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
      f.type = 'lowpass'; f.frequency.setValueAtTime(900, t0); f.frequency.exponentialRampToValueAtTime(90, t0 + 0.9);
      env(g, t0, 0.01, 0.9, 0.5 * clamp(size * 4, 0.4, 1)); s.connect(f); f.connect(g);
      if (pan) { pan.pan.value = clamp(xn * 2 - 1, -1, 1) * 0.8; g.connect(pan); pan.connect(master); } else g.connect(master);
      s.start(t0);
      const o = ac.createOscillator(), og = ac.createGain(); o.frequency.setValueAtTime(120, t0); o.frequency.exponentialRampToValueAtTime(38, t0 + 0.5);
      env(og, t0, 0.01, 0.6, 0.45); o.connect(og); og.connect(master); o.start(t0); o.stop(t0 + 0.8);
      for (let i = 0; i < 6; i++) tone(2400 + Math.random() * 2600, t0 + 0.25 + Math.random() * 0.7, 0.002, 0.06, 0.03, 'square');
    },
    toggle() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.55; if (musicEl) musicEl.muted = muted; return muted; },
    get muted() { return muted; },
    stop() { clearInterval(scoreTimer); if (musicEl) musicEl.pause(); }
  };
})();

/* ------------------------------ UI wiring ------------------------------ */
const ICON = {
  on: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  off: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="m16 9 5 6M21 9l-5 6"/></svg>',
  replay: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'
};
$('btnSound').innerHTML = ICON.on; $('btnReplay').innerHTML = ICON.replay; $('btnFull').innerHTML = ICON.full;
$('btnSound').onclick = () => { $('btnSound').innerHTML = sfx.toggle() ? ICON.off : ICON.on; };
$('btnReplay').onclick = () => { sfx.stop(); playShow(0); };
function toggleFull() {
  const d = document, el = d.documentElement;
  if (!d.fullscreenElement && !d.webkitFullscreenElement) (el.requestFullscreen || el.webkitRequestFullscreen || (() => {})).call(el);
  else (d.exitFullscreen || d.webkitExitFullscreen || (() => {})).call(d);
}
$('btnFull').onclick = toggleFull;

let idleTimer = null;
function wake() { $('controls').classList.remove('idle'); clearTimeout(idleTimer); idleTimer = setTimeout(() => $('controls').classList.add('idle'), 3200); }
function setPointer(e, on) {
  const p = e.touches && e.touches[0] ? e.touches[0] : e; pointer.x = p.clientX; pointer.y = p.clientY; pointer.on = on; wake();
}
window.addEventListener('mousemove', (e) => setPointer(e, true));
window.addEventListener('touchstart', (e) => setPointer(e, true), { passive: true });
window.addEventListener('touchmove', (e) => setPointer(e, true), { passive: true });
window.addEventListener('touchend', () => { pointer.on = false; });
window.addEventListener('mouseleave', () => { pointer.on = false; });
window.addEventListener('resize', () => { layout(); });
document.addEventListener('keydown', (e) => { if (e.key === 'f' || e.key === 'F') toggleFull(); if (e.key === 'r' || e.key === 'R') $('btnReplay').click(); });

$('startBtn').addEventListener('click', () => {
  sfx.init();
  try { toggleFullIfNeeded(); } catch (e) {}
  playShow(0);
});
function toggleFullIfNeeded() {
  const el = document.documentElement;
  if (!document.fullscreenElement && !document.webkitFullscreenElement && (el.requestFullscreen || el.webkitRequestFullscreen)) {
    const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el); if (p && p.catch) p.catch(() => {});
  }
}

/* ------------------------------ boot ------------------------------ */
(async function boot() {
  buildSprites();
  layout();
  $('startBtn').disabled = true;
  try {
    stage = await buildStage();
    allocDrones();
    layout();
    ready = true;
    $('loadMsg').classList.add('done');
    $('startBtn').disabled = false;
    lastNow = performance.now();
    const q = new URLSearchParams(location.search);
    if (q.has('t')) { sfx.init(); playShow(parseFloat(q.get('t')) || 0.01); }
  } catch (err) {
    $('loadMsg').textContent = 'Could not load the picture: ' + err.message;
    console.error(err);
  }
  requestAnimationFrame(frame);
})();
