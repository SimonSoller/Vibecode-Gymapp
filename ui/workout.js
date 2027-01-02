// The active workout.
import {
  MAX_WARMUPS, appendExercise, asksRir, capSets, changeWarmup, countDoneSets, createEntry, entrySeconds, finishSession,
  followWarmup, forgottenFinish, formatClock, formatDuration, formatNumber,
  formatSet, isTouched, paceOf, readNumber, removeWorkoutSlot, resuggest, shownMinutes, workoutSecondsLeft,
} from '../logic.js';
import { LIMITS, MIN_STEP, stepChoices, updateExercise, withExercise } from '../plan.js';
import { getHistory, nextWeight, targetRir, updateSuggestions } from '../progression.js';
import { DAY, isCardio } from '../sessions.js';
import { exerciseStats, recordFinder } from '../stats.js';
import { ratingAsked, ratingSettled } from './ai.js';
import { h, svg, afterTap, dialog, dropToastAction, menu, toast } from './dom.js';
import {
  animate, celebrate, glideBlocks, glideItems, glideName, glideRows, keepTexts, showBelowHead, wave,
} from './motion.js';
import { pickExercise } from './picker.js';
import { METRIC_NAMES, figures, formatValue, rirButtons, rirChips, segmented, setFields, setName, growingTextarea } from './parts.js';
import { shortenSheet } from './shorten.js';
import { isIos, startRest, stopRest } from './timer.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Entry} Entry */
/** @typedef {import('../types.js').SessionSlot} SessionSlot */
/** @typedef {import('../types.js').SetPosition} SetPosition */
/** @typedef {import('../types.js').StatMetric} StatMetric */

// `heavier`: whether there is a weight above the suggested one.
function hint(entry, action, heavier) {
  const seconds = entry.metric === 'seconds';
  const assisted = entry.loadType === 'assisted';
  return {
    start: 'Erstes Mal: mit dem Startwert beginnen',
    increase: assisted ? 'Steigern: weniger Unterstützung' : 'Steigern: mehr Gewicht',
    'more-reps': seconds ? 'Deutlich länger halten' : 'Deutlich mehr Wiederholungen',
    'plus-one': seconds ? '5 Sekunden länger' : 'Eine Wiederholung mehr',
    repeat: 'Noch einmal versuchen',
    'reps-first': 'Erst mehr Wiederholungen, dann mehr Gewicht',
    'after-break': 'Nach der Pause erst einmal wiederholen',
    'after-long-break': 'Nach langer Pause leichter anfangen',
    adapted: 'Passend zu deinem letzten Satz',
    decrease: assisted ? 'Leichter: mehr Unterstützung' : 'Leichter: weniger Gewicht',
    hold: heavier ? 'Halten, bis die anderen Sätze aufholen' : 'Halten',
  }[action] || '';
}

function rangeText({ range: [lo, hi], metric }) {
  return `${lo === hi ? lo : `${lo}–${hi}`} ${metric === 'seconds' ? 's' : 'Wdh'}`;
}

// The repetitions are a minimum: what ends a set is the RIR.
function targetText(entry, i) {
  return [`Ziel ${rangeText(entry)} · weiter bis `,
    h('span', { class: 'together' }, `RIR ${targetRir(entry, i)}`)];
}

// A value that moves to the next line as a whole, not in pieces.
const whole = (content, props) => h('span', { class: 'whole', ...props }, content);

// Warm-ups of a workout started before they were computed have no suggestion.
const warmupText = (set) => (set.suggestion
  ? 'Vorschlag aus deinem Arbeitsgewicht, zählt nicht für die Steigerung'
  : 'Zählt nicht für die Steigerung');

const blocksOf = (app) => app.state.active.session.blocks;
const slotAt = (app, pos) => blocksOf(app)[pos.b].slots[pos.s];
const openWork = (entry) => entry.sets.filter((s) => s.type === 'work' && !s.done).length;
// A warm-up left out is nothing to come back to once the work is done.
const firstOpen = ({ entry }) => (openWork(entry) ? entry.sets.findIndex((s) => !s.done) : -1);

// The set to do next within a block: in a superset, go round by round.
function nextIn({ slots }, b) {
  let best = null;
  slots.forEach((slot, s) => {
    const i = firstOpen(slot);
    if (i >= 0 && (!best || i < best.i)) best = { b, s, i };
  });
  return best;
}

// The highlighted set: the one following the last check, otherwise the first open one.
function nextSet(app) {
  const { blocks } = app.state.active.session;
  const { next } = app.state.ui;
  if (next && blocks[next.b]?.slots[next.s]?.entry.sets[next.i]?.done === false) return next;
  for (let b = 0; b < blocks.length; b += 1) {
    const found = nextIn(blocks[b], b);
    if (found) return found;
  }
  return null;
}

// Only one block is open: a finished one looked at by hand, else the one with the next set. -1 if none.
function openIndex(app, next = nextSet(app)) {
  const shown = blocksOf(app).indexOf(app.state.ui.shown);
  return shown >= 0 ? shown : next?.b ?? -1;
}

// Makes this block the open one. With sets left, one of them is the next.
function openBlock(app, block) {
  const b = blocksOf(app).indexOf(block);
  const first = nextIn(block, b);
  app.state.ui.shown = first ? null : block;
  if (first && nextSet(app).b !== b) app.state.ui.next = first;
}

function nextAfter(app, pos) {
  const { slots } = app.state.active.session.blocks[pos.b];
  for (let k = 1; k <= slots.length; k += 1) {
    const s = (pos.s + k) % slots.length;
    const i = firstOpen(slots[s]);
    if (i >= 0) return { b: pos.b, s, i };
  }
  return null;
}

// Later open work sets that currently share the weight of set i and therefore follow its changes.
function linkedSets(entry, i) {
  const set = entry.sets[i];
  if (set.type !== 'work') return [];
  return entry.sets.slice(i + 1).filter((s) => s.type === 'work' && !s.done && s.weight === set.weight);
}

// Every change to the workout: an offer to undo an earlier one no longer fits.
function changed(app) {
  dropToastAction();
  app.persist();
  app.render();
}

const samePos = (a, b) => !!a && !!b && a.b === b.b && a.s === b.s && a.i === b.i;
const sameLoad = (a, b) => a.weight === b.weight && a.value === b.value;

const blockSelector = (b) => `[data-key="workout:block-${b}"]`;
const slotSelector = ({ b, s }) => `${blockSelector(b)} [data-key="slot-${s}"]`;
const rowSelector = (pos) => `${slotSelector(pos)} .sets > [data-key="set-${pos.i}"]`;
const rowAt = (pos) => document.querySelector(rowSelector(pos));

// For a control that went away with its block: the way to fold or open it, else its heading.
function focusIn(selector) {
  const part = document.querySelector(selector);
  (part.querySelector('.fold-button') ?? part.querySelector('h2')).focus({ preventScroll: true });
}

// For a change after which another block may be open: `change` updates the state and renders, and all
// moves at once: the new one comes below the header, under the finished one if that is right above it.
// Otherwise only the set rows move, and the one matching `reveal` comes into view.
function moveOn(app, change, reveal) {
  const from = openIndex(app);
  const held = document.getElementById('main').contains(document.activeElement);
  const rows = glideRows();
  const blocks = glideBlocks();
  change();
  const to = openIndex(app);
  if (to === from) {
    rows(reveal);
    return;
  }
  const selector = blockSelector(to < 0 ? from : to);
  const done = from >= 0 && to === from + 1 && !nextIn(blocksOf(app)[from], from);
  blocks(selector, to < 0 ? 'keep' : 'head', done ? blockSelector(from) : null);
  app.nav.moved(); // the second tap of a double tap must not hit what is under the finger now
  if (held && document.activeElement === document.body) focusIn(selector);
}

// Folds or opens by a tap: what was tapped stays under the finger.
function tapBlock(app, event, selector, change) {
  const held = event.currentTarget === document.activeElement;
  const glide = glideBlocks();
  change();
  app.render();
  glide(selector, 'keep');
  app.nav.moved();
  if (held) focusIn(selector);
}

/** For a workout coming on screen: the open block below the header, with the next set in view. */
export function showCurrentBlock(app) {
  const b = openIndex(app);
  if (b < 0) return;
  const main = document.getElementById('main');
  if (b === 0) main.scrollTop = 0;
  else showBelowHead(main.querySelector(blockSelector(b)));
  main.querySelector('.set.next')?.scrollIntoView({ block: 'nearest' });
}

// A check still to be shown: the rest timer of the iPhone leaves the app within the tap.
let unseen = null;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  unseen?.();
  unseen = null;
});

// Plays the check of a set if it is still there and done, on the mark of its block once that has folded.
// Only ever called for the set just checked.
function showCheck(app, pos, set, delay) {
  if (!set.done || !app.state.active) return;
  const entry = blocksOf(app)[pos.b]?.slots[pos.s]?.entry;
  if (entry?.sets[pos.i] !== set) return;
  const row = rowAt(pos);
  if (row) celebrate(row, delay);
  else {
    const record = bestOf(app, entry.exerciseId)?.set === set;
    // Just folded, the mark is only seen once the open content has faded.
    celebrate(document.querySelector(slotSelector(pos)), delay ?? 180, record);
  }
}

function toggleDone(app, pos) {
  const { entry } = slotAt(app, pos);
  const set = entry.sets[pos.i];
  const { ui, active } = app.state;
  let rest = false;
  moveOn(app, () => {
    set.done = !set.done;
    // Before the render: on the iPhone the question has to be there before the app is left for the timer.
    if (set.done) {
      active.tickedAt = new Date().toISOString();
      const asks = set.type === 'work' && !isCardio(entry) && asksRir(active, set);
      if (asks) active.askRir = true;
      question = asks && set.rir === null ? { set, session: active.session } : null;
      if (question) app.nav.moved(); // the second tap of a double tap must not tick what moves into view
    }
    if (set.type === 'work') suggestAgain(app, entry);
    if (samePos(ui.open, pos)) ui.open = null;
    ui.shown = null;
    ui.next = set.done ? nextAfter(app, pos) : pos;
    changed(app);
    // No rest after warm-ups, nor after the last set of an exercise or superset: the way to the next one is rest
    // enough. Must run directly in the tap: iOS ignores app switches requested later, e.g. after saving.
    rest = set.done && set.type === 'work' && !isCardio(entry) && entry.restSeconds > 0
      && !!nextIn(blocksOf(app)[pos.b], pos.b);
    if (rest) startRest(entry.restSeconds);
    else stopRest();
  }, set.done && !question ? null : '.set.next'); // the next set stays above the question
  unseen = null;
  if (rest && isIos) unseen = () => showCheck(app, pos, set, 200);
  else showCheck(app, pos, set);
}

// ---------- The RIR, asked for after a tick ----------

let question = null; // { set, session }: held by the set, as exercises can move
let capsule = null; // above the bars, built when first needed
let shownFor = null; // the set it shows

function placeOf(session, set) {
  for (const [b, block] of session.blocks.entries()) {
    for (const [s, { entry }] of block.slots.entries()) {
      const i = entry.sets.indexOf(set);
      if (i >= 0) return { b, s, i };
    }
  }
  return null;
}

// The room for the capsule is given up at once, unless that would move what is on screen: then with the next
// scroll that allows it.
function giveUpRoom() {
  const main = document.getElementById('main');
  const release = () => {
    if (shownFor) return;
    const room = capsule.dataset.room;
    if (main.scrollTop > 0 && main.scrollHeight - main.clientHeight - room < main.scrollTop) return;
    document.body.classList.remove('asking');
    main.removeEventListener('scroll', release);
  };
  main.addEventListener('scroll', release, { passive: true });
  release();
}

const AWAY = { opacity: 0, transform: 'translateY(16px)' };

// `answered`: the chosen chip stays lit for a moment on the way out. `atOnce`: the screen is left.
function hideQuestion({ answered = false, atOnce = false } = {}) {
  if (atOnce) {
    for (const animation of capsule?.getAnimations?.() ?? []) animation.cancel();
    capsule?.classList.remove('leaving');
    document.body.classList.remove('asking');
  }
  if (!shownFor) return;
  shownFor = null;
  const bottom = capsule.parentElement;
  capsule.style.setProperty('--from', `${bottom.offsetHeight - capsule.offsetTop - capsule.offsetHeight}px`);
  capsule.dataset.room = String(capsule.offsetHeight + parseFloat(getComputedStyle(capsule).marginBottom));
  capsule.hidden = true;
  if (atOnce) return;
  capsule.classList.add('leaving'); // a picture where it was, while the page has the room already
  capsule.setAttribute('aria-hidden', 'true');
  capsule.setAttribute('inert', '');
  const out = animate(capsule, [{ opacity: 1, transform: 'none' }, AWAY],
    { duration: 180, delay: answered ? 140 : 0, easing: 'ease-in', fill: 'forwards', id: 'ask' });
  const settle = () => capsule.classList.remove('leaving');
  if (out) out.onfinish = settle;
  else settle();
  giveUpRoom();
}

function answer(app, value, event) {
  // Too soon after the tick to be meant for this.
  if (!question || (event.isTrusted && app.nav.justMoved(event.timeStamp))) return;
  const { set, session } = question;
  event.currentTarget.setAttribute('aria-pressed', 'true');
  set.rir = value;
  setChanged(app, placeOf(session, set));
  app.nav.moved(); // nor may the next tap fall through to a check behind it
}

// Shows the question that is still open, after every change. A set unticked, removed or answered elsewhere
// has none.
function syncQuestion(app) {
  const { session } = app.state.active;
  const place = question?.session === session ? placeOf(session, question.set) : null;
  if (!place || !question.set.done || question.set.rir !== null) {
    const answered = !!place && question.set.rir !== null;
    const asked = !!question;
    question = null;
    hideQuestion({ answered });
    if (asked) ratingSettled();
    return;
  }
  ratingAsked();
  const { set } = question;
  const { entry } = slotAt(app, place);
  const name = setName(entry, place.i);
  if (!capsule) {
    capsule = h('div', { id: 'ask', role: 'group', hidden: true });
    document.getElementById('rest').before(capsule);
  }
  capsule.setAttribute('aria-label', `RIR für ${name}, ${entry.exerciseName}`);
  if (shownFor === set) return;
  const appears = !shownFor;
  shownFor = set;
  capsule.replaceChildren(
    h('span', { 'aria-hidden': 'true' }, `RIR ${name}`),
    h('div', { class: 'rir-chips' }, rirButtons(set, (value, e) => answer(app, value, e))),
    h('button', {
      type: 'button', class: 'btn quiet ask-close', 'aria-label': 'Ohne RIR weiter',
      onclick: (e) => {
        if (e.isTrusted && app.nav.justMoved(e.timeStamp)) return;
        question = null;
        hideQuestion();
        ratingSettled();
      },
    }, '×'));
  if (!appears) return;
  for (const animation of capsule.getAnimations?.() ?? []) animation.cancel();
  capsule.classList.remove('leaving');
  capsule.removeAttribute('aria-hidden');
  capsule.removeAttribute('inert');
  capsule.hidden = false;
  document.body.classList.add('asking'); // style.css keeps room for it below main
  // A moment after the tap, when the blocks have begun to settle.
  animate(capsule, [AWAY, { opacity: 1, transform: 'none' }], { duration: 220, delay: 160, fill: 'backwards', id: 'ask' });
}

// What the work sets done so far say about the open ones.
function suggestAgain(app, entry) {
  updateSuggestions(entry, app.exercise(entry.exerciseId), app.state.sessions, app.state.active.session);
}

// Saves a change made to the set at `pos`; warm-up and suggestions follow the work sets.
function setChanged(app, pos) {
  const { entry } = slotAt(app, pos);
  if (entry.sets[pos.i].type === 'work') {
    followWarmup(entry, app.exercise(entry.exerciseId), app.state.sessions, app.state.active.session.bodyweight);
    suggestAgain(app, entry);
  }
  changed(app);
}

// ---------- The weight step: the one thing of the plan that can be changed during a workout ----------

const inPlan = (app, id) => !!app.state.plan?.exercises.some((e) => e.id === id);

// Also the entries switched away from: they can come back.
const entriesWith = (app, id) => [...new Set([
  ...slotsOf(app.state.active.session).map((slot) => slot.entry),
  ...[...app.state.ui.entries.values()].flatMap((cache) => [...cache.values()]),
])].filter((entry) => entry.exerciseId === id);

const focusStep = (app) => {
  const { open } = app.state.ui;
  if (open) document.querySelector(`${rowSelector(open)} .weight-step`)?.focus({ preventScroll: true });
};

// Into the plan; if that does not have the exercise, into the running workout alone.
function setStep(app, id, step) {
  const { active, sessions } = app.state;
  const old = app.exercise(id);
  if (!old.weights && old.weightStep === step) return;
  const planned = inPlan(app, id);
  const { steps } = active;
  const save = (changes) => app.savePlan(updateExercise(app.state.plan, id, changes));
  let saved = null;
  if (planned) saved = save({ weightStep: step, weights: null });
  else active.steps = { ...steps, [id]: step };
  const restore = resuggest(entriesWith(app, id), app.exercise(id), sessions, active.session);
  changed(app);
  toast(`Gewichtsschritt ${formatNumber(step)} kg`, {
    label: 'Rückgängig',
    run: (hadFocus) => {
      if (planned) save({ weightStep: old.weightStep, weights: old.weights });
      else active.steps = steps;
      restore();
      changed(app);
      if (hadFocus) focusStep(app);
    },
  });
  // The plan is taken back if it cannot be saved, and the suggestions with it.
  saved?.then((ok) => {
    if (ok) return;
    restore();
    changed(app);
  });
}

async function otherStep(app, current, apply) {
  let step = null;
  const field = h('input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done',
    value: current ? formatNumber(current) : '',
    oninput: () => { field.removeAttribute('aria-invalid'); error.hidden = true; },
    onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault(); // or it presses the line, which gets the focus back as the dialog closes
      field.closest('dialog').querySelector('.btn.primary').click();
    },
  });
  const error = h('p', { class: 'field-error', role: 'alert', hidden: true });
  const answered = dialog({
    title: 'Anderer Wert',
    content: [h('label', { class: 'field' }, h('span', null, 'Gewichtsschritt (kg)'), field), error],
    ok: 'Übernehmen',
    accept: () => {
      const read = readNumber(field.value, { min: MIN_STEP, max: LIMITS.weightStep, whole: false });
      if (!read.error) {
        step = read.value;
        return true;
      }
      error.textContent = read.error;
      error.hidden = false;
      field.setAttribute('aria-invalid', 'true');
      field.focus();
      return false;
    },
  });
  field.focus(); // within the tap, or the iPhone keeps the keyboard closed
  field.select();
  apply(await answered ? step : null);
}

function stepSheet(app, entry) {
  const { session } = app.state.active;
  const id = entry.exerciseId;
  const { weights, weightStep } = app.exercise(id);
  const current = weights ? null : weightStep;
  const list = weights && `${weights.slice(0, 3).map(formatNumber).join(', ')}${weights.length > 3 ? ' …' : ''} kg`;
  const apply = (step) => {
    if (app.state.active?.session !== session) return;
    if (step !== null) setStep(app, id, step);
    focusStep(app);
  };
  menu({
    title: 'Gewichtsschritt',
    note: `${entry.exerciseName}: ${list
      ? `Zurzeit gelten feste Gewichte: ${list}. Ein Schritt ersetzt sie.`
      : 'So weit gehen − und +, und so steigert der Vorschlag.'} ${
      inPlan(app, id) ? 'Gilt in allen Routinen.' : 'Gilt nur für dieses Training.'}`,
    choices: stepChoices(current).map((step) => ({
      label: `${formatNumber(step)} kg`, pressed: step === current, run: () => apply(step),
    })),
    actions: [{ label: 'Anderer Wert …', run: () => otherStep(app, current, apply) }],
  });
}

function stepLine(app, entry, { weights, weightStep }) {
  const step = !weights && weightStep && formatNumber(weightStep);
  let [text, label] = ['Schritt wählen', 'Gewichtsschritt wählen'];
  if (weights) [text, label] = ['Feste Gewichte', 'Feste Gewichte ändern'];
  else if (step) [text, label] = [`Schritt ${step}`, `Gewichtsschritt ${step} kg ändern`];
  return h('button', {
    type: 'button', class: 'btn quiet weight-step', 'data-key': 'weight-step', 'aria-label': label,
    'aria-haspopup': 'dialog', onclick: () => stepSheet(app, entry),
  }, `${text} ›`);
}

// The first time with no weight to start from, there is nothing to suggest.
const offers = (entry, set) => !!set.suggestion
  && !(set.action === 'start' && !set.suggestion.weight && ['external', 'assisted'].includes(entry.loadType));

// The check button and a taken suggestion show the same tick.
const tick = () => svg('svg', { class: 'tick', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
  svg('path', { d: 'M5 12.5l4.5 4.5L19 7.5', pathLength: '1' }));

// Offers to put the sets of an entry, and the highlight, back as they are now.
function undoOffer(app, entry) {
  const sets = structuredClone(entry.sets);
  const { next } = app.state.ui;
  return (message, pos) => toast(message, {
    label: 'Rückgängig',
    run: (hadFocus) => {
      moveOn(app, () => {
        if (entry.sets.length !== sets.length) app.state.ui.open = null;
        entry.sets = sets;
        app.state.ui.next = next;
        openBlock(app, blocksOf(app).find((block) => block.slots.some((slot) => slot.entry === entry)));
        changed(app);
      });
      // The button that had the focus is gone.
      if (hadFocus) rowAt(pos)?.querySelector('.set-summary').focus({ preventScroll: true });
    },
  });
}

// Takes over the suggestion for this set and for the later open ones of the same type whose values were not set
// by hand, and closes the set. Then the changed rows light up, this one first, and only then show their new values.
function applySuggestions(app, pos) {
  const { entry } = slotAt(app, pos);
  const offerUndo = undoOffer(app, entry);
  const tapped = entry.sets[pos.i];
  delete tapped.own;
  const glide = glideRows();
  // The tapped button goes away. Focused before that, the row shows a ring only if the button had one.
  rowAt(pos).querySelector('.set-summary').focus({ preventScroll: true });
  app.state.ui.open = null;
  app.render(); // closed, still with the old values: what the rows show until they light up
  const texts = keepTexts(entry.sets.map((_, i) => rowAt({ ...pos, i })));
  const loads = entry.sets.map(({ weight, value }) => ({ weight, value }));
  const taken = [];
  entry.sets.forEach((set, i) => {
    if (i < pos.i || set.type !== tapped.type || set.done || set.own || !offers(entry, set)
      || sameLoad(set, set.suggestion)) return;
    Object.assign(set, { weight: set.suggestion.weight, value: set.suggestion.value });
    taken.push(i);
  });
  setChanged(app, pos);
  // Warm-ups that followed the new work weight have changed as well.
  const followed = [...entry.sets.keys()].filter((i) => !taken.includes(i) && !sameLoad(entry.sets[i], loads[i]));
  const lit = [...taken, ...followed];
  wave(lit.map((i) => rowAt({ ...pos, i })), lit.map((i) => texts[i]));
  glide(rowSelector(pos));
  offerUndo(taken.length > 1 ? `${taken.length} Sätze übernommen` : 'Vorschlag übernommen', pos);
}

// Kept while the finished sessions stay the same, so that old bests are not computed on every tap.
let finder = { sessions: null };
function bestOf(app, exerciseId) {
  const { sessions, active } = app.state;
  if (finder.sessions !== sessions) finder = { sessions, find: recordFinder(sessions) };
  return finder.find(active.session, exerciseId);
}

// The value moves to the next line as a whole. The offered text stays behind the shorter taken one, unseen, so
// that the button keeps its height. It is drawn by CSS only, so that it is not part of the button's text.
function suggestionLabel(value, taken) {
  const offer = 'Vorschlag übernehmen: ';
  return h('span', { class: 'suggestion-label' },
    h('span', { class: 'suggestion-room', 'aria-hidden': 'true' },
      h('span', { 'data-text': offer }), whole(null, { 'data-text': value })),
    h('span', { class: 'suggestion-text' },
      taken ? [h('span', { class: 'together' }, tick(), 'Übernommen:'), ' '] : offer, whole(value)));
}

// Sets are plain rows; tapping one opens the fields to change it.
/**
 * @param {App} app
 * @param {Entry} entry
 * @param {SetPosition} pos
 * @param {boolean} isNext
 * @param {{ set: object, records: { metric: StatMetric, value: number }[] } | null} best
 * @param {boolean} estimate whether the weight of this set is for the user to guess
 */
function renderSet(app, entry, pos, isNext, best, estimate) {
  const { ui } = app.state;
  const set = entry.sets[pos.i];
  const name = setName(entry, pos.i);
  const warmup = set.type === 'warmup';
  const open = samePos(ui.open, pos);
  const offered = !set.done && offers(entry, set) && formatSet(entry, set.suggestion);
  const taken = !!offered && sameLoad(set, set.suggestion);
  const suggested = !taken && offered; // only a differing one is worth a line below the closed row
  const cardio = isCardio(entry);
  const edited = set.previous && !sameLoad(set, set.previous);
  const records = best?.set === set ? best.records : null;
  const exercise = app.exercise(entry.exerciseId);
  const heavier = !!exercise && !!set.suggestion
    && nextWeight(exercise, set.suggestion.weight, 1) !== set.suggestion.weight;
  // Once a set is done, its logged RIR is part of the set text.
  const target = !set.done && !warmup && !cardio && `RIR ${targetRir(entry, pos.i)}`;
  let info = null; // [label] or [label, value]
  if (!open && !set.done) {
    // A suggestion that answers today's sets is news; what was done last time is not.
    // A walk has no suggestion: what was done last time is all there is to say.
    if (cardio) info = set.previous && ['Letztes Mal:', formatSet(entry, set.previous)];
    else if (suggested && set.action === 'adapted') info = ['Vorschlag:', suggested];
    else if (estimate) info = ['Erstes Mal: Gewicht schätzen'];
    else if (edited) info = ['Vorher:', formatSet(entry, set.previous)];
    else if (suggested) info = ['Vorschlag:', suggested];
  }
  return h('li', {
    class: `set${set.done ? ' done' : ''}${warmup ? ' warmup' : ''}${isNext ? ' next' : ''}${open ? ' open' : ''}`,
    'data-key': `set-${pos.i}`,
  },
  h('div', { class: 'set-row', 'data-key': 'row' },
    h('button', {
      type: 'button',
      class: 'set-summary',
      'aria-label': `${name} ${open ? 'schließen' : 'ändern'}: ${formatSet(entry, set)}${target ? `, Ziel ${target}` : ''}${info ? `, ${info.join(' ')}` : ''}${records ? ', neuer Bestwert' : ''}`,
      'aria-expanded': String(open),
      onclick: () => {
        const glide = glideRows();
        ui.open = open ? null : pos;
        app.render();
        glide();
      },
    },
    h('span', { class: 'badge' }, warmup ? 'W' : name.replace('Satz ', '')),
    h('span', { class: 'set-text' },
      h('span', null, figures(formatSet(entry, set))),
      info && h('small', null, figures(info[0]), info[1] && [' ', whole(figures(info[1]))])),
    target && h('span', { class: 'target-rir' }, target),
    records && recordTag()),
    h('button', {
      type: 'button',
      class: 'btn check',
      'aria-label': set.done ? `${name} wieder öffnen` : `${name} abhaken`,
      'aria-pressed': String(set.done),
      onclick: () => toggleDone(app, pos),
    }, tick())),
  open && h('div', { class: 'set-fields', 'data-key': 'fields' },
    !cardio && h('p', { class: 'muted' }, warmup ? warmupText(set) : targetText(entry, pos.i)),
    records && h('p', { class: 'record', 'data-key': 'record' }, `★ Neuer Bestwert: ${records
      .map(({ metric, value }) => `${METRIC_NAMES[metric]} ${formatValue(metric, value, entry.loadType)}`).join(', ')}`),
    set.previous && h('p', { class: 'muted' }, cardio ? 'Letztes Mal: ' : 'Vorher: ', whole(formatSet(entry, set.previous))),
    // Stays while the set equals it, so that plus and minus do not move the buttons below under the finger.
    offered && h('button', {
      type: 'button', class: 'btn suggestion', 'data-key': 'suggestion', disabled: taken,
      onclick: () => applySuggestions(app, pos),
    }, suggestionLabel(offered, taken),
    !warmup && h('small', null, hint(entry, set.action, heavier))),
    setFields({
      entry, set, exercise, linked: () => linkedSets(entry, pos.i),
      weightNote: exercise && !cardio && stepLine(app, entry, exercise),
      onChange: () => { set.own = true; setChanged(app, pos); },
    }),
    !warmup && !cardio && rirChips(set, () => setChanged(app, pos))));
}

// What a new entry needs to know about the running workout.
const startOf = (session) => ({ bodyweight: session.bodyweight, now: session.startedAt });

function switchAlternative(app, pos, exerciseId) {
  const slot = slotAt(app, pos);
  if (slot.entry.exerciseId === exerciseId) return;
  // Per slot object, not per position: removing an exercise moves the others.
  const cache = app.state.ui.entries.get(slot) ?? new Map();
  app.state.ui.entries.set(slot, cache);
  cache.set(slot.entry.exerciseId, slot.entry);
  slot.entry = cache.get(exerciseId)
    || createEntry(app.exercise(exerciseId), slot.setCount, app.state.sessions, startOf(app.state.active.session));
  const { open } = app.state.ui;
  if (open?.b === pos.b && open.s === pos.s) app.state.ui.open = null;
  openBlock(app, blocksOf(app)[pos.b]);
  changed(app);
}

function addSet(app, pos) {
  const { entry } = slotAt(app, pos);
  const work = entry.sets.filter((s) => s.type === 'work');
  const last = work.at(-1) || entry.sets.at(-1);
  const newest = getHistory(app.state.sessions, entry.exerciseId)[0];
  const glide = glideRows();
  entry.sets.push({
    type: 'work',
    weight: last?.weight ?? 0,
    value: last?.value ?? entry.range[0],
    rir: null,
    done: false,
    action: null,
    suggestion: null,
    previous: newest?.sets[work.length] ?? null,
  });
  openBlock(app, blocksOf(app)[pos.b]);
  changed(app);
  glide(rowSelector({ ...pos, i: entry.sets.length - 1 }));
}

function removableSet(entry) {
  const work = entry.sets.filter((s) => s.type === 'work');
  if (work.length <= 1) return -1;
  return entry.sets.findLastIndex((s) => s.type === 'work' && !s.done);
}

function removeSet(app, pos) {
  const { entry } = slotAt(app, pos);
  const i = removableSet(entry);
  if (i < 0) return;
  const offerUndo = undoOffer(app, entry);
  entry.sets.splice(i, 1);
  suggestAgain(app, entry);
  forgetPositions(app);
  openBlock(app, blocksOf(app)[pos.b]);
  changed(app);
  offerUndo('Satz entfernt', { ...pos, i });
}

const slotsOf = (session) => session.blocks.flatMap((b) => b.slots);

function positionOf(session, slot) {
  const b = session.blocks.findIndex((block) => block.slots.includes(slot));
  return { b, s: session.blocks[b]?.slots.indexOf(slot) };
}

// Sets have moved: nothing may keep pointing at their old positions.
function forgetPositions(app) {
  app.state.ui.open = null;
  app.state.ui.next = null;
}

/**
 * Lets the user pick an exercise that is not part of the workout yet and adds it to the plan if that does
 * not have it. Null if there is nothing to do.
 */
async function chooseExercise(app, title) {
  const { session } = app.state.active;
  const used = slotsOf(session).map((slot) => slot.entry.exerciseId);
  const exercise = await pickExercise(app, { title, exclude: used });
  if (!exercise || app.state.active?.session !== session) return null;
  if (used.includes(exercise.id)) {
    toast(`„${exercise.name}“ ist schon im Training`);
    return null;
  }
  const { plan } = app.state;
  const extended = plan && withExercise(plan, exercise);
  if (extended !== plan) app.savePlan(extended);
  return app.exercise(exercise.id) ?? exercise;
}

async function addExercise(app) {
  const exercise = await chooseExercise(app, 'Übung hinzufügen');
  if (!exercise) return;
  const { session } = app.state.active;
  const glide = glideBlocks();
  appendExercise(session, exercise, app.state.sessions);
  openBlock(app, session.blocks.at(-1));
  changed(app);
  glide(blockSelector(session.blocks.length - 1), 'head');
  app.nav.moved();
}

// The former exercise stays selectable above the sets.
async function takeOther(app, slot) {
  const exercise = await chooseExercise(app, 'Andere Übung nehmen');
  if (!exercise) return;
  if (!slot.options.includes(exercise.id)) slot.options.push(exercise.id);
  forgetPositions(app);
  switchAlternative(app, positionOf(app.state.active.session, slot), exercise.id);
}

function addOrRemoveWarmup(app, slot, direction) {
  const { entry } = slot;
  const { sessions, active } = app.state;
  if (!changeWarmup(entry, direction, app.exercise(entry.exerciseId), sessions, active.session.bodyweight)) return;
  forgetPositions(app);
  openBlock(app, blocksOf(app)[positionOf(active.session, slot).b]);
  changed(app);
}

async function removeExercise(app, slot) {
  const { sessions, active, ui } = app.state;
  const { session } = active;
  // Entries switched away from would be lost too.
  const entries = new Map(ui.entries.get(slot)).set(slot.entry.exerciseId, slot.entry);
  const touched = [...entries].some(([id, entry]) => {
    const exercise = app.exercise(id);
    return exercise && isTouched(entry, createEntry(exercise, slot.setCount, sessions, startOf(session)));
  });
  if (touched) {
    const yes = await dialog({
      title: 'Übung entfernen?',
      text: `Deine Eingaben bei „${slot.entry.exerciseName}“ gehen verloren.`,
      ok: 'Entfernen',
      danger: true,
    });
    if (!yes || app.state.active?.session !== session) return;
  }
  const block = session.blocks[positionOf(session, slot).b];
  const glide = glideItems();
  removeWorkoutSlot(session, slot);
  ui.entries.delete(slot);
  forgetPositions(app);
  // The rest of a superset stays open.
  if (session.blocks.includes(block)) openBlock(app, block);
  changed(app);
  showCurrentBlock(app);
  glide(); // the others close the gap
  app.nav.moved();
}

// Entries that cannot be used now are left out; a line says why.
function exerciseMenu(app, slot) {
  const { entry } = slot;
  const { session } = app.state.active;
  const pos = positionOf(session, slot);
  const done = entry.sets.some((set) => set.done);
  const workDone = entry.sets.some((set) => set.done && set.type === 'work');
  const warmups = entry.sets.filter((set) => set.type === 'warmup');
  const full = warmups.length >= MAX_WARMUPS;
  const only = slotsOf(session).length === 1;
  const removable = removableSet(entry) >= 0;
  const oneWorkSet = entry.sets.filter((set) => set.type === 'work').length <= 1;
  const why = [
    !removable && (oneWorkSet ? 'Der letzte Arbeitssatz bleibt.' : 'Abgehakte Sätze bleiben.'),
    // A checked work set stops both: one sentence says it, and the only exercise needs no further reason.
    workDone && 'Übung und Aufwärmsätze ändern geht nur vor dem ersten Satz.',
    !workDone && done && `Übung tauschen${only ? '' : ' oder entfernen'} geht nur vor dem ersten Satz.`,
    !workDone && only && 'Die einzige Übung im Training bleibt.',
    !workDone && full && !isCardio(entry) && `Mehr als ${MAX_WARMUPS} Aufwärmsätze gehen nicht.`,
  ].filter(Boolean);
  menu({
    title: entry.exerciseName,
    note: why.join(' '),
    actions: [
      exerciseStats(app.state.sessions).some((e) => e.id === entry.exerciseId)
        && { label: 'Auswertung ansehen', run: () => app.nav.open({ tab: 'stats', statsId: entry.exerciseId }) },
      { label: 'Satz hinzufügen', run: () => addSet(app, pos) },
      removable && { label: 'Satz entfernen', run: () => removeSet(app, pos) },
      !done && { label: 'Andere Übung nehmen', hint: 'Zum Beispiel, wenn das Gerät besetzt ist', run: () => takeOther(app, slot) },
      !workDone && !full && !isCardio(entry) && { label: 'Aufwärmsatz hinzufügen', run: () => addOrRemoveWarmup(app, slot, 1) },
      !workDone && warmups.some((set) => !set.done)
        && { label: 'Aufwärmsatz entfernen', run: () => addOrRemoveWarmup(app, slot, -1) },
      !done && !only && { label: 'Übung entfernen', danger: true, run: () => removeExercise(app, slot) },
    ],
  });
}

// ---------- Less time than planned ----------

// The factor of the estimates, the same from the start of this workout to its end.
const paceFor = (app) => {
  app.state.active.pace ??= paceOf(app.state.sessions);
  return app.state.active.pace;
};

// Without the last open work sets beyond the first `keep`; done ones stay, and so do the warmups.
function cutWork(sets, keep) {
  let drop = sets.filter((s) => s.type === 'work').length - keep;
  return sets.reduceRight((kept, set) => {
    if (drop > 0 && set.type === 'work' && !set.done) drop -= 1;
    else kept.unshift(set);
    return kept;
  }, []);
}

// Takes the workout down to `counts` work sets per slot. Returns what puts back exactly what was there.
function cutWorkout(app, { sets: counts, walk }) {
  const { session } = app.state.active;
  const { ui } = app.state;
  const { open, next, shown } = ui;
  const { blocks, minutes } = session;
  const before = blocks.map((block) => ({
    block,
    slots: block.slots,
    each: block.slots.map((slot) => ({
      slot, setCount: slot.setCount, entry: slot.entry, sets: slot.entry.sets, cache: ui.entries.get(slot),
    })),
  }));
  let i = 0;
  for (const { block, each } of before) {
    for (const { slot, entry, sets, cache } of each) {
      const minutes = walk?.[i] ?? null;
      const count = counts[i++];
      if (minutes !== null) {
        entry.sets = capSets(sets, minutes);
        continue;
      }
      if (count === sets.filter((s) => s.type === 'work').length) continue;
      if (!count) {
        block.slots = block.slots.filter((s) => s !== slot);
        ui.entries.delete(slot);
        continue;
      }
      entry.sets = cutWork(sets, count);
      if (sets.some((s) => s.done)) continue;
      // An alternative, also one switched away from, gets as many.
      slot.setCount = count;
      if (cache) {
        ui.entries.set(slot, new Map([...cache].map(([id, other]) => [id, { ...other, sets: cutWork(other.sets, count) }])));
      }
    }
  }
  session.blocks = blocks.filter((block) => block.slots.length);
  return () => {
    for (const { block, slots, each } of before) {
      block.slots = slots;
      for (const { slot, setCount, entry, sets, cache } of each) {
        slot.setCount = setCount;
        entry.sets = sets;
        if (cache) ui.entries.set(slot, cache);
      }
    }
    session.blocks = blocks;
    if (minutes === undefined) delete session.minutes;
    else session.minutes = minutes;
    Object.assign(ui, { open, next, shown });
  };
}

// The blocks move to their new places; what was open stays so if it has a set left.
function changeBlocks(app, change) {
  const glide = glideBlocks();
  change();
  changed(app);
  const b = openIndex(app);
  glide(blockSelector(b < 0 ? blocksOf(app).length - 1 : b), b < 0 ? 'keep' : 'head');
  app.nav.moved();
}

async function shorten(app) {
  const { session } = app.state.active;
  const choice = await shortenSheet(app, { pace: paceFor(app), shown: () => remainingMinutes(app.state.active.session, paceFor(app)) });
  if (!choice || app.state.active?.session !== session) return;
  const { ui } = app.state;
  let restore;
  changeBlocks(app, () => {
    const current = session.blocks[openIndex(app)];
    restore = cutWorkout(app, choice);
    forgetPositions(app);
    ui.shown = null;
    if (current && session.blocks.includes(current) && nextIn(current, 0)) openBlock(app, current);
    const passed = (Date.now() - Date.parse(session.startedAt)) / 60000;
    session.minutes = Math.min(180, Math.max(15, Math.round((passed + choice.minutes) / 5) * 5));
  });
  toast(`Gekürzt auf ca. ${Math.ceil(choice.seconds / 60)} Min.`, {
    label: 'Rückgängig',
    run: () => {
      if (app.state.active?.session === session) changeBlocks(app, restore);
    },
  });
}

// Says why the suggestion after a break may show nothing new: it is what is filled in.
function breakText(app, entry) {
  const waiting = (action) => entry.sets.some((s) => s.type === 'work' && !s.done && s.action === action);
  const advice = (waiting('after-long-break') && 'leichter anfangen')
    || (waiting('after-break') && 'erst einmal wiederholen');
  const newest = advice && getHistory(app.state.sessions, entry.exerciseId)[0];
  if (!newest) return null;
  const days = Math.round((Date.parse(app.state.active.session.startedAt) - Date.parse(newest.startedAt)) / DAY);
  const ago = days < 60 ? `${days} Tagen` : `${Math.round(days / 30)} Monaten`;
  return `Zuletzt vor ${ago}: ${advice}`;
}

// Entries with an open note field. An empty one closes when it is left.
let noteFields = new WeakSet();

export function leaveWorkout() {
  noteFields = new WeakSet();
  dropToastAction();
  hideQuestion({ atOnce: true }); // it is there again on return
}

// The note belongs to the exercise: also in the plan and in every entry of it in this workout.
function setNote(app, entry, note) {
  for (const other of new Set([entry, ...entriesWith(app, entry.exerciseId)])) other.note = note;
  app.setNote(entry.exerciseId, note);
  app.persist();
}

function leaveNote(app, entry, field) {
  app.saveNotes();
  if (field.value.trim()) return;
  // Only after the tap that took the focus away: folding moves what is below.
  afterTap(() => {
    const { active } = app.state;
    if (!active || document.activeElement === field || !noteFields.delete(entry)) return;
    if (entry.note) { // only blanks
      setNote(app, entry, '');
      app.saveNotes();
    }
    if (!field.isConnected) return; // the screen or block is gone
    const main = document.getElementById('main');
    const { scrollTop, scrollHeight } = main;
    // Above the screen, what is on it stays where it is.
    const above = field.getBoundingClientRect().bottom <= main.getBoundingClientRect().top;
    app.render();
    if (above) main.scrollTop = scrollTop - (scrollHeight - main.scrollHeight);
  });
}

function renderNote(app, entry, id) {
  if (entry.note) noteFields.add(entry);
  if (!noteFields.has(entry)) {
    return h('button', {
      type: 'button', class: 'btn quiet add-note', 'data-key': 'add-note',
      onclick: () => {
        noteFields.add(entry);
        app.render();
        // Within the tap, or the iPhone keeps the keyboard closed.
        document.getElementById(id).focus();
      },
    }, '+ Notiz');
  }
  return h('label', { class: 'note', 'data-key': 'note', for: id },
    h('span', null, 'Notiz'),
    growingTextarea({
      id,
      maxlength: '1000',
      value: entry.note,
      oninput: (e) => { dropToastAction(); setNote(app, entry, e.target.value); },
      onblur: (e) => leaveNote(app, entry, e.target),
    }));
}

const sets = (n) => `${n} ${n === 1 ? 'Satz' : 'Sätze'}`;

// What a folded exercise says about its work sets.
function foldedText(entry, pace) {
  const work = entry.sets.filter((set) => set.type === 'work');
  const done = work.filter((set) => set.done);
  const text = (set) => formatSet(entry, { ...set, rir: null });
  // A walk's line is its time already.
  if (isCardio(entry) && !done.length) return work.map(text).join(' · ');
  if (isCardio(entry) && done.length < work.length) return `${done.length} von ${work.length} Sätzen · ${text(done.at(-1))}`;
  if (done.length === work.length) return done.map(text).join(' · ');
  // Early in the line, so that a narrow phone does not cut it off.
  const time = `ca.\u00a0${Math.max(1, Math.round(entrySeconds(entry, pace) / 60))}\u00a0Min.`;
  if (done.length) return `${done.length} von ${work.length} Sätzen · ${time} · ${text(done.at(-1))}`;
  // Without a weight to go by, the range says more than the first set.
  return `${sets(work.length)} · ${time} · ${work[0].weight ? text(work[0]) : rangeText(entry)}`;
}

const recordTag = () => h('span', { class: 'record-tag' }, '★ Bestwert', h('i', { class: 'shine', 'aria-hidden': 'true' }));

// An exercise of a folded block: one row, all of it a button. The heading stays outside the button, so
// that it is still found as one.
function renderFolded(app, b, s) {
  const block = blocksOf(app)[b];
  const { entry } = block.slots[s];
  const open = openWork(entry);
  const text = foldedText(entry, paceFor(app));
  const best = bestOf(app, entry.exerciseId);
  const record = !!best && entry.sets.includes(best.set);
  return h('section', { class: 'exercise', 'data-key': `slot-${s}`, 'data-glide': glideName(block.slots[s]) },
    h('div', { class: 'fold', 'data-key': 'fold' },
      h('span', { class: `mark${open ? '' : ' done'}`, 'aria-hidden': 'true' }, open || tick()),
      h('div', { class: 'fold-text' },
        // The record sits beside the name, so that the line below has the whole width.
        h('div', { class: 'fold-title' }, h('h2', null, entry.exerciseName), record && recordTag()),
        h('small', { 'aria-hidden': 'true' }, text)),
      h('button', {
        type: 'button',
        class: 'fold-button',
        'aria-expanded': 'false',
        'aria-label': `${entry.exerciseName} aufklappen: ${open ? `${sets(open)} offen` : 'fertig'}, ${text}${record ? ', neuer Bestwert' : ''}`,
        onclick: (e) => tapBlock(app, e, slotSelector({ b, s }), () => openBlock(app, block)),
      })));
}

function renderSlot(app, b, s, next) {
  const slot = app.state.active.session.blocks[b].slots[s];
  const { entry } = slot;
  const pos = { b, s };
  const locked = entry.sets.some((set) => set.done);
  const options = slot.options.filter((id) => app.exercise(id));
  const id = `note-${b}-${s}`;
  const best = bestOf(app, entry.exerciseId);
  const pause = breakText(app, entry);
  // The first time there is no weight to go by: the first open work set says so.
  const unknown = !isCardio(entry) && ['external', 'assisted'].includes(entry.loadType)
    && !getHistory(app.state.sessions, entry.exerciseId).length;
  const firstOpenWork = entry.sets.findIndex((set) => set.type === 'work' && !set.done);
  // A finished block opened by hand folds again by its heading.
  const foldable = app.state.ui.shown === blocksOf(app)[b];
  return h('section', { class: 'exercise', 'data-key': `slot-${s}`, 'data-glide': glideName(slot) },
    h('div', { class: 'exercise-head', 'data-key': 'title' },
      h('div', { class: `exercise-name${foldable ? ' foldable' : ''}` },
        h('h2', { tabindex: '-1' }, entry.exerciseName),
        foldable && h('button', {
          type: 'button',
          class: 'fold-button',
          'aria-expanded': 'true',
          'aria-label': `${entry.exerciseName} zuklappen`,
          onclick: (e) => tapBlock(app, e, slotSelector(pos), () => { app.state.ui.shown = null; }),
        })),
      h('button', {
        type: 'button', class: 'btn quiet more', 'aria-label': `Mehr zu ${entry.exerciseName}`, 'aria-haspopup': 'dialog',
        onclick: () => exerciseMenu(app, slot),
      }, '⋯')),
    !isCardio(entry) && h('p', { class: 'muted', 'data-key': 'rest' }, `Pause ${formatClock(entry.restSeconds)}`),
    pause && h('p', { class: 'muted', 'data-key': 'break' }, pause),
    options.length > 1 && !locked && segmented('Alternative wählen',
      options.map((option) => [option, app.exercise(option).name]), entry.exerciseId,
      (option) => switchAlternative(app, pos, option), { class: 'alternatives', 'data-key': 'alternatives' }),
    h('ul', { class: 'sets', 'data-key': `sets-${entry.exerciseId}` },
      entry.sets.map((set, i) => renderSet(app, entry, { b, s, i }, samePos(next, { b, s, i }), best,
        unknown && i === firstOpenWork && !set.weight))),
    renderNote(app, entry, id));
}

async function discard(app) {
  const yes = await dialog({
    title: 'Training verwerfen?',
    text: 'Alle Eingaben dieses Trainings gehen verloren.',
    ok: 'Verwerfen',
    danger: true,
  });
  if (yes) await app.discardWorkout();
}

const clockFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const weekdayFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });
const dateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });

// „18:42 Uhr“, on another day with its weekday, and a week or more ago with its date.
function momentText(iso) {
  const at = new Date(iso);
  const now = new Date();
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY);
  const day = days === 0 ? '' : `${(days < 7 ? weekdayFormat : dateFormat).format(at)}, `;
  return `${day}${clockFormat.format(at)}\u00a0Uhr`;
}

// Finishing long after the last tick: when was it done? The one question then, also about open sets.
function askEnd(app, session, forgotten, note) {
  const end = async (endedAt) => {
    if (app.state.active?.session === session) await app.finishWorkout(finishSession(session, endedAt));
  };
  menu({
    title: 'Wann warst du fertig?',
    note,
    actions: [
      {
        label: 'Nach dem letzten Satz',
        hint: `${momentText(forgotten.lastSet.endedAt)} · ${formatDuration(forgotten.lastSet.minutes)}`,
        run: () => end(forgotten.lastSet.endedAt),
      },
      { label: 'Jetzt', hint: formatDuration(forgotten.now.minutes), run: () => end(new Date().toISOString()) },
    ],
  });
}

async function finish(app) {
  const { session, tickedAt } = app.state.active;
  const anyDone = session.blocks.some((b) => b.slots.some((s) => s.entry.sets.some((set) => set.done)));
  if (!anyDone) {
    const yes = await dialog({
      title: 'Noch nichts erledigt',
      text: 'Es ist kein Satz abgehakt, daher gibt es nichts zu speichern. Training verwerfen?',
      ok: 'Verwerfen',
      cancel: 'Weiter trainieren',
      danger: true,
    });
    if (yes) await app.discardWorkout();
    return;
  }
  const { done, total } = countDoneSets(session);
  const open = total - done;
  const lost = open > 0
    && `${open === 1 ? 'Ein Arbeitssatz ist' : `${open} Arbeitssätze sind`} noch offen und ${open === 1 ? 'wird' : 'werden'} nicht gespeichert.`;
  const forgotten = forgottenFinish(session.startedAt, tickedAt, Date.now());
  if (forgotten) {
    askEnd(app, session, forgotten, lost);
    return;
  }
  if (lost) {
    const yes = await dialog({
      title: 'Training beenden?',
      text: lost,
      ok: 'Beenden',
      cancel: 'Weiter trainieren',
    });
    if (!yes) return;
  }
  await app.finishWorkout(finishSession(session, new Date().toISOString()));
}

export const elapsedText = (session) => formatClock(Math.max(0, Math.floor((Date.now() - Date.parse(session.startedAt)) / 1000)));

// For the remaining time: when the last set was ticked or reopened, and the set to do next. Only in memory.
let latest = { session: null, done: 0, at: 0, next: null };

function keepPace({ session, tickedAt }, next) {
  const done = session.blocks.flatMap((b) => b.slots).flatMap((s) => s.entry.sets).filter((s) => s.done).length;
  // Without a tick in memory, as after a reload, it counts from the saved one; with nothing done, from the start.
  if (latest.session !== session) {
    latest = { session, done, at: done ? Date.parse(tickedAt ?? '') || Date.now() : Date.parse(session.startedAt) };
  } else if (latest.done !== done) Object.assign(latest, { done, at: Date.now() });
  latest.next = next;
}

/** What follows the elapsed time in the header, in minutes; 0 once every work set is done. */
function remainingMinutes(session, pace) {
  const { done, total } = countDoneSets(session);
  if (done === total) return 0;
  return shownMinutes(workoutSecondsLeft(session, (Date.now() - latest.at) / 1000, latest.next, pace));
}

const remainingText = (minutes) => (minutes ? ` · noch ca.\u00a0${minutes}\u00a0Min.` : '');
const remainingLabel = (minutes) => `Restzeit ca. ${minutes} Min., Training kürzen`;
// „ca.“ on its own: it goes if the line is too narrow.
const remainingParts = (minutes) => (minutes
  ? [' · noch ', h('span', { class: 'circa' }, 'ca.\u00a0'), `${minutes}\u00a0Min.`] : []);

// A narrow line first loses the chevron of the remaining time, then its „ca.“.
function fitHead() {
  const line = document.getElementById('remaining')?.parentElement;
  if (!line) return;
  for (const level of ['tight', 'tighter']) if (line.scrollWidth > line.clientWidth) line.classList.add(level);
}

/** Brings the remaining time up to date without a render; it is only written when it changes. */
export function showRemaining({ session, pace }) {
  const element = document.getElementById('remaining');
  const minutes = remainingMinutes(session, pace);
  if (element.textContent !== remainingText(minutes)) {
    element.replaceChildren(...remainingParts(minutes));
    const line = element.parentElement;
    const button = line.nextElementSibling;
    button.setAttribute('aria-label', remainingLabel(minutes));
    button.hidden = !minutes;
    element.nextElementSibling.hidden = !minutes;
    line.classList.remove('tight', 'tighter');
  }
  fitHead();
}

/** @param {App} app */
export function renderWorkout(app) {
  const { session } = app.state.active;
  const { done, total } = countDoneSets(session);
  const next = nextSet(app);
  const open = openIndex(app, next);
  // A set does not stay open in a folded block.
  if (app.state.ui.open && app.state.ui.open.b !== open) app.state.ui.open = null;
  keepPace(app.state.active, next);
  const left = remainingMinutes(session, paceFor(app));
  queueMicrotask(fitHead); // once the header is in the page
  syncQuestion(app);
  return [
    h('header', { class: 'workout-head', 'data-key': 'head' },
      h('div', { class: 'workout-info' },
        h('div', { class: 'workout-title' },
          h('h1', null, session.routineName),
          h('span', { class: 'workout-sets' }, `${done}/${total} Sätze`)),
        h('p', null,
          h('span', { id: 'elapsed', 'aria-label': 'Trainingsdauer' }, elapsedText(session)),
          h('span', { id: 'remaining' }, remainingParts(left)),
          h('span', { class: 'chevron', hidden: !left, 'aria-hidden': 'true' }, '›')),
        // Unseen over the second line, 44 px high: a tap on the time opens the sheet.
        h('button', {
          type: 'button', class: 'remaining-tap', hidden: !left, 'aria-label': remainingLabel(left),
          'aria-haspopup': 'dialog', onclick: () => shorten(app),
        })),
      // The accent calls for it only once nothing is left to do.
      h('button', { type: 'button', class: `btn${done === total ? ' primary' : ''}`, onclick: () => finish(app) }, 'Beenden'),
      h('div', { class: 'progress', 'aria-hidden': 'true' }, h('i', { vars: { '--share': total ? done / total : 0 } }))),
    ...session.blocks.map((block, b) => {
      const superset = block.slots.length > 1;
      const folded = b !== open;
      return h('article', {
        class: `card block${superset ? ' superset' : ''}${folded ? ' folded' : ''}`,
        'data-key': `block-${b}`,
        'data-glide': glideName(block),
      },
        superset && h('p', { class: 'superset-label', 'data-key': 'label' }, 'Supersatz · im Wechsel'),
        block.slots.map((_, s) => (folded ? renderFolded(app, b, s) : renderSlot(app, b, s, next))));
    }),
    h('button', { type: 'button', class: 'btn quiet wide add-exercise', 'data-key': 'add', 'data-glide': 'add', onclick: () => addExercise(app) },
      'Übung hinzufügen'),
    done < total && h('button', {
      type: 'button', class: 'btn quiet wide shorten-now', 'data-key': 'shorten', 'data-glide': 'shorten',
      'aria-haspopup': 'dialog', onclick: () => shorten(app),
    }, 'Zeit wird knapp'),
    h('button', { type: 'button', class: 'btn danger-quiet wide discard', 'data-key': 'discard', 'data-glide': 'discard', onclick: () => discard(app) },
      'Training verwerfen'),
  ];
}
