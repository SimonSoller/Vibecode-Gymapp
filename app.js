// State, persistence, navigation and service worker updates.
import * as db from './db.js';
import { takeNotes } from './formats.js';
import { library, withNotes } from './plan.js';
import { paceOf } from './logic.js';
import { compact, createNav, knownEditor, sameView } from './nav.js';
import { DAY, newestFirst } from './sessions.js';
import { exerciseStats } from './stats.js';
import { patch, fillLists, showError, hideError, dismissDialog, holdSteps, trackInput } from './ui/dom.js';
import { enterScreen, settleTexts } from './ui/motion.js';
import { renderHome } from './ui/home.js';
import { elapsedText, leaveWorkout, renderWorkout, showCurrentBlock, showRemaining } from './ui/workout.js';
import { renderHistory } from './ui/history.js';
import { renderStats } from './ui/stats.js';
import { renderData } from './ui/data.js';
import { renderEditor } from './ui/plan.js';
import { forgetAi, initAi, summarizeFinished, wakeAi, watchWorkout } from './ui/ai.js';
import { showBarTitle } from './ui/parts.js';
import { stopRest, syncWakeLock, updateRest } from './ui/timer.js';

/** @typedef {import('./types.js').App} App */
/** @typedef {import('./types.js').State} State */
/** @typedef {import('./types.js').Ui} Ui */
/** @typedef {import('./types.js').View} View */

const main = document.getElementById('main');
// With what the screen is about, which tells the chart of one exercise or training from that of another.
function enter(kind) {
  const { tab, ui } = state;
  enterScreen(main, kind, `${tab} ${(tab === 'stats' && ui.statsId) || (tab === 'history' && ui.historyId) || ''}`);
}
/** @returns {Ui} */
const freshUi = () => ({
  routineId: null,
  bodyweight: null,
  minutes: null, // time for today in minutes, null: no limit
  force: {}, // exercises put in or left out by hand for today, by id
  open: null, // set of the active workout whose fields are shown
  next: null, // set to do next after the last one checked
  shown: null, // finished block of the workout opened by hand
  entries: new Map(), // entries of alternatives switched away from
  historyId: null,
  editing: null,
  statsId: null, // exercise shown in detail
  statsMetric: null,
  statsPoint: null, // session id of the point picked in the chart
  statsPart: 'exercises', // or 'muscles': what the overview of the evaluation shows
  musclePeriod: 28, // days shown in the muscle card, null for everything
  muscleDetails: false,
  muscleEdit: false,
  muscle: null, // selected in the body figure
  editor: false, // plan editor on the data tab
  editRoutine: null,
  editExercise: null,
  editSlot: null, // "block.slot" the exercise was opened from
  draft: null, // {key, text, error} of the editor field being typed in
  editorAll: false, // list of all exercises unfolded
  editorMore: false,
});

/** @type {State} */
const state = {
  plan: null,
  sessions: [],
  active: null,
  muscles: {}, // own muscle choice per exercise id
  lastBackup: null, // ISO time
  backupSnoozedUntil: null,
  notBackedUp: [], // ids of trainings, see endMoved()
  ai: { on: false, key: '', tested: false }, // the AI summary, of this device only
  aiJobs: { jobs: {}, failed: {} }, // what is asked of Google for it, of this device only
  tab: 'training',
  updateWaiting: null,
  ui: freshUi(),
};

let lastWrite = Promise.resolve(true);

// Every write goes through here so that a failure is always visible.
function write(promise) {
  lastWrite = promise.then(
    () => { hideError(); return true; },
    (error) => { showError('Speichern fehlgeschlagen. Die letzte Änderung ist nicht gesichert.', error); return false; },
  );
  return lastWrite;
}

// Set while the running workout is being finished, discarded or replaced: saving it then would bring it back.
let ending = false;

/** A write that ends the running workout. */
async function writeEnd(promise) {
  ending = true;
  try {
    return await write(promise);
  } finally {
    ending = false; // the caller drops the workout before any event can save it again
  }
}

async function load() {
  const [plan, sessions, active, muscles, lastBackup, backupSnoozedUntil, ai, aiJobs, notBackedUp] = await Promise.all([
    db.getPlan(), db.getSessions(), db.getActive(), db.getMuscles(), db.getLastBackup(), db.getBackupSnooze(), db.getAi(),
    db.getAiJobs(), db.getNotBackedUp(),
  ]);
  Object.assign(state, {
    plan, sessions, active: active || null, muscles: muscles || {}, lastBackup, backupSnoozedUntil,
    notBackedUp: notBackedUp ?? [],
    ai: { on: ai?.on === true, key: typeof ai?.key === 'string' ? ai.key : '', tested: ai?.tested === true },
    aiJobs: { jobs: aiJobs?.jobs ?? {}, failed: aiJobs?.failed ?? {}, early: aiJobs?.early },
  });
  await updateNotes();
}

// Writes the plan. It holds every typed note, so the running workout need not carry them any more.
async function writePlan() {
  const notes = state.active?.notes;
  if (!await write(db.savePlan(state.plan))) return false;
  if (notes && state.active?.notes === notes) {
    delete state.active.notes;
    app.persist();
  }
  return true;
}

// Notes the plan on disk is missing: those of a version that kept them in the trainings only, taken over once,
// and those typed in a workout when the app was closed before the field was left.
async function updateNotes() {
  const taken = await db.getNotesTaken();
  const typed = state.active?.notes;
  if (!taken) state.plan = takeNotes(state.plan, state.sessions, state.active);
  if (typed && state.plan) state.plan = withNotes(state.plan, typed);
  if (state.plan && (!taken || typed) && !await writePlan()) return;
  if (!taken) await write(db.saveNotesTaken());
}

const currentView = () => compact({ tab: state.tab, ...pick(state.ui) });
const pick = ({ historyId, statsId, editor, editRoutine, editExercise, editSlot }) =>
  ({ historyId, statsId, editor, editRoutine, editExercise, editSlot });

// Only the navigation in nav.js and the fallback in render() call this.
/** @param {View} view @param {{ tabSwitch?: boolean }} [options] */
function showView(view, { tabSwitch = false } = {}) {
  const { historyId, statsId, editor = false, editRoutine = null, editExercise = null, editSlot = null } = view;
  state.tab = view.tab;
  Object.assign(state.ui, { historyId, statsId, editor, editRoutine, editExercise, editSlot, editing: null, draft: null });
  if (!editor) Object.assign(state.ui, { editorAll: false, editorMore: false });
  if (!tabSwitch) Object.assign(state.ui, { statsMetric: null, statsPoint: null, muscleEdit: false });
}

// An id that no longer exists shows the list.
/** @param {View} view @returns {View} */
function knownView(view) {
  const { historyId, statsId } = view;
  return knownEditor({
    ...view,
    historyId: state.sessions.some((s) => s.id === historyId) ? historyId : null,
    statsId: exerciseStats(state.sessions).some((e) => e.id === statsId) ? statsId : null,
  }, state.plan, state.active);
}

const nav = createNav({
  history: window.history,
  get: currentView,
  set: showView,
  known: knownView,
  dismiss: dismissDialog,
  scroll: () => main.scrollTop,
  render(scroll, kind) {
    arrive(() => {
      app.render();
      if (scroll) fillLists(); // the position may lie beyond the first rows
      if (scroll !== null) main.scrollTop = scroll;
    });
    enter(kind);
  },
});

// A running workout that comes on screen shows where one is, wherever the page was.
function arrive(draw) {
  const there = () => !!main.querySelector('.workout-head');
  const was = there();
  draw();
  if (!was && there()) showCurrentBlock(app);
}

// Exercises the plan no longer has, rebuilt from history; kept until plan, sessions or workout are replaced.
let rebuilt = { of: [], found: new Map() };
function rebuiltExercise(id) {
  const { plan, sessions, active } = state;
  if ([plan, sessions, active].some((v, i) => v !== rebuilt.of[i])) rebuilt = { of: [plan, sessions, active], found: new Map() };
  if (!rebuilt.found.has(id)) {
    const known = library(null, active ? [...sessions, active.session] : sessions);
    for (const { exercise } of known) rebuilt.found.set(exercise.id, exercise);
    if (!rebuilt.found.has(id)) rebuilt.found.set(id, null);
  }
  return rebuilt.found.get(id);
}

/** @type {App} */
const app = {
  state,
  nav,

  exercise(id) {
    const planned = state.plan?.exercises.find((e) => e.id === id);
    if (planned) return planned;
    const rebuilt = rebuiltExercise(id);
    // A step chosen in the running workout for an exercise the plan does not have.
    const steps = state.active?.steps;
    return rebuilt && steps && Object.hasOwn(steps, id) ? { ...rebuilt, weightStep: steps[id], weights: null } : rebuilt;
  },

  render({ top = false, move } = {}) {
    settleTexts(); // any render ends the show of taken values
    // A workout or a changed plan can take away what the editor shows.
    const known = knownEditor(currentView(), state.plan, state.active);
    if (!sameView(known, currentView())) {
      showView(known, { tabSwitch: true });
      nav.sync();
    }
    const workout = state.tab === 'training' && state.active;
    let screen;
    if (workout) screen = renderWorkout(app);
    else if (state.tab === 'training') screen = renderHome(app);
    else if (state.tab === 'stats') screen = renderStats(app);
    else if (state.tab === 'history') screen = renderHistory(app);
    else screen = state.ui.editor ? renderEditor(app) : renderData(app);
    if (!workout) leaveWorkout();
    const name = workout ? 'workout' : state.tab;
    patch(main, screen.filter(Boolean).map((node) => {
      // Memoized nodes come back with the prefix they got the first time.
      if (!node.dataset.key.startsWith(`${name}:`)) node.dataset.key = `${name}:${node.dataset.key}`;
      return node;
    }));
    document.getElementById('tabs').dataset.tab = state.tab; // where style.css puts the marker
    for (const tab of document.querySelectorAll('#tabs button')) {
      if (tab.dataset.tab === state.tab) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    const training = document.querySelector('#tabs [data-tab="training"]');
    const running = !!state.active && state.tab !== 'training';
    training.classList.toggle('running', running); // the dot of style.css
    if (running) training.setAttribute('aria-label', 'Training, läuft gerade');
    else training.removeAttribute('aria-label');
    // Views ask for the top where they replace the screen: the second tap of a double tap must not land on it.
    if (top) {
      main.scrollTop = 0;
      nav.moved();
    }
    showBarTitle(main);
    if (move) enter(move);
  },

  /**
   * A note typed in the running workout is the exercise's note from now on. Memory has it at once; saveNotes()
   * writes the plan, and until then `active.notes` keeps it across a restart. Follow with persist().
   */
  setNote(exerciseId, note) {
    const plan = state.plan && withNotes(state.plan, { [exerciseId]: note });
    if (plan === state.plan) return;
    state.plan = plan;
    state.active.notes = { ...state.active.notes, [exerciseId]: note };
  },

  saveNotes() {
    if (state.active?.notes) writePlan();
  },

  persist() {
    if (state.active && !ending) write(db.saveActive(state.active));
    watchWorkout(); // the last tick already asks for the summary
  },

  async startWorkout(session) {
    state.active = { session, pace: paceOf(state.sessions) };
    state.ui.open = null;
    state.ui.next = null;
    state.ui.entries.clear();
    state.ui.bodyweight = null;
    state.ui.minutes = null;
    state.ui.force = {};
    app.persist();
    app.render({ top: true, move: 'new' });
    syncWakeLock(true);
    db.requestPersistence();
  },

  async finishWorkout(session) {
    app.saveNotes();
    await lastWrite;
    if (!await writeEnd(db.finishActive(session))) return;
    app.endMoved(session, new Date().toISOString());
    state.active = null;
    state.sessions = [session, ...state.sessions.filter((s) => s.id !== session.id)]
      .sort(newestFirst);
    afterWorkout();
    summarizeFinished(session); // does not wait: the screen changes at once
    nav.finish(session.id);
  },

  async discardWorkout() {
    app.saveNotes(); // notes stay, unlike the rest
    await lastWrite;
    if (!await writeEnd(db.clearActive())) return;
    forgetAi(state.active.session.id);
    state.active = null;
    afterWorkout();
    app.render({ top: true, move: 'new' });
  },

  /**
   * A training ends earlier than `from` says: it was finished then, or its end was so. If a backup was made in
   * between, it lacks the training, which the new end does not tell.
   */
  endMoved(session, from) {
    const last = Date.parse(state.lastBackup);
    if (!(Date.parse(from) > last && Date.parse(session.endedAt) <= last) || state.notBackedUp.includes(session.id)) return;
    state.notBackedUp = [...state.notBackedUp, session.id];
    write(db.saveNotBackedUp(state.notBackedUp));
  },

  saveSession(session) {
    // Every change to a training replaces the array: statistics, records and lists are cached by its identity.
    state.sessions = [...state.sessions];
    write(db.saveSession(session));
  },

  /** Adds sessions not known yet and returns their number, or null if saving failed. */
  async addSessions(sessions) {
    await lastWrite;
    const known = new Set(state.sessions.map((s) => s.id));
    const added = sessions.filter((s) => !known.has(s.id));
    if (!await write(db.addSessions(added))) return null;
    state.sessions = [...state.sessions, ...added].sort(newestFirst);
    app.render();
    return added.length;
  },

  async deleteSession(id) {
    await lastWrite;
    forgetAi(id); // an answer saved after this would bring the training back
    if (!await write(db.deleteSession(id))) return;
    state.sessions = state.sessions.filter((s) => s.id !== id);
    state.ui.editing = null;
    if (state.tab === 'history' && state.ui.historyId === id) {
      nav.leave();
      return;
    }
    if (state.ui.historyId === id) state.ui.historyId = null;
    nav.sync();
    app.render();
  },

  /** Returns false if saving failed. The plan and a running workout stay. */
  async deleteAllSessions() {
    await lastWrite;
    forgetAi();
    if (!await write(db.clearSessions())) return false;
    state.sessions = [];
    Object.assign(state.ui, { historyId: null, editing: null, statsId: null, statsPoint: null });
    nav.sync();
    app.render();
    return true;
  },

  /** Shown at once, so that quick taps build on each other. Returns false and undoes it if saving failed. */
  async savePlan(plan) {
    const before = state.plan;
    state.plan = plan;
    app.render();
    if (await writePlan()) return true;
    if (state.plan === plan) {
      state.plan = before;
      app.render();
    }
    return false;
  },

  /** Null goes back to the automatic recognition. */
  saveMuscles(exerciseId, choice) {
    const muscles = { ...state.muscles };
    if (choice) muscles[exerciseId] = choice;
    else delete muscles[exerciseId];
    state.muscles = muscles;
    write(db.saveMuscles(muscles));
    app.render();
  },

  /** The data on this device is now also in a backup file. */
  backedUp() {
    state.lastBackup = new Date().toISOString();
    write(db.saveLastBackup(state.lastBackup));
    state.notBackedUp = [];
    write(db.saveNotBackedUp(state.notBackedUp));
    app.render();
  },

  snoozeBackup() {
    state.backupSnoozedUntil = new Date(Date.now() + 7 * DAY).toISOString();
    write(db.saveBackupSnooze(state.backupSnoozedUntil));
    app.render();
  },

  saveAi(ai) {
    if (ai.on === state.ai.on && ai.key === state.ai.key) return;
    forgetAi(); // switched off or another key: nothing under way counts any more
    // What Google said holds for the key it was asked with.
    state.ai = { ...ai, tested: ai.key === state.ai.key && ai.tested === true };
    write(db.saveAi(state.ai));
    app.render();
  },

  /**
   * Whether Google takes the key, as it has just shown. Apart from saveAi(): what is under way stays, or the
   * answer that shows it would be dropped as it arrives. Draws nothing.
   */
  keyTested(tested) {
    if (state.ai.tested === tested) return;
    state.ai = { ...state.ai, tested };
    write(db.saveAi(state.ai));
  },

  saveAiJobs() {
    write(db.saveAiJobs(state.aiJobs));
  },

  /** Returns false if saving failed. */
  async replaceAll(data) {
    await lastWrite;
    forgetAi();
    if (!await writeEnd(db.replaceAll(data))) return false;
    ending = true; // until the restored workout has taken the place of the old one
    try {
      // What was restored exists as a file.
      await write(db.saveLastBackup(new Date().toISOString()));
      await load();
    } finally {
      ending = false;
    }
    state.ui = freshUi();
    stopRest(); // the workout it belonged to is gone
    nav.sync();
    app.render({ top: true });
    syncWakeLock(!!state.active);
    return true;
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
  stopRest();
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
  document.querySelector('#rest button').onclick = stopRest;
  window.addEventListener('unhandledrejection', (e) => showError('Unerwarteter Fehler.', e.reason));
  window.addEventListener('error', (e) => showError('Unerwarteter Fehler.', e.error));
  try {
    await load();
  } catch (error) {
    showError('Die gespeicherten Daten konnten nicht geladen werden. Bitte die App neu öffnen.', error);
    return;
  }
  for (const tab of document.querySelectorAll('#tabs button')) {
    tab.onclick = () => nav.tab(tab.dataset.tab);
  }
  // Taps only: scrolling stays free, and tabs and dialogs are outside main. Scripts cannot double tap.
  const settle = (e) => {
    if (!e.isTrusted || !nav.justMoved(e.timeStamp)) return;
    e.stopPropagation();
    e.preventDefault(); // no link, no unfolding, no focus and keyboard
  };
  for (const type of ['pointerdown', 'mousedown', 'click']) main.addEventListener(type, settle, true);
  holdSteps();
  trackInput();
  main.addEventListener('scroll', () => showBarTitle(main), { passive: true });
  // iOS Safari shows :active, the pressed look of buttons, only with a touch listener on the page.
  document.addEventListener('touchstart', () => {}, { passive: true });
  // No zooming: where iOS overlooks touch-action, this stops its own event for two fingers.
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  nav.start();
  window.addEventListener('popstate', (e) => nav.pop(e.state));
  updateRest(); // its bar takes room from the page
  arrive(() => app.render());
  setInterval(() => {
    const clock = document.getElementById('elapsed');
    if (!clock || !state.active) return;
    clock.textContent = elapsedText(state.active.session);
    showRemaining(state.active);
  }, 1000);
  setInterval(updateRest, 250);
  document.addEventListener('click', () => {
    syncWakeLock(!!state.active);
  }, true);
  document.addEventListener('visibilitychange', () => {
    // The rest timer switches apps right after a change: save again in case that write was cut off.
    app.persist();
    app.saveNotes(); // a field in use is not left when the app is
    syncWakeLock(!!state.active);
    if (document.visibilityState === 'visible') wakeAi();
  });
  window.addEventListener('online', wakeAi);
  // iOS may leave the page shifted after the keyboard closes.
  document.addEventListener('focusout', () => setTimeout(() => {
    if (!document.activeElement?.matches('input, textarea')) window.scrollTo(0, 0);
  }, 100));
  syncWakeLock(!!state.active);
  registerServiceWorker();
  initAi(app);
}

start();
