// Builds the static site into dist/ from photos/<album>/ folders.
//   dist/index.html          3D filing cabinet; each folder is an album
//   dist/<album>/index.html  full-screen scrolling photo view for one album
// Every URL in the output is relative, so the same build works at
// https://<user>.github.io/Photos/ and at a custom domain root.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const photosDir = path.join(root, 'photos');
const srcDir = path.join(root, 'src');
const cacheDir = path.join(root, '.cache');
const distDir = path.join(root, 'dist');

const WIDTHS = [640, 960, 1280, 1920, 2560, 3200];
const FALLBACK_WIDTH = 1280;
const EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff', '.heic']);
// Bump when the encoding settings change so cached output is regenerated.
const PIPELINE_VERSION = '2';

const readJson = async (file, fallback) =>
  existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : fallback;

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const isImage = (f) => EXTENSIONS.has(path.extname(f).toLowerCase()) && !f.startsWith('.');
// "01-north-coast" -> "north-coast"; a leading number only controls ordering.
const stripOrder = (name) => name.replace(/^\d+[-_. ]+/, '') || name;
const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const titleCase = (s) => s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/(^|\s)\S/g, (c) => c.toUpperCase());

const site = { title: 'Photos', description: '', fit: 'cover', defaultView: '3d', ...(await readJson(path.join(root, 'site.config.json'), {})) };
site.defaultView = String(site.defaultView).toLowerCase();
if (site.defaultView !== '2d' && site.defaultView !== '3d') throw new Error(`site.config.json: defaultView must be "3d" or "2d"`);

await rm(distDir, { recursive: true, force: true });
await mkdir(path.join(distDir, 'img'), { recursive: true });
await mkdir(cacheDir, { recursive: true });

async function processPhoto(file) {
  const input = await readFile(file);
  const hash = createHash('sha256').update(PIPELINE_VERSION).update(input).digest('hex').slice(0, 12);
  const base = `${slugify(path.parse(file).name) || 'photo'}-${hash}`;
  const manifestPath = path.join(cacheDir, `${base}.json`);

  let manifest = await readJson(manifestPath, null);
  if (!manifest) {
    // rotate() applies EXIF orientation; sharp strips all metadata (incl. GPS) by default.
    const image = sharp(input).rotate();
    const meta = await sharp(input).metadata();
    const swap = (meta.orientation ?? 1) >= 5;
    const width = swap ? meta.height : meta.width;
    const height = swap ? meta.width : meta.height;
    const widths = [...new Set([...WIDTHS.filter((w) => w < width), Math.min(width, WIDTHS.at(-1))])];

    const outputs = [];
    for (const w of widths) {
      const resized = image.clone().resize({ width: w, withoutEnlargement: true });
      await resized.clone().avif({ quality: 55, effort: 4 }).toFile(path.join(cacheDir, `${base}-${w}.avif`));
      await resized.clone().webp({ quality: 78 }).toFile(path.join(cacheDir, `${base}-${w}.webp`));
      outputs.push(`${base}-${w}.avif`, `${base}-${w}.webp`);
    }
    const fallbackW = Math.min(FALLBACK_WIDTH, width);
    await image.clone().resize({ width: fallbackW }).jpeg({ quality: 80, mozjpeg: true })
      .toFile(path.join(cacheDir, `${base}-${fallbackW}.jpg`));
    outputs.push(`${base}-${fallbackW}.jpg`);

    const placeholder = await image.clone().resize({ width: 24 }).webp({ quality: 40 }).toBuffer();
    const { dominant } = await image.clone().stats();

    manifest = {
      base, width, height, widths, fallbackW, outputs,
      placeholder: `data:image/webp;base64,${placeholder.toString('base64')}`,
      dominant: [dominant.r, dominant.g, dominant.b],
    };
    await writeFile(manifestPath, JSON.stringify(manifest));
    console.log(`processed ${path.relative(photosDir, file)}`);
  }

  await Promise.all(manifest.outputs.map((o) => cp(path.join(cacheDir, o), path.join(distDir, 'img', o))));
  return manifest;
}

// Turns a photo's dominant colour into a folder colour that reads well in the cabinet.
function folderColor([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  s = Math.min(0.55, Math.max(0.28, s));
  const L = Math.min(0.5, Math.max(0.36, l));
  const q = L < 0.5 ? L * (1 + s) : L + s - L * s, p = 2 * L - q;
  const hue = (t) => {
    t = (t + 1) % 1;
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return `#${hue(h + 1 / 3)}${hue(h)}${hue(h - 1 / 3)}`;
}

const entries = await readdir(photosDir, { withFileTypes: true });
const looseFiles = entries.filter((e) => e.isFile() && isImage(e.name));
if (looseFiles.length) {
  console.warn(`Ignoring ${looseFiles.length} photo(s) directly in photos/ — put them in an album folder, e.g. photos/my-album/.`);
}

const albums = [];
const usedSlugs = new Set();
for (const dir of entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(byName)) {
  const albumDir = path.join(photosDir, dir);
  const meta = await readJson(path.join(albumDir, 'album.json'), {});
  const files = (await readdir(albumDir)).filter(isImage).sort(byName);
  if (files.length === 0) continue;

  let slug = slugify(meta.slug ?? stripOrder(dir)) || 'album';
  for (let n = 2; usedSlugs.has(slug) || slug === 'img' || slug === 'cabinet'; n++) slug = `${slugify(stripOrder(dir))}-${n}`;
  usedSlugs.add(slug);

  const photos = [];
  for (const file of files) {
    const m = await processPhoto(path.join(albumDir, file));
    const entry = meta.captions?.[file];
    const opts = typeof entry === 'string' ? { caption: entry } : (entry ?? {});
    photos.push({ file, ...m, ...opts });
  }
  const cover = photos.find((p) => p.file === meta.cover) ?? photos[0];

  albums.push({
    dir, slug, photos, cover,
    title: meta.title ?? titleCase(stripOrder(dir)),
    year: meta.year ? String(meta.year) : '',
    description: meta.description ?? '',
    color: meta.color ?? folderColor(cover.dominant),
    order: meta.order ?? albums.length,
  });
}
albums.sort((a, b) => a.order - b.order || byName(a.dir, b.dir));

if (albums.length === 0) {
  throw new Error('No albums found. Put photos in sub-folders of photos/, e.g. photos/01-summer/.');
}

const rgb = (c) => `rgb(${c.join(',')})`;
const nearestWidth = (p, w) => p.widths.find((x) => x >= w) ?? p.widths.at(-1);

function figure(p, i, prefix) {
  const fit = p.fit ?? site.fit;
  const ratio = p.width / p.height;
  const r = `${p.width}/${p.height}`;
  // Rendered width depends on fit mode and viewport aspect ratio.
  const sizes = fit === 'contain'
    ? `(max-aspect-ratio: ${r}) 100vw, calc(100vh * ${ratio.toFixed(4)})`
    : `(max-aspect-ratio: ${r}) calc(100vh * ${ratio.toFixed(4)}), 100vw`;
  const srcset = (ext) => p.widths.map((w) => `${prefix}img/${p.base}-${w}.${ext} ${w}w`).join(', ');
  const alt = p.alt ?? p.caption ?? '';
  const style = [
    `--ph:url(${p.placeholder})`,
    `--bg:${rgb(p.dominant)}`,
    fit !== 'cover' ? `--fit:${fit}` : '',
    p.position ? `--pos:${p.position}` : '',
  ].filter(Boolean).join(';');
  return `<figure id="p${i + 1}" style="${escapeHtml(style)}">
<picture>
<source type="image/avif" srcset="${srcset('avif')}" sizes="${sizes}">
<source type="image/webp" srcset="${srcset('webp')}" sizes="${sizes}">
<img src="${prefix}img/${p.base}-${p.fallbackW}.jpg" alt="${escapeHtml(alt)}" width="${p.width}" height="${p.height}" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">
</picture>${p.caption ? `\n<figcaption>${escapeHtml(p.caption)}</figcaption>` : ''}
</figure>`;
}

const fill = (tpl, vars) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');

// Album pages
const albumTpl = await readFile(path.join(srcDir, 'album.html'), 'utf8');
for (const a of albums) {
  const prefix = '../';
  await mkdir(path.join(distDir, a.slug), { recursive: true });
  await writeFile(path.join(distDir, a.slug, 'index.html'), fill(albumTpl, {
    siteTitle: escapeHtml(site.title),
    title: escapeHtml(`${a.title} — ${site.title}`),
    albumTitle: escapeHtml(a.title),
    description: escapeHtml(a.description || site.description),
    slug: escapeHtml(a.slug),
    prefix,
    photos: a.photos.map((p, i) => figure(p, i, prefix)).join('\n'),
  }));
}

// Cabinet landing page
const cabinetData = albums.map((a, i) => ({
  id: String(i + 1).padStart(2, '0'),
  slug: a.slug,
  title: a.title,
  year: a.year,
  count: a.photos.length,
  color: a.color,
  cover: `img/${a.cover.base}-${nearestWidth(a.cover, 960)}.webp`,
  coverPos: a.cover.position ?? 'center',
  // Prints shown in the 3D folder: base name, aspect ratio and the texture-sized widths available.
  photos: a.photos.map((p) => ({ b: p.base, a: +(p.width / p.height).toFixed(4), w: p.widths.filter((w) => w <= 1280) })),
}));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const listItems = albums.map((a, i) => {
  const d = cabinetData[i];
  return `<li><a class="folder2d" href="${a.slug}/" style="--c:${escapeHtml(a.color)}" data-tab="${d.id}">
<img src="img/${a.cover.base}-${nearestWidth(a.cover, 640)}.webp" alt="" loading="lazy" decoding="async">
<h3>${escapeHtml(a.title)}</h3><p>${plural(a.photos.length, 'photo')}${a.year ? ` · ${escapeHtml(a.year)}` : ''}</p></a></li>`;
}).join('\n');

const cabinetTpl = await readFile(path.join(srcDir, 'cabinet', 'index.html'), 'utf8');
await writeFile(path.join(distDir, 'index.html'), fill(cabinetTpl, {
  title: escapeHtml(site.title),
  description: escapeHtml(site.description),
  albumCount: plural(albums.length, 'album'),
  defaultView: site.defaultView,
  list: listItems,
  data: JSON.stringify({ title: site.title, albums: cabinetData }).replace(/</g, '\\u003c'),
}));

await mkdir(path.join(distDir, 'cabinet'), { recursive: true });
await cp(path.join(srcDir, 'cabinet', 'main.js'), path.join(distDir, 'cabinet', 'main.js'));
await cp(path.join(srcDir, 'cabinet', 'styles.css'), path.join(distDir, 'cabinet', 'styles.css'));
await cp(path.join(srcDir, 'cabinet', 'vendor'), path.join(distDir, 'cabinet', 'vendor'), { recursive: true });
await cp(path.join(srcDir, 'style.css'), path.join(distDir, 'style.css'));
await cp(path.join(srcDir, 'main.js'), path.join(distDir, 'main.js'));
await writeFile(path.join(distDir, '.nojekyll'), '');
if (site.cname) await writeFile(path.join(distDir, 'CNAME'), `${site.cname}\n`);
console.log(`built ${albums.length} albums, ${albums.reduce((n, a) => n + a.photos.length, 0)} photos -> dist/`);
