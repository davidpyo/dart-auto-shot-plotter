// Compares automatic detection with marks made by hand. Needs ffmpeg on the PATH.
//
//   node tools/backtest.mjs clip.mp4 tools/clips/protean.json
//
// The JSON file gives the paper corners in video pixels, and either a list of marked shots or
// "dots": true to read blue dots that are already drawn into the footage. Dots are hidden from
// the detector so that it cannot find a shot by its mark.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { ShotDetector } from '../src/detector.js';
import { cropAround } from '../src/analyze.js';
import { paperHomography, project } from '../src/geometry.js';

const [clip, setupFile] = process.argv.slice(2);
if (!setupFile) { console.error('Usage: node tools/backtest.mjs <clip> <setup.json>'); process.exit(1); }
const setup = JSON.parse(readFileSync(setupFile, 'utf8'));
const { corners, size, unit = 'in', from = 0, to = Infinity, options = {} } = setup;

const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
  'stream=width,height:stream_side_data=rotation:packet=pts_time', '-of', 'json', clip], { maxBuffer: 1 << 28 }));
const stream = probe.streams[0];
const turned = Math.abs(stream.side_data_list?.find((d) => d.rotation)?.rotation ?? 0) % 180 !== 0;
const video = { width: turned ? stream.height : stream.width, height: turned ? stream.width : stream.height };
const times = probe.packets.map((p) => Number(p.pts_time)).filter((t) => t >= 0).sort((a, b) => a - b);

// Even numbers, because ffmpeg garbles the colors of 10-bit video cropped at an odd offset.
const crop = Object.fromEntries(Object.entries(cropAround([{ corners }], video)).map(([k, v]) => [k, v & ~1]));
const { w, h } = crop;
const detector = new ShotDetector(w, h, [corners.map(([x, y]) => [x - crop.x, y - crop.y])], options);
const truth = setup.shots ? [...setup.shots] : [];
let lastDots = [], covered = null;

function findDots(px) {
  const blue = new Uint8Array(w * h), dots = [], hide = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const r = px[p], g = px[p + 1], b = px[p + 2];
    if (b > 200 && r < 90 && g > 100 && g < 190) blue[i] = 1;
    if (b - r > 70 && b > 120 && b - g > 25)
      for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) if (i + y * w + x >= 0) hide[i + y * w + x] = 1;
  }
  for (let s = 0; s < w * h; s++) {
    if (!blue[s]) continue;
    const stack = [s];
    let n = 0, sx = 0, sy = 0;
    blue[s] = 0;
    while (stack.length) {
      const i = stack.pop();
      n++; sx += i % w; sy += (i / w) | 0;
      for (const j of [i - 1, i + 1, i - w, i + w]) if (blue[j]) { blue[j] = 0; stack.push(j); }
    }
    if (n > 15) dots.push([sx / n + crop.x, sy / n + crop.y]);
  }
  return { dots, hide };
}

function onFrame(px, index) {
  if (index < from || index > to) return;
  if (setup.dots) {
    const { dots, hide } = findDots(px);
    for (const [x, y] of dots)
      if (!lastDots.some((d) => Math.hypot(d[0] - x, d[1] - y) < 3)) truth.push({ frame: index, x, y });
    lastDots = dots;
    covered ??= px.slice();
    for (let i = 0; i < w * h; i++) if (hide[i]) px.set(covered.subarray(i * 4, i * 4 + 4), i * 4);
  }
  detector.push(px, index, times[index] ?? index / 30);
}

const ff = spawn('ffmpeg', ['-v', 'error', '-i', clip, '-map', '0:v:0', '-fps_mode', 'passthrough',
  '-vf', `crop=${w}:${h}:${crop.x}:${crop.y}`, '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'inherit'] });
const frame = new Uint8Array(w * h * 4);
let filled = 0, index = 0;
for await (const chunk of ff.stdout)
  for (let o = 0; o < chunk.length;) {
    const n = Math.min(frame.length - filled, chunk.length - o);
    frame.set(chunk.subarray(o, o + n), filled);
    filled += n; o += n;
    if (filled === frame.length) { onFrame(frame, index++); filled = 0; }
  }

const H = paperHomography(corners, ...size);
const found = detector.finish().map((s) => ({ ...s, x: s.x + crop.x, y: s.y + crop.y }));
const gaps = [];
const free = new Set(found);
for (const t of truth) {
  const s = [...free].filter((f) => Math.abs(f.index - t.frame) <= 6).sort((a, b) => Math.abs(a.index - t.frame) - Math.abs(b.index - t.frame))[0];
  if (!s) { console.log(`frame ${t.frame}: marked by hand, NOT FOUND`); continue; }
  free.delete(s);
  const a = project(H, [t.x, t.y]), b = project(H, [s.x, s.y]);
  gaps.push(Math.hypot(a[0] - b[0], a[1] - b[1]));
  console.log(`frame ${s.index}: ${gaps.at(-1).toFixed(1)} ${unit} from the hand mark${s.note ? ' (dart seen beside the paper only)' : ''}`);
}
for (const s of free) console.log(`frame ${s.index}: found, NOT MARKED by hand`);
gaps.sort((a, b) => a - b);
console.log(`\nFound ${gaps.length} of ${truth.length} marked shots, with ${free.size} extra. Median distance ${gaps[gaps.length >> 1]?.toFixed(1)} ${unit}.`);
