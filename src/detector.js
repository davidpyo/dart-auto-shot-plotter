// Finds dart impacts in a stream of cropped RGBA frames from a fixed camera.
//
// Darts bounce off and often leave no mark, so this looks for the dart itself: a compact
// blob that differs from the recent background for a few frames. The paper also swings
// when hit, so a pixel only counts as changed if it falls outside the range of background
// values within a small neighbourhood. That hides edges which merely moved.
import { pointInPolygon } from './geometry.js';

export const DEFAULTS = {
  sensitivity: 1, // higher finds fainter darts, and more false alarms
  wobble: 2, // pixels the paper may shift without counting as change
  minGap: 0.1, // seconds of quiet needed between two shots
  approach: 'auto', // side of the picture darts come from: auto, left, right, up, down
};

const HISTORY = 9; // background frames kept
const SETTLED = 5; // background frames needed before anything is compared with them
const BACKGROUND_FPS = 90; // most background frames taken per second, so that a dart in slow motion does not become background
const LOW = 9; // change needed to belong to a blob (sum over R, G, B)
const HIGH = 24; // change needed somewhere in the blob
const NOISE_LOW = 2.5, NOISE_HIGH = 8; // the same two limits as multiples of the picture noise, for noisy clips
const NOISE_FRAMES = 31; // frames over which the noise is measured
const BORDER = 0.3; // watched border, as a share of the paper's size
const BESIDE_GAP = 0.3; // seconds around a normal hit in which sightings beside the paper are ignored
const TURN_WITHIN = 0.06; // seconds a dart can be in view before it hits
const FASTER_IN = 1.5; // a dart flies in at least this many times faster than it bounces off
const FLYING = 0.7; // a dart that covers less than this share of its flight speed has hit since the last frame
const BOUNCE_FRAMES = 3; // frames after the hit used to follow the bounce
const FLICKER = 0.05; // changes weaker than this share of a typical dart in the clip are dropped
const TINT = 24, TINT_SHARE = 0.45; // a colored pixel has at least this change of color, out of 256, and as a share of its whole change
const VIVID = 0.7; // same share, from which a pixel counts even if its color is not the usual one, such as a tip of another color
// Shadows are only left out if the darts have one solid color. Otherwise gray parts of a dart would go too.
const COLORED = 0.75; // in most events, a sighting must have at least this share of colored pixels
const ONE_COLOR = 0.8; // how well their colors must agree, from 0 to 1
const SPECK = 0.3; // a piece or sighting weaker than this share of the dart is not followed
const IN_VIEW = 0.0085; // seconds. Anything seen for a shorter time is not a dart
const LONE_CONTRAST = 1.4; // how far above the limit a sighting in a single frame must be for the quick scan
const AROUND = 0.02; // seconds before and after a sighting in which others beside the paper support it
const BESIDE_LEAST = 0.15; // a sighting beside the paper must be this strong, compared with a typical dart in the clip
const BESIDE_LASTS = 0.5; // seconds. Longer movement beside the paper is not a passing dart
// What a sighting needs to count as a dart by itself, without comparing it with the rest of the clip.
// Shadows of people are larger and fainter. Strength is a share of the paper's area.
const CLEAR = { area: 0.08, contrast: 1.5, onPaper: 0.1, beside: 0.25 };
const PER_PIXEL = ['pixels', 'values', 'tints', 'warm', 'cool']; // lists of a blob with one entry per pixel
const SIDES = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/** 3x3 mean of one colour channel of an RGBA image. Edges repeat. */
function blurChannel(rgba, channel, w, h, rows, out) {
  for (let y = 0; y < h; y++)
    for (let x = 0, p = y * w * 4 + channel, o = y * w; x < w; x++, p += 4)
      rows[o + x] = rgba[x ? p - 4 : p] + rgba[p] + rgba[x < w - 1 ? p + 4 : p];
  for (let y = 0; y < h; y++) {
    const o = y * w, up = y ? o - w : o, down = y < h - 1 ? o + w : o;
    for (let x = 0; x < w; x++) out[o + x] = (rows[up + x] + rows[o + x] + rows[down + x]) / 9;
  }
}

/** Median of nine images. The fixed order of comparisons is much faster than sorting. */
function medianOfNine([A, B, C, D, E, F, G, H, I], out) {
  for (let i = 0; i < out.length; i++) {
    let a = A[i], b = B[i], c = C[i], d = D[i], e = E[i], f = F[i], g = G[i], h = H[i], j = I[i], t;
    // Sort each row of three.
    if (a > b) { t = a; a = b; b = t; } if (b > c) { t = b; b = c; c = t; } if (a > b) { t = a; a = b; b = t; }
    if (d > e) { t = d; d = e; e = t; } if (e > f) { t = e; e = f; f = t; } if (d > e) { t = d; d = e; e = t; }
    if (g > h) { t = g; g = h; h = t; } if (h > j) { t = h; h = j; j = t; } if (g > h) { t = g; g = h; h = t; }
    // The median lies between the highest low value, the middle of the middle ones, and the lowest high value.
    if (d > a) a = d;
    if (g > a) a = g;
    if (f < c) c = f;
    if (j < c) c = j;
    if (b > e) { t = b; b = e; e = t; }
    if (h < e) e = h;
    if (b > e) e = b;
    if (a > e) { t = a; a = e; e = t; }
    if (c < e) e = c;
    out[i] = a > e ? a : e;
  }
}

/** Lowest and highest value within `radius` of every pixel, one axis at a time. */
function neighbourRange(src, w, h, radius, tmpLo, tmpHi, lo, hi) {
  tmpLo.set(src);
  tmpHi.set(src);
  for (let k = 1; k <= radius; k++)
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        const a = src[o + (x >= k ? x - k : 0)], b = src[o + (x + k < w ? x + k : w - 1)], i = o + x;
        if (a < tmpLo[i]) tmpLo[i] = a;
        if (b < tmpLo[i]) tmpLo[i] = b;
        if (a > tmpHi[i]) tmpHi[i] = a;
        if (b > tmpHi[i]) tmpHi[i] = b;
      }
    }
  lo.set(tmpLo);
  hi.set(tmpHi);
  for (let k = 1; k <= radius; k++)
    for (let y = 0; y < h; y++) {
      const o = y * w, u = (y >= k ? y - k : 0) * w, d = (y + k < h ? y + k : h - 1) * w;
      for (let x = 0; x < w; x++) {
        const i = o + x;
        if (tmpLo[u + x] < lo[i]) lo[i] = tmpLo[u + x];
        if (tmpLo[d + x] < lo[i]) lo[i] = tmpLo[d + x];
        if (tmpHi[u + x] > hi[i]) hi[i] = tmpHi[u + x];
        if (tmpHi[d + x] > hi[i]) hi[i] = tmpHi[d + x];
      }
    }
}

const min = (a, b) => (a < b ? a : b);
const max = (a, b) => (a > b ? a : b);
const strongest = (event) => event.reduce((m, f) => max(m, f.main.sum), 0);
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

export class ShotDetector {
  /**
   * @param {number} width crop width
   * @param {number} height crop height
   * @param {number[][][]} papers corner lists in crop pixels
   */
  constructor(width, height, papers, options = {}) {
    this.w = width;
    this.h = height;
    this.papers = papers;
    this.opt = { ...DEFAULTS, ...options };
    const n = width * height;
    this.mask = new Uint8Array(n); // 0 outside, otherwise paper number + 1
    const areas = papers.map(() => 0);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const k = papers.findIndex((q) => pointInPolygon([x, y], q));
        if (k >= 0) { this.mask[y * width + x] = k + 1; areas[k]++; }
      }
    // A fast dart can be caught only beside the paper, never in front of it. Watch a border too.
    this.border = new Uint8Array(n);
    papers.forEach((q, k) => {
      const c = [0, 1].map((a) => q.reduce((s, p) => s + p[a], 0) / 4);
      const grown = q.map((p) => [0, 1].map((a) => c[a] + (p[a] - c[a]) * (1 + 2 * BORDER)));
      for (let i = 0; i < n; i++)
        if (!this.mask[i] && !this.border[i] && pointInPolygon([i % width, (i / width) | 0], grown)) this.border[i] = k + 1;
    });
    this.areas = areas;
    this.minArea = areas.map((a) => Math.max(10, a * 0.0005));
    this.joinDistance = areas.map((a) => Math.sqrt(a) * 0.1);
    this.history = [];
    this.bgAge = Infinity;
    this.lo = [0, 1, 2].map(() => new Uint8Array(n));
    this.hi = [0, 1, 2].map(() => new Uint8Array(n));
    this.median = [0, 1, 2].map(() => new Uint8Array(n));
    this.lastKept = -Infinity;
    this.noise = [];
    this.interval = Infinity; // shortest time between two frames
    this.lastTime = -Infinity;
    this.tmpLo = new Uint8Array(n);
    this.tmpHi = new Uint8Array(n);
    this.rows = new Uint16Array(n);
    this.diff = new Uint16Array(n);
    this.label = new Int32Array(n);
    this.stack = new Int32Array(n);
    this.active = [];
  }

  /** Forgets the background. Call this before frames that do not follow the last one. */
  restart() {
    this.history = [];
    this.bgAge = Infinity;
    this.lastKept = -Infinity;
    this.noise = [];
  }

  /** Takes over what other detectors saw in other parts of the clip, as { active, interval }. */
  merge(others) {
    this.active = [...this.active, ...others.flatMap((o) => o.active)].sort((a, b) => a.index - b.index);
    this.interval = others.reduce((m, o) => min(m, o.interval), this.interval);
  }

  #rebuildBackground() {
    const { w, h, history } = this;
    const n = w * h, m = history.length, v = new Uint8Array(m);
    for (let c = 0; c < 3; c++) {
      const median = this.median[c];
      const planes = history.map((f) => f[c]);
      if (m === 9) medianOfNine(planes, median);
      else for (let i = 0; i < n; i++) {
        for (let k = 0; k < m; k++) {
          const x = planes[k][i];
          let j = k;
          while (j > 0 && v[j - 1] > x) { v[j] = v[j - 1]; j--; }
          v[j] = x;
        }
        median[i] = v[m >> 1];
      }
      neighbourRange(median, w, h, this.opt.wobble, this.tmpLo, this.tmpHi, this.lo[c], this.hi[c]);
    }
    this.bgAge = 0;
  }

  /** Feed frames in display order. `time` is in seconds. */
  push(rgba, index, time) {
    const { w, h, mask, border, diff } = this;
    if (time !== this.lastTime) this.interval = min(this.interval, Math.abs(time - this.lastTime));
    this.lastTime = time;
    const n = w * h;
    const planes = [0, 1, 2].map((c) => {
      const out = new Uint8Array(n);
      blurChannel(rgba, c, w, h, this.rows, out);
      return out;
    });
    let blobs = [];
    if (this.history.length >= SETTLED) {
      if (this.bgAge >= 3) this.#rebuildBackground();
      diff.fill(0);
      const shifts = planes.map((p, c) => this.#brightnessShift(p, this.median[c]));
      for (let c = 0; c < 3; c++) {
        const p = planes[c], lo = this.lo[c], hi = this.hi[c], shift = shifts[c];
        for (let i = 0; i < n; i++) {
          if (!mask[i] && !border[i]) continue;
          const v = p[i] - shift;
          if (v > hi[i]) diff[i] += v - hi[i];
          else if (v < lo[i]) diff[i] += lo[i] - v;
        }
      }
      this.#measureNoise();
      Object.assign(this, { planes, shifts });
      this.label.fill(0);
      blobs = this.#findBlobs(mask);
      const outside = this.#findBlobs(border);
      if (blobs.length || outside.length) this.active.push({ index, time, blobs, outside, areaFactor: this.areaFactor, high: this.high });
    }
    if (time - this.lastKept > 0.99 / BACKGROUND_FPS) {
      this.lastKept = time;
      this.bgAge++;
      this.history.push(planes);
      if (this.history.length > HISTORY) this.history.shift();
    }
    return blobs;
  }

  /** How much brighter the whole paper is than its background. Room lights flicker in slow motion. */
  #brightnessShift(plane, background) {
    const count = new Uint32Array(511);
    let n = 0;
    for (let i = 0; i < plane.length; i += 3) if (this.mask[i]) { count[plane[i] - background[i] + 255]++; n++; }
    let k = 0;
    for (let seen = count[0]; seen < n / 2; seen += count[k]) k++;
    return k - 255;
  }

  /**
   * A shadow darkens red, green and blue by the same share. This measures how far a change is from
   * that: its size, then red against green and blue, and blue against green.
   */
  #tintAt(i) {
    const { planes, shifts, median } = this;
    const share = (c) => (planes[c][i] - shifts[c] - median[c][i]) / (median[c][i] + 16);
    const r = share(0), g = share(1), b = share(2);
    return [256 * (max(r, max(g, b)) - min(r, min(g, b))), 256 * (r - (g + b) / 2), 222 * (b - g)];
  }

  /** Sets the limits from the change that nine in ten pixels stay below. Darts are too small and too brief to count. */
  #measureNoise() {
    const { diff, mask, border, noise } = this, count = new Uint32Array(766);
    let n = 0;
    for (let i = 0; i < diff.length; i++) if (mask[i] || border[i]) { count[diff[i]]++; n++; }
    let k = 0;
    for (let seen = count[0]; seen < n * 0.9; seen += count[k]) k++;
    noise.push(k);
    if (noise.length > NOISE_FRAMES) noise.shift();
    const level = median(noise);
    this.low = max(LOW, NOISE_LOW * level) / this.opt.sensitivity;
    this.high = max(HIGH, NOISE_HIGH * level) / this.opt.sensitivity;
    this.areaFactor = max(1, level / this.opt.sensitivity); // specks of noise are larger in a noisy picture
  }

  #findBlobs(mask) {
    const { w, h, diff, label, stack, low, high } = this;
    const blobs = [];
    let next = 0;
    for (let s = 0; s < diff.length; s++) {
      if (!mask[s] || label[s] || diff[s] < low) continue;
      next++;
      const pixels = [], values = [], tints = [], warm = [], cool = [];
      let top = 0, peak = 0, sum = 0, sx = 0, sy = 0;
      const box = [w, h, 0, 0];
      stack[top++] = s;
      label[s] = next;
      while (top) {
        const i = stack[--top], x = i % w, y = (i / w) | 0, d = diff[i];
        pixels.push(i);
        values.push(d);
        const [t, a, b] = this.#tintAt(i);
        tints.push(t); warm.push(a); cool.push(b);
        peak = max(peak, d);
        sum += d; sx += d * x; sy += d * y;
        box[0] = min(box[0], x); box[1] = min(box[1], y); box[2] = max(box[2], x); box[3] = max(box[3], y);
        for (let yy = max(0, y - 1); yy <= min(h - 1, y + 1); yy++)
          for (let xx = max(0, x - 1); xx <= min(w - 1, x + 1); xx++) {
            const j = yy * w + xx;
            if (mask[j] && !label[j] && diff[j] >= low) { label[j] = next; stack[top++] = j; }
          }
      }
      const paper = mask[s] - 1;
      if (peak < high || pixels.length < this.minArea[paper] * this.areaFactor) continue;
      blobs.push({ paper, area: pixels.length, peak, sum, cx: sx / sum, cy: sy / sum, box, pixels, values, tints, warm, cool });
    }
    return this.#joinFragments(blobs);
  }

  /** Tape or a crease with the dart's colour can cut one dart into pieces. Put them back together. */
  #joinFragments(blobs) {
    const joined = [];
    for (let b of blobs.sort((p, q) => q.sum - p.sum)) {
      const reach = this.joinDistance[b.paper];
      const host = joined.find((a) => a.paper === b.paper && b.peak >= a.peak * 0.4 &&
        max(a.box[0], b.box[0]) - min(a.box[2], b.box[2]) <= reach &&
        max(a.box[1], b.box[1]) - min(a.box[3], b.box[3]) <= reach / 3);
      if (!host) { joined.push(b); continue; }
      const sum = host.sum + b.sum;
      host.cx = (host.cx * host.sum + b.cx * b.sum) / sum;
      host.cy = (host.cy * host.sum + b.cy * b.sum) / sum;
      host.sum = sum;
      host.area += b.area;
      for (const key of PER_PIXEL) host[key] = host[key].concat(b[key]);
      host.box = [0, 1, 2, 3].map((k) => (k < 2 ? min : max)(host.box[k], b.box[k]));
    }
    return joined;
  }

  /** Whether a pixel of a blob has a color of its own. Shadows can look a little blue, but not like the darts. */
  #isColored({ tints, values, warm, cool }, k, usual) {
    const t = tints[k];
    if (t <= max(TINT, TINT_SHARE * values[k])) return false;
    return !usual || t > VIVID * values[k] || warm[k] * usual[0] + cool[k] * usual[1] > 0;
  }

  /** Splits chosen pixels of a blob into connected pieces, and leaves out specks beside the strongest piece. */
  #mainPieces(blob, chosen) {
    const { w } = this, at = new Map(chosen.map((k) => [blob.pixels[k], k])), pieces = [];
    for (const [start, first] of at) {
      if (!at.delete(start)) continue;
      const piece = { keys: [first], sum: 0 }, stack = [start];
      while (stack.length) {
        const i = stack.pop();
        for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
          const j = i + y * w + x, k = at.get(j);
          if (k !== undefined) { at.delete(j); piece.keys.push(k); stack.push(j); }
        }
      }
      for (const k of piece.keys) piece.sum += blob.values[k];
      pieces.push(piece);
    }
    const strongest = pieces.reduce((m, p) => max(m, p.sum), 0);
    return pieces.filter((p) => p.sum >= strongest * SPECK).flatMap((p) => p.keys);
  }

  /** If the darts in this clip are colored, takes the shadows they cast out of all sightings. */
  #dropShadows(frames) {
    const events = this.#group(frames.map((f) => ({ ...f, all: [...f.blobs, ...f.outside] })), 'all').map((t) => t.flatMap((f) => f.all));
    // The usual color of a dart. Every event counts the same, however large the thing that moved.
    const usual = [0, 0];
    for (const blobs of events) {
      let warm = 0, cool = 0, total = 0;
      for (const b of blobs)
        b.warm.forEach((h, k) => { if (this.#isColored(b, k)) { warm += h; cool += b.cool[k]; total += Math.hypot(h, b.cool[k]); } });
      if (total) { usual[0] += warm / total; usual[1] += cool / total; }
    }
    const share = events.map((blobs) => blobs.reduce((most, b) => {
        const n = b.tints.reduce((s, _, k) => s + this.#isColored(b, k, usual), 0);
        return n > 2 * this.minArea[b.paper] ? max(most, n / b.area) : most;
      }, 0));
    if (!share.length || median(share) < COLORED || Math.hypot(...usual) < ONE_COLOR * events.length) return frames;
    const colored = (b, areaFactor) => {
      const keep = this.#mainPieces(b, b.pixels.map((_, k) => k).filter((k) => this.#isColored(b, k, usual)));
      if (keep.length < this.minArea[b.paper] * areaFactor) return null;
      const out = { paper: b.paper, area: keep.length, peak: 0, sum: 0, cx: 0, cy: 0, box: [this.w, this.h, 0, 0],
        ...Object.fromEntries(PER_PIXEL.map((key) => [key, keep.map((k) => b[key][k])])) };
      out.pixels.forEach((i, k) => {
        const x = i % this.w, y = (i / this.w) | 0, v = out.values[k];
        out.peak = max(out.peak, v);
        out.sum += v; out.cx += v * x; out.cy += v * y;
        out.box = [min(out.box[0], x), min(out.box[1], y), max(out.box[2], x), max(out.box[3], y)];
      });
      out.cx /= out.sum; out.cy /= out.sum;
      return out;
    };
    this.shadowsLeftOut = true;
    const strip = (f, key) => f[key].map((b) => colored(b, f.areaFactor)).filter(Boolean);
    return frames.map((f) => ({ ...f, blobs: strip(f, 'blobs'), outside: strip(f, 'outside') }))
      .filter((f) => f.blobs.length || f.outside.length);
  }

  /** Numbers of the frames in which something was seen that is clearly a dart. */
  clearSightings() {
    return [['blobs', CLEAR.onPaper], ['outside', CLEAR.beside]].flatMap(([key, strength]) => {
      const clear = (f) => f[key].some((b) => b.area <= CLEAR.area * this.areas[b.paper] &&
        b.peak >= CLEAR.contrast * f.high && b.sum >= strength * this.areas[b.paper]);
      return this.#group(this.active.filter(clear), key).flat();
    }).map((f) => f.index).sort((a, b) => a - b);
  }

  /** Numbers of the frames in which something that may be a dart was seen. */
  sightings() {
    // Noise shows up in one frame only. If the frames are too far apart to require two, it must stand out more.
    return ['blobs', 'outside'].flatMap((key) => this.#group(this.active.filter((f) => f[key].length), key)
      .filter((t) => t.length > 1 || this.interval > 0.015 || t[0].main.peak >= LONE_CONTRAST * t[0].high).flat())
      .map((f) => f.index).sort((a, b) => a - b);
  }

  /**
   * Returns shots as { index, time, x, y, paper, confidence, note } in crop pixels.
   * `note` is 'beside' when the dart was only caught next to the paper and the position is a guess.
   */
  finish() {
    this.active = this.#dropShadows(this.active);
    const events = this.#dropFlicker(this.#group(this.active.filter((f) => f.blobs.length), 'blobs')).filter((t) => {
      if (!this.shadowsLeftOut) return true;
      // A faint rest on the paper, while the dart is in plain view beside it, belongs to the shadow.
      const beside = this.active.filter((f) => f.time >= t[0].time - AROUND && f.time <= t[t.length - 1].time + AROUND)
        .flatMap((f) => f.outside).reduce((m, b) => max(m, b.sum), 0);
      return strongest(t) >= SPECK * beside;
    });
    this.side = SIDES[this.opt.approach] || this.#estimateSide(events);
    const tracks = events.map((t) => (this.side ? this.#followDart(t) : t));
    this.flight = this.#flightVelocity(tracks);
    const shots = tracks.map((t) => this.#toShot(t));
    if (this.side) {
      const near = (f) => events.some((t) =>
        f.time >= t[0].time - BESIDE_GAP && f.time <= t[t.length - 1].time + BESIDE_GAP);
      const least = events.length < 5 ? 0 : median(events.map(strongest)) * BESIDE_LEAST;
      const beside = this.#group(this.active.filter((f) => f.outside.length && !near(f)), 'outside');
      for (const t of beside) {
        const shot = strongest(t) >= least && this.#toBesideShot(t);
        if (shot) shots.push(shot);
      }
    }
    return shots.sort((a, b) => a.time - b.time);
  }

  /** Noise can pass the limits for a frame or two, but it is far weaker than the darts in the same clip. */
  #dropFlicker(events) {
    if (events.length < 5) return events;
    const strength = events.map(strongest);
    const least = median(strength) * FLICKER;
    return events.filter((_, k) => strength[k] >= least);
  }

  /** Typical velocity [x, y] of darts flying in, or null if most shots do not show it, as at 60 fps and below. */
  #flightVelocity(tracks) {
    if (!this.side) return null;
    const steps = [];
    for (const [a, b] of tracks) {
      if (!b) continue;
      const p = this.#tip(a.main), q = this.#tip(b.main), dt = b.time - a.time;
      if (q.reach > p.reach) steps.push([(q.x - p.x) / dt, (q.y - p.y) / dt]);
    }
    return steps.length > tracks.length / 2 ? [0, 1].map((k) => median(steps.map((s) => s[k]))) : null;
  }

  /** Drops changes that are off the dart's line of flight, such as a paper edge that flutters. */
  #followDart(track) {
    const { side } = this;
    const across = (b) => b.cx * -side[1] + b.cy * side[0];
    const start = track.reduce((a, f, i) => (f.main.sum > track[a].main.sum ? i : a), 0); // clearest view of the dart
    const kept = [track[start]];
    const extend = (f, neighbour) => {
      const limit = this.joinDistance[neighbour.paper] * 2.5;
      const near = f.blobs.filter((b) => b.paper === neighbour.paper && Math.abs(across(b) - across(neighbour)) <= limit);
      return near.length ? { ...f, main: near.reduce((a, b) => (b.sum > a.sum ? b : a)) } : null;
    };
    for (let i = start - 1; i >= 0; i--) {
      const f = extend(track[i], kept[0].main);
      if (f) kept.unshift(f);
    }
    for (let i = start + 1; i < track.length; i++) {
      const f = extend(track[i], kept[kept.length - 1].main);
      if (f) kept.push(f);
    }
    return kept;
  }

  #group(frames, key) {
    const events = [];
    for (const f of frames) {
      const main = f[key].reduce((a, b) => (b.sum > a.sum ? b : a));
      const last = events[events.length - 1];
      if (last && f.time - last[last.length - 1].time <= this.opt.minGap) last.push({ ...f, main });
      else events.push([{ ...f, main }]);
    }
    // A dart can be in front of the paper for a single frame, but it is then seen beside it too.
    const least = Math.floor(IN_VIEW / this.interval);
    return events.filter((t) => t.length > least ||
      this.active.filter((f) => f.time >= t[0].time - AROUND && f.time <= t[t.length - 1].time + AROUND).length > least);
  }

  /**
   * Finds the direction of the shooter. Darts rebound the way they came, so the start of a rebound
   * points at the shooter. At high frame rates the dart is also seen flying in, up to the frame
   * where it turns back. That part points away from the shooter and is counted the other way round.
   */
  #estimateSide(tracks) {
    let vx = 0, vy = 0;
    for (const t of tracks) {
      const steps = [];
      for (let k = 1; k < t.length; k++) {
        const a = t[k - 1].main, b = t[k].main;
        const dx = b.cx - a.cx, dy = b.cy - a.cy, d = Math.hypot(dx, dy);
        steps.push(d < 3 ? null : [dx / d, dy / d, d / (t[k].time - t[k - 1].time)]);
      }
      const start = t.length > 1 ? steps.findIndex((s) => s) : -1;
      if (start < 0) continue;
      const turn = steps.findIndex((s, k) => s && k > start && t[k].time - t[0].time <= TURN_WITHIN &&
        s[0] * steps[start][0] + s[1] * steps[start][1] < 0 && steps[start][2] > s[2] * FASTER_IN);
      const from = max(turn, 0);
      steps.slice(0, from + 3).forEach((s, k) => {
        if (!s) return;
        const sign = k < from ? -1 : 1;
        vx += sign * s[0]; vy += sign * s[1];
      });
    }
    const d = Math.hypot(vx, vy);
    return d < 0.5 ? null : [vx / d, vy / d];
  }

  /** The end of the dart furthest from the shooter. Faint shadows and blur are left out. */
  #tip(blob) {
    const { w, side } = this;
    if (!side) return { x: blob.cx, y: blob.cy, reach: 0 };
    const cutValue = blob.peak * 0.2;
    const solid = blob.pixels.filter((_, k) => blob.values[k] >= cutValue);
    const reach = solid.map((i) => -((i % w) * side[0] + ((i / w) | 0) * side[1]));
    const cut = Float64Array.from(reach).sort()[Math.floor(reach.length * 0.93)];
    let x = 0, y = 0, n = 0;
    solid.forEach((i, k) => {
      if (reach[k] >= cut) { x += i % w; y += (i / w) | 0; n++; }
    });
    return { x: x / n, y: y / n, reach: cut };
  }

  #toShot(track) {
    // Follow the dart away from the shooter until it turns back. The turning point is the hit.
    // If the flight itself is visible, stop at the last frame in which the dart was still flying,
    // and work out where it met the paper after that.
    const first = track[0], speed = this.flight ? Math.hypot(...this.flight) : 0;
    let best = { f: first, tip: this.#tip(first.main) };
    for (const f of track.slice(1)) {
      const tip = this.#tip(f.main);
      const step = tip.reach - best.tip.reach;
      if (f.main.sum < SPECK * best.f.main.sum || step <= 0 || step < FLYING * speed * (f.time - best.f.time)) break;
      best = { f, tip };
    }
    const score = strongest(track);
    const { f, tip } = this.#impact(track, best) || best;
    return { index: f.index, time: f.time, x: tip.x, y: tip.y, paper: f.main.paper, score,
      confidence: min(1, score / 10000), note: '' };
  }

  /**
   * Works out the hit between two frames. The dart flies in along one line and bounces off along
   * another, at speeds that are known from the frames around the hit. It touched the paper at the
   * moment when both lines are at the same place. Returns null if the bounce does not fit.
   */
  #impact(track, { f: last, tip }) {
    if (!this.flight) return null;
    const after = track.filter((f) => f.time > last.time && f.time - last.time <= TURN_WITHIN).slice(0, BOUNCE_FRAMES);
    if (after.length < 2) return null;
    // Straight line through the bounce of the end nearest the paper: position = start + v * time, with time counted from the last flying frame.
    const n = after.length, ends = after.map((f) => this.#tip(f.main)), times = after.map((f) => f.time - last.time);
    const mean = times.reduce((s, t) => s + t, 0) / n, spread = times.reduce((s, t) => s + (t - mean) ** 2, 0);
    const [bx, by] = ['x', 'y'].map((key) => {
      const middle = ends.reduce((s, p) => s + p[key], 0) / n;
      const v = ends.reduce((s, p, k) => s + (times[k] - mean) * (p[key] - middle), 0) / spread;
      return { v, start: middle - v * mean };
    });
    const [fx, fy] = this.flight, { side } = this;
    if (bx.v * side[0] + by.v * side[1] <= 0 || Math.hypot(bx.v, by.v) * FASTER_IN > Math.hypot(fx, fy)) return null;
    // Moment at which the two are closest, within one frame of the last flying frame.
    const vx = fx - bx.v, vy = fy - by.v, frame = times[0];
    const t = max(-frame, min(frame, ((bx.start - tip.x) * vx + (by.start - tip.y) * vy) / (vx * vx + vy * vy)));
    const inbound = [tip.x + fx * t, tip.y + fy * t], outbound = [bx.start + bx.v * t, by.start + by.v * t];
    if (Math.hypot(inbound[0] - outbound[0], inbound[1] - outbound[1]) > this.joinDistance[last.main.paper]) return null;
    const x = (inbound[0] + outbound[0]) / 2, y = (inbound[1] + outbound[1]) / 2;
    if (this.mask[Math.round(y) * this.w + Math.round(x)] !== last.main.paper + 1) return null;
    return { f: t > frame / 2 ? after[0] : last, tip: { x, y } };
  }

  /** Moves along the dart's path from a sighting beside the paper to the nearest paper edge. */
  #toBesideShot(track) {
    if (track[track.length - 1].time - track[0].time > BESIDE_LASTS) return null;
    const { w, h, side, mask } = this;
    const strong = track.slice(0, 2).filter((f) => f.main.sum >= (this.joinDistance[f.main.paper] * 10) ** 2 * 0.05);
    if (!strong.length) return null;
    const { f, tip } = strong.map((f) => ({ f, tip: this.#tip(f.main) }))
      .reduce((a, b) => (b.tip.reach > a.tip.reach ? b : a));
    const size = this.joinDistance[f.main.paper] * 10;
    const crossing = size * 0.4;
    const inset = this.joinDistance[f.main.paper] * 0.6;
    for (let d = 0; d < w + h; d++) {
      const x = Math.round(tip.x - side[0] * d), y = Math.round(tip.y - side[1] * d);
      if (x < 0 || y < 0 || x >= w || y >= h) return null;
      if (mask[y * w + x]) {
        // A path that only clips a corner of the paper is something else moving nearby.
        const px = Math.round(x - side[0] * crossing), py = Math.round(y - side[1] * crossing);
        if (px < 0 || py < 0 || px >= w || py >= h || !mask[py * w + px]) return null;
        return { index: f.index, time: f.time, x: x - side[0] * inset, y: y - side[1] * inset, paper: f.main.paper,
          score: f.main.sum, confidence: 0.2, note: 'beside' };
      }
    }
    return null;
  }
}
