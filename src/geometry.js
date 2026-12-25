// Plane geometry shared by the detector, the UI and the exporter. Points are [x, y].

/** Homography (row-major, 9 values) mapping four src points onto four dst points. */
export function homography(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) throw new Error('The four corners do not form a usable quadrilateral.');
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [...A.map((row, i) => row[8] / row[i]), 1];
}

export function project(H, [x, y]) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/** Maps video pixels to paper units: x right from the left edge, y down from the top edge. */
export function paperHomography(corners, width, height) {
  return homography(corners, [[0, 0], [width, 0], [width, height], [0, height]]);
}

export function pointInPolygon([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True when corners given as TL, TR, BR, BL form a convex, non-mirrored quadrilateral. */
export function isValidQuad(q) {
  if (!q || q.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 1) return false;
  }
  return true;
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const RADIUS_95 = Math.sqrt(-2 * Math.log(0.05)); // 2.448 standard deviations hold 95% of a round normal spread

/**
 * Group statistics for points in paper units. Those that estimate how a blaster scatters
 * (sdRadius, cep50, cep95) need three shots and are null below that.
 */
export function groupStats(points) {
  if (!points.length) return null;
  const n = points.length;
  const center = [0, 1].map((k) => points.reduce((s, p) => s + p[k], 0) / n);
  const radii = points.map((p) => dist(p, center));
  let spread = 0, pair = null;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const d = dist(points[i], points[j]);
      if (d > spread) { spread = d; pair = [i, j]; }
    }
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  // Average of the horizontal and vertical sample variance. The sum of radii squared covers both.
  const sdRadius = n < 3 ? null : Math.sqrt(radii.reduce((s, r) => s + r * r, 0) / (2 * (n - 1)));
  const sorted = [...radii].sort((a, b) => a - b);
  return {
    count: n,
    center,
    meanRadius: radii.reduce((a, b) => a + b, 0) / n,
    extremeSpread: spread,
    extremePair: pair,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
    sdRadius,
    cep50: n < 3 ? null : (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2,
    cep95: n < 3 ? null : RADIUS_95 * sdRadius,
  };
}
