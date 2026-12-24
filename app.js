// State, persistence, navigation and service worker updates.
import * as db from './db.js';
import { patch, showError, hideError } from './ui/dom.js';
import { renderHome } from './ui/home.js';
import { elapsedText, renderWorkout } from './ui/workout.js';
import { renderHistory } from './ui/history.js';
import { renderData } from './ui/data.js';
import { initTimer, syncWakeLock, unlockAudio } from './ui/timer.js';

const main = document.getElementById('main');
const freshUi = () => ({
  routineId: null,
  bodyweight: null,
  open: null, // set of the active workout whose fields are shown
  next: null, // set to do next after the last one checked
  entries: new Map(), // entries of alternatives switched away from
  historyId: null,
  editing: null,
});

const state = {
  plan: null,
  sessions: [],
  settings: { sound: true },
  active: null,
  tab: 'training',
  updateWaiting: null,
  ui: freshUi(),
};

let lastWrite = Promise.resolve();

// Every write goes through here so that a failure is always visible.
function write(promise) {
  lastWrite = promise.then(
    () => { hideError(); return true; },
    (error) => { showError('Speichern fehlgeschlagen. Die letzte Änderung ist nicht gesichert.', error); return false; },
  );
  return lastWrite;
}

async function load() {
  const [plan, sessions, settings, active] = await Promise.all([
    db.getPlan(), db.getSessions(), db.getSettings(), db.getActive(),
  ]);
  Object.assign(state, { plan, sessions, settings, active: active || null });
}

const app = {
  state,
  updateTimer: () => {},

  exercise: (id) => state.plan?.exercises.find((e) => e.id === id) || null,

  render({ top = false } = {}) {
    const workout = state.tab === 'training' && state.active;
    let screen;
    if (workout) screen = renderWorkout(app);
    else if (state.tab === 'training') screen = renderHome(app);
    else if (state.tab === 'history') screen = renderHistory(app);
    else screen = renderData(app);
    const name = workout ? 'workout' : state.tab;
    patch(main, screen.filter(Boolean).map((node) => {
      node.dataset.key = `${name}:${node.dataset.key}`;
      return node;
    }));
    for (const tab of document.querySelectorAll('#tabs button')) {
      if (tab.dataset.tab === state.tab) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    if (top) main.scrollTop = 0;
  },

  reveal(selector) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    main.querySelector(selector)?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  },

  persist() {
    if (state.active) write(db.saveActive(state.active));
  },

  async startWorkout(session) {
    state.active = { session, rest: null };
    state.ui.open = null;
    state.ui.next = null;
    state.ui.entries.clear();
    state.ui.bodyweight = null;
    app.persist();
    app.render({ top: true });
    syncWakeLock(true);
    db.requestPersistence();
  },

  async finishWorkout(session) {
    await lastWrite;
    if (!await write(db.finishActive(session))) return;
    state.active = null;
    state.sessions = [session, ...state.sessions.filter((s) => s.id !== session.id)]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    state.tab = 'history';
    state.ui.historyId = session.id;
    state.ui.editing = null;
    afterWorkout();
  },

  async discardWorkout() {
    await lastWrite;
    if (!await write(db.clearActive())) return;
    state.active = null;
    afterWorkout();
  },

  saveSession(session) {
    write(db.saveSession(session));
  },

  async deleteSession(id) {
    await lastWrite;
    if (!await write(db.deleteSession(id))) return;
    state.sessions = state.sessions.filter((s) => s.id !== id);
    state.ui.historyId = null;
    state.ui.editing = null;
    app.render({ top: true });
  },

  async savePlan(plan) {
    if (!await write(db.savePlan(plan))) return;
    state.plan = plan;
    state.ui.routineId = null;
    app.render();
  },

  saveSettings(settings) {
    state.settings = settings;
    write(db.saveSettings(settings));
    if (settings.sound) unlockAudio();
    app.render();
  },

  async replaceAll(data) {
    await lastWrite;
    if (!await write(db.replaceAll(data))) return;
    await load();
    state.ui = freshUi();
    app.render({ top: true });
    app.updateTimer();
    syncWakeLock(!!state.active);
  },

  installUpdate() {
    const worker = state.updateWaiting;
    if (!worker || state.active) return;
    updateRequested = true;
    worker.postMessage({ type: 'SKIP_WAITING' });
  },
};

function afterWorkout() {
  state.ui.open = null;
  state.ui.next = null;
  state.ui.entries.clear();
  app.render({ top: true });
  app.updateTimer();
  syncWakeLock(false);
}

let updateRequested = false;

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateRequested || reloading) return;
    reloading = true;
    location.reload();
  });
  try {
    const registration = await navigator.serviceWorker.register('sw.js');
    const found = (worker) => {
      // Without a controller this is the first installation, not an update.
      if (!worker || !navigator.serviceWorker.controller) return;
      state.updateWaiting = worker;
      app.render();
    };
    found(registration.waiting);
    const watch = (worker) => worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') found(worker);
    });
    watch(registration.installing);
    registration.addEventListener('updatefound', () => watch(registration.installing));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') registration.update().catch(() => {});
    });
  } catch (error) {
    console.warn('Service worker registration failed', error);
  }
}

async function start() {
  document.querySelector('#error button').onclick = hideError;
  window.addEventListener('unhandledrejection', (e) => showError('Unerwarteter Fehler.', e.reason));
  window.addEventListener('error', (e) => showError('Unerwarteter Fehler.', e.error));
  try {
    await load();
  } catch (error) {
    showError('Die gespeicherten Daten konnten nicht geladen werden. Bitte die App neu öffnen.', error);
    return;
  }
  for (const tab of document.querySelectorAll('#tabs button')) {
    tab.onclick = () => {
      // Tapping the open tab again leaves the history detail view.
      if (state.tab === tab.dataset.tab) state.ui.historyId = null;
      state.tab = tab.dataset.tab;
      state.ui.editing = null;
      app.render({ top: true });
    };
  }
  app.updateTimer = initTimer(app);
  app.render();
  app.updateTimer();
  setInterval(() => {
    const clock = document.getElementById('elapsed');
    if (clock && state.active) clock.textContent = elapsedText(state.active.session);
  }, 1000);
  document.addEventListener('click', () => {
    if (state.settings.sound) unlockAudio();
    syncWakeLock(!!state.active);
  }, true);
  document.addEventListener('visibilitychange', () => {
    syncWakeLock(!!state.active);
    app.updateTimer();
  });
  // iOS may leave the page shifted after the keyboard closes.
  document.addEventListener('focusout', () => setTimeout(() => {
    if (!document.activeElement?.matches('input, textarea')) window.scrollTo(0, 0);
  }, 100));
  syncWakeLock(!!state.active);
  registerServiceWorker();
}

start();
