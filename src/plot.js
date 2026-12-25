// Draws the finished shot plot.
import { groupStats, homography, paperHomography, project } from './geometry.js';

const MARK = '#0a7be0';
const INK = '#1b2226', SOFT = '#55626a', FONT = 'system-ui, sans-serif';

/** Shots with their number and position on the paper, grouped by paper. Outliers are listed but not counted. */
export function plotData(papers, shots) {
  return papers.map((paper, k) => {
    const H = paperHomography(paper.corners, paper.width, paper.height);
    const list = shots.map((s, i) => ({ ...s, number: i + 1 })).filter((s) => s.paper === k)
      .map((s) => ({ ...s, at: project(H, [s.x, s.y]) }));
    const counted = list.filter((s) => !s.outlier);
    return { paper, shots: list, outliers: list.length - counted.length, stats: groupStats(counted.map((s) => s.at)) };
  });
}

/** "1.2 in right and 0.4 in above" the middle of the paper. */
export function describeCenter({ paper, stats }) {
  const dx = stats.center[0] - paper.width / 2, dy = stats.center[1] - paper.height / 2;
  return `${Math.abs(dx).toFixed(1)} ${paper.unit} ${dx < 0 ? 'left' : 'right'} and ${Math.abs(dy).toFixed(1)} ${paper.unit} ${dy < 0 ? 'above' : 'below'}`;
}

/** Undoes the camera angle: samples `still` so the paper fills a w by h image. */
function straighten(still, crop, corners, w, h) {
  const H = homography([[0, 0], [w, 0], [w, h], [0, h]], corners.map(([x, y]) => [x - crop.x, y - crop.y]));
  const src = still.data, W = still.width, maxX = still.width - 1.001, maxY = still.height - 1.001;
  const out = new ImageData(w, h);
  for (let y = 0, o = 0; y < h; y++)
    for (let x = 0; x < w; x++, o += 4) {
      let [u, v] = project(H, [x + 0.5, y + 0.5]);
      u = Math.min(maxX, Math.max(0, u - 0.5)); v = Math.min(maxY, Math.max(0, v - 0.5));
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, p = (y0 * W + x0) * 4;
      for (let c = 0; c < 3; c++)
        out.data[o + c] = (src[p + c] * (1 - fx) + src[p + 4 + c] * fx) * (1 - fy) +
          (src[p + W * 4 + c] * (1 - fx) + src[p + W * 4 + 4 + c] * fx) * fy;
      out.data[o + 3] = 255;
    }
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d').putImageData(out, 0, 0);
  return canvas;
}

function marker(g, x, y, number, r, outlier) {
  if (outlier) { // hollow, so it reads as left out
    g.beginPath(); g.arc(x, y, r - 1, 0, 7);
    g.fillStyle = 'rgb(255 255 255 / .55)'; g.fill();
    g.lineWidth = 1.5; g.strokeStyle = SOFT; g.setLineDash([4, 3]); g.stroke(); g.setLineDash([]);
    if (!number) return;
    g.fillStyle = SOFT; g.font = `600 ${Math.round(r * 1.1)}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(number, x, y + 1);
    return;
  }
  g.beginPath(); g.arc(x, y, r, 0, 7);
  g.fillStyle = MARK; g.fill();
  g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
  if (!number) return;
  g.fillStyle = '#fff'; g.font = `700 ${Math.round(r * 1.1)}px ${FONT}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(number, x, y + 1);
}

function plainPaper(g, x0, y0, w, h, paper) {
  g.fillStyle = '#fff'; g.fillRect(x0, y0, w, h);
  const step = paper.unit === 'cm' ? 5 : 1, k = w / paper.width;
  g.lineWidth = 1; g.strokeStyle = '#e1e6e9'; g.beginPath();
  for (let d = 0; d <= paper.width / 2; d += step)
    for (const x of [x0 + w / 2 - d * k, x0 + w / 2 + d * k]) { g.moveTo(x, y0); g.lineTo(x, y0 + h); }
  for (let d = 0; d <= paper.height / 2; d += step)
    for (const y of [y0 + h / 2 - d * k, y0 + h / 2 + d * k]) { g.moveTo(x0, y); g.lineTo(x0 + w, y); }
  g.stroke();
}

/**
 * @param canvas target canvas
 * @param data result of plotData
 * @param still { image: ImageData, crop } an unmarked view of the papers
 * @param options { title, style: 'photo' | 'plain' | 'camera', numbers, stats, circles }
 */
export function drawPlot(canvas, data, still, options) {
  const pad = 40, gap = 40, top = options.title ? 84 : pad;
  const line = 27, textHeight = options.stats ? line * 5 + 16 : 0;
  const caption = data.length > 1 ? 34 : 0;
  const camera = options.style === 'camera';
  const g = canvas.getContext('2d');
  let panels;
  if (camera) {
    const k = Math.min(3, 1000 / Math.max(still.crop.w, still.crop.h));
    panels = [{ w: Math.round(still.crop.w * k), h: Math.round(still.crop.h * k), k }];
  } else {
    const longest = Math.max(...data.map((d) => Math.max(d.paper.width, d.paper.height) / (d.paper.unit === 'cm' ? 2.54 : 1)));
    panels = data.map((d) => { // one scale for every paper, so groups can be compared
      const k = 1000 / longest / (d.paper.unit === 'cm' ? 2.54 : 1);
      return { w: Math.round(d.paper.width * k), h: Math.round(d.paper.height * k), k };
    });
  }
  // Wide enough for the text under each panel.
  const cols = panels.map((p) => Math.max(p.w, camera ? 0 : 500));
  const height = Math.max(...panels.map((p) => p.h));
  const textBlocks = camera ? data.length : 1;
  canvas.width = Math.max(520, cols.reduce((a, b) => a + b, 0) + gap * (cols.length - 1) + pad * 2);
  canvas.height = top + caption + height + (textHeight + (camera && data.length > 1 ? caption : 0)) * textBlocks + pad;
  g.fillStyle = '#f3f5f6'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  if (options.title) {
    let size = 32;
    do g.font = `700 ${size--}px ${FONT}`; while (size > 14 && g.measureText(options.title).width > canvas.width - pad * 2);
    g.fillStyle = INK; g.fillText(options.title, pad, 54);
  }

  const writeStats = (d, x, y) => {
    g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = `19px ${FONT}`;
    const { stats, paper } = d, u = paper.unit;
    const left = d.outliers ? `, ${d.outliers} left out as ${d.outliers === 1 ? 'an outlier' : 'outliers'}` : '';
    const lines = !stats ? [`No shots${left}`] : [
      `${stats.count} ${stats.count === 1 ? 'shot' : 'shots'}${left}`,
      `Group center ${describeCenter(d)} the middle`,
      ...(stats.count > 1 ? [`Size ${stats.width.toFixed(1)} by ${stats.height.toFixed(1)} ${u}, widest gap ${stats.extremeSpread.toFixed(1)} ${u}`] : []),
      ...(stats.count > 1 ? [`Average ${stats.meanRadius.toFixed(1)} ${u} from center${stats.sdRadius === null ? '' : `, SD radius ${stats.sdRadius.toFixed(1)} ${u}`}`] : []),
      ...(stats.cep95 === null ? [] : [options.circles
        ? `95% CEP ${stats.cep95.toFixed(1)} ${u} (solid circle), 50% ${stats.cep50.toFixed(1)} ${u} (dashed)`
        : `95% CEP ${stats.cep95.toFixed(1)} ${u}, 50% CEP ${stats.cep50.toFixed(1)} ${u}`]),
    ];
    lines.forEach((t, i) => { g.fillStyle = i ? SOFT : INK; g.fillText(t, x, y + line * (i + 1)); });
  };
  /** 50% and 95% circles around the group center. `at` maps paper units to the canvas. */
  const circles = ({ stats }, at, [x, y, w, h]) => {
    if (!options.circles || !stats || stats.cep95 === null) return;
    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    for (const [radius, dash] of [[stats.cep95, []], [stats.cep50, [12, 9]]]) {
      g.beginPath();
      for (let i = 0; i < 90; i++) {
        const a = (i * Math.PI) / 45;
        g.lineTo(...at([stats.center[0] + radius * Math.cos(a), stats.center[1] + radius * Math.sin(a)]));
      }
      g.closePath();
      g.setLineDash(dash);
      for (const [width, color] of [[5, 'rgb(255 255 255 / .8)'], [2.5, INK]]) { g.lineWidth = width; g.strokeStyle = color; g.stroke(); }
    }
    g.restore();
  };
  const centerMark = (x, y) => {
    for (const [width, color] of [[6, '#fff'], [2.5, INK]]) {
      g.lineWidth = width; g.strokeStyle = color; g.beginPath();
      g.moveTo(x - 12, y); g.lineTo(x + 12, y); g.moveTo(x, y - 12); g.lineTo(x, y + 12); g.stroke();
    }
  };

  if (camera) {
    const { k, w, h } = panels[0], { crop, image } = still, x0 = pad, y0 = top;
    const tmp = new OffscreenCanvas(image.width, image.height);
    tmp.getContext('2d').putImageData(image, 0, 0);
    g.imageSmoothingQuality = 'high';
    g.drawImage(tmp, x0, y0, w, h);
    const small = Math.max(7, Math.min(13, ...data.map((d) => Math.hypot(d.paper.corners[1][0] - d.paper.corners[0][0], d.paper.corners[1][1] - d.paper.corners[0][1]) * k * 0.02)));
    data.forEach((d, i) => {
      const back = homography([[0, 0], [d.paper.width, 0], [d.paper.width, d.paper.height], [0, d.paper.height]], d.paper.corners);
      const at = (p) => { const [x, y] = project(back, p); return [x0 + (x - crop.x) * k, y0 + (y - crop.y) * k]; };
      circles(d, at, [x0, y0, w, h]);
      if (options.stats && d.stats) centerMark(...at(d.stats.center));
      for (const s of d.shots) marker(g, x0 + (s.x - crop.x) * k, y0 + (s.y - crop.y) * k, options.numbers && s.number, options.numbers ? Math.max(11, small) : small, s.outlier);
      if (options.stats) {
        let y = y0 + h + 12 + i * (textHeight + caption);
        if (caption) { g.font = `600 21px ${FONT}`; g.fillStyle = INK; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText(`Paper ${i + 1}`, x0, y + 24); y += caption; }
        writeStats(d, x0, y);
      }
    });
    return;
  }

  let x0 = pad;
  data.forEach((d, i) => {
    const { w, h, k } = panels[i], y0 = top + caption;
    if (caption) { g.font = `600 21px ${FONT}`; g.fillStyle = INK; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText(`Paper ${i + 1}`, x0, top + 20); }
    if (options.style === 'photo') g.drawImage(straighten(still.image, still.crop, d.paper.corners, w, h), x0, y0);
    else plainPaper(g, x0, y0, w, h, d.paper);
    g.lineWidth = 1; g.strokeStyle = '#9aa6ad'; g.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1);
    circles(d, ([x, y]) => [x0 + x * k, y0 + y * k], [x0, y0, w, h]);
    if (options.stats && d.stats) centerMark(x0 + d.stats.center[0] * k, y0 + d.stats.center[1] * k);
    for (const s of d.shots) marker(g, x0 + s.at[0] * k, y0 + s.at[1] * k, options.numbers && s.number, options.numbers ? 14 : 10, s.outlier);
    if (options.stats) writeStats(d, x0, y0 + h + 12);
    x0 += cols[i] + gap;
  });
}

export function toCsv(data, times) {
  const rows = [['shot', 'time_s', 'paper', 'x_from_left', 'y_from_top', 'unit', 'video_x_px', 'video_y_px', 'frame', 'outlier']];
  data.flatMap((d, k) => d.shots.map((s) => [s.number, times[s.frame].toFixed(3), k + 1, s.at[0].toFixed(2), s.at[1].toFixed(2),
    d.paper.unit, s.x.toFixed(1), s.y.toFixed(1), s.frame, s.outlier ? 'yes' : 'no'])).sort((a, b) => a[0] - b[0]).forEach((r) => rows.push(r));
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}
