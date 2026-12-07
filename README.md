# Photos

A minimal photography site. The landing page is a 3D filing cabinet where each folder is an album, with its first few photos peeking out as prints. Opening a folder lays its prints out inside it; flip through them with scroll, the arrow keys, a swipe/drag or the ‹ › buttons. Click the print (or **Full screen**, or press Enter) to see that photo full-screen, where each photo fills the viewport and you scroll between them. The × in the top-left corner (or Esc / browser Back) returns to the cabinet. In 2D mode, an album opens straight into the full-screen view.

Live: https://photo.windlabs.tech/ (also reachable via https://akerbalnerd.github.io/Photos/, which redirects)

## Adding photos

Each subfolder of `photos/` is an album:

```
photos/
  01-thanksgiving-break-2026/
    album.json        (optional)
    R0000044.jpeg
    R0000055.jpeg
  02-october-2026/
    ...
```

1. Drop images (`.jpg`, `.png`, `.webp`, `.avif`, `.tif`, `.heic`) into an album folder (create a new folder for a new album).
2. Commit and push to `main`. GitHub Actions builds and deploys automatically.

Albums and photos are ordered by name (numeric-aware), so prefix names like `01-…`, `02-…`. The numeric prefix is dropped for the album's URL and default title: `photos/02-october-2026/` becomes `/october-2026/`, titled "October 2026". Each album URL is shareable, and the cabinet itself can be linked to an open folder with `#october-2026`, or to a specific print with `#october-2026/2`. Folder prints use the build's smallest resized images (640–1280 px), loaded only for nearby folders and released when a folder closes.

During the build each photo is resized to several widths and encoded as AVIF and WebP (plus a JPEG fallback). EXIF orientation is applied and **all metadata, including GPS location, is stripped**.

The original files in `photos/` are committed to this public repository too, so strip their metadata before committing (for example `exiftool -all= -overwrite_original photos/<album>/*`). The current albums were committed with EXIF/XMP removed.

### Album options (optional)

Add `album.json` to an album folder. Every field is optional:

```json
{
  "title": "Mountains",
  "year": 2026,
  "description": "Used for the page's meta description",
  "color": "#5f7d8c",
  "cover": "2-ridgeline.jpg",
  "slug": "peaks",
  "order": 1,
  "captions": {
    "1-winter-camp.jpg": "Winter camp",
    "2-ridgeline.jpg": { "caption": "Ridgeline", "alt": "Describe the photo", "fit": "contain", "position": "center 30%" }
  }
}
```

- `title`: defaults to the folder name without its prefix, title-cased.
- `year`: shown on the folder label.
- `color`: folder colour. Defaults to a muted tone derived from the cover photo.
- `cover`: photo shown on the folder. Defaults to the first photo.
- `slug`: URL name. Defaults to the folder name without its prefix.
- `order`: overrides folder-name ordering.
- Per-photo `caption`: small text in the bottom-right corner (omit for none).
- Per-photo `alt`: alt text. Defaults to the caption.
- Per-photo `fit`: `cover` (default; fills the screen and may crop) or `contain` (the whole photo is visible).
- Per-photo `position`: the CSS `object-position` focal point used when cropping.

Site-wide settings live in `site.config.json` (`title`, `description`, default `fit`, `defaultView`, `cname`).

### Cabinet

The cabinet is built with three.js r170 (vendored in `src/cabinet/vendor/`, MIT), so there is no CDN dependency. Visitors can switch between the 3D cabinet and a flat 2D grid with the **2D**/**3D** button.

Which view is shown:

1. A URL override wins: `?view=2d` (or `?view=list`) or `?view=3d`. It isn't remembered.
2. Otherwise, the visitor's last choice from the toggle. It's stored in a first-party cookie, `photos_view`, for this host only, so it's not shared with other subdomains. The cookie lasts about 400 days, uses `SameSite=Lax`, and is `Secure` on HTTPS. Album pages and the return to the cabinet use the same choice.
3. Otherwise, `defaultView` in `site.config.json`, either `"3d"` (the default) or `"2d"`. The grid is also used automatically when WebGL is unavailable or JavaScript is off. Motion is minimised when the OS has "reduce motion" enabled (or with `?reduced`).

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
