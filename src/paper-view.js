// Step 2: put four corner handles on each paper and give its real size.
import { FramePreview } from './frame-preview.js';
import { LAYOUTS, findMarkers, followMarkers, paperSize, solvePapers, toGray } from './markers.js';
import { drawLoupe, moveView, onResize, watchPinch } from './touch.js';

const $ = (id) => document.getElementById(id);
const NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
const SIZES = [
  ['Letter, upright', 8.5, 11, 'in'], ['Letter, sideways', 11, 8.5, 'in'],
  ['Four letter sheets, 2 by 2', 17, 22, 'in'], ['A4, upright', 21, 29.7, 'cm'], ['A4, sideways', 29.7, 21, 'cm'],
  ['Four A4 sheets, 2 by 2', 42, 59.4, 'cm'],
];
const GRAB = 40; // screen pixels around a handle in which it can be grabbed
const MARKER_FRAMES = 5; // frames whose marker positions are combined

export class PaperView {
  constructor(app) {
    this.app = app;
    this.canvas = $('paper-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.held = null; // [paper, corner] being dragged or last touched
    this.dragging = false;
    this.markers = []; // printed markers found last
    this.preview = new FramePreview(() => this.draw(), (e) => app.notify(`That frame could not be read. ${e.message}`));
    $('paper-frame').oninput = () => { this.showTime(); this.preview.seek(Number($('paper-frame').value)); };
    $('add-paper').onclick = () => { this.addPaper(); this.renderList(); this.draw(); this.app.save(); };
    document.querySelectorAll('[name=paper-mode]').forEach((r) => { r.onchange = () => this.setMode(r.value === 'markers'); });
    $('find-markers').onclick = () => this.findMarkers();
    $('check-line').onchange = (e) => {
      const scale = Number(e.target.value) / this.layout().check;
      if (scale > 0.5 && scale < 1.5) app.settings.printScale = scale;
      this.showMode();
      app.save();
      if (this.markers.length) this.usePapers(); else this.findMarkers();
    };
    this.view = null; // part of the frame that is shown, in video pixels
    this.pan = null;
    watchPinch(this.canvas, {
      start: () => {
        if (this.dragging) { app.papers[this.held[0]].corners[this.held[1]] = this.before; this.dragging = false; }
        this.pan = null;
      },
      change: (from, to, factor) => this.moveView(from, to, factor),
      keeps: (touch) => this.zoomed() || !!this.handleAt(touch),
    });
    this.canvas.onpointerdown = (e) => this.down(e);
    this.canvas.onpointermove = (e) => this.move(e);
    this.canvas.onpointerup = this.canvas.onpointercancel = () => {
      this.pan = null;
      if (!this.dragging) return;
      this.dragging = false; this.app.save(); this.draw();
    };
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', 'Video frame with paper corners. Tab here, then use arrow keys to nudge the last handle.');
    this.canvas.onkeydown = (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!step || !this.held) return;
      e.preventDefault();
      const c = this.app.papers[this.held[0]].corners[this.held[1]];
      this.setCorner(c[0] + step[0], c[1] + step[1]);
      this.app.save();
    };
    onResize(() => { if (this.app.step === 'paper') this.draw(); });
  }

  show() {
    const { app } = this;
    if (!app.papers.length) this.addPaper();
    this.held = null;
    this.pan = null;
    this.view = { x: 0, y: 0, w: app.video.width, h: app.video.height };
    this.markers = [];
    this.showMode();
    this.showResult(app.papers.filter((p) => p.fit).map((p) => ({ ...p.fit, layout: LAYOUTS[p.fit.layout] })));
    $('paper-frame').max = app.video.frameCount - 1;
    $('paper-frame').value = app.video.frameAt(app.range[0]);
    this.showTime();
    this.renderList();
    this.preview.open(app.video, Number($('paper-frame').value));
  }

  hide() { this.preview.close(); this.search = null; }

  /** Layout of the print in use, or the first one if none was found yet. */
  layout() { return LAYOUTS[this.app.papers.find((p) => p.fit)?.fit.layout ?? 0]; }

  setMode(markers) {
    const { app } = this;
    app.settings.markers = markers;
    this.held = null;
    this.markers = [];
    this.search = null;
    this.showMode();
    this.renderList();
    this.draw();
    app.save();
    if (markers) this.findMarkers();
  }

  showMode() {
    const { markers = false, printScale = 1 } = this.app.settings;
    document.querySelector(`[name=paper-mode][value=${markers ? 'markers' : 'hand'}]`).checked = true;
    $('by-hand').hidden = markers;
    $('by-markers').hidden = !markers;
    $('check-line').value = Number((this.layout().check * printScale).toFixed(2));
    $('check-unit').textContent = this.layout().unit;
  }

  /** Looks for printed markers in the current frame and a few after it. */
  async findMarkers() {
    const { app } = this, { video } = app, search = (this.search = {}), seen = new Map();
    const from = Number($('paper-frame').value), to = Math.min(video.frameCount - 1, from + MARKER_FRAMES - 1);
    $('marker-result').textContent = 'Looking for markers…';
    $('find-markers').disabled = true;
    try {
      const { width: w, height: h } = video;
      const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
      let first = null;
      await video.decode(from, to, (frame) => {
        if (this.search !== search) return;
        video.draw(ctx, frame);
        const gray = toGray(ctx.getImageData(0, 0, w, h).data);
        const found = first ? followMarkers(gray, w, h, first) : (first = findMarkers(gray, w, h));
        for (const m of found) seen.set(m.id, [...(seen.get(m.id) || []), m.corners]);
      });
      if (this.search !== search) return;
      const middle = (list) => { const s = list.sort((a, b) => a - b), n = s.length; return (s[(n - 1) >> 1] + s[n >> 1]) / 2; };
      this.markers = [...seen].map(([id, list]) => ({ id, corners: [0, 1, 2, 3].map((i) => [0, 1].map((k) => middle(list.map((c) => c[i][k])))) }));
      this.usePapers();
    } catch (e) {
      if (this.search === search) { $('marker-result').textContent = ''; app.notify(`The markers could not be read. ${e.message}`); }
    } finally { $('find-markers').disabled = false; }
  }

  /** Turns the markers into papers. Papers and shots stay as they are if there are too few markers. */
  usePapers() {
    const { app } = this, solved = solvePapers(this.markers, app.settings.printScale ?? 1).sort((a, b) => a.target - b.target);
    const good = solved.filter((s) => s.corners);
    if (good.length) {
      app.papers = good.map(({ layout, target, corners, found, error }) => {
        const [width, height] = paperSize(layout);
        return { corners, width, height, unit: layout.unit, fit: { layout: LAYOUTS.indexOf(layout), target, found, error } };
      });
      for (const s of app.shots) {
        const k = app.paperAt(s.x, s.y);
        s.paper = k < 0 ? Math.min(s.paper, app.papers.length - 1) : k;
      }
      app.save();
      this.renderList();
    }
    this.showMode();
    this.showResult(solved);
    this.draw();
  }

  showResult(solved) {
    const line = (text, kind) => Object.assign(document.createElement('p'), { textContent: text, className: kind });
    $('marker-result').replaceChildren(...(solved.length ? solved.map(({ layout, target, found, error }) => {
      const name = `Target ${'AB'[target]}`, [width, height] = paperSize(layout);
      if (found < 3) return line(`${name}: only ${found} of 4 markers can be read here, and 3 are needed. Try another frame.`, 'bad');
      const size = `${name}: ${layout.name.toLowerCase()}, ${width} × ${height} ${layout.unit}. ${found} of 4 markers used.`;
      return error > width * 0.01
        ? line(`${size} They are off by about ${error.toFixed(2)} ${layout.unit}, which is a lot. Check the length of the check line, and that the sheets are flat and taped edge to edge.`, 'bad')
        : line(`${size} They fit within about ${error.toFixed(2)} ${layout.unit}.`, 'good');
    }) : [line('No printed markers were found in this frame. Try a frame where they are clear, or mark the paper by hand.', 'bad')]));
  }

  showTime() {
    const text = `${this.app.video.times[Number($('paper-frame').value)].toFixed(2)} s`;
    $('paper-time').textContent = text;
    $('paper-frame').setAttribute('aria-valuetext', text);
  }

  addPaper() {
    const { width: W, height: H } = this.app.video;
    const s = Math.min(W, H) * 0.18, cx = W * (0.5 + 0.06 * this.app.papers.length), cy = H / 2;
    const last = this.app.papers.at(-1) || { width: 8.5, height: 11, unit: 'in' };
    this.app.papers.push({
      corners: [[cx - s, cy - s], [cx + s, cy - s], [cx + s, cy + s], [cx - s, cy + s]],
      width: last.width, height: last.height, unit: last.unit,
    });
  }

  renderList() {
    const { app } = this;
    $('paper-list').replaceChildren(...app.papers.map((p, k) => {
      const box = document.createElement('fieldset');
      box.innerHTML = `<legend>${app.papers.length > 1 ? `Paper ${k + 1}` : 'Paper size'}</legend>
        <label>Size <select><option value="">Custom</option>${SIZES.map((s, i) => `<option value="${i}">${s[0]}</option>`).join('')}</select></label>
        <div class="row"><input type="number" min="0.1" step="0.1" aria-label="Width"> by
        <input type="number" min="0.1" step="0.1" aria-label="Height">
        <select aria-label="Unit"><option>in</option><option>cm</option></select></div>`;
      const [size, unit] = box.querySelectorAll('select');
      const [w, h] = box.querySelectorAll('input');
      const sync = () => {
        w.value = p.width; h.value = p.height; unit.value = p.unit;
        const i = SIZES.findIndex((s) => s[1] === p.width && s[2] === p.height && s[3] === p.unit);
        size.value = i < 0 ? '' : i;
        app.save();
      };
      size.onchange = () => { if (size.value !== '') [, p.width, p.height, p.unit] = SIZES[size.value]; sync(); };
      w.onchange = () => { p.width = Number(w.value); sync(); };
      h.onchange = () => { p.height = Number(h.value); sync(); };
      unit.onchange = () => { p.unit = unit.value; sync(); };
      sync();
      if (app.papers.length > 1) {
        const remove = document.createElement('button');
        remove.textContent = 'Remove this paper';
        remove.onclick = () => {
          if (app.shots.some((s) => s.paper === k) && !confirm('Remove this paper and its shots?')) return;
          app.papers.splice(k, 1);
          app.shots = app.shots.filter((s) => s.paper !== k);
          app.shots.forEach((s) => { if (s.paper > k) s.paper--; });
          this.held = null;
          app.save(); app.updateNav(); this.renderList(); this.draw();
        };
        box.append(remove);
      }
      return box;
    }));
  }

  draw() {
    const { canvas, ctx, app } = this, { image } = this.preview, { width, height } = app.video;
    if (!image) return;
    const dpr = window.devicePixelRatio || 1;
    const room = canvas.parentElement.clientWidth;
    const fit = Math.min(room / width, Math.max(360, window.innerHeight - 210) / height), { view } = this;
    const scale = (this.scale = (fit * width) / view.w);
    canvas.style.width = `${width * fit}px`;
    canvas.width = Math.round(width * fit * dpr);
    canvas.height = Math.round(height * fit * dpr);
    ctx.scale(dpr, dpr);
    const place = ([x, y]) => [(x - view.x) * scale, (y - view.y) * scale];
    ctx.drawImage(image, ...place([0, 0]), width * scale, height * scale);
    for (const m of this.markers) {
      ctx.beginPath();
      m.corners.forEach((c) => ctx.lineTo(...place(c)));
      ctx.closePath();
      ctx.lineWidth = 3; ctx.strokeStyle = '#19b34a'; ctx.stroke();
    }
    app.papers.forEach((p, k) => {
      if (app.settings.markers && !p.fit) return; // the starting box for marking by hand
      const pts = p.corners.map(place);
      ctx.beginPath();
      pts.forEach((q) => ctx.lineTo(...q));
      ctx.closePath();
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgb(255 255 255 / .8)'; ctx.stroke();
      ctx.lineWidth = 2; ctx.strokeStyle = '#0a6fcc'; ctx.stroke();
      if (app.settings.markers) return;
      pts.forEach((q, i) => {
        const on = this.held?.[0] === k && this.held[1] === i;
        ctx.beginPath(); ctx.arc(...q, 9, 0, 7);
        ctx.fillStyle = on ? 'rgb(10 111 204 / .35)' : 'rgb(255 255 255 / .35)'; ctx.fill();
        ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.lineWidth = 2; ctx.strokeStyle = '#0a6fcc'; ctx.stroke();
      });
    });
    if (!this.dragging) return;
    const [k, i] = this.held, point = app.papers[k].corners[i];
    drawLoupe(ctx, { image, area: { x: 0, y: 0, w: width, h: height }, point, at: place(point)[0], width: width * fit,
      zoom: Math.min(12, Math.max(3, scale * 4)), label: NAMES[i] });
  }

  point(e) {
    const r = this.canvas.getBoundingClientRect(), { view, scale } = this;
    return [(e.clientX - r.left) / scale + view.x, (e.clientY - r.top) / scale + view.y];
  }

  zoomed() { return this.view.w < this.app.video.width * 0.999; }

  moveView(from, to, factor) {
    const { width: w, height: h } = this.app.video, whole = { x: 0, y: 0, w, h };
    this.view = moveView(this.view, whole, whole, from, to, factor);
    this.draw();
  }

  /** The handle at a pointer or finger, as [paper, corner], or null. */
  handleAt(e) {
    if (this.app.settings.markers) return null;
    const [x, y] = this.point(e);
    let best = GRAB / this.scale, found = null;
    this.app.papers.forEach((p, k) => p.corners.forEach((c, i) => {
      const d = Math.hypot(c[0] - x, c[1] - y);
      if (d < best) { best = d; found = [k, i]; }
    }));
    return found;
  }

  down(e) {
    const handle = this.handleAt(e);
    if (!handle && !this.zoomed()) return;
    this.canvas.setPointerCapture(e.pointerId);
    if (!handle) { this.pan = [e.clientX, e.clientY]; return; }
    const [x, y] = this.point(e), c = this.app.papers[handle[0]].corners[handle[1]];
    this.held = handle;
    this.dragging = true;
    this.before = c;
    this.offset = [c[0] - x, c[1] - y];
    this.draw();
  }

  move(e) {
    if (this.pan) {
      const share = ([x, y]) => [x / this.canvas.clientWidth, y / this.canvas.clientHeight], now = [e.clientX, e.clientY];
      this.moveView(share(this.pan), share(now), 1);
      this.pan = now;
    }
    if (!this.dragging) return;
    const [x, y] = this.point(e);
    this.setCorner(x + this.offset[0], y + this.offset[1]);
  }

  setCorner(x, y) {
    const { video, papers } = this.app;
    papers[this.held[0]].corners[this.held[1]] = [Math.min(video.width, Math.max(0, x)), Math.min(video.height, Math.max(0, y))];
    this.draw();
  }
}
