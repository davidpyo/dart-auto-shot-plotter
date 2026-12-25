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
        if (t && x >= t[0] && x < t[0] + 24 && Math.abs(y - t[1]) < 4) v = 120;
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
