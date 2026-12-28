// The summaries of trainings and the test of the key: when to ask which model, and what is known of it. Google
// takes minutes, so every training asked for has a job in state.aiJobs, stored on this device: it goes on after
// the app was closed, and an answer that is there is fetched before anything new is asked.
import { checkChange } from '../advice.js';
import { summaryPrompt } from '../aireport.js';
import {
  checkAnswer, dropAnswer, failureError, GeminiError, generateAnswer, listModels, LOST, startAnswer,
} from '../gemini.js';
import { DAY, hasDoneWork } from '../sessions.js';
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
const TEST_ID = 'test'; // the job of a test without a training
const TEST = 'Das ist ein Test. Schreib in strong, watch und next jeweils nur „ok“.';

/** @type {App} */
let app;
// What a job has only while the app runs: session id -> { job, controller, pending, stepping, ... }.
const live = new Map();
const errors = new Map(); // session id -> { message, tried } of the last failure
// The test in the settings: { id of the training used, busy, error, tried, model }.
let test = null;

export const canSummarize = ({ ai }) => ai.on && ai.key !== '';
export const summaryState = (id) => ({ busy: live.has(id), line: waiting(id), error: errors.get(id)?.message ?? null });
export const testState = () => test && { ...test, line: test.busy ? waiting(test.id) : null };

const save = () => app.saveAiJobs();
const sessionOf = (id) => app.state.sessions.find((s) => s.id === id);
const running = (r) => !r.result;
// Also false once the job was dropped, or its training is gone.
const current = (entry) => live.get(entry.id) === entry && canSummarize(app.state)
  && (entry.id === TEST_ID || !!sessionOf(entry.id));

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
  if (!requests.length || requests.some(running)) return 'Wird an Google geschickt …';
  return 'Google ist gerade überlastet. Die App fragt gleich noch einmal.';
}

const shows = ({ state }, id) => state.tab === 'history' && state.ui.historyId === id;

// The card grows above what may be typed in: that field stays where it is on screen.
function redraw(id, arrived = false) {
  if (test?.id === id && app.state.tab === 'data') app.render();
  if (!shows(app, id)) return;
  const main = document.getElementById('main');
  const field = document.activeElement?.matches('input, textarea') ? document.activeElement : null;
  const top = field?.getBoundingClientRect().top;
  app.render();
  if (field?.isConnected) main.scrollTop += field.getBoundingClientRect().top - top;
  if (arrived) animate(main.querySelector('.ai-points'), [{ opacity: 0 }, { opacity: 1 }], { duration: 300, id: 'ai' });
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
  const { jobs, failed } = app.state.aiJobs;
  const ids = id === undefined ? [...new Set([...Object.keys(jobs), ...Object.keys(failed)])] : [id];
  let changed = false;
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
  await new Promise((done) => setTimeout(done)); // a change of screen comes first
  if (!current(entry)) return;
  const { job } = entry;
  const { key } = app.state.ai;
  const options = { signal: entry.controller.signal };
  entry.offline = false;
  try {
    if (!job.models) {
      const models = await listModels(key, options);
      if (!current(entry)) return;
      job.models = models;
      save();
    }
    for (const r of job.requests.filter(running)) {
      if (r.id) {
        const { points, failure } = await checkAnswer(key, r.id, options);
        if (!current(entry)) return;
        if (points) return win(entry, r, points);
        if (failure) note(r, failure);
      } else if (!entry.pending.has(r)) {
        note(r, LOST); // the app was closed while it waited for Google
      }
    }
    // After a day Google has nothing left of it, and nobody waits any more.
    if (Date.now() - job.at > DAY) return fail(entry);
    for (const model of job.models) {
      if (due(job, model) > Date.now()) continue;
      await ask(entry, model);
      if (!current(entry)) return;
    }
    if (!job.requests.some(running) && job.models.every((m) => due(job, m) === Infinity)) fail(entry);
  } catch (error) {
    if (!current(entry)) return;
    if (error.kind === 'offline') entry.offline = true;
    else fail(entry, error);
  }
}

// When this model is to be asked next, or Infinity.
function due(job, model) {
  const own = job.requests.filter((r) => r.model === model.id);
  const last = own.at(-1);
  if (!last) {
    const standard = job.models[0];
    if (model === standard) return 0;
    const failed = job.requests.some((r) => r.model === standard.id && !running(r));
    return failed ? 0 : job.at + STAND_IN_AFTER;
  }
  // Only what may pass is asked again.
  if (!['overloaded', 'lost'].includes(last.kind) || own.length >= MAX_REQUESTS) return Infinity;
  return last.ended + RETRY_AFTER[own.length - 1];
}

function note(r, { kind, result }) {
  Object.assign(r, { kind, result, ended: Date.now() });
  save();
}

async function ask(entry, model) {
  const { job } = entry;
  const { key } = app.state.ai;
  const prompt = entry.id === TEST_ID ? TEST : summaryPrompt(app.state, entry.id);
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
  let started;
  try {
    // No signal: a request that is cut off may be kept by Google, and then nobody could take it off.
    started = await startAnswer(key, model.id, prompt);
  } catch (error) {
    if (!current(entry)) return;
    forget(); // no connection, or refused as a whole: it does not count
    throw error;
  }
  if (!current(entry)) {
    if (started.id) dropAnswer(key, started.id, true);
    return;
  }
  if (started.fallback) {
    request.fallback = true;
    wait(entry, request, key, prompt); // not awaited: it takes minutes
  } else {
    entry.pending.delete(request);
    if (started.failure) return note(request, started.failure);
    request.id = started.id;
  }
  save();
  show(entry);
}

// The model takes no background request: its answer is waited for.
async function wait(entry, request, key, prompt) {
  let outcome;
  try {
    outcome = await generateAnswer(key, request.model, prompt, { signal: entry.controller.signal });
  } catch (error) {
    if (!current(entry)) return;
    entry.pending.delete(request);
    if (error.kind !== 'offline') return fail(entry, error);
    outcome = { failure: LOST };
  }
  if (!current(entry)) return;
  entry.pending.delete(request);
  if (outcome.points) return win(entry, request, outcome.points);
  note(request, outcome.failure);
  step(entry);
}

function win(entry, request, points) {
  const { id, job } = entry;
  const { change: advised, ...summary } = points;
  end(entry);
  request.result = 'ok'; // no longer runs, so there is nothing to cancel
  delete app.state.aiJobs.failed[id];
  drop(app.state.ai.key, job.requests);
  const session = sessionOf(id);
  if (session) {
    const change = checkChange(advised, app.state, id);
    session.ai = { ...summary, model: request.name, ...(change && { change }) };
    app.saveSession(session);
  }
  save();
  if (test?.id === id) test = { id, busy: false, model: request.name };
  redraw(id, true);
}

function fail(entry, error) {
  const { id, job } = entry;
  const done = job.requests.filter((r) => !running(r));
  const known = error === undefined ? failureError(done.map((r) => r.kind)) : error;
  if (!(known instanceof GeminiError)) console.warn('Summary failed', known.name);
  const message = known instanceof GeminiError ? known.message : 'Die Zusammenfassung konnte nicht erstellt werden.';
  const tried = done.map(({ name, result }) => ({ name, result }));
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

/**
 * For the start of the app, its return to the screen and the network: looks at every job, and asks anew for the
 * newest training if it has no summary yet.
 */
export function wakeAi() {
  if (!canSummarize(app.state)) return;
  for (const entry of live.values()) step(entry);
  const [session] = app.state.sessions; // newest first
  if (!session || session.ai || live.has(session.id) || !(Date.now() - Date.parse(session.endedAt) < DAY)) return;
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
    if (canSummarize(app.state) && id !== TEST_ID && sessionOf(id)) open(id, job);
    else forgetAi(id);
  }
  wakeAi();
}

/**
 * The test of the settings: the summary of the newest training that has one to give, as after that training.
 * Without such a training one small request.
 */
export function testKey() {
  if (test?.busy || !canSummarize(app.state)) return;
  const session = app.state.sessions.find(hasDoneWork); // newest first
  const id = session?.id ?? TEST_ID;
  test = { id, busy: true };
  summarize(session ?? { id });
  app.render();
}
