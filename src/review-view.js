// Step 4: loop each shot in slow motion, move its marker, remove false hits, add missed ones.
import { cropAround } from './analyze.js';
import { FramePreview } from './frame-preview.js';
import { drawLoupe, isPhone, moveView, onResize, usesFingers, watchPinch } from './touch.js';

const $ = (id) => document.getElementById(id);
const BEFORE = 7, AFTER = 10; // frames shown around a hit
const STRIP_BEFORE = 3, STRIP_AFTER = 5;
const UNSURE = 0.5; // shots with less confidence than this may not be shots at all
const WINDOWS = isPhone ? 2 : 4; // shots whose frames are kept in memory
const GRAB = 16, FINGER_GRAB = 32; // screen pixels around the marker in which a drag moves it instead of the picture
const FLASH = 0.6; // seconds for which a new marker stands out while the whole clip plays
const BLUE = '#0a8cff';

export class ReviewView {
  constructor(app) {
    this.app = app;
    this.canvas = $('review-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.cache = new Map(); // "from-to" -> promise of bitmaps
    // The whole clip, played to look for missed shots. While `clip` is true no shot is selected.
    this.preview = new FramePreview(() => this.clipChanged(), (e) => app.notify(`This part of the clip could not be read. ${e.message}`));
    this.reset();
    $('play').onclick = () => this.toggle();
    $('play-clip').onclick = () => { if (this.clip) this.leaveClip(); else this.playClip(); };
    $('clip-speed').onchange = (e) => { this.preview.speed = Number(e.target.value); };
    $('prev-frame').onclick = () => this.step(-1);
    $('next-frame').onclick = () => this.step(1);
    $('closeup').onchange = () => { this.layout(); this.draw(); };
    $('accept').onclick = () => this.accept();
    $('remove').onclick = () => this.remove();
    $('undo').onclick = () => this.undo();
    watchPinch(this.canvas, {
      start: () => this.dropPress(),
      change: (from, to, factor) => {
        if (!this.view) return;
        this.view = moveView(this.view, this.widest, this.crop, from, to, factor);
        this.scale = this.canvas.clientWidth / this.view.w;
        this.draw();
      },
      keeps: (touch) => !!this.view && (this.view.w < this.crop.w * 0.999 || this.view.h < this.crop.h * 0.999 || this.onMarker(touch, FINGER_GRAB)),
    });
    this.canvas.onpointerdown = (e) => this.down(e);
    this.canvas.onpointermove = (e) => this.move(e);
    this.canvas.onpointerup = (e) => this.up(e);
    this.canvas.onpointercancel = () => { this.press = null; this.held = false; this.commit(); };
    $('timeline').onpointerdown = (e) => { if (this.clip) { $('timeline').setPointerCapture(e.pointerId); this.seekTo(e); } };
    $('timeline').onpointermove = (e) => { if (this.clip && e.buttons & 1) this.seekTo(e); };
    $('timeline').onclick = (e) => {
      if (this.clip) return;
      const r = $('timeline').getBoundingClientRect(), { video, shots } = this.app;
      const x = e.clientX - r.left;
      const near = shots.map((s) => [Math.abs(this.timeX(video.times[s.frame], r.width) - x), s]).sort((a, b) => a[0] - b[0])[0];
      if (near && near[0] < (usesFingers() ? 14 : 6)) this.select(near[1]);
      else this.browse(video.frameAt((x / r.width) * video.duration));
    };
    window.addEventListener('keydown', (e) => this.key(e));
    onResize(() => { if (this.app.step === 'review') { this.layout(); this.draw(); this.drawTimeline(); } });
  }

  reset() {
    this.shot = null;
    this.center = null;
    this.history = []; // changes that can be undone, newest last
    this.clip = false;
    this.clipAt = null; // frame at which the whole clip was left
    this.playing = true;
  }

  show() {
    const { app } = this;
    this.crop = cropAround(app.papers, app.video);
    this.showMode();
    this.clearCache();
    // Removing a paper renumbers the others, so earlier changes no longer fit.
    if (this.papers?.some((p) => !app.papers.includes(p))) this.history = [];
    this.papers = [...app.papers];
    // Nothing after this shot: start again from the first one, so that there is somewhere to go on to.
    if (!app.shots.includes(this.shot) || !this.nextShot()) this.shot = app.shots.find((s) => !s.reviewed) || app.shots[0] || null;
    if (this.shot) this.select(this.shot);
    else this.browse(app.video.frameAt(app.range[0]) + BEFORE);
    this.loop = requestAnimationFrame((t) => this.tick(t));
  }

  hide() {
    cancelAnimationFrame(this.loop);
    this.endClip();
    this.press = null;
    this.held = false;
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
    while (this.cache.size > WINDOWS) {
      const [old, list] = this.cache.entries().next().value;
      this.cache.delete(old);
      this.discard(list);
    }
    return p;
  }

  select(shot) {
    this.endClip();
    this.shot = shot;
    this.setPlaying(true);
    this.open(shot.frame);
  }

  /** Look at a moment that has no shot. */
  browse(frame) {
    this.endClip();
    this.shot = null;
    this.setPlaying(true);
    this.open(frame);
  }

  /** Plays the part of the clip that was searched, from where it was last left. */
  playClip() {
    const { app } = this;
    this.before = this.shot;
    this.shot = this.load = this.images = null;
    this.press = null;
    this.held = false;
    this.clip = true;
    this.setPlaying(false);
    this.showMode();
    this.layout();
    this.frame = this.center = this.clipAt ?? app.video.frameAt(app.range[0]);
    this.preview.open(app.video, this.frame, this.crop);
    this.refresh();
    this.toggle();
  }

  /** Back to the shots, at the one that was open before. */
  leaveClip() {
    const { shots } = this.app;
    const shot = shots.includes(this.before) ? this.before : shots[0];
    if (shot) this.select(shot); else this.browse(this.frame);
  }

  endClip() {
    if (!this.clip) return;
    this.clipAt = this.preview.wanted;
    this.clip = false;
    this.preview.close();
    this.showMode();
  }

  showMode() {
    const { clip } = this;
    $('strip').hidden = $('loop-speed').hidden = $('closeup').parentElement.hidden = clip;
    $('clip-speed').parentElement.hidden = !clip;
    $('play-clip').textContent = clip ? 'Back to shots' : 'Play clip';
    $('review-hint').textContent = clip
      ? 'Drag along the bar to move through the clip.'
      : 'Drag the picture to pan. Pinch it, or hold Ctrl and scroll, to zoom. Each tick on the bar is a shot. To find a missed one, press Play clip or click an empty part of the bar.';
  }

  clipChanged() {
    if (!this.clip) return;
    this.frame = this.center = this.preview.index;
    if (this.playing !== !!this.preview.playing) this.setPlaying(!!this.preview.playing);
    this.draw();
    this.drawTimeline();
  }

  seekTo(e) {
    const r = $('timeline').getBoundingClientRect(), { video } = this.app;
    this.preview.seek(video.frameAt(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * video.duration));
    this.setPlaying(false);
  }

  toggle() {
    if (!this.clip) return this.setPlaying(!this.playing);
    if (this.preview.playing) return this.preview.pause();
    const { video, range } = this.app, [first, end] = range.map((t) => video.frameAt(t));
    this.preview.play(first, this.preview.wanted > end ? video.frameCount - 1 : end);
  }

  async open(center) {
    this.center = center;
    this.press = null;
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
    this.view = this.widest = view;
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
    if (this.clip) {
      this.preview.seek(Math.min(this.app.video.frameCount - 1, Math.max(0, this.preview.wanted + d)));
      return this.setPlaying(false);
    }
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
    const image = this.clip ? this.preview.image : this.images?.[this.frame - this.range[0]];
    if (image) ctx.drawImage(image, crop.x, crop.y, crop.w, crop.h);
    if (this.clip) this.drawLanded();
    if (shot) {
      // Hollow until the hit frame, then solid, so the marker lands when the dart does.
      const landed = this.frame >= shot.frame, r = 7 / scale;
      ctx.beginPath(); ctx.arc(shot.x, shot.y, r, 0, 7);
      if (landed) { ctx.fillStyle = BLUE; ctx.globalAlpha = this.held ? 0.5 : 0.85; ctx.fill(); ctx.globalAlpha = 1; }
      ctx.lineWidth = 3.5 / scale; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.lineWidth = 1.5 / scale; ctx.strokeStyle = BLUE; ctx.stroke();
    }
    if (this.press?.grab && this.held && image) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawLoupe(ctx, { image, area: crop, point: [shot.x, shot.y], at: (shot.x - view.x) * scale, width: view.w * scale, zoom: scale * 2.5 });
    }
    $('frame-label').textContent = `${app.video.times[this.frame].toFixed(2)} s, frame ${this.frame}${shot?.frame === this.frame ? ' (hit)' : ''}`;
    $('strip').querySelectorAll('button').forEach((b) => b.toggleAttribute('aria-current', Number(b.dataset.frame) === this.frame));
  }

  /** While the whole clip plays, each shot gets its marker when it lands. */
  drawLanded() {
    const { ctx, scale, app: { shots, video } } = this;
    for (const s of shots) {
      const age = video.times[this.frame] - video.times[s.frame];
      if (age < 0) continue;
      const fresh = age < FLASH;
      ctx.beginPath(); ctx.arc(s.x, s.y, (fresh ? 9 : 5) / scale, 0, 7);
      if (fresh) { ctx.fillStyle = BLUE; ctx.fill(); }
      ctx.lineWidth = 3.5 / scale; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.lineWidth = 1.5 / scale; ctx.strokeStyle = BLUE; ctx.stroke();
    }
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

  /** Position of the pointer in video pixels. */
  point(e) {
    const r = this.canvas.getBoundingClientRect(), { view, scale } = this;
    return [(e.clientX - r.left) / scale + view.x, (e.clientY - r.top) / scale + view.y];
  }

  onMarker(e, reach) {
    const [x, y] = this.point(e), { shot } = this;
    return !!shot && Math.hypot(shot.x - x, shot.y - y) * this.scale < reach;
  }

  /** Forgets what one finger began, because a second one came down to zoom. */
  dropPress() {
    this.press = null;
    this.held = false;
    if (!this.dirty) return;
    Object.assign(this.shot, this.history.pop().was);
    this.dirty = false;
  }

  /** A click places the marker. A drag moves the marker if it starts on it, and pans the picture if not. */
  down(e) {
    if (e.button || this.press) return;
    if (this.clip) {
      if (this.preview.playing) return this.preview.pause();
      if (this.preview.index !== this.preview.wanted) return; // still on the way to that frame
    } else if (!this.images) return;
    this.canvas.setPointerCapture(e.pointerId);
    const [x, y] = this.point(e), { shot, view } = this;
    const onMarker = this.onMarker(e, e.pointerType === 'touch' ? FINGER_GRAB : GRAB);
    this.press = {
      id: e.pointerId, x: e.clientX, y: e.clientY, frame: this.frame, view: { ...view },
      grab: onMarker ? [shot.x - x, shot.y - y] : null, moved: false,
    };
  }

  move(e) {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 8 : 4)) return;
    if (p.grab) {
      if (!p.moved) { this.setPlaying(false); this.frame = p.frame; this.held = true; }
      const [x, y] = this.point(e);
      this.place(x + p.grab[0], y + p.grab[1]);
    } else {
      const { crop, view } = this, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      view.x = clamp(p.view.x - dx / this.scale, crop.x, crop.x + crop.w - view.w);
      view.y = clamp(p.view.y - dy / this.scale, crop.y, crop.y + crop.h - view.h);
      this.draw();
    }
    p.moved = true;
  }

  up(e) {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    this.press = null;
    this.held = false;
    if (!p.moved) {
      if (!this.clip) { this.setPlaying(false); this.frame = p.frame; }
      this.place(...this.point(e));
    }
    this.commit();
  }

  place(x, y) {
    const { app } = this;
    const paper = app.paperAt(x, y);
    if (paper < 0) {
      app.notify('Markers can only go on the paper.');
      return;
    }
    app.notify('');
    if (!this.shot) {
      this.shot = { frame: this.frame, x, y, paper, confidence: 1, note: '', reviewed: true };
      app.shots.push(this.shot);
      this.history.push({ type: 'add', shot: this.shot });
    } else {
      if (!this.dirty) {
        const { x: oldX, y: oldY, paper: oldPaper, frame, note, reviewed } = this.shot;
        this.history.push({ type: 'move', shot: this.shot, was: { x: oldX, y: oldY, paper: oldPaper, frame, note, reviewed } });
      }
      Object.assign(this.shot, { x, y, paper, frame: this.frame, note: '' });
    }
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
    if (this.clip) return this.select(this.shot); // check the new shot in slow motion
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
    this.history.push({ type: 'remove', shot: this.shot });
    shots.splice(i, 1);
    this.app.save();
    this.app.updateNav();
    if (next) this.select(next); else this.browse(this.center);
  }

  /** Takes back the last marker that was moved, added or removed. */
  undo() {
    if (this.press) return;
    const change = this.history.pop();
    if (!change) return;
    const { app } = this, { type, shot, was } = change;
    if (type === 'move') Object.assign(shot, was);
    else if (type === 'remove') app.shots.push(shot);
    else app.shots.splice(app.shots.indexOf(shot), 1);
    app.sortShots();
    app.save();
    app.updateNav();
    if (type === 'add') this.browse(shot.frame); else this.select(shot);
  }

  key(e) {
    if (this.app.step !== 'review' || !$('busy').hidden || e.target.matches('input, select')) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); return this.undo(); }
    const onButton = e.target.matches('button');
    const act = {
      ArrowLeft: () => this.step(-1), ArrowRight: () => this.step(1),
      ' ': onButton ? null : () => this.toggle(),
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
    $('shot-help').textContent = this.clip
      ? 'Each marker appears as its shot lands. If a dart hits without one, pause, go back to the frame of the hit, and click where it landed.'
      : !this.shot
      ? 'No shot is marked here. If you see a dart hit, stop on that frame and click where it landed.'
      : this.shot.note === 'beside'
        ? 'The dart was only seen beside the paper, so this position is a guess. Move the marker, or remove the shot if it missed.'
        : 'If the marker is off, go to the frame of the hit and click the right spot.';
    $('accept').disabled = !this.shot || (this.shot.reviewed && !this.nextShot());
    $('remove').disabled = !this.shot;
    $('undo').disabled = !this.history.length;
    $('to-plot').disabled = !shots.length;
    $('to-plot').classList.toggle('primary', shots.length > 0 && !left);
    $('shot-list').replaceChildren(...shots.map((s, i) => {
      const li = document.createElement('li'), b = document.createElement('button');
      const check = !s.reviewed && s.confidence < UNSURE;
      b.innerHTML = `<b>${i + 1}</b><span>${video.times[s.frame].toFixed(2)} s</span><span class="state${check ? ' check' : ''}">${s.reviewed ? 'Reviewed' : check ? 'Check this one' : 'Not reviewed'}</span>`;
      b.toggleAttribute('aria-current', s === this.shot);
      b.onclick = () => this.select(s);
      li.append(b);
      return li;
    }));
    // Scrolls the list only, not the page, which would jump away from the picture on a phone.
    const list = $('shot-list'), item = list.querySelector('[aria-current]');
    if (item) {
      const a = item.getBoundingClientRect(), b = list.getBoundingClientRect();
      list.scrollTop += Math.min(0, a.top - b.top) + Math.max(0, a.bottom - b.bottom);
    }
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
      if (this.clip) { g.fillStyle = '#1b2327'; g.fillRect(x - 1, 0, 2, h); }
      else { g.fillStyle = '#c3dffa'; g.fillRect(x - 6, 0, 12, h); }
    }
    for (const s of app.shots) {
      g.fillStyle = s.reviewed ? '#0a6fcc' : '#55626a';
      g.fillRect(this.timeX(app.video.times[s.frame], w) - 1.5, s === this.shot ? 4 : 12, 3, s === this.shot ? h - 8 : h - 24);
    }
  }
}
