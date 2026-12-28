// The requests for the summaries of trainings and the test of the key, and what is known of them while the app runs.
import { checkChange } from '../advice.js';
import { summaryPrompt } from '../aireport.js';
import { askGemini, GeminiError } from '../gemini.js';
import { DAY, hasDoneWork } from '../sessions.js';
import { animate } from './motion.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Session} Session */

const AUTOMATIC_TRIES = 3; // per training and run of the app
const RETRY = ['offline', 'timeout', 'overloaded']; // failures that may pass by themselves
const TEST = 'Das ist ein Test. Schreib in strong, watch und next jeweils nur „ok“.';

const running = new Map(); // session id -> { session, controller, again, done }
const errors = new Map(); // session id -> { message, tried } of the last failure
const tries = new Map(); // session id -> automatic tries, Infinity after a failure that would only repeat
// The test in the settings: { id of the training used, busy, error, tried, model, controller }.
let test = null;

export const canSummarize = ({ ai }) => ai.on && ai.key !== '';
export const summaryState = (id) => ({ busy: running.has(id), error: errors.get(id)?.message ?? null });
export const testState = () => test;

/** Drops what is under way for one training, or for all and the test, when that no longer counts. */
export function forgetAi(id) {
  for (const key of id === undefined ? [...running.keys()] : [id]) {
    running.get(key)?.controller.abort();
    running.delete(key);
  }
  if (id !== undefined) {
    if (test?.id === id) test = null;
    return;
  }
  errors.clear();
  tries.clear();
  test?.controller?.abort();
  test = null;
}

const shows = ({ state }, id) => state.tab === 'history' && state.ui.historyId === id;

// The card grows above what may be typed in: that field stays where it is on screen.
function redraw(app, id, arrived = false) {
  if (!shows(app, id)) return;
  const main = document.getElementById('main');
  const field = document.activeElement?.matches('input, textarea') ? document.activeElement : null;
  const top = field?.getBoundingClientRect().top;
  app.render();
  if (field?.isConnected) main.scrollTop += field.getBoundingClientRect().top - top;
  if (arrived) animate(main.querySelector('.ai-points'), [{ opacity: 0 }, { opacity: 1 }], { duration: 300, id: 'ai' });
}

/**
 * Asks for the summary of one finished training, unless that is under way. It stores the answer in the training.
 * @param {App} app @param {Session} session @param {{ automatic?: boolean }} [options] not asked for by a tap
 * @returns {Promise<void> | undefined} done with the request for this training, also with one already under way
 */
export function summarize(app, session, { automatic = false } = {}) {
  const { id } = session;
  if (running.has(id)) return running.get(id).done;
  if (!canSummarize(app.state) || !hasDoneWork(session)) return;
  const count = tries.get(id) ?? 0;
  if (automatic) {
    if (count >= AUTOMATIC_TRIES) return;
    tries.set(id, count + 1);
  }
  // Only a tap or the first try asks overloaded models twice: every request counts towards the free quota.
  const job = { session, controller: new AbortController(), again: false, insist: !automatic || count === 0 };
  running.set(id, job);
  errors.delete(id);
  redraw(app, id);
  job.done = run(app, job);
  return job.done;
}

async function run(app, job) {
  const { session, controller } = job;
  const { id } = session;
  // Also false once the training is gone or a restore has put another one in its place.
  const wanted = () => running.get(id) === job && app.state.sessions.includes(session);
  let arrived = false;
  let retry = false;
  let overloaded = false;
  try {
    await new Promise((done) => setTimeout(done)); // the change of screen comes first
    if (!wanted()) return;
    const result = await askGemini(app.state.ai.key, summaryPrompt(app.state, id), { signal: controller.signal, again: job.insist });
    if (!wanted()) return;
    const { change: advised, ...summary } = result;
    const change = checkChange(advised, app.state, id);
    session.ai = change ? { ...summary, change } : summary;
    app.saveSession(session);
    arrived = true;
  } catch (error) {
    if (!wanted()) return;
    const known = error instanceof GeminiError;
    if (!known) console.warn('Summary failed', error.name);
    errors.set(id, known ? { message: error.message, tried: error.tried }
      : { message: 'Die Zusammenfassung konnte nicht erstellt werden.' });
    overloaded = error.kind === 'overloaded';
    retry = known && RETRY.includes(error.kind);
    if (!retry) tries.set(id, Infinity);
  } finally {
    if (running.get(id) === job) {
      running.delete(id);
      redraw(app, id, arrived);
    }
  }
  // The app came back while this request, cut off meanwhile, had not failed yet.
  // Not for overloaded models: they need time, so the next opening is soon enough.
  if (retry && !overloaded && job.again) summarize(app, session, { automatic: true });
}

/**
 * For the start of the app, its return to the screen and the network: the phone is often locked right after
 * a training, which cuts the request off.
 * @param {App} app
 */
export function summarizeNewest(app) {
  const [session] = app.state.sessions; // newest first
  if (!session || session.ai || !(Date.now() - Date.parse(session.endedAt) < DAY)) return;
  const job = running.get(session.id);
  if (job) job.again = true;
  else summarize(app, session, { automatic: true });
}

/**
 * The test of the settings: the summary of the newest training that has one to give, as after that training.
 * Without such a training one small request.
 * @param {App} app
 */
export async function testKey(app) {
  if (test?.busy || !canSummarize(app.state)) return;
  const session = app.state.sessions.find(hasDoneWork); // newest first
  const job = { id: session?.id, busy: true, controller: new AbortController() };
  test = job;
  let result;
  if (session) {
    const done = summarize(app, session);
    app.render();
    await done;
    const failure = errors.get(session.id);
    result = { error: failure?.message, tried: failure?.tried, model: session.ai?.model };
  } else {
    app.render();
    try {
      const { model } = await askGemini(app.state.ai.key, TEST, { signal: job.controller.signal });
      result = { model };
    } catch (error) {
      result = error instanceof GeminiError ? { error: error.message, tried: error.tried }
        : { error: 'Der Test ist fehlgeschlagen.' };
    }
  }
  if (test !== job) return;
  test = { id: job.id, busy: false, ...result };
  if (app.state.tab === 'data') app.render();
}
