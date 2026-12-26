import test from 'node:test';
import assert from 'node:assert/strict';
import { writeProject, readProject, fitWork } from '../src/project.js';

const video = { frameCount: 100, duration: 10, times: Array.from({ length: 100 }, (_, i) => i / 10), frameAt: (t) => Math.floor(t * 10 + 1e-6) };
const app = {
  file: { name: 'clip.mp4', size: 1234 }, video, title: 'Test', range: [1, 9], searched: true,
  settings: { sensitivity: 1.2, approach: 'left', markers: true, printScale: 0.95 },
  papers: [{ corners: [[0, 0], [10, 0], [10, 10], [0, 10]], width: 8.5, height: 11, unit: 'in', fit: { layout: 1, target: 0, found: 4, error: 0.02 } }],
  shots: [{ frame: 20, x: 3, y: 4, paper: 0, confidence: 0.9, note: '', reviewed: true, outlier: true },
    { frame: 50, x: 5, y: 5, paper: 0, confidence: 0.2, note: 'beside', reviewed: false }],
};
const work = ({ papers, shots, range, title, settings, searched }) => ({ papers, shots, range, title, settings, searched });

test('a project file brings back the same work', () => {
  const project = readProject(writeProject(app));
  assert.deepEqual(project.clip, { name: 'clip.mp4', size: 1234, frames: 100 });
  assert.deepEqual(fitWork(project, video), work(app));
});

test('shots keep their moment if the clip has other frame numbers', () => {
  const half = { ...video, frameCount: 50, frameAt: (t) => Math.floor(t * 5 + 1e-6) };
  assert.deepEqual(fitWork(readProject(writeProject(app)), half).shots.map((s) => s.frame), [10, 25]);
});

test('other and damaged files are refused, and unknown content is dropped', () => {
  assert.throws(() => readProject('hello'), /not a project file/);
  assert.throws(() => readProject('{"papers":[]}'), /not a project file/);
  const edit = (change) => { const d = JSON.parse(writeProject(app)); change(d); return JSON.stringify(d); };
  assert.throws(() => readProject(edit((d) => { d.shots[0].x = '<b>'; })), /damaged/);
  assert.throws(() => readProject(edit((d) => { d.shots[0].paper = 3; })), /damaged/);
  assert.throws(() => readProject(edit((d) => { d.papers[0].corners.pop(); })), /damaged/);
  assert.throws(() => readProject(edit((d) => { delete d.clip; })), /damaged/);
  const { work: w } = readProject(edit((d) => { d.papers[0].unit = '<img>'; d.shots[0].evil = 1; d.settings.approach = 'x'; }));
  assert.equal(w.papers[0].unit, 'in');
  assert.equal('evil' in w.shots[0], false);
  assert.equal(w.settings.approach, 'auto');
});

test('times from before slow motion was corrected are converted, and later ones are kept', () => {
  const video = { frameCount: 2400, duration: 10, fps: 240, savedFps: 30, frameAt: (t) => Math.round(t * 240) };
  const work = { papers: [], range: [16, 40], shots: [{ frame: 600, time: 20, x: 1, y: 2 }] };
  const old = fitWork({ clip: { frames: 2000 }, work }, video); // another number of frames, so the time decides
  assert.deepEqual(old.range, [2, 5]);
  assert.equal(old.shots[0].frame, 600);
  assert.deepEqual(fitWork({ clip: { frames: 2400, fps: 240 }, work: { ...work, range: [2, 5] } }, video).range, [2, 5]);
  assert.deepEqual(fitWork({ clip: { frames: 2400 }, work: { ...work, range: [2, 5] } }, { ...video, savedFps: undefined }).range, [2, 5]);
});
