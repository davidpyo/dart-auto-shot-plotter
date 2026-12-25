// Step 5: the annotated picture and its export.
import { cropAround } from './analyze.js';
import { drawPlot, plotData, toCsv } from './plot.js';

const $ = (id) => document.getElementById(id);

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export class PlotView {
  constructor(app) {
    this.app = app;
    this.canvas = $('plot-canvas');
    $('plot-title').oninput = (e) => { app.title = e.target.value; app.save(); this.draw(); };
    for (const id of ['plot-style', 'plot-numbers', 'plot-stats', 'plot-circles']) $(id).onchange = () => this.draw();
    const name = () => `${(app.title || 'shots').replace(/[^\w.-]+/g, '_')}_shot_plot`;
    $('save-png').onclick = () => this.canvas.toBlob((b) => download(b, `${name()}.png`), 'image/png');
    $('save-csv').onclick = () => download(new Blob([toCsv(this.data, app.video.times)], { type: 'text/csv' }), `${name()}.csv`);
  }

  async show() {
    const { app } = this, { video } = app;
    $('plot-title').value = app.title;
    this.still = null;
    const crop = cropAround(app.papers, video, 0.12);
    const at = video.frameAt(app.range[0]);
    try {
      const [bitmap] = await video.bitmaps(at, at, crop);
      const ctx = new OffscreenCanvas(crop.w, crop.h).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      this.still = { crop, image: ctx.getImageData(0, 0, crop.w, crop.h) };
      this.data = plotData(app.papers, app.shots);
      this.draw();
      this.statistics();
      this.table();
    } catch (e) { app.notify(`The plot could not be drawn. ${e.message}`); }
  }

  draw() {
    if (!this.still) return;
    drawPlot(this.canvas, this.data, this.still, {
      title: this.app.title.trim(), style: $('plot-style').value,
      numbers: $('plot-numbers').checked, stats: $('plot-stats').checked, circles: $('plot-circles').checked,
    });
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', `Shot plot with ${this.app.shots.length} shots. The table lists each position.`);
  }

  statistics() {
    $('plot-statistics').innerHTML = this.data.map(({ paper, stats, outliers }, k) => {
      const len = (v) => (v === null ? 'needs 3 shots' : `${v.toFixed(1)} ${paper.unit}`);
      const left = outliers ? [['Left out as outliers', outliers]] : [];
      const rows = !stats ? [['Shots', 0], ...left] : [
        ['Shots', stats.count], ...left,
        ['Width', len(stats.width)], ['Height', len(stats.height)], ['Widest gap', len(stats.extremeSpread)],
        ['Average distance from center', len(stats.meanRadius)],
        ['Standard deviation radius', len(stats.sdRadius)],
        ['50% CEP radius', len(stats.cep50)], ['95% CEP radius', len(stats.cep95)],
      ];
      return `<table><caption>${this.data.length > 1 ? `Paper ${k + 1} group` : 'Group'}</caption><tbody>${
        rows.map(([name, value]) => `<tr><th scope="row">${name}</th><td>${value}</td></tr>`).join('')}</tbody></table>`;
    }).join('');
  }

  /** Leaves a shot out of the statistics, or counts it again. */
  setOutlier(number, on) {
    const { app } = this;
    app.shots[number - 1].outlier = on;
    app.save();
    this.data = plotData(app.papers, app.shots);
    this.draw();
    this.statistics();
  }

  table() {
    const several = this.data.length > 1;
    const rows = this.data.flatMap((d, k) => d.shots.map((s) => ({ s, k, u: d.paper.unit }))).sort((a, b) => a.s.number - b.s.number);
    $('plot-table').innerHTML = `<table><thead><tr><th>Shot</th>${several ? '<th>Paper</th>' : ''}<th>From left</th><th>From top</th><th>Outlier</th></tr></thead><tbody>${
      rows.map(({ s, k, u }) => `<tr${s.outlier ? ' class="outlier"' : ''}><td>${s.number}</td>${several ? `<td>${k + 1}</td>` : ''}<td>${s.at[0].toFixed(1)} ${u}</td><td>${s.at[1].toFixed(1)} ${u}</td><td><input type="checkbox" value="${s.number}" aria-label="Leave out shot ${s.number} as an outlier"${s.outlier ? ' checked' : ''}></td></tr>`).join('')
    }</tbody></table>`;
    $('plot-table').querySelectorAll('input').forEach((box) => {
      box.onchange = () => {
        box.closest('tr').classList.toggle('outlier', box.checked);
        this.setOutlier(Number(box.value), box.checked);
      };
    });
  }
}
