// Sketch to Trail: the screens, the API calls, and the hand-off to the ride.

import { normaliseCourse, validateCourse, buildPath } from '../shared/course.js';
import { buildWorld } from './world/terrain.js';
import { createStage } from './world/stage.js';
import { createGame } from './world/game.js';
import { createInput } from './world/input.js';
import { createMap } from './ui/map.js';
import * as api from './api.js';

const $ = (sel) => document.querySelector(sel);
const els = {
  app: $('#app'),
  intro: $('#intro'),
  mapScreen: $('#map-screen'),
  hud: $('#hud'),
  finish: $('#finish'),
  toast: $('#toast'),
  stage: $('#stage'),
  map: $('#map'),
  mapFrame: $('.map-frame'),
  uploadBtn: $('#upload-btn'),
  sampleBtn: $('#sample-btn'),
  shelf: $('#map-shelf'),
  file: $('#file'),
  statusNote: $('#status-note'),
  exampleImg: $('#example-img'),
  callouts: $('#callouts'),
  mapTitle: $('#map-title'),
  mapStatus: $('#map-status'),
  order: $('#ride-order'),
  problems: $('#map-problems'),
  actions: $('#map-actions'),
  editForm: $('#edit-form'),
  editInput: $('#edit-input'),
  editApply: $('#edit-apply'),
  editCancel: $('#edit-cancel'),
  progressFill: $('#progress-fill'),
  progressTicks: $('#progress-ticks'),
  progressDot: $('#progress-dot'),
  timer: $('#timer'),
  caption: $('#caption'),
  hint: $('#controls-hint'),
  restartBtn: $('#restart-btn'),
  finishTime: $('#finish-time'),
  againBtn: $('#again-btn'),
  editBtn: $('#edit-btn'),
  trailsBtn: $('#trails-btn'),
};

const app = {
  screen: 'intro',
  live: false,
  model: null,
  maps: [],
  featured: null,
  image: null,
  course: null,
  playable: null,
  previous: null,
  diff: null,
  busy: false,
  autoRide: 0,
  toastTimer: 0,
  captionTimer: 0,
  hintTimer: 0,
  crashTimer: 0,
  finishTimer: 0,
};

const mapView = createMap(els.map);
const input = createInput();
const stage = createStage(els.stage);
const game = createGame(stage, input, {
  onPhase(phase) {
    if (phase === 'ride') showHud();
  },
  onRideStart() {
    showHud();
  },
  onLandmark(lm) {
    caption(lm.label);
    markTick(lm.id);
  },
  onCrash(reason) {
    toast(`${reason}. Restarting.`, 1700);
    clearTimeout(app.crashTimer);
    app.crashTimer = setTimeout(() => restartRide(), 1500);
  },
  onFinish({ time }) {
    app.rideTime = time;
    clearTimeout(app.finishTimer);
    app.finishTimer = setTimeout(() => {
      els.finishTime.textContent = `You rode it in ${time.toFixed(1)} seconds.`;
      show('finish');
    }, 900);
  },
  onHud(hud) {
    const pct = `${(hud.progress * 100).toFixed(1)}%`;
    els.progressFill.style.width = pct;
    els.progressDot.style.left = pct;
    els.timer.textContent = hud.time.toFixed(1);
  },
});

// ---------------------------------------------------------------- screens

function show(screen) {
  app.screen = screen;
  els.app.dataset.screen = screen;
  els.intro.hidden = screen !== 'intro';
  els.mapScreen.hidden = screen !== 'map';
  els.hud.hidden = screen !== 'ride';
  els.finish.hidden = screen !== 'finish';
  if (screen === 'map') requestAnimationFrame(() => mapView.redraw());
}

function toast(text, ms = 2600) {
  clearTimeout(app.toastTimer);
  els.toast.textContent = text;
  els.toast.hidden = false;
  app.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, ms);
}

function caption(text) {
  clearTimeout(app.captionTimer);
  els.caption.textContent = text;
  els.caption.classList.add('is-on');
  app.captionTimer = setTimeout(() => els.caption.classList.remove('is-on'), 1500);
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That image could not be opened.'));
    img.src = url;
  });
}

// ------------------------------------------------------------------ intro

function placeCallouts(loaded) {
  const course = loaded.course;
  const path = buildPath(course);
  const mid = path.at(path.length * 0.3);
  const items = [
    { p: { x: mid.x / path.aspect, y: mid.y }, text: 'one continuous route', dir: mid.y > 0.6 ? 'down' : 'up' },
    { p: course.route[0], text: 'start', dir: 'down' },
    { p: course.route[course.route.length - 1], text: 'finish', dir: 'up' },
  ];
  // Point at the label written furthest to the right, clear of the others.
  const lm = course.landmarks.slice().sort((a, b) => b.lx - a.lx)[0];
  if (lm) items.push({ p: { x: lm.lx, y: lm.ly }, text: 'handwritten labels', dir: lm.ly < 0.6 ? 'down' : 'up' });
  els.callouts.innerHTML = '';
  for (const item of items) {
    const el = document.createElement('span');
    const side = item.p.x > 0.55 ? ' left' : '';
    el.className = `callout ${item.dir}${side}`;
    el.style.left = `${(item.p.x * 100).toFixed(1)}%`;
    el.style.top = `${(item.p.y * 100).toFixed(1)}%`;
    const pin = document.createElement('i');
    const text = document.createElement('b');
    text.textContent = item.text;
    el.append(pin, text);
    els.callouts.append(el);
  }
}

/**
 * Fetch a bundled map: its photo and the course that was drawn from it. The
 * result is kept so the shelf can be clicked more than once.
 */
function loadMap(map) {
  if (!map.loaded) {
    map.loaded = (async () => {
      const res = await fetch(map.course);
      if (!res.ok) throw new Error(`${map.title} could not be loaded.`);
      const json = await res.json();
      const img = await loadImage(map.image);
      const { course, errors } = normaliseCourse(json, { aspect: img.width / img.height, source: 'map' });
      if (!course) throw new Error(errors[0]?.message || `${map.title} could not be read.`);
      const check = validateCourse(course);
      if (!check.ok) throw new Error(check.errors[0].message);
      return { course, image: img, url: map.image, aspect: img.width / img.height };
    })().catch((err) => {
      map.loaded = null;
      throw err;
    });
  }
  return map.loaded;
}

function renderShelf() {
  els.shelf.innerHTML = '';
  for (const map of app.maps) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'map-card';
    btn.dataset.slug = map.slug;
    const photo = document.createElement('span');
    photo.className = 'map-card-photo';
    const img = document.createElement('img');
    img.src = map.thumb;
    img.alt = '';
    img.loading = 'lazy';
    photo.append(img);
    const title = document.createElement('span');
    title.className = 'map-card-title';
    title.textContent = map.title;
    const meta = document.createElement('span');
    meta.className = 'map-card-meta';
    const count = map.landmarks;
    meta.textContent = count ? `${count} landmark${count === 1 ? '' : 's'}` : 'Plain trail';
    btn.append(photo, title, meta);
    btn.addEventListener('click', () => {
      runMap(map).catch((err) => toast(err.message, 4000));
    });
    li.append(btn);
    els.shelf.append(li);
  }
}

async function loadMaps() {
  const res = await fetch('/maps/index.json');
  if (!res.ok) throw new Error('The bundled trails are missing.');
  const json = await res.json();
  const maps = Array.isArray(json?.maps) ? json.maps.filter((m) => m && m.slug && m.image && m.course && m.thumb) : [];
  if (!maps.length) throw new Error('The bundled trails are missing.');
  app.maps = maps;
  app.featured = maps.find((m) => m.featured) || maps[0];
  renderShelf();
  const loaded = await loadMap(app.featured);
  els.exampleImg.src = loaded.url;
  placeCallouts(loaded);
}

// -------------------------------------------------------------------- map

function setActions(list) {
  els.actions.innerHTML = '';
  for (const item of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn${item.primary ? ' primary' : ''}`;
    btn.textContent = item.label;
    if (item.id) btn.id = item.id;
    btn.addEventListener('click', item.onClick);
    els.actions.append(btn);
  }
}

function setProblems(list) {
  els.problems.innerHTML = '';
  const items = [...new Set((list || []).filter(Boolean))];
  els.problems.hidden = items.length === 0;
  for (const text of items) {
    const li = document.createElement('li');
    li.textContent = text;
    els.problems.append(li);
  }
}

function renderOrder(course, diff = null) {
  els.order.innerHTML = '';
  const changed = new Set((diff?.moved || []).map((m) => m.id));
  for (const lm of course.landmarks) {
    const li = document.createElement('li');
    if (changed.has(lm.id)) li.className = 'is-changed';
    const label = document.createElement('span');
    label.textContent = String(els.order.children.length + 1);
    li.append(label, document.createTextNode(lm.label));
    els.order.append(li);
  }
}

function sizeMapFrame() {
  const img = app.image?.img;
  if (!img || !els.mapFrame) return;
  const w = els.mapFrame.clientWidth || 1;
  const h = Math.min(window.innerHeight * 0.86, (w * img.height) / img.width);
  els.mapFrame.style.height = `${Math.max(260, Math.round(h))}px`;
}

function openMap(mode, data = {}) {
  show('map');
  mapView.setImage(app.image.img);
  sizeMapFrame();
  els.editForm.hidden = true;
  els.mapStatus.classList.remove('is-error');
  setProblems([]);
  if (mode === 'reading') {
    els.mapTitle.textContent = 'Reading the sketch';
    els.mapStatus.textContent = 'Tracing the route and reading the labels.';
    els.order.innerHTML = '';
    setActions([]);
  } else if (mode === 'traced') {
    els.mapTitle.textContent = app.course.title;
    const count = app.course.landmarks.length;
    const extra = (data.warnings || []).filter(Boolean);
    els.mapStatus.textContent = count
      ? `Traced the route and ${count} landmark${count === 1 ? '' : 's'}, in ride order.`
      : 'Traced the route. No landmarks were recognised.';
    setProblems(extra);
    setActions([
      { id: 'ride-btn', label: 'Ride it', primary: true, onClick: () => rideCourse(app.course) },
      { id: 'another-btn', label: 'Upload another', onClick: () => els.file.click() },
      { id: 'shelf-btn', label: 'Other trails', onClick: () => show('intro') },
    ]);
  } else if (mode === 'error') {
    els.mapTitle.textContent = data.title || 'That sketch needs a fix';
    els.mapStatus.textContent = data.message;
    els.mapStatus.classList.add('is-error');
    setProblems(data.problems);
    const actions = [
      { id: 'retry-btn', label: 'Try again', primary: true, onClick: () => interpret() },
      { id: 'another-btn', label: 'Choose another photo', onClick: () => els.file.click() },
      { id: 'sample-btn-2', label: 'Ride the sample', onClick: () => runSample() },
    ];
    if (app.playable) {
      actions.push({ id: 'last-btn', label: 'Ride the last course', onClick: () => rideCourse(app.playable) });
    }
    setActions(actions);
  } else if (mode === 'edit') {
    els.mapTitle.textContent = 'Edit the trail';
    els.mapStatus.textContent = 'Say what should change. Anything you do not name stays where it is.';
    setActions([]);
    els.editForm.hidden = false;
    els.editInput.value = '';
    els.editInput.focus();
  } else if (mode === 'working') {
    els.mapTitle.textContent = 'Edit the trail';
    els.mapStatus.textContent = 'Working out the change.';
    setActions([]);
    els.editForm.hidden = false;
  } else if (mode === 'edited') {
    els.mapTitle.textContent = 'Trail updated';
    els.mapStatus.textContent = data.message || 'The trail has changed.';
    setActions([
      { id: 'ride-btn', label: 'Ride the revised course', primary: true, onClick: () => rideCourse(app.course) },
      { id: 'more-btn', label: 'Edit again', onClick: () => openMap('edit') },
    ]);
    els.editForm.hidden = false;
    els.editInput.value = '';
  } else if (mode === 'edit-error') {
    els.mapTitle.textContent = 'That change did not apply';
    els.mapStatus.textContent = data.message;
    els.mapStatus.classList.add('is-error');
    setProblems(data.problems);
    setActions([
      { id: 'ride-btn', label: 'Ride the current course', primary: true, onClick: () => rideCourse(app.course) },
    ]);
    els.editForm.hidden = false;
    els.editInput.focus();
  }
}

// ----------------------------------------------------------- interpretation

async function interpret() {
  if (!app.image || app.busy) return;
  app.busy = true;
  openMap('reading');
  const res = await api.interpret({
    image: app.image.dataUrl,
    aspect: app.image.aspect,
    rotated: Boolean(app.image.rotated),
  });
  app.busy = false;
  if (!res.ok) {
    mapView.clearCourse();
    openMap('error', {
      title: res.code === 'ambiguous_sketch' || res.code === 'unusable_course' ? 'That sketch needs a fix' : 'Could not read that sketch',
      message: res.message,
      problems: res.problems,
    });
    return;
  }
  const { course, errors, warnings } = normaliseCourse(res.course, { aspect: app.image.aspect, source: 'interpreted' });
  const check = course ? validateCourse(course) : { ok: false, errors, warnings: [] };
  if (!course || !check.ok) {
    mapView.clearCourse();
    openMap('error', {
      title: 'That sketch needs a fix',
      message: (check.errors[0] || errors[0] || {}).message || 'The sketch could not be turned into a course.',
      problems: check.errors.map((e) => e.message),
    });
    return;
  }
  app.course = course;
  app.playable = course;
  app.previous = null;
  app.diff = null;
  mapView.setCourse(course, { animate: true });
  renderOrder(course);
  openMap('traced', { warnings: [...(res.warnings || []), ...warnings, ...check.warnings] });
}

async function handleFile(file) {
  if (!file) return;
  clearTimeout(app.autoRide);
  try {
    const url = URL.createObjectURL(file);
    const img = await loadImage(url);
    const max = 1600;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    const clean = canvas.toDataURL('image/jpeg', 0.9);
    const forModel = prepareForModel(canvas);
    if (app.image?.url && app.image.url.startsWith('blob:')) URL.revokeObjectURL(app.image.url);
    app.image = { url: clean, img, aspect: w / h, dataUrl: forModel.dataUrl, rotated: forModel.rotated, name: file.name };
    app.course = null;
    app.previous = null;
    app.diff = null;
    mapView.setImage(img);
    mapView.clearCourse();
    await interpret();
  } catch (err) {
    toast(err.message || 'That file could not be opened. Try a PNG or JPEG photo.', 4000);
  }
}

/**
 * Prepare the photo for the interpreter: turn a portrait page to landscape,
 * which it reads more accurately, and draw a faint numbered grid over it so
 * the positions it reports can be trusted. The rider only ever sees the
 * clean photo.
 */
function prepareForModel(canvas) {
  const rotated = canvas.height > canvas.width;
  const out = document.createElement('canvas');
  out.width = rotated ? canvas.height : canvas.width;
  out.height = rotated ? canvas.width : canvas.height;
  const ctx = out.getContext('2d');
  if (rotated) {
    ctx.translate(out.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(canvas, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    ctx.drawImage(canvas, 0, 0);
  }
  const size = Math.max(out.width, out.height);
  ctx.strokeStyle = 'rgba(40, 70, 110, 0.2)';
  ctx.lineWidth = Math.max(1, size / 900);
  ctx.fillStyle = 'rgba(40, 70, 110, 0.8)';
  ctx.font = `${Math.round(size / 52)}px Kalam, sans-serif`;
  ctx.textBaseline = 'alphabetic';
  for (let i = 1; i < 10; i++) {
    const x = Math.round((out.width * i) / 10);
    const y = Math.round((out.height * i) / 10);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, out.height);
    ctx.moveTo(0, y);
    ctx.lineTo(out.width, y);
    ctx.stroke();
    ctx.fillText((i / 10).toFixed(1), x + 4, out.height - 6);
    ctx.fillText((i / 10).toFixed(1), 4, y - 4);
  }
  return { dataUrl: out.toDataURL('image/jpeg', 0.92), rotated };
}

async function runMap(map) {
  clearTimeout(app.autoRide);
  const loaded = await loadMap(map);
  app.image = { url: loaded.url, img: loaded.image, aspect: loaded.aspect, dataUrl: null };
  app.course = loaded.course;
  app.playable = loaded.course;
  app.previous = null;
  app.diff = null;
  mapView.setImage(loaded.image);
  mapView.setCourse(app.course, { animate: true });
  renderOrder(app.course);
  openMap('traced');
  // A bundled trail runs from the opening screen to the finish without
  // another click. Touching the map cancels it.
  app.autoRide = setTimeout(() => rideCourse(app.course), 2600);
}

function runSample() {
  if (!app.featured) return Promise.reject(new Error('The bundled trails are missing.'));
  return runMap(app.featured);
}

// ------------------------------------------------------------------- ride

function showHud() {
  show('ride');
  els.hint.classList.remove('is-off');
  clearTimeout(app.hintTimer);
  app.hintTimer = setTimeout(() => els.hint.classList.add('is-off'), 5200);
}

function buildTicks(world) {
  els.progressTicks.innerHTML = '';
  const length = world.trail.length;
  for (const lm of world.course.landmarks || []) {
    const tick = document.createElement('i');
    tick.dataset.id = lm.id;
    tick.style.left = `${(lm.t * 100).toFixed(1)}%`;
    els.progressTicks.append(tick);
  }
  els.progressFill.style.width = '0%';
  els.progressDot.style.left = '0%';
  els.timer.textContent = '0.0';
  void length;
}

function markTick(id) {
  const tick = els.progressTicks.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (tick) tick.classList.add('is-passed');
}

async function rideCourse(course) {
  clearTimeout(app.autoRide);
  clearTimeout(app.finishTimer);
  clearTimeout(app.crashTimer);
  app.course = course;
  app.playable = course;
  show('ride');
  els.hud.hidden = true;
  try {
    const world = buildWorld(course);
    await game.load(world, app.image.url);
    buildTicks(world);
    game.startTransform();
  } catch (err) {
    console.error(err);
    show('map');
    openMap('error', { title: 'Could not build that trail', message: err.message || 'The trail could not be built.', problems: [] });
  }
}

function restartRide() {
  clearTimeout(app.crashTimer);
  clearTimeout(app.finishTimer);
  if (!game.ride) return;
  game.restart();
}

// ------------------------------------------------------------------- edit

function openEdit() {
  clearTimeout(app.finishTimer);
  app.previous = null;
  app.diff = null;
  mapView.setCourse(app.course, {});
  renderOrder(app.course);
  openMap('edit');
}

async function applyEdit(event) {
  event.preventDefault();
  if (app.busy) return;
  const instruction = els.editInput.value.trim();
  if (!instruction) {
    els.editInput.focus();
    return;
  }
  app.busy = true;
  els.editApply.disabled = true;
  openMap('working');
  const res = await api.editCourse({ course: app.course, instruction });
  app.busy = false;
  els.editApply.disabled = false;
  if (!res.ok) {
    openMap('edit-error', { message: res.message, problems: res.problems });
    return;
  }
  const check = validateCourse(res.course);
  if (!check.ok) {
    openMap('edit-error', { message: check.errors[0].message, problems: check.errors.map((e) => e.message) });
    return;
  }
  app.previous = app.course;
  app.course = res.course;
  app.playable = res.course;
  app.diff = res.diff;
  mapView.setCourse(res.course, { previousCourse: app.previous, diffResult: res.diff, animate: true });
  renderOrder(res.course, res.diff);
  openMap('edited', { message: res.message });
}

// ------------------------------------------------------------------ wiring

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  game.resize(w, h);
  if (app.screen === 'map') {
    sizeMapFrame();
    mapView.redraw();
  }
}

els.uploadBtn.addEventListener('click', () => els.file.click());
els.file.addEventListener('change', () => {
  const file = els.file.files?.[0];
  els.file.value = '';
  handleFile(file);
});
els.sampleBtn.addEventListener('click', () => {
  runSample().catch((err) => toast(err.message, 4000));
});
els.map.addEventListener('pointerdown', () => clearTimeout(app.autoRide));
els.editForm.addEventListener('submit', applyEdit);
els.editCancel.addEventListener('click', () => {
  if (app.playable) rideCourse(app.playable);
  else runSample().catch((err) => toast(err.message, 4000));
});
els.restartBtn.addEventListener('click', restartRide);
els.againBtn.addEventListener('click', restartRide);
els.editBtn.addEventListener('click', openEdit);
els.trailsBtn.addEventListener('click', () => show('intro'));
input.onRestart(() => {
  if (app.screen === 'ride' || app.screen === 'finish') restartRide();
});
for (const btn of document.querySelectorAll('#touch button')) input.bindButton(btn, btn.dataset.action);
window.addEventListener('resize', resize);

async function boot() {
  resize();
  try {
    await loadMaps();
  } catch (err) {
    console.error(err);
    els.statusNote.textContent = 'The bundled trails could not be loaded.';
    els.sampleBtn.disabled = true;
    els.shelf.hidden = true;
  }
  const status = await api.getStatus();
  app.live = Boolean(status.ok && status.live);
  app.model = status.model || null;
  if (app.live) {
    els.statusNote.textContent = 'Live interpretation is on. The bundled trails work without it.';
  } else {
    els.statusNote.textContent = 'No API key on the server, so uploads will not be interpreted. The bundled trails run without one.';
  }
}

// A small hook so the end-to-end check can read what the app is holding.
window.__sketchToTrail = {
  get course() {
    return app.course;
  },
  get screen() {
    return app.screen;
  },
  get ride() {
    return game.ride ? { ...game.ride.state, length: game.ride.length } : null;
  },
};

boot();
