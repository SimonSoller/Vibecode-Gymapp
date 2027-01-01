// The summaries of trainings and the test of the key: when to ask which model, and what is known of it. Google
// takes minutes, so every training asked for has a job in state.aiJobs, stored on this device: it goes on after
// the app was closed, and an answer that is there is fetched before anything new is asked.
//
// With the last tick of a workout the job already starts („early“), from the text the finished training would
// give. Its answer waits in the job; „Beenden“ takes it over if the text is still the same.
import { checkChange } from '../advice.js';
import { summaryPrompt } from '../aireport.js';
import {
  checkAnswer, dropAnswer, failureError, GeminiError, generateAnswer, listModels, LOST, startAnswer,
} from '../gemini.js';
import { finishSession } from '../logic.js';
import { DAY, hasDoneWork, newestFirst } from '../sessions.js';
import { animate } from './motion.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Session} Session */
/** @typedef {import('../types.js').AiJob} Job */
/** @typedef {import('../types.js').AiRequest} Request */

// The free quota is 20 requests per model and day, failed ones included: ask rarely.
const MAX_REQUESTS = 3; // per model and job
const RETRY_AFTER = [60000, 180000]; // after the first and the second failure that may pass
const STAND_IN_AFTER = 180000; // without an answer of the standard model this long, the next is asked as well
const LOOK = { soon: 5000, later: 15000, until: 120000 }; // how often a running request is looked at
const AGAIN_AFTER = 30 * 60000; // before the app tries again by itself
const AGAIN_TIMES = 2;
const EARLY_AFTER = 10000; // after the last tick, unless the question for its RIR is dealt with before
const EARLY_ASKING = 60000; // after the last tick at the latest, while that question is open
const TEST_ID = 'test'; // the job of a test without a training
const TEST = 'Das ist ein Test. Schreib in strong, watch und next jeweils nur „ok“.';

/** @type {App} */
let app;
// What a job has only while the app runs: session id -> { job, controller, pending, stepping, ... }.
const live = new Map();
const errors = new Map(); // session id -> { message, tried } of the last failure
// The test in the settings: { id of the training used, busy, error, tried, model }.
let test = null;
// What the settings want to hear once the test has passed, before they are drawn again.
let onPass = null;
// The last tick, waiting to be sent: { id, at, timer, models }.
let pending = null;

export const canSummarize = ({ ai }) => ai.on && ai.key !== '';
export const summaryState = (id) => ({ busy: live.has(id), line: waiting(id), error: errors.get(id)?.message ?? null });
export const testState = () => test && { ...test, line: test.busy ? waiting(test.id) : null };

const save = () => app.saveAiJobs();
const sessionOf = (id) => app.state.sessions.find((s) => s.id === id);
const running = (r) => !r.result;
// Google refuses the key itself: nothing that passes by itself.
const refusesKey = (error) => error?.kind === 'key' || error?.kind === 'region';
const isRunning = (id) => app.state.active?.session.id === id;
// Also false once the job was dropped, or its training is gone.
const current = (entry) => live.get(entry.id) === entry && canSummarize(app.state)
  && (entry.id === TEST_ID || isRunning(entry.id) || !!sessionOf(entry.id));

// The text for a training, for the running one as if it were finished now.
function promptFor(id) {
  if (id === TEST_ID) return TEST;
  if (!isRunning(id)) return summaryPrompt(app.state, id);
  const finished = finishSession(app.state.active.session, new Date().toISOString());
  return summaryPrompt({ ...app.state, sessions: [finished, ...app.state.sessions].sort(newestFirst) }, id);
}

// Tells a changed text from the one sent, without keeping it.
function print(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash}`;
}

/** What one reads while the answer is on its way. */
function waiting(id) {
  const entry = live.get(id);
  if (!entry) return null;
  if (entry.offline) return 'Keine Verbindung zu Google. Es geht weiter, sobald sie wieder da ist.';
  const asked = entry.job.requests.filter((r) => running(r) && (r.id || r.fallback));
  if (asked.length) {
    const names = asked.map((r) => r.name).join(' und ');
    // Without a background request the answer is lost with the connection.
    const stay = asked.some((r) => r.fallback) ? 'Lass die App solange offen.' : 'Du kannst die App solange schließen.';
    return `${names} ${asked.length > 1 ? 'arbeiten' : 'arbeitet'} daran. Das kann ein paar Minuten dauern. ${stay}`;
  }
  const { requests } = entry.job;
  if (!requests.length || requests.some(running) || requests.at(-1).next === 'again') return 'Wird an Google geschickt …';
  const why = requests.some((r) => r.kind === 'overloaded') ? 'Google ist gerade überlastet.' : 'Keine Antwort von Google.';
  return `${why} Die App fragt gleich noch einmal.`;
}

const shows = ({ state }, id) => state.tab === 'history' && state.ui.historyId === id;

// The card grows above what may be typed in: that field stays where it is on screen. So does the key in the
// settings, above which a row may appear.
function redraw(id, arrived = false) {
  const settings = app.state.tab === 'data';
  const card = shows(app, id);
  if (!settings && !card) return;
  const main = document.getElementById('main');
  const field = document.activeElement?.matches('input, textarea') ? document.activeElement
    : settings ? main.querySelector('.key-row') : null;
  const top = field?.getBoundingClientRect().top;
  app.render();
  if (field?.isConnected) main.scrollTop += field.getBoundingClientRect().top - top;
  if (arrived && card) animate(main.querySelector('.ai-points'), [{ opacity: 0 }, { opacity: 1 }], { duration: 300, id: 'ai' });
}

// Draws only what has changed: looking again must not be read out again.
function show(entry) {
  const line = waiting(entry.id);
  if (line === entry.shown) return;
  entry.shown = line;
  redraw(entry.id);
}

// Takes what was asked of Google off it, with the key it was made with.
function drop(key, requests) {
  for (const r of requests) if (r.id) dropAnswer(key, r.id, running(r));
}

// The job is over, whatever came of it.
function end(entry) {
  clearTimeout(entry.timer);
  live.delete(entry.id);
  delete app.state.aiJobs.jobs[entry.id];
}

/**
 * Drops what is under way for one training, or for all and the test, when that no longer counts.
 * @param {string} [id]
 */
export function forgetAi(id) {
  const { jobs, failed, early } = app.state.aiJobs;
  const ids = id === undefined ? [...new Set([...Object.keys(jobs), ...Object.keys(failed)])] : [id];
  let changed = false;
  if (id === undefined || pending?.id === id) cancelPending();
  if (early && (id === undefined || early === id)) {
    delete app.state.aiJobs.early;
    changed = true;
  }
  for (const each of ids) {
    changed ||= each in jobs || each in failed;
    if (jobs[each]) drop(app.state.ai.key, jobs[each].requests);
    const entry = live.get(each);
    if (entry) {
      entry.controller.abort();
      end(entry);
    }
    delete jobs[each];
    delete failed[each];
    errors.delete(each);
  }
  if (id === undefined) errors.clear();
  if (id === undefined || test?.id === id) test = null;
  if (changed) save();
}

function open(id, job) {
  const entry = { id, job, controller: new AbortController(), pending: new Set(), stepping: false, again: false };
  live.set(id, entry);
  return entry;
}

/**
 * Asks for the summary of one finished training, unless that is under way. The answer is stored in the training.
 * @param {Session | { id: string }} session @param {{ automatic?: boolean }} [options] not asked for by a tap
 */
export function summarize(session, { automatic = false } = {}) {
  const { id } = session;
  if (live.has(id)) return void step(live.get(id));
  if (!canSummarize(app.state) || (id !== TEST_ID && !hasDoneWork(session))) return;
  const { jobs, failed } = app.state.aiJobs;
  if (automatic && failed[id]) failed[id].again += 1;
  jobs[id] = { at: Date.now(), models: null, requests: [] };
  errors.delete(id);
  const entry = open(id, jobs[id]);
  save();
  show(entry);
  step(entry);
}

// One step of a job at a time: the timer, the screen and the network may all ask at once.
async function step(entry) {
  if (entry.stepping) {
    entry.again = true;
    return;
  }
  entry.stepping = true;
  clearTimeout(entry.timer);
  try {
    do {
      entry.again = false;
      await advance(entry);
    } while (entry.again && current(entry));
  } finally {
    entry.stepping = false;
  }
  if (current(entry)) {
    show(entry);
    schedule(entry);
  }
}

// Looks at what was asked, then asks what is due, and ends the job once nothing is left.
async function advance(entry) {
  // A change of screen comes first; a page that goes away has no time for that.
  if (document.visibilityState === 'visible') await new Promise((done) => setTimeout(done));
  if (!current(entry)) return;
  const { job } = entry;
  if (job.answer) return; // waits for „Beenden“
  const { key } = app.state.ai;
  const options = { signal: entry.controller.signal };
  entry.offline = false;
  // An answer that is waited for may arrive during any await: then nothing more is to be done.
  const over = () => !current(entry) || !!job.answer;
  try {
    if (!job.models) {
      const models = await listModels(key, options);
      if (over()) return;
      job.models = models;
      save();
    }
    for (const r of job.requests.filter(running)) {
      if (r.id) {
        const { points, failure } = await checkAnswer(key, r.id, options);
        if (over()) return;
        if (points) return win(entry, r, points);
        if (failure) note(r, failure);
      } else if (!entry.pending.has(r)) {
        // The app was closed while it waited for Google; without a fallback it may be asked again at once.
        note(r, LOST, r.fallback ? undefined : 'again');
      }
    }
    // After a day Google has nothing left of it, and nobody waits any more.
    if (Date.now() - job.at > DAY) return fail(entry);
    // A workout changed since it was sent is asked about again only once it is finished.
    const stale = job.early && print(promptFor(entry.id)) !== job.print;
    for (const model of job.models) {
      if (stale || due(job, model) > Date.now()) continue;
      // Asking at once again is only for a page that is there.
      if (lastOf(job, model)?.next === 'again' && document.visibilityState !== 'visible') continue;
      await ask(entry, model);
      if (over()) return;
    }
    if (!job.requests.some(running) && job.models.every((m) => due(job, m) === Infinity)) fail(entry);
  } catch (error) {
    if (over()) return;
    if (error.kind === 'offline') entry.offline = true;
    else fail(entry, error);
  }
}

const lastOf = (job, model) => job.requests.filter((r) => r.model === model.id).at(-1);

// When this model is to be asked next, or Infinity.
function due(job, model) {
  const own = job.requests.filter((r) => r.model === model.id);
  const last = lastOf(job, model);
  if (!last) {
    const standard = job.models[0];
    if (model === standard) return 0;
    // A request lost while the page was away does not call for the stand-in, unless it was the last try.
    const tries = job.requests.filter((r) => r.model === standard.id);
    const failed = tries.some((r) => !running(r) && (r.next !== 'again' || tries.length >= MAX_REQUESTS));
    return failed ? 0 : job.at + STAND_IN_AFTER;
  }
  // Only what may pass is asked again.
  if (!['overloaded', 'lost'].includes(last.kind) || own.length >= MAX_REQUESTS) return Infinity;
  return last.next === 'again' ? last.ended : last.ended + RETRY_AFTER[own.length - 1];
}

// `next`: how to go on after a start without an answer, see ask().
function note(r, { kind, result }, next) {
  const said = r.why ? `ohne Hintergrund (${r.why}), ${result}` : result;
  Object.assign(r, { kind, result: said, ended: Date.now(), ...(next && { next }) });
  save();
}

async function ask(entry, model) {
  const { job } = entry;
  const { key } = app.state.ai;
  const prompt = promptFor(entry.id);
  // A browser that cannot keep a request alive must still get the later ones through.
  const keepalive = !!job.early && !job.requests.length;
  // Once the background has not worked for this model, it is waited for.
  const before = job.requests.find((r) => r.model === model.id && (r.why || r.next === 'wait'));
  // Written before it is sent, so that it counts even if the app is closed meanwhile.
  const request = { model: model.id, name: model.name, at: Date.now(), id: null };
  job.requests.push(request);
  entry.pending.add(request);
  save();
  show(entry);
  const forget = () => {
    entry.pending.delete(request);
    job.requests.splice(job.requests.indexOf(request), 1);
    save();
  };
  const fallBack = (why) => {
    Object.assign(request, { fallback: true, why });
    save();
    show(entry);
    waitFor(entry, request, key, prompt); // not awaited: it takes minutes
  };
  if (before) return fallBack(before.why ?? LOST.result);
  let hidden = document.visibilityState !== 'visible';
  const watch = () => { hidden ||= document.visibilityState !== 'visible'; };
  document.addEventListener('visibilitychange', watch);
  let started;
  try {
    // No signal: a request that is cut off may be kept by Google, and then nobody could take it off.
    started = await startAnswer(key, model.id, prompt, { keepalive });
  } catch (error) {
    if (!current(entry) || job.answer) return;
    // Without a connection, or with only the answer lost? The list of models costs no quota and tells.
    const offline = error.kind === 'offline' && await listModels(key, { signal: entry.controller.signal })
      .then(() => false, (e) => ['offline', 'timeout', 'aborted'].includes(e.kind));
    if (!current(entry) || job.answer) return;
    if (error.kind !== 'offline' || offline) {
      forget(); // never got there, or refused as a whole: it does not count
      throw error;
    }
    started = { failure: LOST };
  } finally {
    document.removeEventListener('visibilitychange', watch);
  }
  if (!current(entry) || job.answer) {
    if (started.id) dropAnswer(key, started.id, true);
    return;
  }
  if (started.fallback) return fallBack(String(started.fallback));
  entry.pending.delete(request);
  if (started.failure === LOST) {
    // It may have reached Google, so it counts. Gone while the page was away: once more at once. Otherwise the
    // background does not work here.
    if (hidden) entry.again = true;
    return note(request, LOST, hidden ? 'again' : 'wait');
  }
  if (started.failure) return note(request, started.failure);
  request.id = started.id;
  save();
  show(entry);
}

// The model takes no background request: its answer is waited for.
async function waitFor(entry, request, key, prompt) {
  let outcome;
  try {
    outcome = await generateAnswer(key, request.model, prompt, { signal: entry.controller.signal });
  } catch (error) {
    if (!current(entry) || entry.job.answer) return;
    entry.pending.delete(request);
    if (error.kind !== 'offline') return fail(entry, error);
    outcome = { failure: LOST };
  }
  if (!current(entry) || entry.job.answer) return;
  entry.pending.delete(request);
  if (outcome.points) return win(entry, request, outcome.points);
  note(request, outcome.failure);
  step(entry);
}

function win(entry, request, points) {
  const { job } = entry;
  request.result = 'ok'; // no longer runs, so there is nothing to cancel
  const news = !app.state.ai.tested;
  app.keyTested(true);
  drop(app.state.ai.key, job.requests);
  if (job.early && !sessionOf(entry.id)) {
    // The workout still runs: kept until it is finished.
    job.answer = { points, model: request.name };
    job.requests = [];
    clearTimeout(entry.timer);
    save();
    if (news) redraw(entry.id);
    return;
  }
  deliver(entry, { points, model: request.name });
}

// Puts an answer into its training, if there is one.
function deliver(entry, { points, model }) {
  const { id } = entry;
  const { change: advised, ...summary } = points;
  end(entry);
  delete app.state.aiJobs.failed[id];
  const session = sessionOf(id);
  if (session) {
    const change = checkChange(advised, app.state, id);
    session.ai = { ...summary, model, ...(change && { change }) };
    app.saveSession(session);
  }
  save();
  if (test?.id === id) {
    const passed = test.busy ? onPass : null;
    test = { id, busy: false, model };
    passed?.();
  }
  redraw(id, true);
}

function fail(entry, error) {
  const { id, job } = entry;
  const refused = refusesKey(error);
  if (refused) app.keyTested(false);
  if (job.early && !sessionOf(id)) return void (refused && redraw(id)); // said once the workout is finished
  const done = job.requests.filter((r) => !running(r));
  const known = error === undefined ? failureError(done.map((r) => r.kind)) : error;
  if (!(known instanceof GeminiError)) console.warn('Summary failed', known.name);
  const message = known instanceof GeminiError ? known.message : 'Die Zusammenfassung konnte nicht erstellt werden.';
  const tried = done.map(({ name, result }) => ({ name, result }));
  // Without a request only the list of models can have said something.
  if (!tried.length && known.result) tried.push({ name: 'Modellliste', result: known.result });
  end(entry);
  drop(app.state.ai.key, job.requests);
  if (id !== TEST_ID) {
    const { failed } = app.state.aiJobs;
    // Only what may pass by itself is tried again without a tap.
    failed[id] = { at: Date.now(), again: failed[id]?.again ?? 0, final: !['overloaded', 'timeout'].includes(known.kind) };
  }
  errors.set(id, { message, tried });
  save();
  if (test?.id === id) test = { id, busy: false, error: message, tried, model: sessionOf(id)?.ai?.model };
  redraw(id);
}

// The next look while the app is on screen; coming back to it looks at once anyway.
function schedule(entry) {
  if (document.visibilityState !== 'visible') return;
  const now = Date.now();
  const { job } = entry;
  const times = job.requests.filter((r) => running(r) && r.id)
    .map((r) => (now - r.at < LOOK.until ? LOOK.soon : LOOK.later));
  for (const model of job.models ?? []) {
    const at = due(job, model);
    if (at > now && at < Infinity) times.push(at - now);
  }
  if (entry.offline) times.splice(0, times.length, LOOK.later);
  if (!times.length) return;
  entry.timer = setTimeout(() => {
    if (document.visibilityState === 'visible') step(entry);
  }, Math.max(500, Math.min(...times)));
}

// Whether every work set of the workout is ticked off.
function allTicked(session) {
  const sets = session.blocks.flatMap((b) => b.slots).flatMap((s) => s.entry.sets).filter((s) => s.type === 'work');
  return sets.length > 0 && sets.every((s) => s.done);
}

// The running workout, if it is to be sent now that all is ticked: once per workout.
function ready() {
  const session = app.state.active?.session;
  return session && canSummarize(app.state) && allTicked(session)
    && app.state.aiJobs.early !== session.id && !live.has(session.id) ? session : null;
}

function cancelPending() {
  clearTimeout(pending?.timer);
  pending = null;
}

/** Call after every change of the running workout, and when the page is hidden. */
export function watchWorkout() {
  if (!app) return;
  const session = ready();
  if (!session) return cancelPending();
  if (pending?.id !== session.id) {
    cancelPending();
    const waiting = { id: session.id, at: Date.now(), models: null, timer: setTimeout(sendEarly, EARLY_AFTER) };
    pending = waiting;
    // Holds nothing of the training: with the list at hand, sending is one request, also as the screen locks.
    const { key } = app.state.ai;
    listModels(key).then((models) => { waiting.models = models; }, (error) => {
      if (!refusesKey(error) || app.state.ai.key !== key) return;
      app.keyTested(false);
      redraw(session.id);
    });
  }
  if (document.visibilityState !== 'visible') sendEarly();
}

/** The question for the RIR is open: its answer changes the text, so sending waits for it a while longer. */
export function ratingAsked() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.timer = setTimeout(sendEarly, pending.at + EARLY_ASKING - Date.now());
}

/** The question for the RIR after a tick is answered or closed. */
export function ratingSettled() {
  if (pending) sendEarly();
}

function sendEarly() {
  const waiting = pending;
  cancelPending();
  const session = ready();
  if (!session || session.id !== waiting?.id) return;
  const { id } = session;
  const job = { at: Date.now(), early: true, print: print(promptFor(id)), models: waiting.models, requests: [] };
  app.state.aiJobs.jobs[id] = job;
  app.state.aiJobs.early = id;
  const entry = open(id, job);
  save();
  step(entry);
}

/**
 * After „Beenden“: what was sent early belongs to the finished training if it still says the same; otherwise it is
 * dropped and asked anew.
 * @param {Session} session
 */
export function summarizeFinished(session) {
  const { id } = session;
  const job = app.state.aiJobs.jobs[id];
  cancelPending();
  delete app.state.aiJobs.early;
  if (job?.early) {
    if (canSummarize(app.state) && print(promptFor(id)) === job.print) {
      delete job.early;
      delete job.print;
      save();
      const entry = live.get(id);
      if (job.answer) deliver(entry, job.answer);
      else step(entry);
      return;
    }
    forgetAi(id);
  }
  summarize(session, { automatic: true });
}

/**
 * For the start of the app, its return to the screen and the network: looks at every job, and asks anew for the
 * newest training if it has no summary yet.
 */
export function wakeAi() {
  if (!canSummarize(app.state)) return;
  for (const entry of live.values()) step(entry);
  const [session] = app.state.sessions; // newest first
  // By its start: the end can be corrected by hand afterwards, which must not lead to a request.
  if (!session || session.ai || live.has(session.id) || !(Date.now() - Date.parse(session.startedAt) < DAY)) return;
  const last = app.state.aiJobs.failed[session.id];
  if (last && (last.final || last.again >= AGAIN_TIMES || Date.now() - last.at < AGAIN_AFTER)) return;
  summarize(session, { automatic: true });
}

/**
 * Takes up the stored jobs, once at the start of the app.
 * @param {App} started
 */
export function initAi(started) {
  app = started;
  for (const [id, job] of Object.entries(app.state.aiJobs.jobs)) {
    // A test without a training has nobody waiting for it any more.
    if (canSummarize(app.state) && id !== TEST_ID && (sessionOf(id) || isRunning(id))) open(id, job);
    else forgetAi(id);
  }
  wakeAi();
  watchWorkout(); // closed right after the last tick
}

/**
 * The test of the settings: the summary of the newest training that has one to give, as after that training.
 * Without such a training one small request.
 * @param {() => void} passed called when the answer has come
 */
export function testKey(passed) {
  if (test?.busy || !canSummarize(app.state)) return;
  onPass = passed;
  const session = app.state.sessions.find(hasDoneWork); // newest first
  const id = session?.id ?? TEST_ID;
  test = { id, busy: true };
  summarize(session ?? { id });
  app.render();
}

/** Puts away what the last test brought. */
export function clearTest() {
  if (!test?.busy) test = null;
}
