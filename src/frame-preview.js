// Shows frames of the clip while a slider moves or the clip plays. Used by steps 2, 3 and 4.
import { isPhone } from './touch.js';

const AHEAD = 12; // frames decoded at once in the direction the slider moves
const PREVIEWS = isPhone ? 40 : 120; // small frames kept for moving back and forth
const PREVIEW_SIDE = 640;
const PLAY_SIDE = 960;
const QUEUE = 24; // frames decoded ahead of playback
const SHOWN = 60; // most frames drawn per second of playback

export class FramePreview {
  /** `onChange` runs when `image`, `index` or `playing` changes. */
  constructor(onChange, onError) {
    this.onChange = onChange;
    this.onError = onError;
    this.previews = new Map(); // frame number -> small bitmap, newest last
    this.request = 0;
    this.speed = 1; // of playback; can change while playing
  }

  /** Bitmap to draw, stretched to the size of the video, or of `crop` if one was given. Null until the first frame is ready. */
  get image() { return this.small || this.full; }

  open(video, index, crop = { x: 0, y: 0, w: video.width, h: video.height }) {
    this.close();
    this.video = video;
    this.crop = crop;
    this.session = {};
    this.index = this.wanted = index;
    this.#loadSharp();
  }

  close() {
    this.#stop();
    this.session = this.video = null;
    this.request++;
    clearTimeout(this.settle);
    this.previews.forEach((b) => b.close());
    this.previews.clear();
    this.full?.close();
    this.played?.close();
    this.full = this.small = this.played = null;
  }

  seek(index) {
    this.#stop();
    this.wanted = index;
    this.request++; // a sharp frame still loading is out of date
    clearTimeout(this.settle);
    if (!this.scrubbing) this.#scrub();
  }

  /**
   * Only one decode runs at a time and it always goes for the latest position, showing small
   * frames on the way. The sharp frame is loaded once the position rests.
   */
  async #scrub() {
    const { video, session, crop } = this;
    const current = () => this.session === session;
    const [ctx, scale] = canvasFor(crop, PREVIEW_SIDE);
    let last = this.index;
    this.scrubbing = true;
    try {
      while (current() && !this.playing) {
        const i = this.wanted;
        if (this.previews.has(i)) { this.#showPreview(i); break; }
        const back = i < last;
        const from = back ? Math.max(0, i - AHEAD) : i, to = back ? i : Math.min(video.frameCount - 1, i + AHEAD);
        await video.decode(from, to, (frame, index) => {
          if (!current()) return;
          if (!this.previews.has(index)) {
            video.draw(ctx, frame, crop, scale);
            this.previews.set(index, ctx.canvas.transferToImageBitmap());
          }
          if (this.playing) return;
          if (index === this.wanted || (back ? index === i : index < this.wanted)) this.#showPreview(index);
        });
        last = i;
        for (const [k, b] of this.previews) {
          if (this.previews.size <= PREVIEWS) break;
          if (b === this.small) continue;
          b.close(); this.previews.delete(k);
        }
      }
    } catch (e) {
      if (current()) this.onError(e);
    } finally { this.scrubbing = false; }
    if (!this.session || this.playing) return;
    if (!current()) { if (this.index !== this.wanted) this.#scrub(); return; }
    this.settle = setTimeout(() => this.#loadSharp(), 150);
  }

  #showPreview(index) {
    this.small = this.previews.get(index);
    this.index = index;
    this.onChange();
  }

  async #loadSharp() {
    const id = ++this.request, i = this.wanted, { video } = this;
    try {
      const [image] = await video.bitmaps(i, i, this.crop);
      if (id !== this.request) return image.close();
      this.full?.close();
      this.played?.close();
      this.full = image;
      this.small = this.played = null;
      this.index = i;
      this.onChange();
    } catch (e) { if (id === this.request) this.onError(e); }
  }

  /** Plays from the current frame to `last`, or from `first` if already at the end. */
  async play(first = 0, last = this.video.frameCount - 1) {
    if (this.playing || !this.video) return;
    const { video, crop } = this, abort = new AbortController(), queue = [];
    const run = this.playing = { abort, queue, wake: () => {} };
    this.request++;
    clearTimeout(this.settle);
    const from = this.wanted >= last ? first : this.wanted;
    const [ctx, scale] = canvasFor(crop, PLAY_SIDE);
    let clock = null, done = false, { speed } = this; // clock: moment at which the clip's time 0 would have played
    const due = (q) => (video.times[q.index] * 1000) / speed;
    const tick = (now) => {
      if (this.playing !== run) return;
      let next = null;
      if (speed !== this.speed) { speed = this.speed; clock = null; }
      if (clock === null && queue.length) clock = now - due(queue[0]);
      while (queue.length && due(queue[0]) <= now - clock) {
        next?.image.close();
        next = queue.shift();
      }
      if (next) {
        this.played?.close();
        this.small = this.played = next.image;
        this.index = this.wanted = next.index;
        run.wake();
        this.onChange();
      }
      if (!queue.length) {
        if (done) return this.pause();
        clock = null; // decoding fell behind: go on from the next frame instead of skipping
      }
      requestAnimationFrame(tick);
    };
    this.onChange();
    requestAnimationFrame(tick);
    let drawn = -Infinity;
    try {
      await video.decode(from, last, (frame, index) => {
        if (index < last && video.times[index] - drawn < (0.8 / SHOWN) * this.speed) return;
        video.draw(ctx, frame, crop, scale);
        drawn = video.times[index];
        queue.push({ index, image: ctx.canvas.transferToImageBitmap() });
      }, {
        signal: abort.signal,
        ready: async () => { while (queue.length > QUEUE && !abort.signal.aborted) await new Promise((r) => { run.wake = r; }); },
      });
      done = true;
    } catch (e) {
      if (this.playing === run) { this.pause(); this.onError(e); }
    }
  }

  pause() {
    if (!this.playing) return;
    this.#stop();
    this.onChange();
    this.#loadSharp();
  }

  #stop() {
    const run = this.playing;
    if (!run) return;
    this.playing = null;
    run.abort.abort();
    run.wake();
    run.queue.forEach((q) => q.image.close());
    run.queue.length = 0;
  }
}

function canvasFor({ w, h }, side) {
  const scale = Math.min(1, side / Math.max(w, h));
  const canvas = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale));
  return [canvas.getContext('2d'), scale];
}
