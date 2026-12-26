// Runs the detector over a stretch of video in workers and returns shots in video pixels.
// A quick scan of small frames finds the moments when something moves at the paper. Only those
// moments are then searched again, with every frame and in full detail.

import { isPhone } from './touch.js';

// Drawing a frame takes the graphics card longer than decoding it, so the scan looks at fewer frames too.
export const SCAN = { side: 220, fps: 80, sensitivity: 1.3 }; // small frames, but easily alarmed
const ENDS_FPS = 60; // enough to see a dart, which is in view for at least 0.02 seconds
const BEFORE = 0.25, AFTER = 0.2; // seconds searched around a sighting. The background needs the time before it
const LEAST_BEFORE = 12; // frames, for clips with a low frame rate
const JOIN = 0.3; // seconds. Shorter pauses between two stretches are searched too
export const MAX_SIDE = 720; // larger crops are scaled down for detection
const PIECE = 1.5, PIECE_FRAMES = 240; // seconds, and least number of frames, searched at a time from the ends of a clip
const MAX_WORKERS = isPhone ? 2 : 4;

/** Box around all papers, with room to see darts arrive and rebound. */
export function cropAround(papers, video, margin = 0.35) {
  const xs = papers.flatMap((p) => p.corners.map((c) => c[0]));
  const ys = papers.flatMap((p) => p.corners.map((c) => c[1]));
  const m = margin * Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const x = Math.max(0, Math.floor(Math.min(...xs) - m)), y = Math.max(0, Math.floor(Math.min(...ys) - m));
  return {
    x, y,
    w: Math.min(video.width, Math.ceil(Math.max(...xs) + m)) - x,
    h: Math.min(video.height, Math.ceil(Math.max(...ys) + m)) - y,
  };
}

/** Frames [first, last] to search in detail around the frames in which the scan saw something. */
export function stretches(seen, times, from, to) {
  const list = [];
  const at = (time) => {
    let k = from;
    for (let hi = to; k < hi;) { const mid = (k + hi + 1) >> 1; if (times[mid] <= time) k = mid; else hi = mid - 1; }
    return k;
  };
  for (const f of seen) {
    if (f < from || f > to) continue;
    const a = Math.max(from, Math.min(at(times[f] - BEFORE), f - LEAST_BEFORE)), b = Math.min(to, at(times[f] + AFTER) + 1);
    const last = list.at(-1);
    if (last && times[a] - times[last[1]] <= JOIN) last[1] = Math.max(last[1], b);
    else list.push([a, b]);
  }
  return list;
}

/**
 * Cuts long stretches so that several workers can share them. Returns [first, last, start]: the
 * frames before `start` only show the detector the background, as the stretch before covers them.
 */
export function shares(parts, times, workers) {
  const total = parts.reduce((s, [a, b]) => s + b - a + 1, 0), most = Math.max(200, Math.ceil(total / workers));
  return parts.flatMap(([a, b]) => {
    const pieces = Math.ceil((b - a + 1) / most), size = Math.ceil((b - a + 1) / pieces);
    return Array.from({ length: pieces }, (_, k) => {
      const start = a + k * size;
      let first = start;
      while (first > a && (times[start] - times[first] < BEFORE || start - first < LEAST_BEFORE)) first--;
      return [first, Math.min(b, start + size - 1), start];
    });
  });
}

/**
 * Starts workers with a detector each, runs a task with them, and stops them again. The task gets
 * the workers, each with ask(message), which waits for the result.
 */
async function withWorkers(video, papers, most, { side, fps = Infinity, options, onFrames, signal }, task) {
  const crop = cropAround(papers, video), scale = Math.min(1, side / Math.max(crop.w, crop.h));
  const setup = {
    type: 'start', video: video.parts(), crop, scale, fps, options,
    papers: papers.map((p) => p.corners.map(([x, y]) => [(x - crop.x) * scale, (y - crop.y) * scale])),
  };
  let stop;
  const stopped = new Promise((_, reject) => { stop = reject; });
  stopped.catch(() => {});
  const cancel = () => stop(signal.reason);
  signal?.addEventListener('abort', cancel);
  const lanes = Array.from({ length: Math.min(workerCount(), most) }, () => {
    const worker = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' });
    const lane = {
      worker,
      ask: (message) => Promise.race([new Promise((r) => { lane.onResult = r; worker.postMessage(message); }), stopped]),
    };
    worker.onerror = (e) => stop(new Error(e.message || 'Detection failed.'));
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onFrames(data.frames);
      else if (data.type === 'error') stop(new Error(data.message));
      else lane.onResult(data);
    };
    worker.postMessage(setup);
    return lane;
  });
  try {
    signal?.throwIfAborted();
    return await task(lanes, { crop, scale });
  } finally {
    signal?.removeEventListener('abort', cancel);
    lanes.forEach((l) => l.worker.terminate());
  }
}

const workerCount = () => Math.min(MAX_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 2) >> 1));

/** Runs detectors over the given stretches of frames. Returns the shots, and all frames with a sighting. */
async function run(video, papers, parts, { onProgress, ...setup }) {
  const list = shares(parts, video.times, workerCount()), total = list.reduce((s, [a, b]) => s + b - a + 1, 0);
  let passed = 0, next = 0;
  const onFrames = (n) => { passed += n; onProgress(passed / total); };
  return withWorkers(video, papers, list.length, { ...setup, onFrames }, async (lanes, { crop, scale }) => {
    await Promise.all(lanes.map(async (lane) => { while (next < list.length) await lane.ask({ type: 'search', part: list[next++] }); }));
    const [first, ...others] = lanes;
    const { shots, seen } = await first.ask({ type: 'finish', others: await Promise.all(others.map((l) => l.ask({ type: 'collect' }))) });
    return {
      seen,
      shots: shots.map((s) => ({
        frame: s.index, x: s.x / scale + crop.x, y: s.y / scale + crop.y,
        paper: s.paper, confidence: s.confidence, note: s.note, reviewed: false,
      })),
    };
  });
}

const quick = (options) => ({ side: SCAN.side, fps: SCAN.fps, options: { ...options, sensitivity: options.sensitivity * SCAN.sensitivity } });

/**
 * Finds the first and the last frame in which a dart can clearly be seen, or null. It works from both
 * ends of the clip towards the middle and stops at the first dart on each side.
 */
export async function findEnds(video, papers, { options, onProgress, signal }) {
  const size = Math.max(PIECE_FRAMES, Math.round(PIECE * video.fps)), pieces = Math.ceil(video.frameCount / size);
  const part = (k) => {
    const start = k * size;
    let first = start;
    while (first > 0 && (video.times[start] - video.times[first] < BEFORE || start - first < LEAST_BEFORE)) first--;
    return [first, Math.min(video.frameCount, start + size) - 1, first]; // sightings before `start` count too: a dart may cross the border
  };
  let low = 0, high = pieces - 1, first = Infinity, last = -Infinity, passed = 0;
  const onFrames = (n) => { passed += n; onProgress(Math.min(1, passed / video.frameCount)); };
  const take = (front) => {
    if (low > high) return null;
    // Once one end is found, all workers look for the other one.
    if (first < Infinity && last > -Infinity) return null;
    if (first < Infinity) front = false;
    else if (last > -Infinity) front = true;
    return front ? { front, k: low++ } : { front, k: high-- };
  };
  const seen = [];
  await withWorkers(video, papers, pieces, { ...quick(options), fps: ENDS_FPS, onFrames, signal }, (lanes) => Promise.all(lanes.map(async (lane, i) => {
    let front = i % 2 === 0;
    for (let piece = take(front); piece; piece = take(front)) {
      const { frames } = await lane.ask({ type: 'clear', part: part(piece.k) });
      if (frames.length) {
        seen.push(frames[0], frames.at(-1));
        if (piece.front) first = Math.min(first, frames[0]); else last = Math.max(last, frames.at(-1));
      }
      if (lanes.length === 1) front = !front;
    }
  })));
  return seen.length ? [Math.min(...seen), Math.max(...seen)] : null;
}

/** Finds the shots in frames from..to. */
export async function analyze(video, papers, { from, to, options, onProgress, signal }) {
  const { seen } = await run(video, papers, [[from, to]], { ...quick(options), onProgress: (p) => onProgress(p * 0.7), signal });
  const parts = stretches(seen, video.times, from, to);
  if (!parts.length) return [];
  const { shots } = await run(video, papers, parts, { side: MAX_SIDE, options, onProgress: (p) => onProgress(0.7 + p * 0.3), signal });
  return shots;
}
