// Step 2: put four corner handles on each paper and give its real size.
const $ = (id) => document.getElementById(id);
const NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
const SIZES = [
  ['Letter, upright', 8.5, 11, 'in'], ['Letter, sideways', 11, 8.5, 'in'],
  ['Four letter sheets, 2 by 2', 17, 22, 'in'], ['A4, upright', 21, 29.7, 'cm'], ['A4, sideways', 29.7, 21, 'cm'],
  ['Four A4 sheets, 2 by 2', 42, 59.4, 'cm'],
];
const LOUPE = 75;

export class PaperView {
  constructor(app) {
    this.app = app;
    this.canvas = $('paper-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.image = null;
    this.held = null; // [paper, corner] being dragged or last touched
    this.dragging = false;
    this.request = 0;
    $('paper-frame').oninput = () => this.loadFrame();
    $('add-paper').onclick = () => { this.addPaper(); this.renderList(); this.draw(); this.app.save(); };
    for (const [id, k] of [['range-from', 0], ['range-to', 1]])
      $(id).onchange = (e) => {
        const v = Math.min(this.app.video.duration, Math.max(0, Number(e.target.value) || 0));
        this.app.range[k] = v; e.target.value = v.toFixed(1); this.app.save();
      };
    $('sensitivity').onchange = (e) => { app.settings.sensitivity = Number(e.target.value); app.save(); };
    $('approach').onchange = (e) => { app.settings.approach = e.target.value; app.save(); };
    this.canvas.onpointerdown = (e) => this.down(e);
    this.canvas.onpointermove = (e) => this.move(e);
    this.canvas.onpointerup = this.canvas.onpointercancel = () => {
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
    window.addEventListener('resize', () => { if (this.app.step === 'paper') this.draw(); });
  }

  show() {
    const { app } = this;
    if (!app.papers.length) this.addPaper();
    this.held = null;
    $('paper-frame').max = app.video.frameCount - 1;
    $('paper-frame').value = app.video.frameAt(app.range[0]);
    $('range-from').value = app.range[0].toFixed(1);
    $('range-to').value = app.range[1].toFixed(1);
    $('sensitivity').value = app.settings.sensitivity;
    $('approach').value = app.settings.approach;
    this.renderList();
    this.loadFrame();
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

  async loadFrame() {
    const id = ++this.request, i = Number($('paper-frame').value), { video } = this.app;
    try {
      const [image] = await video.bitmaps(i, i, { x: 0, y: 0, w: video.width, h: video.height });
      if (id !== this.request) return image.close();
      this.image?.close();
      this.image = image;
      this.draw();
    } catch (e) { this.app.notify(`That frame could not be read. ${e.message}`); }
  }

  draw() {
    const { image, canvas, ctx, app } = this;
    if (!image) return;
    const dpr = window.devicePixelRatio || 1;
    const room = canvas.parentElement.clientWidth;
    const scale = Math.min(room / image.width, Math.max(360, window.innerHeight - 170) / image.height);
    canvas.style.width = `${image.width * scale}px`;
    canvas.width = Math.round(image.width * scale * dpr);
    canvas.height = Math.round(image.height * scale * dpr);
    this.scale = scale;
    ctx.scale(dpr, dpr);
    ctx.drawImage(image, 0, 0, image.width * scale, image.height * scale);
    app.papers.forEach((p, k) => {
      const pts = p.corners.map((c) => [c[0] * scale, c[1] * scale]);
      ctx.beginPath();
      pts.forEach((q) => ctx.lineTo(...q));
      ctx.closePath();
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgb(255 255 255 / .8)'; ctx.stroke();
      ctx.lineWidth = 2; ctx.strokeStyle = '#0a6fcc'; ctx.stroke();
      pts.forEach((q, i) => {
        const on = this.held?.[0] === k && this.held[1] === i;
        ctx.beginPath(); ctx.arc(...q, 9, 0, 7);
        ctx.fillStyle = on ? 'rgb(10 111 204 / .35)' : 'rgb(255 255 255 / .35)'; ctx.fill();
        ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.lineWidth = 2; ctx.strokeStyle = '#0a6fcc'; ctx.stroke();
      });
    });
    if (this.dragging) this.drawLoupe();
  }

  drawLoupe() {
    const { ctx, scale, image, canvas } = this;
    const [k, i] = this.held, [x, y] = this.app.papers[k].corners[i];
    const w = canvas.width / (window.devicePixelRatio || 1);
    const cx = x * scale > w / 2 ? LOUPE + 10 : w - LOUPE - 10, cy = LOUPE + 10, zoom = Math.max(3, scale * 4);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, LOUPE, 0, 7); ctx.clip();
    ctx.fillStyle = '#20272b'; ctx.fill();
    ctx.drawImage(image, cx - x * zoom, cy - y * zoom, image.width * zoom, image.height * zoom);
    ctx.lineWidth = 1; ctx.strokeStyle = '#0a6fcc';
    ctx.beginPath(); ctx.moveTo(cx - LOUPE, cy); ctx.lineTo(cx + LOUPE, cy); ctx.moveTo(cx, cy - LOUPE); ctx.lineTo(cx, cy + LOUPE); ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.arc(cx, cy, LOUPE, 0, 7); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.font = '600 13px system-ui'; ctx.textAlign = 'center';
    ctx.lineWidth = 4; ctx.strokeText(NAMES[i], cx, cy + LOUPE - 12);
    ctx.fillStyle = '#1b2226'; ctx.fillText(NAMES[i], cx, cy + LOUPE - 12);
  }

  point(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / this.scale, (e.clientY - r.top) / this.scale];
  }

  down(e) {
    const [x, y] = this.point(e);
    let best = 40 / this.scale;
    this.app.papers.forEach((p, k) => p.corners.forEach((c, i) => {
      const d = Math.hypot(c[0] - x, c[1] - y);
      if (d < best) { best = d; this.held = [k, i]; this.dragging = true; this.offset = [c[0] - x, c[1] - y]; }
    }));
    if (this.dragging) { this.canvas.setPointerCapture(e.pointerId); this.draw(); }
  }

  move(e) {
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
