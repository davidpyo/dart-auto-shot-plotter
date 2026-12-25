// Runs the detector over a stretch of video in a worker and returns shots in video pixels.

const ROUGH_SIDE = 220, ROUGH_FPS = 30; // for the quick scan
const MAX_SIDE = 720; // larger crops are scaled down for detection
const MAX_WAITING = 6; // frames queued for the worker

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

/**
 * Finds the shots in frames from..to. With `rough`, it looks at fewer and much smaller frames. That is
 * enough to see when darts hit, but not where.
 */
export async function analyze(video, papers, { from, to, options, onProgress, signal, rough = false }) {
  const crop = cropAround(papers, video);
  const scale = Math.min(1, (rough ? ROUGH_SIDE : MAX_SIDE) / Math.max(crop.w, crop.h));
  const width = Math.round(crop.w * scale), height = Math.round(crop.h * scale);
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  const worker = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' });
  let seen = -Infinity;
  let waiting = 0, wake = null, fail = null, onShots;
  const failed = new Promise((_, reject) => { fail = reject; });
  failed.catch(() => {});
  worker.onerror = (e) => { fail(new Error(e.message || 'Detection failed.')); wake?.(); };
  worker.onmessage = ({ data }) => {
    if (data.type === 'done') {
      waiting--;
      onProgress((data.index - from + 1) / (to - from + 1));
      wake?.();
    } else onShots(data.shots);
  };
  const ready = async () => {
    while (waiting > MAX_WAITING) await Promise.race([new Promise((r) => { wake = r; }), failed]);
  };
  try {
    worker.postMessage({
      type: 'start', width, height, options,
      papers: papers.map((p) => p.corners.map(([x, y]) => [(x - crop.x) * scale, (y - crop.y) * scale])),
    });
    await video.decode(from, to, (frame, index) => {
      if (rough && video.times[index] - seen < 0.9 / ROUGH_FPS) return;
      seen = video.times[index];
      video.draw(ctx, frame, crop, scale);
      const pixels = ctx.getImageData(0, 0, width, height).data.buffer;
      waiting++;
      worker.postMessage({ type: 'frame', pixels, index, time: video.times[index] }, [pixels]);
    }, { signal, ready });
    const shots = await Promise.race([new Promise((r) => { onShots = r; worker.postMessage({ type: 'finish' }); }), failed]);
    signal?.throwIfAborted();
    return shots.map((s) => ({
      frame: s.index, x: s.x / scale + crop.x, y: s.y / scale + crop.y,
      paper: s.paper, confidence: s.confidence, note: s.note, reviewed: false,
    }));
  } finally {
    worker.terminate();
  }
}
