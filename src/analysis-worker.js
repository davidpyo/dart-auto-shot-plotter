// Decodes parts of the clip and finds what moves in them. One of these workers then puts the parts together.
import { ShotDetector } from './detector.js';
import { Video } from './video.js';

const COLUMNS = 4, ROWS = 4; // frames on one sheet
const MAX_WAITING = 3; // sheets

let video, detector, crop, scale, fps, width, height, ctx, one;

function start(data) {
  ({ crop, scale, fps } = data);
  video = Video.from(data.video);
  width = Math.round(crop.w * scale);
  height = Math.round(crop.h * scale);
  detector = new ShotDetector(width, height, data.papers, data.options);
  one = new Uint8Array(width * height * 4);
  // Getting a picture back from the graphics card is slow, however small it is. So frames are drawn
  // side by side there and fetched together. Firefox decodes on the processor, so there the sheet is
  // better kept there too.
  ctx = new OffscreenCanvas(width * COLUMNS, height * ROWS)
    .getContext('2d', { willReadFrequently: /Firefox\//.test(navigator.userAgent) });
}

const channel = new MessageChannel();
/** Lets waiting events run, such as frames that come out of the decoder. */
const breathe = () => new Promise((r) => { channel.port1.onmessage = r; channel.port2.postMessage(0); });

/** Searches frames first..last. Those before `begin` only show the background, as another part covers them. */
async function search([first, last, begin]) {
  const line = width * 4, queue = []; // sheets that wait for the detector
  let sheet = [], seen = -Infinity, passed = 0, working = null, failure = null, wake = null;
  // The detector pauses after every frame, so that decoding goes on in the meantime.
  const work = async () => {
    for (; queue.length; queue.shift(), wake?.()) {
      const { data, frames } = queue[0];
      for (const [k, index] of frames.entries()) {
        const left = (k % COLUMNS) * line, top = Math.floor(k / COLUMNS) * height;
        for (let y = 0; y < height; y++) {
          const from = (top + y) * line * COLUMNS + left;
          one.set(data.subarray(from, from + line), y * line);
        }
        detector.push(one, index, video.times[index]);
        if (index < begin) detector.active = detector.active.filter((f) => f.index !== index);
        await breathe();
      }
    }
    working = null;
  };
  const fetchSheet = () => {
    if (sheet.length) {
      const { data } = ctx.getImageData(0, 0, width * COLUMNS, height * Math.ceil(sheet.length / COLUMNS));
      queue.push({ data, frames: sheet });
      sheet = [];
      working ??= work().catch((e) => { failure = e; wake?.(); });
    }
    self.postMessage({ type: 'progress', frames: passed });
    passed = 0;
  };
  detector.restart();
  await video.decode(first, last, (frame, index) => {
    passed++;
    if (video.times[index] - seen < 0.9 / fps) return;
    seen = video.times[index];
    const x = (sheet.length % COLUMNS) * width, y = Math.floor(sheet.length / COLUMNS) * height;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    try { video.draw(ctx, frame, { ...crop, x: crop.x - x / scale, y: crop.y - y / scale }, scale); } finally { ctx.restore(); }
    sheet.push(index);
    if (sheet.length === COLUMNS * ROWS) fetchSheet();
  }, {
    ready: async () => {
      while (queue.length > MAX_WAITING && !failure) await new Promise((r) => { wake = r; });
      if (failure) throw failure;
    },
  });
  fetchSheet();
  await working;
  if (failure) throw failure;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'start') start(data);
    else if (data.type === 'search') {
      await search(data.part);
      self.postMessage({ type: 'result' });
    } else if (data.type === 'clear') { // is there a dart in this part?
      detector.active = [];
      await search(data.part);
      self.postMessage({ type: 'result', frames: detector.clearSightings() });
    } else if (data.type === 'collect') self.postMessage({ type: 'result', active: detector.active, interval: detector.interval });
    else if (data.type === 'finish') {
      detector.merge(data.others);
      self.postMessage({ type: 'result', seen: detector.sightings(), shots: detector.finish() });
    }
  } catch (e) { self.postMessage({ type: 'error', message: e.message }); }
};
