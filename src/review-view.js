// Step 4: loop each shot in slow motion, move its marker, remove false hits, add missed ones.
import { cropAround } from './analyze.js';

const $ = (id) => document.getElementById(id);
const BEFORE = 7, AFTER = 10; // frames shown around a hit
const STRIP_BEFORE = 3, STRIP_AFTER = 5;
const BLUE = '#0a8cff';

export class ReviewView {
  constructor(app) {
    this.app = app;
    this.canvas = $('review-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.cache = new Map(); // "from-to" -> promise of bitmaps
    this.reset();
    $('play').onclick = () => this.setPlaying(!this.playing);
    $('prev-frame').onclick = () => this.step(-1);
    $('next-frame').onclick = () => this.step(1);
    $('closeup').onchange = () => { this.layout(); this.draw(); };
    $('accept').onclick = () => this.accept();
    $('remove').onclick = () => this.remove();
    this.canvas.onpointerdown = (e) => { this.held = true; this.canvas.setPointerCapture(e.pointerId); this.setPlaying(false); this.place(e); };
    this.canvas.onpointermove = (e) => { if (this.held) this.place(e); };
    this.canvas.onpointerup = this.canvas.onpointercancel = () => {
      if (!this.held) return;
      this.held = false;
      this.commit();
    };
    $('timeline').onclick = (e) => {
      const r = $('timeline').getBoundingClientRect(), { video, shots } = this.app;
      const x = e.clientX - r.left;
      const near = shots.map((s) => [Math.abs(this.timeX(video.times[s.frame], r.width) - x), s]).sort((a, b) => a[0] - b[0])[0];
      if (near && near[0] < 6) this.select(near[1]);
      else this.browse(video.frameAt((x / r.width) * video.duration));
    };
    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('resize', () => { if (this.app.step === 'review') { this.layout(); this.draw(); this.drawTimeline(); } });
  }

  reset() {
    this.shot = null;
    this.center = null;
    this.playing = true;
  }

  show() {
    const { app } = this;
    this.crop = cropAround(app.papers, app.video);
    this.clearCache();
    // Nothing after this shot: start again from the first one, so that there is somewhere to go on to.
    if (!app.shots.includes(this.shot) || !this.nextShot()) this.shot = app.shots.find((s) => !s.reviewed) || app.shots[0] || null;
    if (this.shot) this.select(this.shot);
    else this.browse(app.video.frameAt(app.range[0]) + BEFORE);
    this.loop = requestAnimationFrame((t) => this.tick(t));
  }

  hide() {
    cancelAnimationFrame(this.loop);
    this.load = null;
    this.clearCache();
  }

  clearCache() {
    for (const p of this.cache.values()) this.discard(p);
    this.cache.clear();
    this.images = null;
  }

  discard(promise) { promise.then((list) => list.forEach((b) => b?.close()), () => {}); }

  window(frame) { return [Math.max(0, frame - BEFORE), Math.min(this.app.video.frameCount - 1, frame + AFTER)]; }

  fetch([from, to]) {
    const key = `${from}-${to}`;
    let p = this.cache.get(key);
    if (p) this.cache.delete(key); else {
      p = this.app.video.bitmaps(from, to, this.crop);
      p.catch(() => this.cache.delete(key));
    }
    this.cache.set(key, p); // newest last
    while (this.cache.size > 4) {
      const [old, list] = this.cache.entries().next().value;
      this.cache.delete(old);
      this.discard(list);
    }
    return p;
  }

  select(shot) {
    this.shot = shot;
    this.setPlaying(true);
    this.open(shot.frame);
  }

  /** Look at a moment that has no shot. */
  browse(frame) {
    this.shot = null;
    this.setPlaying(true);
    this.open(frame);
  }

  async open(center) {
    this.center = center;
    this.range = this.window(center);
    this.images = null;
    this.frame = this.shot ? center : this.range[0];
    this.layout();
    this.refresh();
    const load = (this.load = this.fetch(this.range));
    try {
      const images = await load;
      if (this.load !== load) return;
      this.images = images;
      this.held = false;
      this.lastStep = 0;
      if (this.playing) this.frame = this.range[0];
      this.buildStrip();
      this.draw();
      const next = this.nextShot();
      if (next) this.fetch(this.window(next.frame)).catch(() => {});
    } catch (e) {
      if (this.load === load) this.app.notify(`This part of the clip could not be read. ${e.message}`);
    }
  }

  /** The next shot to review or, once all are reviewed, the next one in time. Null at the end. */
  nextShot() {
    const { shots } = this.app;
    const i = shots.indexOf(this.shot);
    return shots.slice(i + 1).find((s) => !s.reviewed) || shots.slice(0, Math.max(0, i)).find((s) => !s.reviewed) ||
      (i >= 0 && shots[i + 1]) || null;
  }

  /** Chooses the part of the picture to show, in video pixels. */
  layout() {
    if (!this.crop) return;
    const { crop, canvas } = this;
    let view = { ...crop };
    if ($('closeup').checked && this.shot) {
      const p = this.app.papers[this.shot.paper].corners;
      const size = Math.max(...p.map((c) => c[0])) - Math.min(...p.map((c) => c[0]));
      const w = Math.min(crop.w, size * 0.95), h = Math.min(crop.h, w * 0.72);
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      view = { w, h, x: clamp(this.shot.x - w / 2, crop.x, crop.x + crop.w - w), y: clamp(this.shot.y - h / 2, crop.y, crop.y + crop.h - h) };
    }
    this.view = view;
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(canvas.parentElement.clientWidth / view.w, Math.max(300, window.innerHeight - 370) / view.h);
    this.scale = scale;
    canvas.style.width = `${view.w * scale}px`;
    canvas.width = Math.round(view.w * scale * dpr);
    canvas.height = Math.round(view.h * scale * dpr);
  }

  tick(now) {
    if (this.playing && this.images && !document.hidden) {
      const hold = 1000 / this.app.video.fps / Number($('speed').value);
      if (!this.lastStep) this.lastStep = now;
      if (now - this.lastStep >= hold) {
        this.lastStep = now;
        this.frame = this.frame >= this.range[1] ? this.range[0] : this.frame + 1;
        this.draw();
      }
    }
    this.loop = requestAnimationFrame((t) => this.tick(t));
  }

  setPlaying(on) {
    this.playing = on;
    this.lastStep = 0;
    $('play').textContent = on ? 'Pause' : 'Play';
  }

  step(d) {
    this.setPlaying(false);
    this.goTo(Math.min(this.range[1], Math.max(this.range[0], this.frame + d)));
  }

  goTo(frame) { this.frame = frame; this.draw(); }

  draw() {
    const { ctx, view, scale, crop, app, shot } = this;
    if (!view) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, -view.x * scale * dpr, -view.y * scale * dpr);
    const image = this.images?.[this.frame - this.range[0]];
    if (image) ctx.drawImage(image, crop.x, crop.y);
    if (shot) {
      // Hollow until the hit frame, then solid, so the marker lands when the dart does.
      const landed = this.frame >= shot.frame, r = 7 / scale;
      ctx.beginPath(); ctx.arc(shot.x, shot.y, r, 0, 7);
      if (landed) { ctx.fillStyle = BLUE; ctx.globalAlpha = this.held ? 0.5 : 0.85; ctx.fill(); ctx.globalAlpha = 1; }
      ctx.lineWidth = 3.5 / scale; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.lineWidth = 1.5 / scale; ctx.strokeStyle = BLUE; ctx.stroke();
    }
    $('frame-label').textContent = `${app.video.times[this.frame].toFixed(2)} s, frame ${this.frame}${shot?.frame === this.frame ? ' (hit)' : ''}`;
    $('strip').querySelectorAll('button').forEach((b) => b.toggleAttribute('aria-current', Number(b.dataset.frame) === this.frame));
  }

  /** Still close-ups of the frames around the hit. */
  buildStrip() {
    const { shot, images, range, crop, app } = this;
    const mid = shot ? shot.frame : this.center;
    const p = app.papers[shot ? shot.paper : 0].corners;
    const size = (Math.max(...p.map((c) => c[0])) - Math.min(...p.map((c) => c[0]))) * (shot ? 0.45 : 1);
    const at = shot ? [shot.x, shot.y] : [0, 1].map((a) => p.reduce((s, c) => s + c[a], 0) / 4);
    const items = [];
    for (let f = Math.max(range[0], mid - STRIP_BEFORE); f <= Math.min(range[1], mid + STRIP_AFTER); f++) {
      const b = document.createElement('button'), c = document.createElement('canvas');
      c.width = c.height = 120;
      const k = 120 / size;
      const g = c.getContext('2d');
      const image = images[f - range[0]];
      if (image) g.drawImage(image, (crop.x - at[0]) * k + 60, (crop.y - at[1]) * k + 60, crop.w * k, crop.h * k);
      b.append(c);
      b.dataset.frame = f;
      b.setAttribute('aria-label', `Frame ${f}`);
      b.classList.toggle('hit', shot?.frame === f);
      b.onclick = () => { this.setPlaying(false); this.goTo(f); };
      items.push(b);
    }
    $('strip').replaceChildren(...items);
  }

  place(e) {
    if (!this.images) return;
    const r = this.canvas.getBoundingClientRect(), { app, view, scale } = this;
    const x = (e.clientX - r.left) / scale + view.x, y = (e.clientY - r.top) / scale + view.y;
    const paper = app.paperAt(x, y);
    if (paper < 0) {
      app.notify('Markers can only go on the paper.');
      return;
    }
    app.notify('');
    if (!this.shot) {
      this.shot = { frame: this.frame, x, y, paper, confidence: 1, note: '', reviewed: true };
      app.shots.push(this.shot);
    } else Object.assign(this.shot, { x, y, paper, frame: this.frame, note: '' });
    this.dirty = true;
    this.draw();
  }

  commit() {
    if (!this.dirty) return;
    this.dirty = false;
    this.shot.reviewed = true;
    this.app.sortShots();
    this.app.save();
    this.app.updateNav();
    this.buildStrip();
    this.refresh();
    this.draw();
  }

  accept() {
    if (!this.shot) return;
    this.shot.reviewed = true;
    this.app.save();
    const next = this.nextShot();
    if (next) this.select(next); else this.refresh();
  }

  remove() {
    const { shots } = this.app, i = shots.indexOf(this.shot);
    if (i < 0) return;
    const next = this.nextShot() || shots[i - 1];
    shots.splice(i, 1);
    this.app.save();
    this.app.updateNav();
    if (next) this.select(next); else this.browse(this.center);
  }

  key(e) {
    if (this.app.step !== 'review' || !$('busy').hidden || e.target.matches('input, select')) return;
    const onButton = e.target.matches('button');
    const act = {
      ArrowLeft: () => this.step(-1), ArrowRight: () => this.step(1),
      ' ': onButton ? null : () => this.setPlaying(!this.playing),
      Enter: onButton ? null : () => this.accept(),
      Delete: () => this.remove(), Backspace: () => this.remove(),
    }[e.key];
    if (act) { e.preventDefault(); act(); }
  }

  /** Redraws the list, the counts and the timeline. */
  refresh() {
    const { shots, video } = this.app;
    const left = shots.filter((s) => !s.reviewed).length;
    $('review-status').textContent = !shots.length ? 'No shots yet.'
      : left ? `${shots.length} shots found, ${left} left to review.` : `All ${shots.length} shots reviewed.`;
    $('shot-help').textContent = !this.shot
      ? 'No shot is marked here. If you see a dart hit, stop on that frame and click where it landed.'
      : this.shot.note === 'beside'
        ? 'The dart was only seen beside the paper, so this position is a guess. Move the marker, or remove the shot if it missed.'
        : 'If the marker is off, go to the frame of the hit and click the right spot.';
    $('accept').disabled = !this.shot || (this.shot.reviewed && !this.nextShot());
    $('remove').disabled = !this.shot;
    $('to-plot').disabled = !shots.length;
    $('to-plot').classList.toggle('primary', shots.length > 0 && !left);
    $('shot-list').replaceChildren(...shots.map((s, i) => {
      const li = document.createElement('li'), b = document.createElement('button');
      const check = !s.reviewed && s.confidence < 0.5;
      b.innerHTML = `<b>${i + 1}</b><span>${video.times[s.frame].toFixed(2)} s</span><span class="state${check ? ' check' : ''}">${s.reviewed ? 'Reviewed' : check ? 'Check this one' : 'Not reviewed'}</span>`;
      b.toggleAttribute('aria-current', s === this.shot);
      b.onclick = () => this.select(s);
      li.append(b);
      return li;
    }));
    $('shot-list').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
    this.drawTimeline();
  }

  timeX(t, width) { return (t / this.app.video.duration) * width; }

  drawTimeline() {
    const c = $('timeline'), dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = 42;
    const { app } = this, g = c.getContext('2d');
    c.width = w * dpr; c.height = h * dpr;
    g.scale(dpr, dpr);
    const [a, b] = app.range.map((t) => this.timeX(t, w));
    g.fillStyle = '#eef2f4'; g.fillRect(a, 0, b - a, h);
    if (this.center !== null) {
      const x = this.timeX(app.video.times[this.center], w);
      g.fillStyle = '#c3dffa'; g.fillRect(x - 6, 0, 12, h);
    }
    for (const s of app.shots) {
      g.fillStyle = s.reviewed ? '#0a6fcc' : '#55626a';
      g.fillRect(this.timeX(app.video.times[s.frame], w) - 1.5, s === this.shot ? 4 : 12, 3, s === this.shot ? h - 8 : h - 24);
    }
  }
}
