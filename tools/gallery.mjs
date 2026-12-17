/* ─────────────────────────────────────────
   GALLERY MEDIA PIPELINE
   node tools/gallery.mjs

   Reads gallery-src/<id>.(mov|mp4|png|jpg) and writes web-optimised
   media to /gallery/:

     video → <id>.webm (VP9) + <id>.mp4 (H.264), 720 px wide, 30 fps
             <id>-lg.webm + <id>-lg.mp4, 1280 px wide — detail view
     image → <id>.avif + <id>.webp, 720 px wide
             <id>-lg.avif + <id>-lg.webp, 1600 px wide

   Audio is stripped from all video outputs. Idempotent: an output
   set that is newer than its source is skipped.

   Also reads each source's real dimensions and writes `w`/`h` into
   the matching gallery.json entry (never edited by hand).

   Dev-only: gallery-src/ is excluded from the deploy via
   .vercelignore. Requires devDependencies (npm install):
     sharp (images) · @ffmpeg-installer/ffmpeg (video)
───────────────────────────────────────── */
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { stat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';

const execFile = promisify(execFileCb);
const FFMPEG = ffmpegInstaller.path;

const SRC_DIR = 'gallery-src';
const OUT_DIR = 'gallery';
const DATA_FILE = 'gallery.json';

/* Canvas ratios from the spec, as width ÷ height. A source whose
   aspect is more than 1% off all four gets a warning. */
const CANVAS_RATIOS = [
  { name: '1:1',   ratio: 1440 / 1440 },
  { name: '4:5',   ratio: 1440 / 1800 },
  { name: '4:3',   ratio: 1440 / 1080 },
  { name: '16:10', ratio: 1440 / 900  },
];

const VIDEO_WIDTHS  = { tile: 720, lg: 1280 };
const IMAGE_WIDTHS  = { tile: 720, lg: 1600 };
const TILE_VIDEO_MAX_BYTES = 1 * 1024 * 1024;   /* 1 MB per tile video */

/* ── helpers ───────────────────────────── */

async function isFresh(sourcePath, outputs) {
  let src;
  try { src = await stat(sourcePath); } catch { return false; }
  for (const out of outputs) {
    let st;
    try { st = await stat(out); } catch { return false; }
    if (st.mtimeMs < src.mtimeMs) return false;
  }
  return true;
}

/* Real pixel dimensions of a source. sharp reads stills; for video,
   grep the stream line out of ffmpeg's stderr. */
async function readDimensions(sourcePath) {
  if (/\.(png|jpe?g|webp|avif|gif)$/i.test(sourcePath)) {
    const meta = await sharp(sourcePath).metadata();
    return { w: meta.width, h: meta.height };
  }
  try {
    await execFile(FFMPEG, ['-i', sourcePath]);   /* exits 1, prints to stderr */
  } catch (err) {
    const m = String(err.stderr).match(/, (\d{2,5})x(\d{2,5})[ ,]/);
    if (m) return { w: Number(m[1]), h: Number(m[2]) };
  }
  throw new Error(`could not read dimensions of ${sourcePath}`);
}

async function runFFmpeg(args) {
  const { stderr } = await execFile(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...args]);
  if (stderr && stderr.trim()) console.error(stderr.trim());
}

async function encodeVideo(sourcePath, outBase, width) {
  const scale = `scale=${width}:-2,fps=30`;
  await runFFmpeg(['-y', '-i', sourcePath, '-an',
    '-vf', scale, '-c:v', 'libvpx-vp9', '-crf', '34', '-b:v', '0', '-row-mt', '1',
    `${outBase}.webm`]);
  await runFFmpeg(['-y', '-i', sourcePath, '-an',
    '-vf', scale, '-c:v', 'libx264', '-crf', '23', '-preset', 'slow',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    `${outBase}.mp4`]);
}

async function encodeImage(sourcePath, outBase, width) {
  const pipeline = sharp(sourcePath).resize({ width, withoutEnlargement: false });
  await pipeline.clone().avif({ quality: 50 }).toFile(`${outBase}.avif`);
  await pipeline.clone().webp({ quality: 80 }).toFile(`${outBase}.webp`);
}

/* ── main ──────────────────────────────── */

const entries = JSON.parse(await readFile(DATA_FILE, 'utf8'));
await (await import('node:fs/promises')).mkdir(OUT_DIR, { recursive: true });

let didWork = false;

for (const entry of entries) {
  const { id, src, kind } = entry;
  if (kind !== 'video' && kind !== 'image') continue;   // rive/live stay unrendered

  const sourcePath = path.join(SRC_DIR, `${src}`);
  const found = await (async () => {
    for (const ext of ['.mov', '.mp4', '.png', '.jpg']) {
      try { const st = await stat(sourcePath + ext); return sourcePath + ext; } catch {}
    }
    return null;
  })();
  if (!found) { console.warn(`⚠ ${id}: no source at ${SRC_DIR}/${src}.(mov|mp4|png|jpg)`); continue; }

  const expected = kind === 'video'
    ? ['', '-lg'].flatMap(s => [`${src}${s}.webm`, `${src}${s}.mp4`])
    : ['', '-lg'].flatMap(s => [`${src}${s}.avif`, `${src}${s}.webp`]);
  const outputs = expected.map(f => path.join(OUT_DIR, f));

  if (await isFresh(found, outputs)) {
    /* Outputs are current, but make sure the entry still carries its
       dimensions (a hand-edited gallery.json may not have them). */
    if (!entry.w || !entry.h) {
      const dims = await readDimensions(found);
      entry.w = dims.w; entry.h = dims.h;
      console.log(`· ${id}: outputs are current; backfilled missing w/h (${dims.w}×${dims.h})`);
    } else {
      console.log(`· ${id}: outputs are current, skipping`);
    }
    continue;
  }
  didWork = true;
  console.log(`→ ${id}: encoding ${kind} from ${path.basename(found)}`);

  const { w, h } = await readDimensions(found);
  entry.w = w; entry.h = h;

  const widths = kind === 'video' ? VIDEO_WIDTHS : IMAGE_WIDTHS;
  await encodeImageOrVideo(kind, found, src, widths);
}

async function encodeImageOrVideo(kind, found, src, widths) {
  if (kind === 'video') {
    await encodeVideo(found, path.join(OUT_DIR, src), widths.tile);
    await encodeVideo(found, path.join(OUT_DIR, `${src}-lg`), widths.lg);
    const tileBytes = (await stat(path.join(OUT_DIR, `${src}.mp4`))).size;
    if (tileBytes > TILE_VIDEO_MAX_BYTES) {
      console.warn(`⚠ ${src}: tile video is ${(tileBytes / 1024 / 1024).toFixed(2)} MB (> 1 MB target)`);
    }
  } else {
    await encodeImage(found, path.join(OUT_DIR, src), widths.tile);
    await encodeImage(found, path.join(OUT_DIR, `${src}-lg`), widths.lg);
  }
}

/* Aspect-ratio check against the four canvas ratios */
for (const entry of entries) {
  if (!entry.w || !entry.h) continue;
  const ar = entry.w / entry.h;
  const off = CANVAS_RATIOS.filter(c => Math.abs(ar / c.ratio - 1) > 0.01);
  if (off.length === CANVAS_RATIOS.length) {
    console.warn(`⚠ ${entry.id}: aspect ${entry.w}×${entry.h} is more than 1% off all four canvas ratios`);
  }
}

await writeFile(DATA_FILE, JSON.stringify(entries, null, 2) + '\n');
console.log(didWork ? 'Done — gallery.json w/h updated.' : 'Nothing to do — all outputs current.');
