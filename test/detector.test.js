import test from 'node:test';
import assert from 'node:assert/strict';
import { ShotDetector } from '../src/detector.js';

const W = 200, H = 200;
const paper = [[40, 30], [160, 30], [160, 170], [40, 170]];

/** Noisy scene with a paper, and dart rectangles given per frame as [x, y] of the left tip. */
function run(darts, { frames = 90, sway = () => 0, options } = {}) {
  const d = new ShotDetector(W, H, [paper], options);
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) % 5) - 2;
  for (let f = 0; f < frames; f++) {
    const px = new Uint8ClampedArray(W * H * 4), dx = sway(f);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const onPaper = x >= 40 + dx && x < 160 + dx && y >= 30 && y < 170;
        let v = onPaper ? 200 : 90;
        if (onPaper && Math.abs(x - 100 - dx) < 4) v = 170; // a strip of tape
        const t = darts[f];
        if (t && x >= t[0] && x < t[0] + (t[2] ?? 24) && Math.abs(y - t[1]) < 4) v = t[3] ?? 120;
        px.set([v + noise(), v + noise(), v + noise(), 255], (y * W + x) * 4);
      }
    d.push(px, f, f / 60);
  }
  return d.finish();
}

const hit = (f, x, y) => ({ [f]: [x, y], [f + 1]: [x + 25, y - 3], [f + 2]: [x + 50, y - 6] });

test('finds each hit once, at the tip of the dart, across tape', () => {
  const shots = run({ ...hit(20, 60, 60), ...hit(50, 90, 120) });
  assert.deepEqual(shots.map((s) => s.index), [20, 50]);
  assert.ok(Math.hypot(shots[0].x - 60, shots[0].y - 60) < 5);
  assert.ok(Math.hypot(shots[1].x - 90, shots[1].y - 120) < 5);
});

test('a swaying paper is not a shot', () => {
  assert.equal(run({}, { sway: (f) => Math.round(Math.sin(f / 3)) }).length, 0);
});

test('a dart seen only beside the paper is flagged as a guess', () => {
  const shots = run({ ...hit(20, 60, 60), 50: [166, 100] });
  assert.equal(shots.length, 2);
  assert.equal(shots[1].note, 'beside');
  assert.ok(shots[1].x < 160 && shots[1].confidence < 0.5);
});

test('at a high frame rate, the hit is where the dart turns back, not where it appears', () => {
  // Two fast frames flying in from the right, the hit, then a slow rebound.
  const shot = (f, x, y) => Object.fromEntries([[60, -14], [30, -7], [0, 0], [6, -2], [12, -4], [18, -6]]
    .map(([dx, dy], i) => [f + i, [x + dx, y + dy]]));
  const shots = run({ ...shot(20, 60, 70), ...shot(50, 70, 120) });
  assert.deepEqual(shots.map((s) => s.index), [22, 52]);
  assert.ok(Math.hypot(shots[0].x - 60, shots[0].y - 70) < 5);
  assert.ok(Math.hypot(shots[1].x - 70, shots[1].y - 120) < 5);
});

test('a hit between two frames is placed where the flight and the bounce meet', () => {
  // A dart 6 px long flies in at 30 px per frame, hits 0.6 frames after the third one, and bounces off at 6.
  const shot = (f, x, y) => Object.fromEntries([-2.6, -1.6, -0.6, 0.4, 1.4, 2.4, 3.4].map((t, i) =>
    [f + i, t < 0 ? [x - 30 * t, y + 12 * t, 6] : [x + 6 * t, y - 2 * t, 6]]));
  const shots = run({ ...shot(20, 60, 90), ...shot(50, 80, 120) });
  assert.equal(shots.length, 2);
  assert.ok(Math.hypot(shots[0].x - 60, shots[0].y - 90) < 4, `${shots[0].x}, ${shots[0].y}`);
  assert.ok(Math.hypot(shots[1].x - 80, shots[1].y - 120) < 4, `${shots[1].x}, ${shots[1].y}`);
});

test('a faint flicker among real darts is dropped', () => {
  const darts = Object.assign({}, ...[20, 35, 50, 65, 80].map((f) => hit(f, 60 + f / 2, 60)));
  assert.equal(run({ ...darts, 95: [70, 120, 6, 186] }, { frames: 110 }).length, 5);
  assert.equal(run({ 95: [70, 120, 6, 186] }, { frames: 110 }).length, 1); // seen, so it is the comparison that drops it
});

/** A noisy picture at 240 fps. Red darts fly in from the left and bounce back, and their gray shadows fall away below. */
function runSlowMotion(hits, { frames = 200, shadow = true, person = 0, noise = 22, result = (d) => d.finish() } = {}) {
  const d = new ShotDetector(W, H, [paper]);
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let f = 0; f < frames; f++) {
    const px = new Uint8ClampedArray(W * H * 4), flicker = f % 2 ? 6 : 0;
    const patches = Array.from({ length: 400 }, () => (random() - 0.5) * noise); // blotches, 10 pixels wide
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const base = (x >= 40 && x < 160 && y >= 30 && y < 170 ? 170 : 120) + flicker + patches[((y / 10) | 0) * 20 + ((x / 10) | 0)];
        let color = [base, base * 0.9, base * 0.75];
        if (person && f >= person && x < 40 + (f - person) * 4) color = color.map((v) => v * 0.9); // a faint, large shadow
        for (const [frame, hx, hy] of hits) {
          const t = f - frame;
          if (t < 0 || t > 6) continue;
          const tip = hx - t * 8;
          if (shadow && x > hx - 6 && x <= hx + 2 && y > hy + 6 + t * 10 && y < hy + 30 + t * 10) color = color.map((v) => v * 0.6);
          if (x <= tip && x > tip - 26 && Math.abs(y - hy) < 5) color = [170, 40, 45];
        }
        px.set([...color, 255], (y * W + x) * 4);
      }
    d.push(px, f, f / 240);
  }
  return result(d);
}

test('noise and flickering light in slow motion are not shots', () => {
  assert.equal(runSlowMotion([]).length, 0);
});

test('in slow motion each dart is found once, at its tip and not at its shadow', () => {
  const hits = [[60, 110, 60], [130, 120, 90]];
  const shots = runSlowMotion(hits);
  assert.equal(shots.length, 2);
  shots.forEach((s, k) => assert.ok(Math.hypot(s.x - hits[k][1], s.y - hits[k][2]) < 8, `${s.index}: ${s.x}, ${s.y}`));
});

test('a dart is recognized by itself, and the large shadow of a person is not one', () => {
  const result = (d) => d.clearSightings();
  assert.deepEqual(runSlowMotion([], { person: 60, noise: 6, result }), []);
  const seen = runSlowMotion([[130, 110, 80]], { person: 60, noise: 6, result });
  assert.ok(seen.length && seen.every((f) => f >= 130 && f <= 137), seen.join());
});
