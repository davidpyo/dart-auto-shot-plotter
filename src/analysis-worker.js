import { ShotDetector } from './detector.js';

let detector;
self.onmessage = ({ data }) => {
  if (data.type === 'start') detector = new ShotDetector(data.width, data.height, data.papers, data.options);
  else if (data.type === 'frame') {
    detector.push(new Uint8ClampedArray(data.pixels), data.index, data.time);
    self.postMessage({ type: 'done', index: data.index });
  } else if (data.type === 'finish') self.postMessage({ type: 'shots', shots: detector.finish() });
};
