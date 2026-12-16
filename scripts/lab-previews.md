# Catalog previews

Run `node scripts/lab-previews.mjs` from the repository root with Playwright Chromium and FFmpeg (libx264). Pass lab slugs to update a subset. The script creates six-second silent clips and WebP posters in `public/lab-previews/` for both languages.

Each clip has two three-second beats. The poster is its opening frame. Node labels come from the preview script or the bilingual scene data in `scripts/lab-scenes.json`. The renderer uses the site's Onest font and a fixed clock.

Check the built site with `node scripts/check-lab-catalog.mjs http://localhost:19600/system-design/` and repeat with `BROWSER=webkit`.
