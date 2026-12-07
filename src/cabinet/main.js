import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';

/* ------------------------------------------------------------------ */
/* Setup & state                                                       */
/* ------------------------------------------------------------------ */
const DATA = JSON.parse(document.getElementById('albums').textContent);
const ALBUMS = DATA.albums.map((a) => ({ ...a, short: a.title }));
const params = new URLSearchParams(location.search);
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
let reducedMotion = motionQuery.matches || params.has('reduced');

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const live = $('live');

const N = ALBUMS.length;
const fromHash = () => ALBUMS.findIndex((a) => a.slug === decodeURIComponent(location.hash.slice(1)));
let active = clampIndex(fromHash() >= 0 ? fromHash() : parseInt(params.get('i') ?? '0', 10) || 0);
let hovered = -1;
let openIndex = -1;          // folder currently pulled out
let openStage = 0;           // 0 = in drawer, 1 = lifting, 2 = presented
let closingIndex = -1;       // folder returning to the drawer
let closingUntil = 0;
let introStart = -1;
let listMode = document.documentElement.dataset.view === '2d';

function clampIndex(i) { return Math.max(0, Math.min(N - 1, i)); }

/* ------------------------------------------------------------------ */
/* Shared HUD / list (used by both 3D and 2D modes)                    */
/* ------------------------------------------------------------------ */
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const dots = ALBUMS.map((p, i) => {
  const b = document.createElement('button');
  b.className = 'dot';
  b.type = 'button';
  b.style.setProperty('border-color', p.color);
  b.setAttribute('aria-label', `Album ${p.id}: ${p.title}`);
  b.addEventListener('click', () => go(i));
  $('dots').appendChild(b);
  return b;
});

function updateHud() {
  const p = ALBUMS[active];
  $('readout-num').textContent = p.id;
  $('readout-num').style.color = p.color;
  $('readout-title').textContent = p.title;
  $('readout-meta').textContent = [plural(p.count, 'photo'), p.year].filter(Boolean).join(' · ');
  dots.forEach((d, i) => {
    d.setAttribute('aria-current', i === active ? 'true' : 'false');
    d.style.background = i === active ? ALBUMS[i].color : 'transparent';
  });
  $('prev').disabled = active === 0;
  $('next').disabled = active === N - 1;
  live.textContent = `Album ${active + 1} of ${N}: ${p.title}`;
}

/* Opening an album: the folder is pulled out of the drawer, then we navigate to the album page. */
let navTimer = 0;
function albumUrl(i) { return `${ALBUMS[i].slug}/`; }
function navigateTo(i, delay) {
  clearTimeout(navTimer);
  const fade = $('fade');
  fade.style.setProperty('--c', ALBUMS[i].color);
  if (delay <= 0) { location.href = albumUrl(i); return; }
  navTimer = setTimeout(() => {
    document.body.classList.add('leaving');
    navTimer = setTimeout(() => { location.href = albumUrl(i); }, 260);
  }, delay);
}
function cancelNavigation() {
  clearTimeout(navTimer);
  document.body.classList.remove('leaving', 'is-open');
}
// Coming back via the browser's Back button restores this page from the bfcache mid-animation.
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  cancelNavigation();
  if (openIndex >= 0) closeFolder(true);
  const saved = document.cookie.match(/(?:^|; )photos_view=(2d|3d)(?:;|$)/);
  if (renderer && saved && !params.has('view') && (saved[1] === '2d') !== listMode) setListMode(saved[1] === '2d');
  const h = fromHash();
  if (h >= 0 && h !== active) go(h);
});

$('prev').addEventListener('click', () => go(active - 1));
$('next').addEventListener('click', () => go(active + 1));

function setListMode(on) {
  listMode = on;
  document.body.classList.toggle('list-mode', on);
  $('list').hidden = !on;
  $('view-toggle').textContent = on ? '3D' : '2D';
  $('view-toggle').setAttribute('aria-pressed', String(on));
  $('view-toggle').setAttribute('aria-label', on ? 'Switch to 3D cabinet view' : 'Switch to 2D list view');
  if (openIndex >= 0) closeFolder(true);
  document.documentElement.dataset.view = on ? '2d' : '3d';
  if (!on) requestRender();
}
// Remember the visitor's choice for this host only (no Domain attribute), scoped to the site root.
function saveView(v) {
  const root = new URL('./', location.href).pathname;
  document.cookie = `photos_view=${v}; Path=${root}; Max-Age=${60 * 60 * 24 * 400}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
}
$('view-toggle').addEventListener('click', () => {
  setListMode(!listMode);
  saveView(listMode ? '2d' : '3d');
});

function updateMotionBadge() { $('motion-badge').hidden = !reducedMotion; }
motionQuery.addEventListener?.('change', (e) => { reducedMotion = e.matches || params.has('reduced'); updateMotionBadge(); });
updateMotionBadge();

/* ------------------------------------------------------------------ */
/* WebGL availability                                                  */
/* ------------------------------------------------------------------ */
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (err) {
  console.warn('WebGL unavailable, falling back to 2D view', err);
}
if (!renderer) {
  $('view-toggle').hidden = true;
  setListMode(true);
  updateHud();
  throw new Error('No WebGL — 2D fallback active');
}

const isSmall = () => Math.min(innerWidth, innerHeight) < 560;
renderer.setPixelRatio(Math.min(devicePixelRatio, isSmall() ? 1.75 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.appendChild(renderer.domElement);
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.5;

const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
scene.add(camera);
// Scrim between the presented folder and the drawer, faded in while a folder is open.
const scrimMat = new THREE.MeshBasicMaterial({ color: 0x0c0b0a, transparent: true, opacity: 0, depthWrite: false });
const scrim = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), scrimMat);
scrim.position.z = -3.2;
scrim.renderOrder = 5;
scrim.visible = false;
camera.add(scrim);

/* Lighting: warm key with soft shadows, cool fill, gentle bounce. */
scene.add(new THREE.HemisphereLight(0xfff1de, 0x2a221c, 0.55));
const key = new THREE.DirectionalLight(0xffe6c7, 2.4);
key.position.set(-3.2, 7.5, 4.5);
key.castShadow = true;
key.shadow.mapSize.set(isSmall() ? 1024 : 2048, isSmall() ? 1024 : 2048);
Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 20 });
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
key.shadow.radius = 4;
scene.add(key);
const fill = new THREE.DirectionalLight(0xa9c2ff, 0.45);
fill.position.set(4, 3, 3);
scene.add(fill);
const rim = new THREE.PointLight(0xffc98a, 6, 12, 2);
rim.position.set(0, 3.2, -1.2);
scene.add(rim);

/* ------------------------------------------------------------------ */
/* Texture helpers                                                     */
/* ------------------------------------------------------------------ */
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}
function paperGrain(ctx, w, h, seed, alpha = 0.05) {
  const r = rng(seed);
  for (let k = 0; k < (w * h) / 220; k++) {
    ctx.fillStyle = r() > 0.5 ? `rgba(255,255,255,${alpha * r()})` : `rgba(0,0,0,${alpha * r()})`;
    ctx.fillRect(r() * w, r() * h, 1 + r() * 2.5, 1 + r() * 1.2);
  }
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function shade(hex, amt) {
  const c = new THREE.Color(hex);
  const hsl = {}; c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + amt)));
  return `#${c.getHexString()}`;
}

/* ------------------------------------------------------------------ */
/* Folder geometry                                                     */
/* ------------------------------------------------------------------ */
const W = 3.0, H = 2.0, TAB_W = 0.92, TAB_H = 0.24, COVER_H = 1.74, THICK = 0.012;
const TAB_SLOPE = 0.07;
const TAB_XS = [-1, 0, 1].map((k) => k * (W / 2 - TAB_W / 2 - TAB_SLOPE - 0.06));

function remapUV(geo, w, h) {
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, pos.getY(i) / h);
  uv.needsUpdate = true;
}
function backGeometry(tabX) {
  const s = new THREE.Shape();
  const r = 0.05;
  s.moveTo(-W / 2, 0);
  s.lineTo(W / 2, 0);
  s.lineTo(W / 2, H);
  s.lineTo(tabX + TAB_W / 2 + TAB_SLOPE, H);
  s.quadraticCurveTo(tabX + TAB_W / 2 + 0.01, H, tabX + TAB_W / 2, H + 0.06);
  s.lineTo(tabX + TAB_W / 2 - 0.02, H + TAB_H - r);
  s.quadraticCurveTo(tabX + TAB_W / 2 - 0.03, H + TAB_H, tabX + TAB_W / 2 - 0.03 - r, H + TAB_H);
  s.lineTo(tabX - TAB_W / 2 + 0.03 + r, H + TAB_H);
  s.quadraticCurveTo(tabX - TAB_W / 2 + 0.03, H + TAB_H, tabX - TAB_W / 2 + 0.02, H + TAB_H - r);
  s.lineTo(tabX - TAB_W / 2, H + 0.06);
  s.quadraticCurveTo(tabX - TAB_W / 2 - 0.01, H, tabX - TAB_W / 2 - TAB_SLOPE, H);
  s.lineTo(-W / 2, H);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: THICK, bevelEnabled: false, curveSegments: 6 });
  remapUV(g, W, H + TAB_H);
  return g;
}
function coverGeometry() {
  const s = new THREE.Shape();
  const r = 0.04, w = W - 0.02;
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w / 2, COVER_H - r);
  s.quadraticCurveTo(w / 2, COVER_H, w / 2 - r, COVER_H);
  s.lineTo(-w / 2 + r, COVER_H);
  s.quadraticCurveTo(-w / 2, COVER_H, -w / 2, COVER_H - r);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: THICK, bevelEnabled: false, curveSegments: 4 });
  remapUV(g, w, COVER_H);
  return g;
}

function backTexture(p, i, tabX) {
  const w = 1024, h = Math.round((w * (H + TAB_H)) / W);
  return canvasTex(w, h, (ctx) => {
    ctx.fillStyle = shade(p.color, -0.04);
    ctx.fillRect(0, 0, w, h);
    paperGrain(ctx, w, h, 11 + i);
    // fold score lines at the bottom
    ctx.strokeStyle = 'rgba(0,0,0,.12)';
    ctx.lineWidth = 2;
    for (let k = 0; k < 3; k++) {
      const y = h - (0.05 + k * 0.035) * (h / (H + TAB_H)) * 2;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    // tab label
    const px = (x) => ((x + W / 2) / W) * w;
    const py = (y) => h - (y / (H + TAB_H)) * h;
    const lx = px(tabX - TAB_W / 2 + 0.08), rx = px(tabX + TAB_W / 2 - 0.08);
    const ty = py(H + TAB_H - 0.04), by = py(H + 0.03);
    ctx.fillStyle = '#fbf8f1';
    roundRect(ctx, lx, ty, rx - lx, by - ty, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = p.color;
    ctx.fillRect(lx, ty, 10, by - ty);
    ctx.fillStyle = '#2a2622';
    ctx.font = `700 ${Math.round((by - ty) * 0.5)}px ${MONO}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(p.id, lx + 22, (ty + by) / 2 + 1);
    ctx.font = `600 ${Math.round((by - ty) * 0.46)}px ${SANS}`;
    const label = p.short.toUpperCase();
    ctx.fillText(label, lx + 22 + (by - ty) * 0.9, (ty + by) / 2 + 1, rx - lx - 40 - (by - ty) * 0.9);
  });
}

function coverTexture(p, i) {
  const w = 1024, h = Math.round((w * COVER_H) / (W - 0.02));
  return canvasTex(w, h, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, shade(p.color, 0.04));
    g.addColorStop(1, shade(p.color, -0.03));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    paperGrain(ctx, w, h, 99 + i, 0.06);
    // subtle top edge highlight
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    ctx.fillRect(0, 0, w, 6);
    // label sticker
    const sx = 52, sy = 46, sw = 520, sh = 178;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#fbf8f1';
    roundRect(ctx, sx, sy, sw, sh, 8); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(40,40,40,.15)';
    ctx.lineWidth = 1.5;
    for (let k = 1; k < 4; k++) { ctx.beginPath(); ctx.moveTo(sx + 20, sy + 62 + k * 30); ctx.lineTo(sx + sw - 20, sy + 62 + k * 30); ctx.stroke(); }
    ctx.fillStyle = '#6d655b';
    ctx.font = `600 22px ${MONO}`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`ALBUM ${p.id}${p.year ? `  ·  ${p.year}` : ''}`, sx + 22, sy + 40);
    ctx.fillStyle = '#211e1a';
    ctx.font = `600 44px ${SERIF}`;
    ctx.fillText(p.title, sx + 22, sy + 98, sw - 44);
    ctx.fillStyle = '#4a443d';
    ctx.font = `500 24px ${SANS}`;
    ctx.fillText(plural(p.count, 'photo'), sx + 22, sy + 150);
  });
}

// The sheet inside each folder is a print of the album's cover photo. It starts as blank
// paper and the photo is drawn in once it has loaded.
function paperTexture(p, i, pw, ph) {
  const w = 1024, h = Math.round((w * ph) / pw);
  const m = 34;
  const tex = canvasTex(w, h, (ctx) => {
    ctx.fillStyle = '#f7f3ea';
    ctx.fillRect(0, 0, w, h);
    paperGrain(ctx, w, h, 300 + i, 0.035);
    ctx.fillStyle = shade(p.color, 0.25);
    ctx.fillRect(m, m, w - m * 2, h - m * 2);
  });
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    const ctx = tex.image.getContext('2d');
    const bw = w - m * 2, bh = h - m * 2;
    const s = Math.max(bw / img.naturalWidth, bh / img.naturalHeight);
    const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
    const pos = (v) => ({ left: 0, top: 0, center: 50, right: 100, bottom: 100 })[v] ?? (parseFloat(v) || 50);
    const [px, py = 'center'] = (p.coverPos || 'center').split(/\s+/);
    ctx.save();
    ctx.beginPath(); ctx.rect(m, m, bw, bh); ctx.clip();
    ctx.drawImage(img, m + (bw - dw) * (pos(px) / 100), m + (bh - dh) * (pos(py) / 100), dw, dh);
    ctx.restore();
    tex.needsUpdate = true;
    requestRender();
  };
  img.src = p.cover;
  return tex;
}

/* ------------------------------------------------------------------ */
/* Cabinet + drawer                                                    */
/* ------------------------------------------------------------------ */
const steel = new THREE.MeshStandardMaterial({ color: 0x3d4b46, metalness: 0.55, roughness: 0.42 });
const steelInner = new THREE.MeshStandardMaterial({ color: 0x2a3330, metalness: 0.4, roughness: 0.6 });
const chrome = new THREE.MeshStandardMaterial({ color: 0xe2ded6, metalness: 1, roughness: 0.22 });
const shadowBlack = new THREE.MeshBasicMaterial({ color: 0x070707 });

const drawer = new THREE.Group();
scene.add(drawer);

const IN_X = 1.68, WALL_H = 1.0, Z_FRONT = 1.05, Z_BACK = -1.9, WT = 0.05;
function box(w, h, d, mat, x, y, z, r = 0.012) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, r), mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
const depth = Z_FRONT - Z_BACK;
drawer.add(box(IN_X * 2 + WT * 2, WT, depth, steelInner, 0, -WT / 2, (Z_FRONT + Z_BACK) / 2));
drawer.add(box(WT, WALL_H, depth, steel, -IN_X - WT / 2, WALL_H / 2 - WT, (Z_FRONT + Z_BACK) / 2));
drawer.add(box(WT, WALL_H, depth, steel, IN_X + WT / 2, WALL_H / 2 - WT, (Z_FRONT + Z_BACK) / 2));
drawer.add(box(IN_X * 2 + WT * 2, WALL_H, WT, steel, 0, WALL_H / 2 - WT, Z_BACK - WT / 2));
// hanging rails along the top of the side walls
for (const s of [-1, 1]) {
  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, depth, 12), chrome);
  rail.rotation.x = Math.PI / 2;
  rail.position.set(s * (IN_X - 0.02), WALL_H - WT + 0.02, (Z_FRONT + Z_BACK) / 2);
  rail.castShadow = true;
  drawer.add(rail);
}
// drawer front + handle + label holder
const FRONT_W = 3.95, FRONT_H = 1.32;
const front = box(FRONT_W, FRONT_H, 0.1, steel, 0, 1.06 - FRONT_H / 2, Z_FRONT + 0.05, 0.03);
drawer.add(front);
const fz = Z_FRONT + 0.1;
const handleBar = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 1.0, 6, 16), chrome);
handleBar.rotation.z = Math.PI / 2;
handleBar.position.set(0, 0.36, fz + 0.1);
handleBar.castShadow = true;
drawer.add(handleBar);
for (const s of [-1, 1]) {
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.12, 12), chrome);
  post.rotation.x = Math.PI / 2;
  post.position.set(s * 0.52, 0.36, fz + 0.05);
  drawer.add(post);
}
const holder = box(1.1, 0.34, 0.03, chrome, 0, 0.78, fz + 0.01, 0.01);
drawer.add(holder);
const labelCard = new THREE.Mesh(
  new THREE.PlaneGeometry(1.02, 0.26),
  new THREE.MeshStandardMaterial({
    roughness: 0.85,
    map: canvasTex(512, 130, (ctx, w, h) => {
      ctx.fillStyle = '#f4efe3'; ctx.fillRect(0, 0, w, h);
      paperGrain(ctx, w, h, 5);
      ctx.fillStyle = '#2a2622'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `600 46px ${SERIF}`; ctx.fillText(DATA.title, w / 2, 52, w - 40);
      ctx.font = `500 20px ${MONO}`; ctx.fillStyle = '#6d655b'; ctx.fillText(plural(N, 'album').toUpperCase(), w / 2, 100);
    }),
  }),
);
labelCard.position.set(0, 0.78, fz + 0.03);
drawer.add(labelCard);

// cabinet body (behind the open drawer)
const cabinet = new THREE.Group();
scene.add(cabinet);
const CAB_W = 4.15, CAB_TOP = 1.42, CAB_FRONT = -2.0;
cabinet.add(box(CAB_W, 8, 4.5, steel, 0, CAB_TOP - 4, CAB_FRONT - 2.25, 0.05));
const slot = new THREE.Mesh(new THREE.PlaneGeometry(FRONT_W - 0.02, FRONT_H + 0.02), shadowBlack);
slot.position.set(0, 1.06 - FRONT_H / 2, CAB_FRONT + 0.002);
cabinet.add(slot);
for (let k = 1; k <= 2; k++) {
  const y = 1.06 - FRONT_H / 2 - k * (FRONT_H + 0.08);
  cabinet.add(box(FRONT_W, FRONT_H, 0.08, steel, 0, y, CAB_FRONT + 0.04, 0.03));
  const hb = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 1.0, 6, 16), chrome);
  hb.rotation.z = Math.PI / 2;
  hb.position.set(0, y - 0.1, CAB_FRONT + 0.18);
  cabinet.add(hb);
}

/* ------------------------------------------------------------------ */
/* Folders                                                             */
/* ------------------------------------------------------------------ */
const coverGeo = coverGeometry();
const pickables = [];
const folders = ALBUMS.map((p, i) => {
  const tabX = TAB_XS[i % 3];
  const sideMat = new THREE.MeshStandardMaterial({ color: shade(p.color, -0.12), roughness: 0.9 });
  const group = new THREE.Group();
  const jitter = rng(1000 + i);

  const back = new THREE.Mesh(backGeometry(tabX), [
    new THREE.MeshStandardMaterial({ map: backTexture(p, i, tabX), roughness: 0.82 }),
    sideMat,
  ]);
  back.castShadow = back.receiveShadow = true;
  group.add(back);

  const pw = W - 0.24, ph = H - 0.14;
  const paper = new THREE.Mesh(
    new THREE.PlaneGeometry(pw, ph),
    new THREE.MeshStandardMaterial({ map: paperTexture(p, i, pw, ph), roughness: 0.9 }),
  );
  paper.position.set(0.02, ph / 2 + 0.06, THICK + 0.01);
  paper.receiveShadow = true;
  group.add(paper);
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(pw - 0.1, ph - 0.12), new THREE.MeshStandardMaterial({ color: 0xece6d9, roughness: 0.95 }));
  sheet.position.set(-0.04, (ph - 0.12) / 2 + 0.05, THICK + 0.005);
  sheet.rotation.z = 0.012;
  group.add(sheet);

  const coverPivot = new THREE.Group();
  coverPivot.position.z = THICK + 0.03;
  const cover = new THREE.Mesh(coverGeo, [
    new THREE.MeshStandardMaterial({ map: coverTexture(p, i), roughness: 0.78 }),
    sideMat,
  ]);
  cover.castShadow = cover.receiveShadow = true;
  coverPivot.add(cover);
  const liner = new THREE.Mesh(
    new THREE.PlaneGeometry(W - 0.04, COVER_H - 0.02),
    new THREE.MeshStandardMaterial({ color: shade(p.color, 0.1), roughness: 0.85 }),
  );
  liner.rotation.y = Math.PI;
  liner.position.set(0, COVER_H / 2, -0.002);
  liner.receiveShadow = true;
  coverPivot.add(liner);
  group.add(coverPivot);

  group.traverse((o) => { if (o.isMesh) { o.userData.folder = i; pickables.push(o); } });
  drawer.add(group);

  return {
    i, group, coverPivot,
    yaw: (jitter() - 0.5) * 0.03,
    xOff: (jitter() - 0.5) * 0.06,
    cover: 0,
    scale: 1,
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
  };
});

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */
const zActive = (a) => -0.05 - a * 0.13;
const tmpE = new THREE.Euler();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();
let camReady = false;

function drawerPose(f, out) {
  const d = f.i - active;
  const za = zActive(active);
  let z, tilt, y = 0.01;
  if (d < 0) { z = za + 0.2 + (-d - 1) * 0.17; tilt = 0.5; }
  else if (d === 0) { z = za; tilt = -0.15; }
  else { z = za - 0.36 - (d - 1) * 0.2; tilt = -0.06; }
  if (hovered === f.i && openIndex < 0) y += d === 0 ? 0.17 : 0.1;
  out.pos.set(f.xOff, y, z);
  out.quat.setFromEuler(tmpE.set(tilt, f.yaw, 0));
  out.cover = d === 0 && hovered === f.i && openIndex < 0 ? 0.14 : 0;
  out.scale = 1;
  return out;
}

function presentPose(f, out) {
  // Bring the folder close to the camera at reduced scale so it always sits in front of the drawer.
  const aspect = camera.aspect;
  const narrow = aspect < 0.9;
  const dist = 2.4;
  const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * dist;
  const halfW = halfH * aspect;
  const s = narrow ? Math.min((halfW * 2 * 0.86) / W, (halfH * 0.9) / (H + TAB_H)) : (halfH * 2 * 0.56) / (H + TAB_H);
  const local = narrow
    ? new THREE.Vector3(0, halfH * 0.5, -dist)
    : new THREE.Vector3(-Math.min(halfW * 0.28, halfW - (W * s) * 0.62), halfH * 0.1, -dist);
  tmpQ.copy(camera.quaternion).multiply(new THREE.Quaternion().setFromEuler(tmpE.set(-0.04, narrow ? 0 : 0.18, 0)));
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(tmpQ);
  const world = local.applyMatrix4(camera.matrixWorld).addScaledVector(up, (-H / 2) * s);
  out.pos.copy(drawer.worldToLocal(world));
  out.quat.copy(tmpQ);
  out.scale = s;
  out.cover = narrow ? 1.5 : 1.8;
  return out;
}

const target = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), cover: 0, scale: 1 };

function updateCamera(dt) {
  const aspect = camera.aspect;
  const fit = aspect < 1 ? 1 + (1 - aspect) * 0.95 : 1;
  const za = zActive(active);
  const t = tmpV.set(0, 0.95, za - 0.2);
  const p = new THREE.Vector3(0, 3.15 * fit, 5.6 * fit).add(t);
  if (openIndex >= 0) p.y += 0.25;
  // gentle pointer parallax
  if (!reducedMotion) { p.x += pointerNX * 0.35; p.y += pointerNY * 0.2; }
  const k = reducedMotion || !camReady ? 1 : 1 - Math.exp(-dt * 4);
  camTarget.lerp(t, k);
  camPos.lerp(p, k);
  camReady = true;
  camera.position.copy(camPos);
  camera.lookAt(camTarget);
  camera.updateMatrixWorld();
  return camPos.distanceToSquared(p) + camTarget.distanceToSquared(t);
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */
function go(i) {
  i = clampIndex(i);
  if (openIndex >= 0) closeFolder();
  if (i === active) return;
  active = i;
  updateHud();
  // Remember the selected album so Back from an album (or a reload) lands on the same folder.
  history.replaceState(null, '', `#${ALBUMS[i].slug}`);
  if (listMode) return;
  requestRender();
}
function openFolder(i) {
  if (openIndex >= 0) return;
  if (i !== active) { active = i; updateHud(); }
  history.replaceState(null, '', `#${ALBUMS[i].slug}`);
  openIndex = i;
  openStage = 1;
  hovered = -1;
  setTimeout(() => { if (openIndex === i) { openStage = 2; requestRender(); } }, reducedMotion ? 0 : 260);
  document.body.classList.add('is-open');
  navigateTo(i, reducedMotion ? 0 : 700);
  requestRender();
}
function closeFolder(instant = false) {
  if (openIndex < 0) return;
  closingIndex = openIndex;
  closingUntil = performance.now() + (reducedMotion || instant ? 0 : 380);
  openIndex = -1;
  openStage = 0;
  cancelNavigation();
  requestRender();
}

/* Wheel: accumulate deltas so trackpads and mice both feel like discrete flips. */
let wheelAcc = 0, lastFlip = 0;
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (openIndex >= 0) return;
  wheelAcc += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  const now = performance.now();
  if (Math.abs(wheelAcc) > 45 && now - lastFlip > 140) {
    go(active + Math.sign(wheelAcc));
    wheelAcc = 0;
    lastFlip = now;
  }
}, { passive: false });

/* Pointer: hover, click, and drag-to-flip. */
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let pointerNX = 0, pointerNY = 0;
let drag = null;

function pick(e) {
  const r = stage.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(pickables, false)[0];
  return hit ? hit.object.userData.folder : -1;
}
stage.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, id: e.pointerId };
  stage.setPointerCapture(e.pointerId);
});
stage.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') {
    pointerNX = (e.clientX / innerWidth) * 2 - 1;
    pointerNY = (e.clientY / innerHeight) * 2 - 1;
    requestRender();
  }
  if (drag) {
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 8) drag.moved = true;
    // drag down / swipe left = next folder
    const delta = (e.clientY - drag.y) + (drag.x - e.clientX);
    if (openIndex < 0 && Math.abs(delta) > 48) {
      go(active + Math.sign(delta));
      drag.x = e.clientX; drag.y = e.clientY;
    }
    return;
  }
  if (e.pointerType !== 'mouse' || openIndex >= 0) return;
  const h = pick(e);
  if (h !== hovered) { hovered = h; stage.classList.toggle('pointer', h >= 0); requestRender(); }
});
stage.addEventListener('pointerup', (e) => {
  const wasDrag = drag?.moved;
  drag = null;
  if (wasDrag) return;
  if (openIndex >= 0) { closeFolder(); return; }
  const h = pick(e);
  if (h < 0) return;
  if (h === active) openFolder(h);
  else go(h);
});
stage.addEventListener('pointercancel', () => { drag = null; });
stage.addEventListener('pointerleave', () => { if (hovered >= 0) { hovered = -1; stage.classList.remove('pointer'); requestRender(); } });

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openIndex >= 0) { closeFolder(); return; }
  if (listMode) return;
  if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)) { e.preventDefault(); go(active + 1); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); go(active - 1); }
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(N - 1);
  else if ((e.key === 'Enter' || e.key === ' ') && document.activeElement === stage) { e.preventDefault(); openFolder(active); }
});

/* ------------------------------------------------------------------ */
/* Resize + render loop (renders on demand, sleeps when settled)       */
/* ------------------------------------------------------------------ */
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = camera.aspect < 0.8 ? 40 : 32;
  camera.updateProjectionMatrix();
  requestRender();
}
addEventListener('resize', resize);

let frameRequested = false, lastT = performance.now(), settleFrames = 0;
function requestRender() {
  settleFrames = 0;
  if (!frameRequested) { frameRequested = true; lastT = performance.now(); requestAnimationFrame(tick); }
}

function tick(now) {
  frameRequested = false;
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const camDelta = updateCamera(dt);

  // intro: drawer slides out of the cabinet
  let introActive = false;
  if (introStart < 0) introStart = now;
  const it = reducedMotion ? 1 : Math.min(1, (now - introStart) / 1400);
  const ease = 1 - Math.pow(1 - it, 3);
  drawer.position.z = -2.6 * (1 - ease);
  if (it < 1) introActive = true;

  if (closingIndex >= 0 && now >= closingUntil + 500) closingIndex = -1;

  let moving = false;
  for (const f of folders) {
    const d = Math.abs(f.i - active);
    if (f.i === openIndex && openStage === 2) presentPose(f, target);
    else {
      drawerPose(f, target);
      const lifting = (f.i === openIndex && openStage === 1) || (f.i === closingIndex && now < closingUntil);
      if (lifting) { target.pos.y += 2.4; target.pos.z += 0.3; target.quat.setFromEuler(tmpE.set(-0.1, 0, 0)); }
    }
    const isHero = f.i === openIndex || f.i === closingIndex;
    const speed = isHero ? 7 : 12 - Math.min(d, 4) * 1.6; // ripple: neighbours lead, distant folders follow
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * speed);
    const dp = f.pos.distanceToSquared(target.pos);
    const dq = 1 - Math.abs(f.quat.dot(target.quat));
    const dc = Math.abs(f.cover - target.cover) + Math.abs(f.scale - target.scale);
    if (dp > 1e-8 || dq > 1e-8 || dc > 1e-5) moving = true;
    if (!f.init) { f.pos.copy(target.pos); f.quat.copy(target.quat); f.init = true; }
    f.pos.lerp(target.pos, k);
    f.quat.slerp(target.quat, k);
    f.cover += (target.cover - f.cover) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 8));
    f.scale += (target.scale - f.scale) * k;
    f.group.scale.setScalar(f.scale);
    f.group.position.copy(f.pos);
    f.group.quaternion.copy(f.quat);
    f.coverPivot.rotation.x = f.cover;
    f.group.renderOrder = isHero ? 10 : 0;
  }
  const scrimTarget = openIndex >= 0 && openStage === 2 ? 0.55 : 0;
  scrimMat.opacity += (scrimTarget - scrimMat.opacity) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 6));
  scrim.visible = scrimMat.opacity > 0.003;
  const camMoving = camDelta > 1e-7 || Math.abs(scrimTarget - scrimMat.opacity) > 0.003;

  if (!listMode) renderer.render(scene, camera);
  if (moving || introActive || camMoving || closingIndex >= 0) settleFrames = 0;
  else settleFrames++;
  // keep a few extra frames for the camera's exponential smoothing to finish
  if (settleFrames < 40) { frameRequested = true; requestAnimationFrame(tick); }
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
updateHud();
resize();
if (listMode) setListMode(true);
if (params.get('open') !== null) setTimeout(() => openFolder(active), reducedMotion ? 0 : 1500);
window.__cabinet = { go, openFolder, closeFolder, get active() { return active; } };
