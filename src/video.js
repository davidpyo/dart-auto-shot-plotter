// Frame-exact local video access. Reads MP4/MOV samples from disk and decodes them with
// WebCodecs, so every frame can be addressed by number. If the browser cannot decode the
// file (iPhone HEVC in some browsers), convertToH264 makes a copy it can, on this computer.
import { createFile, DataStream, Endianness } from '../vendor/mp4box/mp4box.all.js';

export class UnsupportedVideoError extends Error {}

/**
 * Cameras such as GoPro store private notes (udta boxes) in the header that mp4box cannot parse, and
 * it then rejects the whole file. Returns the file with those boxes marked as free space. Sizes and
 * offsets stay the same, and nothing is copied except the four-letter names.
 */
export async function hideUserData(file) {
  const found = [];
  const scan = async (from, end) => {
    for (let at = from; at + 8 <= end;) {
      const head = new DataView(await file.slice(at, at + 16).arrayBuffer());
      const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => head.getUint8(i)));
      let size = head.getUint32(0), start = 8;
      if (size === 1 && head.byteLength === 16) { size = Number(head.getBigUint64(8)); start = 16; }
      if (size === 0) size = end - at;
      if (size < start || at + size > end) return; // damaged or cut short: leave it to the parser
      if (type === 'udta') found.push(at + 4);
      else if (type === 'moov' || type === 'trak') await scan(at + start, at + size);
      at += size;
    }
  };
  await scan(0, file.size);
  if (!found.length) return file;
  const parts = [];
  let done = 0;
  for (const at of found) { parts.push(file.slice(done, at), 'free'); done = at + 4; }
  return new Blob([...parts, file.slice(done)]);
}

/**
 * Rate at which the camera took the frames, or 0 if the file does not say. Samsung and other Android
 * phones save slow motion as a 30 fps video and note the real rate in the header, as
 * moov/meta/keys and moov/meta/ilst, under the name com.android.capture.fps.
 */
export async function captureRate(file) {
  const boxes = async (from, end, want) => {
    const found = {};
    for (let at = from; at + 8 <= end;) {
      const head = new DataView(await file.slice(at, at + 16).arrayBuffer());
      const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => head.getUint8(i)));
      let size = head.getUint32(0), start = 8;
      if (size === 1 && head.byteLength === 16) { size = Number(head.getBigUint64(8)); start = 16; }
      if (size === 0) size = end - at;
      if (size < start || at + size > end) break;
      if (want.includes(type)) found[type] = [at + start, at + size];
      at += size;
    }
    return found;
  };
  const { moov } = await boxes(0, file.size, ['moov']);
  const { meta } = moov ? await boxes(...moov, ['meta']) : {};
  if (!meta) return 0;
  let parts = await boxes(...meta, ['keys', 'ilst']);
  if (!parts.keys) parts = await boxes(meta[0] + 4, meta[1], ['keys', 'ilst']); // the MP4 form has four more bytes
  if (!parts.keys || !parts.ilst) return 0;
  const [keys, list] = await Promise.all([parts.keys, parts.ilst].map(async ([a, b]) => new DataView(await file.slice(a, b).arrayBuffer())));
  let number = 0;
  for (let at = 8, i = 1; at + 8 <= keys.byteLength; i++) { // version, count, then entries: size, 'mdta', name
    const size = keys.getUint32(at);
    if (size < 8 || at + size > keys.byteLength) break;
    if (new TextDecoder().decode(new Uint8Array(keys.buffer, at + 8, size - 8)) === 'com.android.capture.fps') number = i;
    at += size;
  }
  for (let at = 0; number && at + 28 <= list.byteLength;) { // entries: size, number of the name, then a data box
    const size = list.getUint32(at);
    if (size < 8) break;
    if (list.getUint32(at + 4) === number) {
      const isFloat = list.getUint32(at + 16) === 23, rate = isFloat ? list.getFloat32(at + 24) : 0;
      return rate > 0 && rate < 10000 ? rate : 0;
    }
    at += size;
  }
  return 0;
}

async function readHeader(original) {
  const file = await hideUserData(original);
  return new Promise((resolve, reject) => {
    const mp4 = createFile();
    let done = false;
    mp4.onReady = (info) => { done = true; resolve({ mp4, info }); };
    mp4.onError = (e) => { done = true; reject(new UnsupportedVideoError(String(e))); };
    (async () => {
      const chunk = 1 << 20;
      let offset = 0;
      while (!done && offset < file.size) {
        const buffer = await file.slice(offset, offset + chunk).arrayBuffer();
        buffer.fileStart = offset;
        const next = mp4.appendBuffer(buffer);
        offset = next > offset ? next : offset + buffer.byteLength;
      }
      if (!done) reject(new UnsupportedVideoError('No MP4 or MOV header found.'));
    })().catch((e) => reject(new UnsupportedVideoError(e.message)));
  });
}

function decoderDescription(mp4, trackId) {
  for (const entry of mp4.getTrackById(trackId).mdia.minf.stbl.stsd.entries) {
    const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
    if (!box) continue;
    const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
    box.write(stream);
    return new Uint8Array(stream.buffer.slice(8, stream.getPosition?.() ?? undefined)); // skip the box header
  }
  return undefined;
}

/** Opens a clip. `rate` is the camera's frame rate, for a converted copy that has lost the note about it. */
export async function openVideo(file, rate) {
  if (typeof VideoDecoder === 'undefined')
    throw new Error('This browser has no WebCodecs support. Use a current version of Chrome, Edge, Safari or Firefox.');
  const { mp4, info } = await readHeader(file);
  const track = info.videoTracks[0];
  if (!track) throw new UnsupportedVideoError('The file has no video track.');
  const config = {
    codec: track.codec.startsWith('vp08') ? 'vp8' : track.codec,
    codedWidth: track.video.width,
    codedHeight: track.video.height,
    description: decoderDescription(mp4, track.id),
  };
  const support = await VideoDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
  if (!support.supported) throw new UnsupportedVideoError(`This browser cannot decode ${track.codec}.`);
  const samples = mp4.getTrackSamplesInfo(track.id).map((s) => ({
    cts: s.cts, sync: s.is_sync, offset: s.offset, size: s.size, scale: s.timescale,
  }));
  if (!samples.length) throw new UnsupportedVideoError('The file holds no complete video frames.');
  // iPhone trims leave the cut frames in the file. Show only what a player would show.
  const edits = (track.edits || []).filter((e) => e.media_time >= 0);
  if (edits.length === 1) {
    const start = edits[0].media_time;
    const length = (edits[0].segment_duration / info.timescale) * track.timescale;
    const end = length > 0 ? start + length : Infinity;
    if (samples.some((s) => s.cts >= start && s.cts < end)) samples.forEach((s) => { s.hidden = s.cts < start || s.cts >= end; });
  }
  const [a, b] = track.matrix;
  const rotation = ((Math.round(Math.atan2(b, a) / (Math.PI / 2)) * 90) + 360) % 360;
  const video = new Video(file, config, samples, rotation);
  video.correctSlowMotion(rate ?? await captureRate(file).catch(() => 0));
  // Firefox copies every frame back from the graphics card to draw it. That is slow and sometimes fails.
  if (/Firefox\//.test(navigator.userAgent)) await video.useSoftware();
  await video.decode(0, 0, () => {}); // proves the decoder really works on this file
  return video;
}

export class Video {
  constructor(file, config, samples, rotation) {
    this.file = file;
    this.config = config;
    this.samples = samples; // decode order
    this.rotation = rotation;
    const turned = rotation % 180 !== 0;
    this.width = turned ? config.codedHeight : config.codedWidth;
    this.height = turned ? config.codedWidth : config.codedHeight;
    const byTime = samples.map((_, i) => i).sort((i, j) => samples[i].cts - samples[j].cts);
    this.order = byTime.filter((i) => !samples[i].hidden); // display order
    const lead = byTime.indexOf(this.order[0]);
    byTime.forEach((s, i) => { samples[s].frame = i - lead; }); // cut frames fall outside 0..frameCount-1
    const t0 = samples[this.order[0]].cts;
    this.times = this.order.map((s) => (samples[s].cts - t0) / samples[s].scale);
    this.frameCount = this.order.length;
    const n = this.frameCount;
    this.fps = n > 1 ? (n - 1) / this.times[n - 1] : 30;
    this.duration = this.times[n - 1] + 1 / this.fps;
  }

  /** What a worker needs to open the same clip with Video.from(). */
  parts() {
    const { file, config, samples, rotation, times, fps, duration } = this;
    return { file, config, samples, rotation, times, fps, duration };
  }

  static from({ file, config, samples, rotation, ...timing }) {
    return Object.assign(new Video(file, config, samples, rotation), timing);
  }

  /**
   * Sets the real times of a clip that was saved to play slower than it was filmed. Times in the file
   * are kept as they are if the camera's rate is not clearly higher.
   */
  correctSlowMotion(rate) {
    if (!(rate > this.fps * 1.5)) return;
    this.savedFps = this.fps;
    const k = this.fps / rate;
    this.times = this.times.map((t) => t * k);
    this.duration *= k;
    this.fps = rate;
  }

  frameAt(time) {
    let lo = 0, hi = this.frameCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.times[mid] <= time + 1e-6) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /**
   * Decodes frames from..to (display order, inclusive). onFrame(videoFrame, index) must finish
   * with the frame before it returns. `ready` can return a promise to slow decoding down.
   * If a frame cannot be decoded or drawn, decoding goes on from that frame, without the graphics
   * card where possible.
   */
  async decode(from, to, onFrame, options = {}) {
    let next = from, failed = -1, tries = 0;
    while (next <= to) {
      try {
        return await this.#decodeOnce(next, to, (frame, index) => { onFrame(frame, index); next = index + 1; }, options);
      } catch (e) {
        tries = next === failed ? tries + 1 : 1;
        failed = next;
        if (options.signal?.aborted || tries > 2) throw e; // the same frame failed three times
        console.warn(`Frame ${next} failed, trying again.`, e);
        await this.useSoftware();
      }
    }
  }

  /** Decodes on the processor from now on, if the browser can do that for this clip. */
  async useSoftware() {
    const config = { ...this.config, hardwareAcceleration: 'prefer-software' };
    const { supported } = await VideoDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
    if (supported) this.config = config;
  }

  async #decodeOnce(from, to, onFrame, { signal, ready }) {
    const { samples, order } = this;
    let first = Infinity, last = 0;
    for (let i = from; i <= to; i++) { first = Math.min(first, order[i]); last = Math.max(last, order[i]); }
    while (first > 0 && !(samples[first].sync && samples[first].frame <= from)) first--;
    let failure = null;
    const decoder = new VideoDecoder({
      output: (frame) => {
        try {
          const index = frame.timestamp; // chunks are stamped with their frame number
          if (!failure && !signal?.aborted && index >= from && index <= to) onFrame(frame, index);
        } catch (e) { failure = e; } finally { frame.close(); }
      },
      error: (e) => { failure = e; },
    });
    try {
      decoder.configure(this.config);
      let block = null, blockStart = 0;
      for (let i = first; i <= last; i++) {
        if (failure) throw failure;
        signal?.throwIfAborted();
        const s = samples[i];
        if (!block || s.offset < blockStart || s.offset + s.size > blockStart + block.byteLength) {
          blockStart = s.offset;
          block = await this.file.slice(blockStart, blockStart + Math.max(s.size, 4 << 20)).arrayBuffer();
        }
        decoder.decode(new EncodedVideoChunk({
          type: s.sync ? 'key' : 'delta', timestamp: s.frame, data: new Uint8Array(block, s.offset - blockStart, s.size),
        }));
        while (decoder.decodeQueueSize > 12 && !failure)
          await new Promise((r) => { decoder.addEventListener('dequeue', r, { once: true }); setTimeout(r, 50); });
        if (ready) await ready();
      }
      if (failure) throw failure;
      await decoder.flush();
      if (failure) throw failure;
    } finally {
      if (decoder.state !== 'closed') decoder.close();
    }
  }

  /** Draws the part of a frame inside crop {x, y, w, h}, upright, at the given scale. */
  draw(ctx, frame, crop = { x: 0, y: 0, w: this.width, h: this.height }, scale = 1) {
    const { width: W, height: H } = this;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, -crop.x * scale, -crop.y * scale);
    if (this.rotation === 90) ctx.transform(0, 1, -1, 0, W, 0);
    else if (this.rotation === 180) ctx.transform(-1, 0, 0, -1, W, H);
    else if (this.rotation === 270) ctx.transform(0, -1, 1, 0, 0, H);
    const turned = this.rotation % 180 !== 0;
    try { ctx.drawImage(frame, 0, 0, turned ? H : W, turned ? W : H); } finally { ctx.restore(); }
  }

  /** Bitmaps for frames from..to, cropped. Close them when done. */
  async bitmaps(from, to, crop, signal) {
    const out = [];
    const canvas = new OffscreenCanvas(crop.w, crop.h);
    const ctx = canvas.getContext('2d');
    try {
      await this.decode(from, to, (frame, i) => {
        this.draw(ctx, frame, crop);
        out[i - from] = canvas.transferToImageBitmap();
      }, { signal });
    } catch (e) {
      out.forEach((b) => b?.close());
      throw e;
    }
    return out;
  }
}

export async function convertToH264(file, onProgress, signal) {
  const { FFmpeg } = await import('../vendor/ffmpeg/index.js');
  const ffmpeg = new FFmpeg();
  const log = [];
  ffmpeg.on('log', ({ message }) => { log.push(message); if (log.length > 30) log.shift(); });
  ffmpeg.on('progress', ({ progress }) => onProgress(Math.min(1, Math.max(0, progress))));
  const stop = () => ffmpeg.terminate();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    await ffmpeg.load({
      coreURL: new URL('../vendor/ffmpeg/ffmpeg-core.js', import.meta.url).href,
      wasmURL: new URL('../vendor/ffmpeg/ffmpeg-core.wasm', import.meta.url).href,
    });
    await ffmpeg.createDir('/in');
    await ffmpeg.mount('WORKERFS', { blobs: [{ name: 'clip', data: file }] }, '/in'); // read from disk, not copied
    const code = await ffmpeg.exec(['-i', '/in/clip', '-map', '0:v:0', '-an', '-sn', '-dn', '-fps_mode', 'passthrough',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '17', '-pix_fmt', 'yuv420p', '-g', '30', '-bf', '0', 'out.mp4']);
    if (code !== 0) throw new Error(`The clip could not be converted. ${log.slice(-2).join(' ')}`);
    const data = await ffmpeg.readFile('out.mp4');
    return new File([data], file.name, { type: 'video/mp4' });
  } catch (e) {
    signal?.throwIfAborted();
    throw e;
  } finally {
    signal?.removeEventListener('abort', stop);
    ffmpeg.terminate();
  }
}
