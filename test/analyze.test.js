import test from 'node:test';
import assert from 'node:assert/strict';
import { shares, stretches } from '../src/analyze.js';

const times = Array.from({ length: 2400 }, (_, i) => i / 240);

test('only the moments around sightings are searched in detail', () => {
  const parts = stretches([600, 602, 1500], times, 0, 2399);
  assert.equal(parts.length, 2);
  assert.ok(parts[0][0] <= 600 - 48 && parts[0][1] >= 602 + 40 && parts[0][1] < 700);
  assert.ok(parts[1][0] < 1500 && parts[1][1] > 1500);
});

test('stretches that nearly touch are joined, and stay inside the range', () => {
  assert.deepEqual(stretches([110, 200, 290], times, 100, 300), [[100, 300]]);
  assert.deepEqual(stretches([50, 400], times, 100, 300), []);
});

test('long stretches are shared out, each with a look at the background first', () => {
  const list = shares([[0, 1999], [2100, 2200]], times, 4);
  assert.equal(list[0][0], 0);
  const covered = list.flatMap(([, last, start]) => Array.from({ length: last - start + 1 }, (_, k) => start + k));
  assert.deepEqual(covered, [...Array(2000).keys(), ...Array.from({ length: 101 }, (_, k) => 2100 + k)]);
  for (const [first, , start] of list) assert.ok(first === start ? [0, 2100].includes(start) : start - first >= 60);
});
