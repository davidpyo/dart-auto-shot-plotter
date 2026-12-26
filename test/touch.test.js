import test from 'node:test';
import assert from 'node:assert/strict';
import { moveView } from '../src/touch.js';

const whole = { x: 0, y: 0, w: 1920, h: 1080 };

test('zooming keeps the point between the fingers in place', () => {
  const view = moveView(whole, whole, whole, [0.25, 0.5], [0.25, 0.5], 4);
  assert.equal(view.w, 480);
  assert.equal(view.x + 0.25 * view.w, 480);
  assert.equal(view.y + 0.5 * view.h, 540);
});

test('the view stays inside the picture and between whole and ten times', () => {
  assert.deepEqual(moveView(whole, whole, whole, [0, 0], [1, 1], 0.5), whole);
  const near = moveView(whole, whole, whole, [0, 0], [0.9, 0.9], 100);
  assert.deepEqual([near.x, near.y, near.w], [0, 0, 192]);
  const panned = moveView(near, whole, whole, [0.5, 0.5], [0, 0.5]);
  assert.deepEqual([panned.x, panned.y], [96, 0]);
});
