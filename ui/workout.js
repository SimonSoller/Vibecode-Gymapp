// The active workout.
import {
  MAX_WARMUPS, appendExercise, changeWarmup, countDoneSets, createEntry, finishSession, followWarmup, formatClock,
  formatNumber, formatSet, getHistory, isTouched, nextWeight, parseNumber, removeWorkoutSlot, targetRir,
} from '../logic.js';
import { withExercise } from '../plan.js';
import { recordFinder } from '../stats.js';
import { h, dialog, menu, toast } from './dom.js';
import { pickExercise } from './picker.js';
import { formatValue, METRIC_NAMES } from './stats.js';
import { startRest, stopRest } from './timer.js';

const RIR = [[0, '0'], [1, '1'], [2, '2+']];
export const WEIGHT_LABEL = {
  external: 'Gewicht (kg)',
  bodyweight: 'Zusatzgewicht (kg)',
  assisted: 'Unterstützung (kg)',
};

function hint(entry, action) {
  const seconds = entry.metric === 'seconds';
  const assisted = entry.loadType === 'assisted';
  return {
    start: 'Erstes Mal: mit dem Startwert beginnen',
    increase: assisted ? 'Steigern: weniger Unterstützung' : 'Steigern: mehr Gewicht',
    'more-reps': seconds ? 'Deutlich länger halten' : 'Deutlich mehr Wiederholungen',
    'plus-one': seconds ? '5 Sekunden länger' : 'Eine Wiederholung mehr',
    repeat: 'Noch einmal versuchen',
    decrease: assisted ? 'Leichter: mehr Unterstützung' : 'Leichter: weniger Gewicht',
    hold: 'Halten',
  }[action] || '';
}

function targetText(entry, i) {
  const [lo, hi] = entry.range;
  return `Ziel ${lo === hi ? lo : `${lo}–${hi}`} ${entry.metric === 'seconds' ? 's' : 'Wdh'} · RIR ${targetRir(entry, i)}`;
}

// Warm-ups of a workout started before they were computed have no suggestion.
const warmupText = (set) => (set.suggestion
  ? 'Vorschlag aus deinem Arbeitsgewicht, zählt nicht für die Steigerung'
  : 'Zählt nicht für die Steigerung');

export const setName = (entry, i) => {
  if (entry.sets[i].type === 'warmup') return 'Aufwärmsatz';
  return `Satz ${entry.sets.slice(0, i + 1).filter((s) => s.type === 'work').length}`;
};

const slotAt = (app, pos) => app.state.active.session.blocks[pos.b].slots[pos.s];
const firstOpen = (slot) => slot.entry.sets.findIndex((s) => !s.done);

// The highlighted set: the one following the last check, otherwise the first open one.
function nextSet(app) {
  const { blocks } = app.state.active.session;
  const { next } = app.state.ui;
  if (next && blocks[next.b]?.slots[next.s]?.entry.sets[next.i]?.done === false) return next;
  for (let b = 0; b < blocks.length; b += 1) {
    const { slots } = blocks[b];
    // Within a superset, go round by round.
    let best = null;
    slots.forEach((slot, s) => {
      const i = firstOpen(slot);
      if (i >= 0 && (!best || i < best.i)) best = { b, s, i };
    });
    if (best) return best;
  }
  return null;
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

function setWeight(set, linked, weight) {
  set.weight = weight;
  for (const other of linked) other.weight = weight;
}

function changed(app) {
  app.persist();
  app.render();
}

const samePos = (a, b) => !!a && !!b && a.b === b.b && a.s === b.s && a.i === b.i;
const sameLoad = (a, b) => a.weight === b.weight && a.value === b.value;

function toggleDone(app, pos) {
  const { entry } = slotAt(app, pos);
  const set = entry.sets[pos.i];
  const { active, ui } = app.state;
  set.done = !set.done;
  if (samePos(ui.open, pos)) ui.open = null;
  ui.next = set.done ? nextAfter(app, pos) : pos;
  changed(app);
  const { done, total } = countDoneSets(active.session);
  // No rest after warmups or after the last set of the workout.
  // Must run directly in the tap: iOS ignores app switches requested later, e.g. after saving.
  if (set.done && set.type === 'work' && entry.restSeconds > 0 && done < total) {
    startRest(entry.restSeconds);
  } else {
    stopRest();
  }
  if (set.done) app.reveal('.set.next');
}

function stepper({ label, text, placeholder, inputmode, minus, plus, onfocus, oninput, key }) {
  return h('div', { class: 'stepper', 'data-key': key },
    h('span', { class: 'stepper-label' }, label),
    h('button', {
      type: 'button', class: 'btn step', 'aria-label': `${label} verringern`, disabled: !minus, onclick: minus,
    }, '−'),
    h('input', {
      type: 'text',
      inputmode,
      autocomplete: 'off',
      enterkeyhint: 'done',
      'aria-label': label,
      value: text,
      placeholder,
      onfocus: (e) => { onfocus?.(); e.target.select(); },
      oninput,
      onblur: (e) => { e.target.value = e.target._value; },
    }),
    h('button', {
      type: 'button', class: 'btn step', 'aria-label': `${label} erhöhen`, disabled: !plus, onclick: plus,
    }, '+'));
}

// The sets that follow while a weight is typed, per set. Decided when the field gets the focus, and kept
// across the re-render each keystroke causes, so that a half-typed number cannot pick up others.
const followers = new WeakMap();

// Weight, value and RIR controls; also used to edit finished sessions.
export function setFields({ entry, set, exercise, linked, onChange }) {
  const assisted = entry.loadType === 'assisted';
  const seconds = entry.metric === 'seconds';
  const step = seconds ? 5 : 1;
  // "+" always means a larger number, which for assistance is the easier direction.
  const stepped = (dir) => {
    if (!exercise) return Math.max(0, set.weight + dir * 2.5);
    return nextWeight(exercise, set.weight, assisted ? -dir : dir);
  };
  const weightButton = (dir) => {
    const next = stepped(dir);
    if (next === set.weight) return null;
    return () => { followers.delete(set); setWeight(set, linked(), next); onChange(); };
  };
  return [
    stepper({
      key: 'weight',
      label: WEIGHT_LABEL[entry.loadType],
      text: set.weight ? formatNumber(set.weight) : '',
      placeholder: '-',
      inputmode: 'decimal',
      minus: weightButton(-1),
      plus: weightButton(1),
      onfocus: () => { followers.set(set, linked()); },
      oninput: (e) => {
        const value = parseNumber(e.target.value);
        e.target.setAttribute('aria-invalid', String(value === null));
        if (value === null) return;
        if (!followers.has(set)) followers.set(set, linked());
        setWeight(set, followers.get(set), Math.round(value * 100) / 100);
        onChange();
      },
    }),
    stepper({
      key: 'value',
      label: seconds ? 'Sekunden' : 'Wiederholungen',
      text: String(set.value),
      inputmode: 'numeric',
      minus: set.value > 0 ? () => { set.value = Math.max(0, set.value - step); onChange(); } : null,
      plus: () => { set.value += step; onChange(); },
      oninput: (e) => {
        const value = parseNumber(e.target.value);
        e.target.setAttribute('aria-invalid', String(value === null));
        if (value === null) return;
        set.value = Math.round(value);
        onChange();
      },
    }),
  ];
}

export function rirChips(set, onChange) {
  return h('div', { class: 'rir', role: 'group', 'aria-label': 'RIR, Wiederholungen in Reserve', 'data-key': 'rir' },
    h('span', { class: 'rir-label', 'aria-hidden': 'true' }, 'RIR'),
    RIR.map(([value, text]) => h('button', {
      type: 'button',
      class: 'btn chip',
      'aria-label': `RIR ${text}`,
      'aria-pressed': String(set.rir === value),
      onclick: () => { set.rir = set.rir === value ? null : value; onChange(); },
    }, text)));
}

// Saves a change made to the set at `pos`; the warm-up follows the working weight.
function setChanged(app, pos) {
  const { entry } = slotAt(app, pos);
  if (entry.sets[pos.i].type === 'work') {
    followWarmup(entry, app.exercise(entry.exerciseId), app.state.sessions, app.state.active.session.bodyweight);
  }
  changed(app);
}

// Takes over the suggestions for this set and the later open ones of the same type.
function applySuggestions(app, pos) {
  const { entry } = slotAt(app, pos);
  for (const set of entry.sets.slice(pos.i)) {
    if (set.type === entry.sets[pos.i].type && !set.done && set.suggestion) {
      Object.assign(set, { weight: set.suggestion.weight, value: set.suggestion.value });
    }
  }
  setChanged(app, pos);
}

// Kept while the finished sessions stay the same, so that old bests are not computed on every tap.
let finder = { sessions: null };
function bestOf(app, exerciseId) {
  const { sessions, active } = app.state;
  if (finder.sessions !== sessions) finder = { sessions, find: recordFinder(sessions) };
  return finder.find(active.session, exerciseId);
}

// Sets are plain rows; tapping one opens the fields to change it.
function renderSet(app, entry, pos, isNext, best) {
  const { ui } = app.state;
  const set = entry.sets[pos.i];
  const name = setName(entry, pos.i);
  const warmup = set.type === 'warmup';
  const open = samePos(ui.open, pos);
  const suggested = !set.done && set.suggestion && !sameLoad(set, set.suggestion) && formatSet(entry, set.suggestion);
  const edited = set.previous && !sameLoad(set, set.previous);
  const records = best?.set === set ? best.records : null;
  // Once a set is done, its logged RIR is part of the set text.
  const target = !set.done && !warmup && `RIR ${targetRir(entry, pos.i)}`;
  let info = null;
  if (!open && !set.done) {
    if (edited) info = `Vorher: ${formatSet(entry, set.previous)}`;
    else if (suggested) info = `Vorschlag: ${suggested}`;
  }
  return h('li', {
    class: `set${set.done ? ' done' : ''}${warmup ? ' warmup' : ''}${isNext ? ' next' : ''}${open ? ' open' : ''}`,
    'data-key': `set-${pos.i}`,
  },
  h('div', { class: 'set-row', 'data-key': 'row' },
    h('button', {
      type: 'button',
      class: 'set-summary',
      'aria-label': `${name} ${open ? 'schließen' : 'ändern'}: ${formatSet(entry, set)}${target ? `, Ziel ${target}` : ''}${info ? `, ${info}` : ''}${records ? ', neuer Bestwert' : ''}`,
      'aria-expanded': String(open),
      onclick: () => { ui.open = open ? null : pos; app.render(); },
    },
    h('span', { class: 'badge' }, warmup ? 'W' : name.replace('Satz ', '')),
    h('span', { class: 'set-text' },
      h('span', null, formatSet(entry, set)),
      info && h('small', null, info)),
    target && h('span', { class: 'target-rir' }, target),
    records && h('span', { class: 'record-tag' }, '★ Bestwert')),
    h('button', {
      type: 'button',
      class: 'btn check',
      'aria-label': set.done ? `${name} wieder öffnen` : `${name} abhaken`,
      'aria-pressed': String(set.done),
      onclick: () => toggleDone(app, pos),
    }, '✓')),
  open && h('div', { class: 'set-fields', 'data-key': 'fields' },
    h('p', { class: 'muted' }, warmup ? warmupText(set) : targetText(entry, pos.i)),
    records && h('p', { class: 'record', 'data-key': 'record' }, `★ Neuer Bestwert: ${records
      .map(({ metric, value }) => `${METRIC_NAMES[metric]} ${formatValue(metric, value, entry.loadType)}`).join(', ')}`),
    set.previous && h('p', { class: 'muted' }, `Vorher: ${formatSet(entry, set.previous)}`),
    suggested && h('button', {
      type: 'button', class: 'btn suggestion', 'data-key': 'suggestion', onclick: () => applySuggestions(app, pos),
    }, h('span', null, `Vorschlag übernehmen: ${suggested}`), !warmup && h('small', null, hint(entry, set.action))),
    setFields({
      entry, set, exercise: app.exercise(entry.exerciseId), linked: () => linkedSets(entry, pos.i), onChange: () => setChanged(app, pos),
    }),
    !warmup && rirChips(set, () => changed(app))));
}

function switchAlternative(app, pos, exerciseId) {
  const slot = slotAt(app, pos);
  if (slot.entry.exerciseId === exerciseId) return;
  // Per slot object, not per position: removing an exercise moves the others.
  const cache = app.state.ui.entries.get(slot) ?? new Map();
  app.state.ui.entries.set(slot, cache);
  cache.set(slot.entry.exerciseId, slot.entry);
  slot.entry = cache.get(exerciseId)
    || createEntry(app.exercise(exerciseId), slot.setCount, app.state.sessions, app.state.active.session.bodyweight);
  const { open } = app.state.ui;
  if (open?.b === pos.b && open.s === pos.s) app.state.ui.open = null;
  changed(app);
}

function addSet(app, pos) {
  const { entry } = slotAt(app, pos);
  const work = entry.sets.filter((s) => s.type === 'work');
  const last = work.at(-1) || entry.sets.at(-1);
  const newest = getHistory(app.state.sessions, entry.exerciseId)[0];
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
  changed(app);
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
  entry.sets.splice(i, 1);
  app.state.ui.open = null;
  app.state.ui.next = null;
  changed(app);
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
  appendExercise(session, exercise, app.state.sessions);
  changed(app);
  app.reveal(`[data-key="workout:block-${session.blocks.length - 1}"]`);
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
  changed(app);
}

async function removeExercise(app, slot) {
  const { sessions, active, ui } = app.state;
  const { session } = active;
  // Entries switched away from would be lost too.
  const entries = new Map(ui.entries.get(slot)).set(slot.entry.exerciseId, slot.entry);
  const touched = [...entries].some(([id, entry]) => {
    const exercise = app.exercise(id);
    return exercise && isTouched(entry, createEntry(exercise, slot.setCount, sessions, session.bodyweight));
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
  removeWorkoutSlot(session, slot);
  ui.entries.delete(slot);
  forgetPositions(app);
  changed(app);
}

function exerciseMenu(app, slot) {
  const { entry } = slot;
  const done = entry.sets.some((set) => set.done);
  const workDone = entry.sets.some((set) => set.done && set.type === 'work');
  const warmups = entry.sets.filter((set) => set.type === 'warmup');
  const full = warmups.length >= MAX_WARMUPS;
  const only = slotsOf(app.state.active.session).length === 1;
  const reopen = 'Nur solange kein Satz abgehakt ist';
  const late = 'Nur solange kein Arbeitssatz abgehakt ist';
  menu({
    title: entry.exerciseName,
    actions: [
      {
        label: 'Andere Übung nehmen',
        hint: done ? reopen : 'Zum Beispiel, wenn das Gerät besetzt ist',
        disabled: done,
        run: () => takeOther(app, slot),
      },
      {
        label: 'Aufwärmsatz hinzufügen',
        hint: workDone ? late : full && `Höchstens ${MAX_WARMUPS}`,
        disabled: workDone || full,
        run: () => addOrRemoveWarmup(app, slot, 1),
      },
      warmups.some((set) => !set.done) && {
        label: 'Aufwärmsatz entfernen',
        hint: workDone && late,
        disabled: workDone,
        run: () => addOrRemoveWarmup(app, slot, -1),
      },
      {
        label: 'Übung entfernen',
        hint: done ? reopen : only && 'Das ist die einzige Übung im Training',
        disabled: done || only,
        danger: true,
        run: () => removeExercise(app, slot),
      },
    ],
  });
}

function renderSlot(app, b, s, next) {
  const slot = app.state.active.session.blocks[b].slots[s];
  const { entry } = slot;
  const pos = { b, s };
  const locked = entry.sets.some((set) => set.done);
  const options = slot.options.filter((id) => app.exercise(id));
  const id = `note-${b}-${s}`;
  const best = bestOf(app, entry.exerciseId);
  return h('section', { class: 'exercise', 'data-key': `slot-${s}` },
    h('div', { class: 'exercise-head', 'data-key': 'title' },
      h('h2', null, entry.exerciseName),
      h('button', {
        type: 'button', class: 'btn quiet more', 'aria-label': `Mehr zu ${entry.exerciseName}`, 'aria-haspopup': 'dialog',
        onclick: () => exerciseMenu(app, slot),
      }, '⋯')),
    h('p', { class: 'muted' }, `Pause ${formatClock(entry.restSeconds)}`),
    options.length > 1 && !locked && h('div', {
      class: 'alternatives', role: 'group', 'aria-label': 'Alternative wählen', 'data-key': 'alternatives',
    }, options.map((option) => h('button', {
      type: 'button',
      class: 'btn choice',
      'data-key': `option-${option}`,
      'aria-pressed': String(option === entry.exerciseId),
      onclick: () => switchAlternative(app, pos, option),
    }, app.exercise(option).name))),
    h('ul', { class: 'sets', 'data-key': `sets-${entry.exerciseId}` },
      entry.sets.map((_, i) => renderSet(app, entry, { b, s, i }, samePos(next, { b, s, i }), best))),
    h('div', { class: 'row', 'data-key': 'count' },
      h('button', {
        type: 'button', class: 'btn quiet', disabled: removableSet(entry) < 0, onclick: () => removeSet(app, pos),
      }, 'Satz entfernen'),
      h('button', { type: 'button', class: 'btn quiet', onclick: () => addSet(app, pos) }, 'Satz hinzufügen')),
    h('label', { class: 'note', 'data-key': 'note', for: id },
      h('span', null, 'Notiz'),
      h('textarea', {
        id,
        rows: '1',
        maxlength: '1000',
        value: entry.note,
        oninput: (e) => { entry.note = e.target.value; app.persist(); },
      })));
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

async function finish(app) {
  const { session } = app.state.active;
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
  if (done < total) {
    const open = total - done;
    const yes = await dialog({
      title: 'Training beenden?',
      text: `${open === 1 ? 'Ein Arbeitssatz ist' : `${open} Arbeitssätze sind`} noch offen und ${open === 1 ? 'wird' : 'werden'} nicht gespeichert.`,
      ok: 'Beenden',
      cancel: 'Weiter trainieren',
    });
    if (!yes) return;
  }
  await app.finishWorkout(finishSession(session, new Date().toISOString()));
}

export const elapsedText = (session) => formatClock(Math.max(0, Math.floor((Date.now() - Date.parse(session.startedAt)) / 1000)));

export function renderWorkout(app) {
  const { session } = app.state.active;
  const { done, total } = countDoneSets(session);
  const next = nextSet(app);
  return [
    h('header', { class: 'workout-head', 'data-key': 'head' },
      h('div', null,
        h('h1', null, session.routineName),
        h('p', null,
          h('span', { id: 'elapsed', 'aria-label': 'Trainingsdauer' }, elapsedText(session)),
          h('span', null, ` · ${done}/${total} Sätze`))),
      h('button', { type: 'button', class: 'btn primary', onclick: () => finish(app) }, 'Beenden')),
    ...session.blocks.map((block, b) => {
      const superset = block.slots.length > 1;
      return h('article', { class: `card block${superset ? ' superset' : ''}`, 'data-key': `block-${b}` },
        superset && h('p', { class: 'superset-label', 'data-key': 'label' }, 'Supersatz · im Wechsel'),
        block.slots.map((_, s) => renderSlot(app, b, s, next)));
    }),
    h('button', { type: 'button', class: 'btn quiet wide add-exercise', 'data-key': 'add', onclick: () => addExercise(app) },
      'Übung hinzufügen'),
    h('button', { type: 'button', class: 'btn danger-quiet wide', 'data-key': 'discard', onclick: () => discard(app) },
      'Training verwerfen'),
  ];
}
