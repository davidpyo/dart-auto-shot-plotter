import { openVideo, captureRate, convertToH264, UnsupportedVideoError } from './video.js';
import { analyze, findEnds } from './analyze.js';
import { workOf, writeProject, readProject, fitWork, timeFactor } from './project.js';
import { isValidQuad, pointInPolygon } from './geometry.js';
import { DEFAULTS } from './detector.js';
import { PaperView } from './paper-view.js';
import { TrimView } from './trim-view.js';
import { ReviewView } from './review-view.js';
import { PlotView, download } from './plot-view.js';
import { LAYOUTS } from './markers.js';
import { keepAwake } from './touch.js';
import { templatePdf } from './template.js';

const $ = (id) => document.getElementById(id);
const SPARE = 1; // seconds kept before the first and after the last suggested shot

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
    try {
      localStorage.setItem(storageKey(app.file), JSON.stringify({ ...workOf(app), fps: app.video.fps }));
    } catch { /* private browsing or full storage: the session still works */ }
  },

  async busy(text, task) {
    const abort = new AbortController();
    $('busy-text').textContent = text;
    $('busy-bar').removeAttribute('value');
    $('busy').hidden = false;
    $('busy-cancel').onclick = () => abort.abort();
    $('busy-cancel').focus();
    const rest = keepAwake();
    try {
      return await task((p) => { $('busy-bar').value = p; }, abort.signal);
    } finally { rest(); $('busy').hidden = true; }
  },

  go(step) {
    for (const id of ['clip', 'paper', 'trim', 'review', 'plot']) $(id).hidden = id !== step;
    views[app.step]?.hide?.();
    if (app.step !== step) window.scrollTo(0, 0);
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

let pending = null; // project file waiting for its clip

/** Puts the app at the start of the work on the open clip, or at saved work. */
function begin(work) {
  Object.assign(app, {
    papers: [], shots: [], range: [0, app.video.duration], title: app.file.name.replace(/\.[^.]+$/, ''), searched: false,
    settings: { sensitivity: DEFAULTS.sensitivity, approach: DEFAULTS.approach },
  }, work);
  views.review.reset();
  app.go(app.shots.length ? 'review' : 'paper');
}

async function load(file) {
  if (!file) return;
  app.notify('');
  try {
    const video = await app.busy('Opening the clip…', async (progress, signal) => {
      try { return await openVideo(file); } catch (e) {
        if (!(e instanceof UnsupportedVideoError) && !(e instanceof DOMException)) throw e;
        $('busy-text').textContent = 'This browser cannot play this format directly, so the clip is being converted on your computer. This can take several minutes.';
        const rate = await captureRate(file).catch(() => 0);
        return openVideo(await convertToH264(file, progress, signal), rate);
      }
    });
    app.file = file;
    app.video = video;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(storageKey(file))); } catch { /* start fresh */ }
    if (saved) {
      const { fps, ...work } = saved, k = timeFactor(fps, video);
      saved = { ...work, ...(work.range && { range: work.range.map((t) => t * k) }) };
    }
    let fromProject = false, otherClip = '';
    if (pending && pending.clip.size !== file.size) otherClip = pending.clip.name;
    else if (pending) {
      fromProject = !saved?.shots.length || confirm('This browser also has saved work on this clip. Replace it with the project file?');
      if (fromProject) saved = fitWork(pending, video);
      pending = null;
    }
    $('current-name').textContent = file.name;
    $('current').hidden = false;
    $('clip-name').textContent = `${file.name}, ${Math.round(video.fps)} fps${video.savedFps ? ` slow motion, saved as ${Math.round(video.savedFps)} fps` : ''}, ${video.duration.toFixed(1)} s`;
    begin(saved);
    if (fromProject) app.save();
    if (otherClip) app.notify(`This is not the clip of your project file, so it was opened without it. The project belongs to ${otherClip}.`);
    else if (fromProject) app.notify('Your work from the project file has been opened.');
    else if (saved?.shots.length) app.notify('Your earlier work on this clip has been restored. To begin again, press Start over on the Clip page.');
    else if (video.savedFps) app.notify(`This clip was filmed at ${Math.round(video.fps)} fps and saved to play ${Math.round(video.fps / video.savedFps)} times slower. The app uses the real speed.`);
    else if (video.fps < 50) app.notify('This clip has a low frame rate, so some darts may never appear on the paper. Check for missed shots during review.');
  } catch (e) {
    if (e.name !== 'AbortError') { console.error(e); app.notify(`The clip could not be opened. ${e.message}`); }
  }
}

async function openProject(file, clipFollows) {
  try {
    const project = readProject(await file.text());
    if (clipFollows || !app.video || app.file.size !== project.clip.size) {
      pending = project;
      app.go('clip');
      app.notify(`The project file is ready. Now choose its clip, ${project.clip.name}.`);
    } else {
      if (app.shots.length && !confirm('Replace the work you have now on this clip with the project file?')) return;
      pending = null;
      begin(fitWork(project, app.video));
      app.save();
      app.notify('Your work from the project file has been opened.');
    }
  } catch (e) { app.notify(e.message); }
}

/** Opens a clip, a project file, or both together. */
async function open(files) {
  const list = [...files], project = list.find((f) => /\.json$/i.test(f.name)), clip = list.find((f) => f !== project);
  if (project) await openProject(project, !!clip);
  if (clip) await load(clip);
}

/** Sends the user back if the papers cannot be used for a search. */
function papersReady() {
  const fixPaper = (text) => { app.go('paper'); app.notify(text); return false; };
  if (app.settings.markers && !app.papers.some((p) => p.fit)) return fixPaper('No printed markers were found yet. Find them first, or mark the paper by hand.');
  if (!app.papers.length) return fixPaper('Mark the corners of the paper first.');
  if (!app.papers.every((p) => isValidQuad(p.corners)))
    return fixPaper('The corner handles are crossed. Put each one on the corner it is named for.');
  if (!app.papers.every((p) => p.width > 0 && p.height > 0)) return fixPaper('Enter the width and height of the paper.');
  return true;
}

$('suggest').onclick = async () => {
  if (!papersReady()) return;
  app.notify('');
  views.trim.preview.pause();
  const { video } = app;
  try {
    const ends = await app.busy('Looking for the first and last shot…', (onProgress, signal) =>
      findEnds(video, app.papers, { options: app.settings, onProgress, signal }));
    if (!ends) return app.notify('No shots were found in the quick scan. Check the paper corners, or set the markers by hand.');
    const [first, last] = ends.map((f) => video.times[f]);
    app.range = [Math.max(0, first - SPARE), Math.min(video.duration, last + SPARE)];
    app.save();
    app.go('trim');
    app.notify(`The first shot was seen at ${first.toFixed(1)} s and the last at ${last.toFixed(1)} s, and the markers are set just outside. Check that no shot lies beyond them.`);
  } catch (e) {
    if (e.name !== 'AbortError') { console.error(e); app.notify(`The scan stopped. ${e.message}`); }
  }
};

$('find').onclick = async () => {
  if (!papersReady()) return;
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

for (const id of ['file', 'project-file']) $(id).onchange = (e) => { open(e.target.files); e.target.value = ''; };
$('template-layout').replaceChildren(...LAYOUTS.map((l, i) => new Option(l.name, i)));
$('template-save').onclick = () => {
  const [layout, target] = [$('template-layout'), $('template-target')].map((s) => Number(s.value));
  const name = `target_${'AB'[target]}_${LAYOUTS[layout].name.replace(/\W+/g, '_').toLowerCase()}.pdf`;
  download(new Blob([templatePdf(layout, target)], { type: 'application/pdf' }), name);
};
$('open-project').onclick = () => $('project-file').click();
document.querySelectorAll('.save-project').forEach((b) => {
  b.onclick = () => download(new Blob([writeProject(app)], { type: 'application/json' }), `${app.file.name.replace(/\.[^.]+$/, '')}_shots.json`);
});
$('start-over').onclick = () => {
  if (!confirm('Start over with this clip? This deletes its paper corners, shots and settings from this browser. The video stays as it is.')) return;
  localStorage.removeItem(storageKey(app.file));
  begin(null);
  app.notify('');
};
const drop = $('drop');
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());
drop.addEventListener('dragover', () => drop.classList.add('over'));
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { drop.classList.remove('over'); open(e.dataTransfer.files); });
document.querySelectorAll('nav button').forEach((b) => { b.onclick = () => app.go(b.dataset.step); });
$('to-trim').onclick = () => app.go('trim');
$('to-plot').onclick = () => app.go('plot');
app.go('clip');
