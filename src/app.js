import { openVideo, convertToH264, UnsupportedVideoError } from './video.js';
import { analyze } from './analyze.js';
import { isValidQuad, pointInPolygon } from './geometry.js';
import { DEFAULTS } from './detector.js';
import { PaperView } from './paper-view.js';
import { TrimView } from './trim-view.js';
import { ReviewView } from './review-view.js';
import { PlotView } from './plot-view.js';

const $ = (id) => document.getElementById(id);

const app = {
  file: null, video: null,
  papers: [], shots: [], range: [0, 0], title: '',
  settings: { sensitivity: DEFAULTS.sensitivity, approach: DEFAULTS.approach },
  searched: false,

  notify(text) { $('notice').textContent = text || ''; $('notice').hidden = !text; },

  /** Index of the paper under a point in video pixels, or -1. */
  paperAt(x, y) { return app.papers.findIndex((p) => pointInPolygon([x, y], p.corners)); },

  /** Shots in time order. Their position in this list is their number. */
  sortShots() { app.shots.sort((a, b) => a.frame - b.frame); },

  save() {
    if (!app.file) return;
    const { papers, shots, range, title, settings, searched } = app;
    try {
      localStorage.setItem(storageKey(app.file), JSON.stringify({ papers, shots, range, title, settings, searched }));
    } catch { /* private browsing or full storage: the session still works */ }
  },

  async busy(text, task) {
    const abort = new AbortController();
    $('busy-text').textContent = text;
    $('busy-bar').removeAttribute('value');
    $('busy').hidden = false;
    $('busy-cancel').onclick = () => abort.abort();
    $('busy-cancel').focus();
    try {
      return await task((p) => { $('busy-bar').value = p; }, abort.signal);
    } finally { $('busy').hidden = true; }
  },

  go(step) {
    for (const id of ['clip', 'paper', 'trim', 'review', 'plot']) $(id).hidden = id !== step;
    views[app.step]?.hide?.();
    app.step = step;
    app.updateNav();
    views[step]?.show();
  },

  updateNav() {
    const open = { clip: true, paper: !!app.video, trim: !!app.video, review: !!app.video && app.searched, plot: !!app.video && app.shots.length > 0 };
    document.querySelectorAll('nav button').forEach((b) => {
      b.disabled = !open[b.dataset.step];
      b.toggleAttribute('aria-current', b.dataset.step === app.step);
    });
  },
};

const storageKey = (f) => `shot-tracker:${f.name}:${f.size}`;
const views = { paper: new PaperView(app), trim: new TrimView(app), review: new ReviewView(app), plot: new PlotView(app) };

async function load(file) {
  if (!file) return;
  app.notify('');
  try {
    const video = await app.busy('Opening the clip…', async (progress, signal) => {
      try { return await openVideo(file); } catch (e) {
        if (!(e instanceof UnsupportedVideoError) && !(e instanceof DOMException)) throw e;
        $('busy-text').textContent = 'This browser cannot play this format directly, so the clip is being converted on your computer. This can take several minutes.';
        return openVideo(await convertToH264(file, progress, signal));
      }
    });
    app.file = file;
    app.video = video;
    Object.assign(app, {
      papers: [], shots: [], range: [0, video.duration], title: file.name.replace(/\.[^.]+$/, ''), searched: false,
      settings: { sensitivity: DEFAULTS.sensitivity, approach: DEFAULTS.approach },
    });
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(storageKey(file))); } catch { /* start fresh */ }
    if (saved) Object.assign(app, saved);
    $('clip-name').textContent = `${file.name}, ${Math.round(video.fps)} fps, ${video.duration.toFixed(1)} s`;
    app.go(saved?.shots.length ? 'review' : 'paper');
    if (saved?.shots.length) app.notify('Your earlier work on this clip has been restored.');
    else if (video.fps < 50) app.notify('This clip has a low frame rate, so some darts may never appear on the paper. Check for missed shots during review.');
  } catch (e) {
    if (e.name !== 'AbortError') { console.error(e); app.notify(`The clip could not be opened. ${e.message}`); }
  }
}

$('find').onclick = async () => {
  const fixPaper = (text) => { app.go('paper'); app.notify(text); };
  if (!app.papers.length) return fixPaper('Mark the corners of the paper first.');
  if (!app.papers.every((p) => isValidQuad(p.corners)))
    return fixPaper('The corner handles are crossed. Put each one on the corner it is named for.');
  if (!app.papers.every((p) => p.width > 0 && p.height > 0)) return fixPaper('Enter the width and height of the paper.');
  const [a, b] = app.range;
  if (!(b > a)) return app.notify('The end of the search range must come after its start.');
  if (app.shots.length && !confirm('Search again? This replaces the shots you have now.')) return;
  app.notify('');
  const from = app.video.frameAt(a), to = app.video.frameAt(b);
  try {
    app.shots = await app.busy('Looking for darts…', (onProgress, signal) =>
      analyze(app.video, app.papers, { from, to, options: app.settings, onProgress, signal }));
    app.searched = true;
    app.save();
    views.review.reset();
    app.go('review');
    if (!app.shots.length) app.notify('No shots were found. Raise the sensitivity on the previous step, or add shots by hand here.');
  } catch (e) {
    if (e.name !== 'AbortError') { console.error(e); app.notify(`The search stopped. ${e.message}`); }
  }
};

$('file').onchange = (e) => { load(e.target.files[0]); e.target.value = ''; };
const drop = $('drop');
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());
drop.addEventListener('dragover', () => drop.classList.add('over'));
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { drop.classList.remove('over'); load(e.dataTransfer.files[0]); });
document.querySelectorAll('nav button').forEach((b) => { b.onclick = () => app.go(b.dataset.step); });
$('to-trim').onclick = () => app.go('trim');
$('to-plot').onclick = () => app.go('plot');
app.go('clip');
