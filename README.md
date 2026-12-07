# Photos

A minimal, full-screen photography site. Each photo fills the viewport; scroll (or use the arrow keys) to move between them.

Live: https://photo.windlabs.tech/ (also reachable via https://akerbalnerd.github.io/Photos/, which redirects)

## Adding photos

1. Drop images (`.jpg`, `.png`, `.webp`, `.avif`, `.tif`, `.heic`) into `photos/`.
2. Commit and push to `main`. GitHub Actions builds and deploys automatically.

Photos are shown in filename order (numeric-aware), so prefix names like `01-…`, `02-…` to control ordering.

During the build each photo is resized to several widths and encoded as AVIF and WebP (plus a JPEG fallback). EXIF orientation is applied and **all metadata, including GPS location, is stripped**.

### Captions and options (optional)

Edit `photos/captions.json`, keyed by filename:

```json
{
  "01-harbor.jpg": "Harbor, 2026",
  "02-portrait.jpg": { "caption": "Portrait", "alt": "Describe the photo", "fit": "contain", "position": "center 30%" }
}
```

- `caption` – small text in the bottom-right corner (omit for none).
- `alt` – alt text (defaults to the caption).
- `fit` – `cover` (default, fills the screen, may crop) or `contain` (whole photo visible).
- `position` – CSS `object-position` focal point used when cropping.

Site-wide settings live in `site.config.json` (`title`, `description`, default `fit`, `cname`).

Placeholder photos (`photos/picsum-*.jpg`) are from Unsplash via picsum.photos (Unsplash License) — delete them and their entries in `captions.json` once you add your own.

## Local development

```sh
npm install
npm run build     # outputs dist/
npm run preview   # serves dist/ at http://localhost:4173
```

Processed images are cached in `.cache/`, so rebuilds only encode new or changed photos.

## Custom domain

The site is served at `photo.windlabs.tech`. All URLs in the generated site are relative, so the same build works at `/Photos/` and at a domain root — no base-path change needed.

1. DNS: `CNAME` record `photo` → `akerbalnerd.github.io`.
2. Repo **Settings → Pages → Custom domain** is set to `photo.windlabs.tech` (via `gh api -X PUT repos/Akerbalnerd/Photos/pages -f cname=photo.windlabs.tech`). Tick **Enforce HTTPS** once the certificate is issued (`gh api -X PUT repos/Akerbalnerd/Photos/pages -F https_enforced=true`).

With Actions-based deploys the Settings value is what counts; the `cname` in `site.config.json` just writes a matching `CNAME` file into `dist/` for reference. To change domains, update both.
