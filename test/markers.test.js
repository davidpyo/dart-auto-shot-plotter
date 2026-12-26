import test from 'node:test';
import assert from 'node:assert/strict';
import { CELLS, LAYOUTS, findMarkers, solvePapers, markerCells, markerId, markerOnSheet, paperSize, fitHomography } from '../src/markers.js';
import { homography, project } from '../src/geometry.js';
import { templatePdf } from '../src/template.js';

/** Photo of a printed target: 4 by 4 samples per pixel, then blur and noise. */
function photo(w, h, { layout: l = 0, target = 0, corners, skip = [], print = 1, blur = 1, noise = 4, black = 45, white = 190, tape = false }) {
  const layout = LAYOUTS[l], [W, H] = paperSize(layout), back = homography(corners, [[0, 0], [W, 0], [W, H], [0, H]]);
  const cells = [0, 1, 2, 3].map((k) => markerCells(markerId(l, target, k))), two = layout.across === 2;
  const color = (x, y) => {
    const [px, py] = project(back, [x, y]);
    if (px < 0 || py < 0 || px > W || py > H) return 90;
    for (let k = 0; k < 4; k++) {
      if (skip.includes(k)) continue;
      const [mx, my] = markerOnSheet(layout, k), ox = two && (k === 1 || k === 2) ? layout.sheet[0] : 0, oy = two && k >= 2 ? layout.sheet[1] : 0;
      const sx = (px - ox - layout.sheet[0] / 2) / print + layout.sheet[0] / 2, sy = (py - oy - layout.sheet[1] / 2) / print + layout.sheet[1] / 2;
      const i = Math.floor(((sx - mx) / layout.marker) * CELLS), j = Math.floor(((sy - my) / layout.marker) * CELLS);
      if (i >= 0 && j >= 0 && i < CELLS && j < CELLS) return cells[k][j][i] ? black : white;
    }
    return white;
  };
  let img = new Float64Array(w * h), seed = 3;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = 0; k < 16; k++) s += color(x + ((k % 4) - 1.5) / 4, y + ((k >> 2) - 1.5) / 4);
    if (tape && Math.abs(x - corners[0][0] - (y - corners[0][1])) < 10 && x < corners[0][0] + 34) s *= 0.72; // see-through tape across the first marker
    img[y * w + x] = s / 16;
  }
  for (let r = 0; r < blur; r++) for (const d of [1, w]) {
    const src = img; img = src.slice();
    for (let i = d; i < src.length - d; i++) img[i] = (src[i - d] + 2 * src[i] + src[i + d]) / 4;
  }
  return Uint8Array.from(img, (v) => Math.max(0, Math.min(255, v + noise * 2 * ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5))));
}
const worst = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));

test('finds a small, tilted target and its corners to a fraction of a pixel', () => {
  for (const [l, corners] of [[0, [[60, 40], [249, 49], [243, 306], [53, 303]]], [1, [[80, 50], [260, 30], [280, 300], [60, 280]]], [2, [[60, 60], [240, 40], [270, 310], [50, 290]]], [3, [[40, 40], [220, 60], [230, 310], [60, 300]]]]) {
    const markers = findMarkers(photo(320, 340, { layout: l, target: l % 2, corners }), 320, 340);
    const papers = solvePapers(markers);
    assert.equal(papers.length, 1);
    assert.equal(papers[0].layout, LAYOUTS[l]);
    assert.equal(papers[0].target, l % 2);
    assert.equal(papers[0].found, 4);
    assert.ok(worst(papers[0].corners, corners) < 0.6, `layout ${l}: ${worst(papers[0].corners, corners)}`);
  }
});

test('works upside down and with one marker covered', () => {
  const corners = [[249, 306], [60, 300], [53, 40], [243, 49]];
  const [paper] = solvePapers(findMarkers(photo(320, 340, { corners, skip: [1] }), 320, 340));
  assert.equal(paper.found, 3);
  assert.ok(worst(paper.corners, corners) < 1.5, `${worst(paper.corners, corners)}`);
});

test('a print that came out smaller is corrected with the measured check line', () => {
  const corners = [[60, 40], [249, 49], [243, 306], [53, 303]];
  const markers = findMarkers(photo(320, 340, { corners, print: 0.94 }), 320, 340);
  assert.ok(worst(solvePapers(markers, 0.94)[0].corners, corners) < 0.6);
  assert.ok(solvePapers(markers, 1)[0].error > solvePapers(markers, 0.94)[0].error * 3);
});

test('see-through tape across a marker does not hide it', () => {
  const corners = [[60, 40], [249, 49], [243, 306], [53, 303]];
  const [paper] = solvePapers(findMarkers(photo(320, 340, { corners, tape: true }), 320, 340));
  assert.equal(paper.found, 4);
  assert.ok(worst(paper.corners, corners) < 0.8, `${worst(paper.corners, corners)}`);
});

test('two markers are not enough, and a plain picture has none', () => {
  const corners = [[60, 40], [249, 49], [243, 306], [53, 303]];
  assert.equal(solvePapers(findMarkers(photo(320, 340, { corners, skip: [0, 1] }), 320, 340))[0].corners, null);
  assert.equal(findMarkers(photo(320, 340, { corners, skip: [0, 1, 2, 3] }), 320, 340).length, 0);
});

test('fits a homography through many points', () => {
  const H = [1.2, 0.1, 30, -0.05, 0.9, 12, 0.0004, 0.0002, 1], from = [[0, 0], [100, 0], [100, 80], [0, 80], [50, 40], [20, 70]];
  const fit = fitHomography(from, from.map((p) => project(H, p)));
  assert.ok(worst([project(fit, [33, 44])], [project(H, [33, 44])]) < 1e-6);
});

test('templates are PDFs with one page per sheet and a correct index', () => {
  LAYOUTS.forEach(({ across }, l) => {
    const pdf = Buffer.from(templatePdf(l, 1)).toString('latin1');
    assert.equal(pdf.match(/\/Type \/Page /g).length, across * across);
    const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
    assert.equal(pdf.slice(xref, xref + 4), 'xref');
    [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => assert.ok(pdf.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)));
    for (const m of pdf.matchAll(/\/Length (\d+) >>\nstream\n/g)) assert.ok(pdf.slice(m.index + m[0].length + Number(m[1])).startsWith('endstream'));
  });
});
