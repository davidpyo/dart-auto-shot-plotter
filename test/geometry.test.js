import test from 'node:test';
import assert from 'node:assert/strict';
import { groupStats, isValidQuad, paperHomography, project } from '../src/geometry.js';

test('paper corners map to paper units', () => {
  const q = [[51, 73], [388, 111], [374, 592], [55, 604]];
  const H = paperHomography(q, 17, 22);
  [[0, 0], [17, 0], [17, 22], [0, 22]].forEach((want, i) =>
    project(H, q[i]).forEach((v, k) => assert.ok(Math.abs(v - want[k]) < 1e-6)));
});

test('crossed corners are rejected', () => {
  assert.equal(isValidQuad([[0, 0], [10, 0], [10, 10], [0, 10]]), true);
  assert.equal(isValidQuad([[10, 0], [0, 0], [10, 10], [0, 10]]), false);
});

test('group statistics', () => {
  const s = groupStats([[0, 0], [6, 8], [3, 4]]);
  assert.equal(s.extremeSpread, 10);
  assert.deepEqual(s.center, [3, 4]);
  assert.equal(groupStats([]), null);
});
