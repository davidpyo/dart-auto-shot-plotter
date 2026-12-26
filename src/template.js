// Printable targets with corner markers, as a PDF at exact size.
import { CELLS, CORNERS, LAYOUTS, markerCells, markerId, markerOnSheet } from './markers.js';

/** Returns the PDF for one layout as bytes. `target` is 0 for A and 1 for B. */
export function templatePdf(layoutIndex, target) {
  const layout = LAYOUTS[layoutIndex], { sheet, across, marker, margin, check, unit } = layout;
  const pt = unit === 'cm' ? 72 / 2.54 : 72, [W, H] = sheet.map((v) => v * pt), n = (v) => v.toFixed(3);
  const box = (x, y, w, h) => `${n(x * pt)} ${n(H - (y + h) * pt)} ${n(w * pt)} ${n(h * pt)} re f\n`;
  const text = (size, x, y, s) => `BT /F1 ${size} Tf ${n(x * pt)} ${n(H - y * pt)} Td (${s.replace(/[\\()]/g, '\\$&')}) Tj ET\n`;
  const drawMarker = (corner) => {
    const [x, y] = markerOnSheet(layout, corner), c = marker / CELLS;
    let out = `0 g\n${box(x, y, marker, marker)}1 g\n`;
    const cells = markerCells(markerId(layoutIndex, target, corner)), join = c / 50; // white cells reach into white neighbours, so that no gap shows
    cells.forEach((row, j) => row.forEach((black, i) => {
      if (black) return;
      out += box(x + i * c, y + j * c, c + (row[i + 1] ? 0 : join), c);
      if (!cells[j + 1][i]) out += box(x + i * c, y + j * c, c, c + join);
    }));
    return `${out}0.35 g\n`;
  };
  const inch = unit === 'cm' ? 2.54 : 1, name = `Target ${'AB'[target]}`;
  const pages = (across === 1 ? [[0, 1, 2, 3]] : [[0], [1], [2], [3]]).map((corners) => {
    const only = across === 1 ? null : corners[0];
    // Notes go next to the marker along the outer edge, away from where the darts land.
    const left = (sheet[0] - check) / 2 + (only === null ? 0 : (only === 1 || only === 2 ? -1 : 1) * (marker + margin) / 2);
    const top = only === 2 || only === 3 ? sheet[1] - margin - 0.95 * inch : margin + 0.1 * inch;
    const line = 0.012 * inch, y = top + 0.75 * inch;
    return corners.map(drawMarker).join('') +
      text(11, left, top + 0.1 * inch, only === null ? name : `${name}: ${CORNERS[only].toLowerCase()} sheet`) +
      text(8, left, top + 0.27 * inch, 'Print at 100% (actual size). Keep tape off the markers.') +
      text(8, left, top + 0.41 * inch, only === null ? 'Fix the paper flat.' : 'Tape the 4 sheets edge to edge, without overlap.') +
      text(8, left, top + 0.63 * inch, `This line should measure ${check} ${unit}:`) +
      box(left, y, check, line) + box(left, y - 0.06 * inch, line, 0.12 * inch) + box(left + check - line, y - 0.06 * inch, line, 0.12 * inch);
  });
  const objects = ['<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const page of pages) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(W)} ${n(H)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`);
    objects.push(`<< /Length ${page.length} >>\nstream\n${page}endstream`);
  }
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const start = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return start; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((v) => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out); // plain ASCII, so character positions are byte positions
}
