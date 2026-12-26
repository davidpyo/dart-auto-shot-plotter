// Project files: the work on a clip as JSON, without the video.
import { LAYOUTS } from './markers.js';

const FORMAT = 'dart-shot-tracker';

/** The parts of the app state that are worth keeping. */
export const workOf = ({ papers, shots, range, title, settings, searched }) => ({ papers, shots, range, title, settings, searched });

export function writeProject(app) {
  const { file, video } = app, work = workOf(app);
  // Times are kept too, because a converted copy of the clip can have other frame numbers.
  work.shots = work.shots.map((s) => ({ ...s, time: video.times[s.frame] }));
  return JSON.stringify({ format: FORMAT, version: 1, clip: { name: file.name, size: file.size, frames: video.frameCount, fps: video.fps }, ...work }, null, 1);
}

/** Checks a project file and returns only what the app knows. Throws an Error that can be shown to the user. */
export function readProject(text) {
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (data?.format !== FORMAT) throw new Error('This is not a project file from the Dart shot tracker.');
  if (data.version !== 1) throw new Error('This project file comes from a newer version of the app.');
  const bad = () => { throw new Error('This project file is damaged.'); };
  const number = (v) => (Number.isFinite(v) ? v : bad());
  const list = (v) => (Array.isArray(v) ? v : bad());
  const pair = (v) => (list(v).length === 2 ? v.map(number) : bad());
  const papers = list(data.papers).map((p) => ({
    corners: list(p?.corners).length === 4 ? p.corners.map(pair) : bad(),
    width: number(p.width), height: number(p.height), unit: p.unit === 'cm' ? 'cm' : 'in',
    ...(LAYOUTS[p.fit?.layout] && { fit: { layout: p.fit.layout, target: p.fit.target === 1 ? 1 : 0, found: number(p.fit.found), error: number(p.fit.error) } }),
  }));
  const shots = list(data.shots).map((s) => ({
    frame: number(s?.frame), time: number(s.time), x: number(s.x), y: number(s.y),
    paper: papers[s.paper] ? s.paper : bad(),
    confidence: number(s.confidence), note: s.note === 'beside' ? 'beside' : '', reviewed: s.reviewed === true,
    ...(s.outlier === true && { outlier: true }),
  }));
  const { settings = {} } = data;
  return {
    clip: { name: String(data.clip?.name), size: number(data.clip?.size), frames: number(data.clip.frames), ...(data.clip.fps > 0 && { fps: number(data.clip.fps) }) },
    work: {
      papers, shots, range: pair(data.range), title: String(data.title ?? '').slice(0, 80), searched: data.searched === true,
      settings: {
        sensitivity: number(settings.sensitivity),
        approach: ['left', 'right', 'up', 'down'].includes(settings.approach) ? settings.approach : 'auto',
        ...(settings.markers === true && { markers: true }),
        ...(settings.printScale > 0.5 && settings.printScale < 1.5 && { printScale: number(settings.printScale) }),
      },
    },
  };
}

/**
 * Factor from the times in saved work to those of the opened video. Work without a frame rate was
 * saved before the app corrected slow motion, so its times are as long as the file says.
 */
export const timeFactor = (fps, video) => (video.savedFps ? (fps ?? video.savedFps) / video.fps : 1);

/** Fits the work from a project file to the opened video. */
export function fitWork({ clip, work }, video) {
  const last = video.frameCount - 1, k = timeFactor(clip.fps, video);
  const shots = work.shots.map(({ time, ...s }) => ({
    ...s, frame: clip.frames === video.frameCount ? Math.max(0, Math.min(last, Math.round(s.frame))) : video.frameAt(time * k),
  }));
  let [from, to] = work.range.map((t) => Math.max(0, Math.min(video.duration, t * k)));
  if (!(to > from)) [from, to] = [0, video.duration];
  return { ...work, shots: shots.sort((a, b) => a.frame - b.frame), range: [from, to] };
}
