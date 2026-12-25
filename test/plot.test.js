import test from 'node:test';
import assert from 'node:assert/strict';
import { plotData, toCsv } from '../src/plot.js';

const paper = { corners: [[0, 0], [100, 0], [100, 100], [0, 100]], width: 10, height: 10, unit: 'in' };
const shot = (frame, x, y, outlier) => ({ frame, x, y, paper: 0, outlier });

test('outliers keep their number but do not count', () => {
  const [d] = plotData([paper], [shot(0, 10, 10), shot(1, 90, 90, true), shot(2, 40, 50)]);
  assert.deepEqual(d.shots.map((s) => s.number), [1, 2, 3]);
  assert.equal(d.outliers, 1);
  assert.equal(d.stats.count, 2);
  assert.ok(Math.abs(d.stats.extremeSpread - 5) < 1e-9);
  const rows = toCsv([d], [0, 0.1, 0.2]).trim().split('\n').map((r) => r.split(',').at(-1));
  assert.deepEqual(rows, ['outlier', 'no', 'yes', 'no']);
});

test('a paper with only outliers has no statistics', () => {
  const [d] = plotData([paper], [shot(0, 10, 10, true)]);
  assert.equal(d.stats, null);
  assert.equal(d.outliers, 1);
});
