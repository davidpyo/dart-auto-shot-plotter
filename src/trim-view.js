// Step 3: play the clip and choose the part to search.
import { FramePreview } from './frame-preview.js';
import { onResize } from './touch.js';

const $ = (id) => document.getElementById(id);
const SHORTEST = 0.1; // seconds between the start and end markers

export class TrimView {
  constructor(app) {
    this.app = app;
    this.canvas = $('trim-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.preview = new FramePreview(() => this.draw(), (e) => app.notify(`This part of the clip could not be read. ${e.message}`));
    $('trim-play').onclick = () => this.toggle();
    $('trim-prev').onclick = () => this.step(-1);
    $('trim-next').onclick = () => this.step(1);
    for (const [id, k] of [['start-here', 0], ['end-here', 1]])
      $(id).onclick = () => { this.setMarker(k, this.now()); app.save(); };
    for (const [id, k] of [['range-from', 0], ['range-to', 1]])
      $(id).onchange = (e) => { this.setMarker(k, Number(e.target.value) || 0); app.save(); };
    $('trim-all').onclick = () => { app.range = [0, app.video.duration]; this.drawRange(); app.save(); };
    $('sensitivity').onchange = (e) => { app.settings.sensitivity = Number(e.target.value); app.save(); };
    $('approach').onchange = (e) => { app.settings.approach = e.target.value; app.save(); };

    const bar = $('trim-bar');
    bar.onpointerdown = (e) => {
      const marker = e.target.closest('.marker');
      this.held = marker ? Number(marker.dataset.k) : 'position';
      bar.setPointerCapture(e.pointerId);
      e.preventDefault(); // no text selection
      marker?.focus();
      if (!marker) { this.offset = 0; return this.drag(e); }
      // Keep the distance to the pointer, so that a click alone does not move the marker.
      const r = bar.getBoundingClientRect();
      this.offset = r.left + (app.range[this.held] / app.video.duration) * r.width - e.clientX;
    };
    bar.onpointermove = (e) => { if (this.held !== null) this.drag(e); };
    bar.onpointerup = bar.onpointercancel = () => {
      if (this.held !== null && this.held !== 'position') app.save();
      this.held = null;
    };
    this.held = null;
    bar.querySelectorAll('.marker').forEach((m) => {
      m.onkeydown = (e) => {
        const d = { ArrowLeft: -1, ArrowRight: 1, PageDown: -30, PageUp: 30 }[e.key];
        if (!d) return;
        e.preventDefault(); e.stopPropagation();
        const k = Number(m.dataset.k), { video } = app;
        const f = Math.max(0, Math.min(video.frameCount - 1, video.frameAt(app.range[k]) + d));
        this.dragMarker(k, video.times[f]);
        app.save();
      };
    });
    window.addEventListener('keydown', (e) => {
      if (app.step !== 'trim' || !$('busy').hidden || e.target.matches('input, select, summary')) return;
      if (e.key === ' ' && e.target.matches('button')) return;
      const act = { ' ': () => this.toggle(), ArrowLeft: () => this.step(-1), ArrowRight: () => this.step(1) }[e.key];
      if (act) { e.preventDefault(); act(); }
    });
    onResize(() => { if (app.step === 'trim') this.draw(); });
  }

  show() {
    const { app } = this;
    $('sensitivity').value = app.settings.sensitivity;
    $('approach').value = app.settings.approach;
    this.drawRange();
    this.preview.open(app.video, app.video.frameAt(app.range[0]));
    this.draw();
  }

  hide() { this.preview.close(); }

  now() { return this.app.video.times[this.preview.wanted]; }

  toggle() { if (this.preview.playing) this.preview.pause(); else this.preview.play(); }

  step(d) { this.preview.seek(Math.max(0, Math.min(this.app.video.frameCount - 1, this.preview.wanted + d))); this.drawPosition(); }

  /** Puts a marker at a time. If it passes the other marker, that one goes back to its end of the clip. */
  setMarker(k, time) {
    const { range, video } = this.app;
    range[k] = Math.min(video.duration, Math.max(0, time));
    if (range[1] - range[0] < SHORTEST) range[1 - k] = k ? 0 : video.duration;
    if (range[1] - range[0] < SHORTEST) range[k] = k ? video.duration : 0;
    this.drawRange();
  }

  /** Moves a marker by hand. It stops at the other marker, and the picture follows it. */
  dragMarker(k, time) {
    const { range, video } = this.app;
    range[k] = k ? Math.min(video.duration, Math.max(range[0] + SHORTEST, time)) : Math.max(0, Math.min(range[1] - SHORTEST, time));
    this.drawRange();
    this.preview.seek(video.frameAt(range[k]));
    this.drawPosition();
  }

  drag(e) {
    const r = $('trim-bar').getBoundingClientRect(), { video } = this.app;
    const time = Math.max(0, Math.min(1, (e.clientX + this.offset - r.left) / r.width)) * video.duration;
    if (this.held !== 'position') return this.dragMarker(this.held, time);
    this.preview.seek(video.frameAt(time));
    this.drawPosition();
  }

  drawRange() {
    const { range: [a, b], video } = this.app, bar = $('trim-bar');
    bar.style.setProperty('--from', a / video.duration);
    bar.style.setProperty('--to', b / video.duration);
    bar.querySelectorAll('.marker').forEach((m) => {
      const t = this.app.range[m.dataset.k];
      m.setAttribute('aria-valuemin', 0);
      m.setAttribute('aria-valuemax', video.duration.toFixed(2));
      m.setAttribute('aria-valuenow', t.toFixed(2));
      m.setAttribute('aria-valuetext', `${t.toFixed(2)} seconds`);
    });
    $('range-from').value = a.toFixed(1);
    $('range-to').value = b.toFixed(1);
    $('trim-summary').textContent = b - a > video.duration - 0.05
      ? `The whole clip will be searched (${video.duration.toFixed(1)} s).`
      : `${(b - a).toFixed(1)} of ${video.duration.toFixed(1)} s will be searched.`;
  }

  drawPosition() {
    const { video } = this.app;
    $('trim-bar').style.setProperty('--at', this.now() / video.duration);
    $('trim-time').textContent = `${this.now().toFixed(2)} of ${video.duration.toFixed(2)} s`;
    $('trim-play').textContent = this.preview.playing ? 'Pause' : 'Play';
  }

  draw() {
    const { canvas, ctx, app: { video } } = this, { image } = this.preview;
    this.drawPosition();
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(canvas.parentElement.clientWidth / video.width, Math.max(300, window.innerHeight - 280) / video.height);
    const w = Math.round(video.width * scale * dpr), h = Math.round(video.height * scale * dpr);
    canvas.style.width = `${video.width * scale}px`;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (image) ctx.drawImage(image, 0, 0, w, h);
    else ctx.clearRect(0, 0, w, h);
  }
}
