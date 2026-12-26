// Printed corner markers (beta): the printed layouts, finding the markers in a frame, and working
// out where the paper is. A marker is a black square of 6 by 6 cells. The inner 4 by 4 cells hold a code.
import { homography, project } from './geometry.js';

// 4x4 codes, one bit per cell, top left cell in the highest bit. Any two differ in at least
// 5 cells however they are turned, and so does each code from its own turned versions.
const CODES = [
  0xd0b5, 0x516a, 0xbb41, 0x6205, 0x3fda, 0xfa2b, 0xd9f2, 0x1745, 0xefc4, 0x18db, 0x1e1e, 0xe81a, 0xc590, 0xf4a2, 0x2ab2, 0x4b43,
  0x5ee3, 0xbc21, 0xff83, 0xae52, 0x3b35, 0x2e88, 0x18e5, 0x5a20, 0x8f20, 0xbeae, 0xc8c1, 0xf9a8, 0x6db1, 0x806b, 0x7a9d, 0x1d73,
];
export const CELLS = 6;
const WRONG_CELLS = 1; // misread code cells that are tolerated
const WRONG_BORDER = 2; // same for the 20 border cells
const SMALLEST = 12; // pixels per side of a marker
const LEAST_CONTRAST = 25;
// Dark means below this share of the average nearby. The first finds faint markers, the second separates a marker from tape on it.
const DARK = [0.94, 0.7];

/** Marker numbers are layout * 8 + target * 4 + corner, so a marker also tells which print it is on. */
export const LAYOUTS = [
  { name: 'Four letter sheets, 2 by 2', unit: 'in', sheet: [8.5, 11], across: 2, marker: 2.25, margin: 0.5, check: 3 },
  { name: 'One letter sheet', unit: 'in', sheet: [8.5, 11], across: 1, marker: 1.5, margin: 0.5, check: 3 },
  { name: 'Four A4 sheets, 2 by 2', unit: 'cm', sheet: [21, 29.7], across: 2, marker: 5.7, margin: 1.2, check: 8 },
  { name: 'One A4 sheet', unit: 'cm', sheet: [21, 29.7], across: 1, marker: 3.9, margin: 1.2, check: 8 },
];
export const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];

export const paperSize = ({ sheet, across }) => sheet.map((v) => v * across);
export const markerId = (layout, target, corner) => layout * 8 + target * 4 + corner;

/** True for the black cells of a marker, row by row. */
export function markerCells(id) {
  return Array.from({ length: CELLS }, (_, y) => Array.from({ length: CELLS }, (_, x) =>
    x === 0 || y === 0 || x === CELLS - 1 || y === CELLS - 1 || !((CODES[id] >> (15 - (y - 1) * 4 - (x - 1))) & 1)));
}

/** Top left point of a marker on its own sheet. */
export function markerOnSheet({ sheet, marker, margin }, corner) {
  return [corner === 1 || corner === 2 ? sheet[0] - margin - marker : margin, corner >= 2 ? sheet[1] - margin - marker : margin];
}

/** Corners of a marker on the whole paper. A printer that scales the page does so around the middle of the sheet. */
function markerCorners(layout, corner, printScale) {
  const { sheet, across, marker } = layout, [x, y] = markerOnSheet(layout, corner);
  const origin = across === 1 ? [0, 0] : [corner === 1 || corner === 2 ? sheet[0] : 0, corner >= 2 ? sheet[1] : 0];
  return [[x, y], [x + marker, y], [x + marker, y + marker], [x, y + marker]]
    .map((p) => p.map((v, k) => origin[k] + sheet[k] / 2 + (v - sheet[k] / 2) * printScale));
}

/** Brightness of an RGBA image. */
export function toGray(rgba) {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  return out;
}

/**
 * Finds markers in a gray image. Returns [{ id, corners }], with the corners in the marker's own
 * order (top left, top right, bottom right, bottom left) and exact to a fraction of a pixel.
 */
export function findMarkers(gray, w, h) {
  const sums = integral(gray, w, h), best = new Map();
  const radii = [12, 36, 108].filter((r) => r === 12 || r < Math.min(w, h) / 4);
  for (const [radius, share] of radii.flatMap((r) => DARK.map((d) => [r, d])))
    for (const quad of darkQuads(gray, sums, w, h, radius, share)) {
      const marker = readMarker(gray, w, h, quad);
      if (marker && !(best.get(marker.id)?.score >= marker.score)) best.set(marker.id, marker);
    }
  return [...best.values()].map(({ id, corners }) => ({ id, corners }));
}

/** Refines markers found in one frame on another frame of a still camera. Markers that are covered are left out. */
export function followMarkers(gray, w, h, markers) {
  return markers.map((m) => ({ ...readMarker(gray, w, h, m.corners), was: m.id })).filter((m) => m.id === m.was)
    .map(({ id, corners }) => ({ id, corners }));
}

/**
 * Works out each paper that shows enough markers. Returns { layout, target, found, corners, error }:
 * paper corners in pixels, and the typical distance between seen and expected marker corners in paper units.
 */
export function solvePapers(markers, printScale = 1) {
  const groups = new Map();
  for (const m of markers) groups.set(m.id >> 2, [...(groups.get(m.id >> 2) || []), m]);
  // A pattern in the scene can look like a marker now and then, so a single one means nothing.
  return [...groups].filter(([, list]) => list.length > 1).map(([group, list]) => {
    const layout = LAYOUTS[group >> 1], target = group & 1, [width, height] = paperSize(layout);
    if (list.length < 3) return { layout, target, found: list.length, corners: null };
    const fit = (some) => {
      const from = some.flatMap((m) => markerCorners(layout, m.id & 3, printScale)), to = some.flatMap((m) => m.corners);
      const H = fitHomography(from, to), back = fitHomography(to, from);
      const error = Math.sqrt(to.reduce((s, p, i) => s + dist2(project(back, p), from[i]), 0) / to.length);
      return { H, error, found: some.length };
    };
    let best = fit(list);
    // One marker that does not fit the other three is bent or misplaced.
    if (list.length === 4) for (const m of list) {
      const without = fit(list.filter((o) => o !== m));
      if (without.error < best.error / 4 && best.error > width * 0.005) best = without;
    }
    return { layout, target, found: best.found, error: best.error,
      corners: [[0, 0], [width, 0], [width, height], [0, height]].map((p) => project(best.H, p)) };
  });
}

const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/** Least squares homography through any number of points. */
export function fitHomography(from, to) {
  const normal = (pts) => {
    const c = [0, 1].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
    const s = Math.sqrt(2 / (pts.reduce((t, p) => t + dist2(p, c), 0) / pts.length));
    return { c, s, pts: pts.map((p) => [(p[0] - c[0]) * s, (p[1] - c[1]) * s]) };
  };
  const a = normal(from), b = normal(to), M = Array.from({ length: 8 }, () => new Float64Array(9));
  a.pts.forEach(([x, y], i) => {
    const [u, v] = b.pts[i];
    for (const row of [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]])
      for (let r = 0; r < 8; r++) for (let c = 0; c < 9; c++) M[r][c] += row[r] * row[c];
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 9; k++) M[r][k] -= f * M[c][k];
    }
  }
  const N = [...M.map((row, i) => row[8] / row[i]), 1];
  // Undo the normalization: to = B^-1 * N * A * from
  const A = [a.s, 0, -a.s * a.c[0], 0, a.s, -a.s * a.c[1], 0, 0, 1];
  const B = [1 / b.s, 0, b.c[0], 0, 1 / b.s, b.c[1], 0, 0, 1];
  const times = (P, Q) => P.map((_, i) => [0, 1, 2].reduce((s, k) => s + P[((i / 3) | 0) * 3 + k] * Q[k * 3 + (i % 3)], 0));
  const H = times(times(B, N), A);
  return H.map((v) => v / H[8]);
}

function integral(gray, w, h) {
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0, row = 0; x < w; x++) {
      row += gray[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  return sums;
}

/** Four-sided dark areas, darker than `share` of the average brightness within `radius`. */
function darkQuads(gray, sums, w, h, radius, share) {
  const n = w * h, dark = new Uint8Array(n), stack = new Int32Array(n), quads = [], W = w + 1;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius), y1 = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius), x1 = Math.min(w, x + radius + 1);
      const mean = (sums[y1 * W + x1] - sums[y0 * W + x1] - sums[y1 * W + x0] + sums[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
      if (gray[y * w + x] < Math.min(mean - 4, mean * share)) dark[y * w + x] = 1;
    }
  }
  for (let s = 0; s < n; s++) {
    if (!dark[s]) continue;
    // One area: only the first and last pixel of each row matter for its outline.
    const rows = new Map();
    let top = 0, count = 0, left = w, right = 0;
    stack[top++] = s;
    dark[s] = 0;
    while (top) {
      const i = stack[--top], x = i % w, y = (i / w) | 0, row = rows.get(y);
      count++;
      if (!row) rows.set(y, [x, x]); else if (x < row[0]) row[0] = x; else if (x > row[1]) row[1] = x;
      if (x < left) left = x;
      if (x > right) right = x;
      if (x && dark[i - 1]) { dark[i - 1] = 0; stack[top++] = i - 1; }
      if (x < w - 1 && dark[i + 1]) { dark[i + 1] = 0; stack[top++] = i + 1; }
      if (y && dark[i - w]) { dark[i - w] = 0; stack[top++] = i - w; }
      if (y < h - 1 && dark[i + w]) { dark[i + w] = 0; stack[top++] = i + w; }
    }
    const bw = right - left + 1, bh = rows.size;
    if (Math.min(bw, bh) < SMALLEST * 0.6 || Math.max(bw, bh) < SMALLEST || Math.max(bw, bh) > Math.min(bw, bh) * 4 || count < bw * bh * 0.15) continue;
    const outline = convexHull([...rows].flatMap(([y, [a, b]]) => [[a, y], [b, y]]));
    const full = area(outline);
    // Drop the corner that changes the shape least until four are left.
    while (outline.length > 4) {
      let least = Infinity, at = 0;
      for (let i = 0; i < outline.length; i++) {
        const change = area([outline.at(i - 1), outline[i], outline[(i + 1) % outline.length]]);
        if (change < least) { least = change; at = i; }
      }
      outline.splice(at, 1);
    }
    if (outline.length === 4 && area(outline) > full * 0.75) quads.push(outline);
  }
  return quads;
}

function area(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}

/** Outline without dents, clockwise on the screen. */
function convexHull(points) {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(points), ...half(points.reverse())];
}

/** Brightness between pixels. Whole numbers are pixel centers. */
function sample(gray, w, h, x, y) {
  x = Math.max(0, Math.min(w - 1.001, x));
  y = Math.max(0, Math.min(h - 1.001, y));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return (gray[i] * (1 - fx) + gray[i + 1] * fx) * (1 - fy) + (gray[i + w] * (1 - fx) + gray[i + w + 1] * fx) * fy;
}

/** Moves each side of the quad onto the change from black to white, and returns where the sides cross. */
function sharpen(gray, w, h, quad) {
  const lines = quad.map((a, i) => {
    const b = quad[(i + 1) % 4], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / length, uy = (b[1] - a[1]) / length, nx = uy, ny = -ux; // n points out of a clockwise quad
    const reach = Math.max(2, Math.min(8, length * 0.1)), step = 0.25, points = [];
    for (let k = 0; k < 24; k++) {
      const t = length * (0.12 + (0.76 * k) / 23), x = a[0] + ux * t, y = a[1] + uy * t;
      let sum = 0, at = 0, last = sample(gray, w, h, x - nx * reach, y - ny * reach);
      for (let d = -reach + step; d <= reach; d += step) {
        const v = sample(gray, w, h, x + nx * d, y + ny * d), rise = Math.max(0, v - last) ** 2; // squared, so the steepest part counts most
        sum += rise; at += rise * (d - step / 2);
        last = v;
      }
      if (sum > 1) points.push([x + nx * (at / sum), y + ny * (at / sum)]);
    }
    if (points.length < 12) return null;
    let line = fitLine(points);
    const off = points.map((p) => Math.abs((p[0] - line.x) * line.nx + (p[1] - line.y) * line.ny));
    const limit = [...off].sort((p, q) => p - q)[Math.floor(off.length * 0.75)];
    return fitLine(points.filter((_, k) => off[k] <= limit));
  });
  if (lines.includes(null)) return null;
  return lines.map((q, i) => {
    const p = lines.at(i - 1), det = p.nx * q.ny - p.ny * q.nx;
    const c = p.nx * p.x + p.ny * p.y, d = q.nx * q.x + q.ny * q.y;
    return Math.abs(det) < 0.2 ? null : [(c * q.ny - p.ny * d) / det, (p.nx * d - c * q.nx) / det];
  });
}

function fitLine(points) {
  const n = points.length, x = points.reduce((s, p) => s + p[0], 0) / n, y = points.reduce((s, p) => s + p[1], 0) / n;
  let xx = 0, xy = 0, yy = 0;
  for (const p of points) { const dx = p[0] - x, dy = p[1] - y; xx += dx * dx; xy += dx * dy; yy += dy * dy; }
  const along = Math.atan2(2 * xy, xx - yy) / 2;
  return { x, y, nx: -Math.sin(along), ny: Math.cos(along) };
}

/** Reads the code inside a quad. Returns null if it is not a marker. */
function readMarker(gray, w, h, quad) {
  let corners = quad;
  for (let k = 0; k < 2; k++) {
    corners = sharpen(gray, w, h, corners);
    if (!corners || corners.includes(null)) return null;
    if (corners.some((c, i) => !(dist2(c, quad[i]) < area(quad) * 0.06))) return null;
    if (corners.some((c, i) => dist2(c, corners[(i + 1) % 4]) < (SMALLEST * 0.6) ** 2)) return null;
  }
  const H = homography([[0, 0], [CELLS, 0], [CELLS, CELLS], [0, CELLS]], corners);
  const cell = (cx, cy) => {
    let s = 0;
    for (const [dx, dy] of [[0, 0], [-0.2, -0.2], [0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]]) s += sample(gray, w, h, ...project(H, [cx + 0.5 + dx, cy + 0.5 + dy]));
    return s / 5;
  };
  const inside = Array.from({ length: CELLS * CELLS }, (_, i) => cell(i % CELLS, (i / CELLS) | 0));
  const border = inside.filter((_, i) => { const x = i % CELLS, y = (i / CELLS) | 0; return !x || !y || x === CELLS - 1 || y === CELLS - 1; });
  let white = 0;
  for (let k = 0; k < CELLS; k++) white += cell(k, -1) + cell(k, CELLS) + cell(-1, k) + cell(CELLS, k);
  white /= CELLS * 4;
  const black = border.reduce((s, v) => s + v, 0) / border.length, middle = (white + black) / 2;
  if (white - black < LEAST_CONTRAST || border.filter((v) => v > middle).length > WRONG_BORDER) return null;
  let code = 0;
  for (let y = 1; y < 5; y++) for (let x = 1; x < 5; x++) code = (code << 1) | (inside[y * CELLS + x] > middle ? 1 : 0);
  for (let turn = 0; turn < 4; turn++) {
    for (let id = 0; id < CODES.length; id++) {
      const wrong = countBits(code ^ CODES[id]);
      // `code` has been turned left `turn` times, so the marker's top left corner is corner number `turn` of the quad.
      if (wrong <= WRONG_CELLS) return { id, corners: [0, 1, 2, 3].map((k) => corners[(k + turn) % 4]), score: white - black - wrong * 50 };
    }
    code = turnLeft(code);
  }
  return null;
}

function turnLeft(code) {
  let out = 0;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) out = (out << 1) | ((code >> (15 - x * 4 - (3 - y))) & 1);
  return out;
}

function countBits(v) { let n = 0; for (; v; v &= v - 1) n++; return n; }
