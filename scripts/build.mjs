// Builds the static site into dist/ from the images in photos/.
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
const cacheDir = path.join(root, '.cache');
const distDir = path.join(root, 'dist');

const WIDTHS = [640, 960, 1280, 1920, 2560, 3200];
const FALLBACK_WIDTH = 1280;
const EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff', '.heic']);
// Bump when the encoding settings change so cached output is regenerated.
const PIPELINE_VERSION = '1';

const readJson = async (file, fallback) =>
  existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : fallback;

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const site = { title: 'Photos', description: '', fit: 'cover', ...(await readJson(path.join(root, 'site.config.json'), {})) };
const captions = await readJson(path.join(photosDir, 'captions.json'), {});

const files = (await readdir(photosDir))
  .filter((f) => EXTENSIONS.has(path.extname(f).toLowerCase()) && !f.startsWith('.'))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

if (files.length === 0) {
  console.warn('No photos found in photos/.');
}

await rm(distDir, { recursive: true, force: true });
await mkdir(path.join(distDir, 'img'), { recursive: true });
await mkdir(cacheDir, { recursive: true });

async function processPhoto(file) {
  const input = await readFile(path.join(photosDir, file));
  const hash = createHash('sha256').update(PIPELINE_VERSION).update(input).digest('hex').slice(0, 12);
  const slug = path.parse(file).name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'photo';
  const base = `${slug}-${hash}`;
  const manifestPath = path.join(cacheDir, `${base}.json`);

  let manifest = await readJson(manifestPath, null);
  if (!manifest) {
    // rotate() applies EXIF orientation; sharp strips all metadata (incl. GPS) by default.
    const image = sharp(input).rotate();
    const meta = await sharp(input).metadata();
    const swap = (meta.orientation ?? 1) >= 5;
    const width = swap ? meta.height : meta.width;
    const height = swap ? meta.width : meta.height;
    const widths = WIDTHS.filter((w) => w < width);
    widths.push(Math.min(width, WIDTHS.at(-1)));
    const unique = [...new Set(widths)];

    const outputs = [];
    for (const w of unique) {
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
      base, width, height, widths: unique, fallbackW, outputs,
      placeholder: `data:image/webp;base64,${placeholder.toString('base64')}`,
      color: `rgb(${dominant.r},${dominant.g},${dominant.b})`,
    };
    await writeFile(manifestPath, JSON.stringify(manifest));
    console.log(`processed ${file}`);
  }

  await Promise.all(manifest.outputs.map((o) => cp(path.join(cacheDir, o), path.join(distDir, 'img', o))));
  return manifest;
}

const photos = [];
for (const file of files) {
  const meta = await processPhoto(file);
  const entry = captions[file];
  const opts = typeof entry === 'string' ? { caption: entry } : (entry ?? {});
  photos.push({ file, ...meta, ...opts });
}

function figure(p, i) {
  const fit = p.fit ?? site.fit;
  const ratio = p.width / p.height;
  const r = `${p.width}/${p.height}`;
  // Rendered width depends on fit mode and viewport aspect ratio.
  const sizes = fit === 'contain'
    ? `(max-aspect-ratio: ${r}) 100vw, calc(100vh * ${ratio.toFixed(4)})`
    : `(max-aspect-ratio: ${r}) calc(100vh * ${ratio.toFixed(4)}), 100vw`;
  const srcset = (ext) => p.widths.map((w) => `img/${p.base}-${w}.${ext} ${w}w`).join(', ');
  const alt = p.alt ?? p.caption ?? '';
  const eager = i === 0;
  const style = [
    `--ph:url(${p.placeholder})`,
    `--bg:${p.color}`,
    fit !== 'cover' ? `--fit:${fit}` : '',
    p.position ? `--pos:${p.position}` : '',
  ].filter(Boolean).join(';');
  return `<figure id="p${i + 1}" style="${escapeHtml(style)}">
<picture>
<source type="image/avif" srcset="${srcset('avif')}" sizes="${sizes}">
<source type="image/webp" srcset="${srcset('webp')}" sizes="${sizes}">
<img src="img/${p.base}-${p.fallbackW}.jpg" alt="${escapeHtml(alt)}" width="${p.width}" height="${p.height}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">
</picture>${p.caption ? `\n<figcaption>${escapeHtml(p.caption)}</figcaption>` : ''}
</figure>`;
}

const template = await readFile(path.join(root, 'src', 'index.html'), 'utf8');
const html = template
  .replaceAll('{{title}}', escapeHtml(site.title))
  .replaceAll('{{description}}', escapeHtml(site.description))
  .replace('{{photos}}', photos.map(figure).join('\n'));

await writeFile(path.join(distDir, 'index.html'), html);
await cp(path.join(root, 'src', 'style.css'), path.join(distDir, 'style.css'));
await cp(path.join(root, 'src', 'main.js'), path.join(distDir, 'main.js'));
await writeFile(path.join(distDir, '.nojekyll'), '');
if (site.cname) await writeFile(path.join(distDir, 'CNAME'), `${site.cname}\n`);
console.log(`built ${photos.length} photos -> dist/`);
