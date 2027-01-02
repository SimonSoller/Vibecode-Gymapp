// Editing the plan and the exercise library. Pure, like logic.js: every function leaves the given plan
// untouched, returns a new one that validatePlan accepts unchanged, or the same object if it cannot be done.
import { LIMITS, LOAD_TYPES, METRICS, RESERVED_IDS, validatePlan } from './formats.js';
import { estimateMinutes, foldText, formatClock, nameKey } from './logic.js';
import { isCardio, newestFirst } from './sessions.js';

/** @typedef {import('./types.js').Exercise} Exercise */
/** @typedef {import('./types.js').LibraryItem} LibraryItem */
/** @typedef {import('./types.js').Plan} Plan */
/** @typedef {import('./types.js').Session} Session */
/** @typedef {import('./types.js').Entry} Entry */

export { LIMITS };

const COPY = ' (Kopie)';

/** What a new walk, or an exercise turned into one, starts with. */
export const CARDIO = Object.freeze({
  loadType: 'external', metric: 'minutes', range: [30, 30], restSeconds: 0, startWeight: 0, weightStep: null,
  weights: null, warmup: 0, sets: 1,
});

const time = (iso) => Date.parse(iso) || 0;
// Copies with items removed and inserted; Array#toSpliced and #with need iOS 16.
const spliced = (list, i, count, ...items) => [...list.slice(0, i), ...items, ...list.slice(i + count)];
const replaced = (list, i, item) => spliced(list, i, 1, item);
const clamp = (n, min, max, fallback) => (Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback);

// ---------- Names and ids ----------

const tidy = (name) => (typeof name === 'string' ? name.normalize('NFC').replace(/\s+/g, ' ').trim() : '');
/** nameKey of anything; non-names give ''. */
const keyOf = (name) => nameKey(tidy(name));
/** The tidied name, or null if it is empty or too long. */
const validName = (name) => {
  const text = tidy(name);
  return text && text.length <= LIMITS.name ? text : null;
};
/** Cuts to at most `max` UTF-16 units without splitting a character. */
function cut(text, max) {
  let out = '';
  for (const char of text) {
    if (out.length + char.length > max) break;
    out += char;
  }
  return out.trim();
}

/** Readable id from a name that is neither reserved nor in `taken`. */
function newId(name, taken, fallback) {
  const slug = foldText(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || fallback;
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '' : `-${n}`;
    const id = slug.slice(0, LIMITS.id - suffix.length).replace(/-$/, '') + suffix;
    if (!taken.has(id) && !RESERVED_IDS.includes(id)) return id;
  }
}

// ---------- Exercises ----------

/** The exercise in the form validatePlan returns, or null if it is invalid. */
function normalized(exercise) {
  const result = validatePlan({
    schemaVersion: 1,
    name: 'x',
    exercises: [exercise],
    routines: [{ id: 'x', name: 'x', blocks: [{ slots: [{ exerciseId: exercise?.id }] }] }],
  });
  return result.ok ? result.plan.exercises[0] : null;
}

/**
 * Most frequent gap between neighbouring weights; the smallest one wins a tie. A gap above 5 kg only
 * counts if it occurs twice, as a few scattered weights say little about the step.
 */
function usualStep(weights) {
  const sorted = [...new Set(weights)].sort((a, b) => a - b);
  const counts = new Map();
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = Math.round((sorted[i] - sorted[i - 1]) * 1000) / 1000;
    if (gap >= 0.5 && gap <= LIMITS.weightStep) counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }
  return [...counts].filter(([gap, n]) => gap <= 5 || n >= 2).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 2.5;
}

const workSets = (entry) => entry.sets.filter((s) => s.type === 'work' && s.done);

// `entries` of one exercise, newest first.
function fromHistory(id, entries, note) {
  const [last] = entries;
  const loadType = LOAD_TYPES.includes(last.loadType) ? last.loadType : 'external';
  const metric = METRICS.includes(last.metric) ? last.metric : 'reps';
  // Weights of another load type mean something else.
  const used = entries.filter((e) => e.loadType === last.loadType)
    .map((e) => workSets(e).map((s) => s.weight).filter((w) => w >= 0 && w <= LIMITS.weight))
    .filter((list) => list.length);
  if (isCardio({ metric })) {
    const minutes = clamp(Math.round(last.range?.[0]), 1, LIMITS.minutes, 30);
    return normalized({
      ...CARDIO, id, name: cut(tidy(last.exerciseName), LIMITS.name) || 'Übung', progression: 'dynamic',
      range: [minutes, minutes], sets: clamp(Math.round(last.plannedSets) || 1, 1, LIMITS.sets, 1), note,
    });
  }
  const fallback = metric === 'seconds' ? [30, 60] : [8, 12];
  const [lo, hi] = fallback.map((f, i) => clamp(Math.round(last.range?.[i]), 1, LIMITS.range, f));
  return normalized({
    id,
    name: cut(tidy(last.exerciseName), LIMITS.name) || 'Übung',
    loadType,
    metric,
    progression: 'dynamic',
    range: [Math.min(lo, hi), Math.max(lo, hi)],
    restSeconds: clamp(Math.round(last.restSeconds), 0, LIMITS.rest, 120),
    startWeight: used[0]?.at(-1) ?? 0,
    weightStep: usualStep(used.flat()),
    sets: clamp(Math.round(last.plannedSets) || 3, 1, LIMITS.sets, 3),
    note,
  });
}

/**
 * All known exercises as {exercise, inPlan, lastDone}: those of the plan, then those only found in
 * sessions, each group by most recently done, then by name. `plan` may be null. History ids that no
 * plan can hold (reserved or too long) are left out.
 * @param {Plan | null} plan @param {Session[]} sessions @returns {LibraryItem[]}
 */
export function library(plan, sessions) {
  const entries = new Map();
  const lastDone = new Map();
  const notes = new Map(); // of the last finished training: what an exercise outside the plan starts with
  for (const session of [...sessions].sort(newestFirst)) {
    for (const { entry } of session.blocks.flatMap((b) => b.slots).reverse()) {
      const id = entry.exerciseId;
      if (!entries.has(id)) entries.set(id, []);
      entries.get(id).push(entry);
      if (session.endedAt && !notes.has(id)) notes.set(id, cut(entry.note ?? '', LIMITS.note));
      if (!lastDone.has(id) && workSets(entry).length) lastDone.set(id, session.startedAt);
    }
  }
  const item = (exercise, inPlan) => ({ exercise, inPlan, lastDone: lastDone.get(exercise.id) ?? null });
  const order = (a, b) => time(b.lastDone) - time(a.lastDone) || a.exercise.name.localeCompare(b.exercise.name, 'de');
  const planned = plan?.exercises ?? [];
  const ids = new Set(planned.map((e) => e.id));
  const old = [...entries].filter(([id]) => !ids.has(id)).map(([id, list]) => fromHistory(id, list, notes.get(id))).filter(Boolean);
  return [...planned.map((e) => item(e, true)).sort(order), ...old.map((e) => item(e, false)).sort(order)];
}

/**
 * The library item with this name, ignoring case, spacing and Unicode form, or null.
 * @param {{ exercise: Exercise }[]} known @param {string} name
 */
export function findByName(known, name) {
  const key = keyOf(name);
  return (key && known.find((item) => keyOf(item.exercise.name) === key)) || null;
}

/**
 * A new exercise with defaults and an id unused in `known` (from library), or null if the input is invalid.
 * @param {{ name: string, loadType?: string, metric?: string }} input
 * @param {LibraryItem[]} known
 * @returns {Exercise | null}
 */
export function newExercise({ name, loadType = 'external', metric = 'reps' }, known) {
  const text = validName(name);
  if (!text) return null;
  return normalized({
    id: newId(text, new Set(known.map((item) => item.exercise.id)), 'uebung'),
    name: text,
    loadType,
    metric,
    progression: 'dynamic',
    range: metric === 'seconds' ? [30, 60] : [8, 12],
    restSeconds: 120,
    startWeight: 0,
    weightStep: 2.5,
    sets: 3,
    ...(isCardio({ metric }) && CARDIO),
  });
}

export const MIN_STEP = 0.01;
const COMMON_STEPS = [1, 1.25, 2, 2.5, 5, 10];

/** The weight steps offered during a workout, with the present one among them. @param {number | null} current */
export const stepChoices = (current) => (current && !COMMON_STEPS.includes(current)
  ? [...COMMON_STEPS, current].sort((a, b) => a - b) : COMMON_STEPS);

const has = (plan, id) => plan.exercises.some((e) => e.id === id);

/**
 * Appends the exercise unless its id is already there.
 * @param {Plan} plan @param {Exercise} exercise @returns {Plan}
 */
export function withExercise(plan, exercise) {
  const added = normalized(exercise);
  if (!added || has(plan, added.id) || plan.exercises.length >= LIMITS.exercises) return plan;
  return { ...plan, exercises: [...plan.exercises, added] };
}

/**
 * Load type and metric are fixed once a finished training holds the exercise.
 * @param {Session[]} sessions @param {string} id @returns {boolean}
 */
export function canChangeKind(sessions, id) {
  return !sessions.some((s) => s.endedAt && s.blocks.some((b) => b.slots.some((slot) => slot.entry.exerciseId === id)));
}

/**
 * Applies all `changes` or none. The id stays; a new name must differ from the other exercises of the
 * plan. Changing loadType or metric needs `sessions` to prove that no training would become incomparable.
 * @param {Plan} plan @param {string} id @param {object} changes @param {Session[]} [sessions] @returns {Plan}
 */
export function updateExercise(plan, id, changes, sessions) {
  const old = plan.exercises.find((e) => e.id === id);
  if (!old) return plan;
  const defined = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
  if ('name' in defined && defined.name !== old.name) {
    const name = validName(defined.name);
    const key = keyOf(name);
    if (!name || (key !== keyOf(old.name) && plan.exercises.some((e) => e.id !== id && keyOf(e.name) === key))) return plan;
    defined.name = name;
  }
  const next = normalized({ ...old, ...defined, id });
  if (!next || JSON.stringify(next) === JSON.stringify(normalized(old))) return plan;
  const kind = next.loadType !== old.loadType || next.metric !== old.metric;
  if (kind && !(sessions && canChangeKind(sessions, id))) return plan;
  return { ...plan, exercises: plan.exercises.map((e) => (e === old ? next : e)) };
}

const options = (slot) => [slot.exerciseId, ...slot.alternatives];

/**
 * The plan with these notes by exercise id; ids it does not have are left out.
 * @param {Plan} plan @param {Record<string, string>} notes @returns {Plan}
 */
export const withNotes = (plan, notes) => Object.entries(notes)
  .reduce((next, [id, note]) => updateExercise(next, id, { note }), plan);

/**
 * Removes an exercise that no routine uses, unless it is the last one.
 * @param {Plan} plan @param {string} id @returns {Plan}
 */
export function removeExercise(plan, id) {
  const used = plan.routines.some((r) => r.blocks.some((b) => b.slots.some((s) => options(s).includes(id))));
  if (used || !has(plan, id) || plan.exercises.length <= 1) return plan;
  return { ...plan, exercises: plan.exercises.filter((e) => e.id !== id) };
}

// ---------- Plan and routines ----------

const newSlot = (exerciseId) => ({ exerciseId, alternatives: [], setCount: null });

/**
 * A first plan holding the exercise, or null if the exercise is invalid.
 * @param {Exercise} exercise @returns {Plan | null}
 */
export function createPlan(exercise) {
  const first = normalized(exercise);
  return first && {
    schemaVersion: 1,
    name: 'Mein Plan',
    exercises: [first],
    routines: [{ id: 'training', name: 'Training', blocks: [{ slots: [newSlot(first.id)] }] }],
  };
}

/** @param {Plan} plan @param {string} name @returns {Plan} */
export function renamePlan(plan, name) {
  const text = validName(name);
  return text && text !== plan.name ? { ...plan, name: text } : plan;
}

const routineIds = (plan) => new Set(plan.routines.map((r) => r.id));
const indexOfRoutine = (plan, id) => plan.routines.findIndex((r) => r.id === id);

/**
 * New routine at the end, starting with one exercise.
 * @param {Plan} plan @param {string} name @param {string} exerciseId @returns {Plan}
 */
export function addRoutine(plan, name, exerciseId) {
  const text = validName(name);
  if (!text || !has(plan, exerciseId) || plan.routines.length >= LIMITS.routines) return plan;
  const routine = { id: newId(text, routineIds(plan), 'routine'), name: text, blocks: [{ slots: [newSlot(exerciseId)] }] };
  return { ...plan, routines: [...plan.routines, routine] };
}

/** @param {Plan} plan @param {string} id @param {string} name @returns {Plan} */
export function renameRoutine(plan, id, name) {
  const text = validName(name);
  const i = indexOfRoutine(plan, id);
  if (!text || i < 0 || plan.routines[i].name === text) return plan;
  return { ...plan, routines: replaced(plan.routines, i, { ...plan.routines[i], name: text }) };
}

/**
 * The copy follows the original.
 * @param {Plan} plan @param {string} id @returns {Plan}
 */
export function copyRoutine(plan, id) {
  const i = indexOfRoutine(plan, id);
  if (i < 0 || plan.routines.length >= LIMITS.routines) return plan;
  const name = cut(plan.routines[i].name, LIMITS.name - COPY.length) + COPY;
  const copy = { ...structuredClone(plan.routines[i]), id: newId(name, routineIds(plan), 'routine'), name };
  return { ...plan, routines: spliced(plan.routines, i + 1, 0, copy) };
}

/** @param {Plan} plan @param {string} id @returns {Plan} */
export function removeRoutine(plan, id) {
  const i = indexOfRoutine(plan, id);
  if (i < 0 || plan.routines.length <= 1) return plan;
  return { ...plan, routines: spliced(plan.routines, i, 1) };
}

/** List with item i swapped with its neighbour (direction -1 or 1), or null at an end. */
function moved(list, i, direction) {
  const j = i + Math.sign(direction);
  return list[i] && list[j] && i !== j ? replaced(replaced(list, i, list[j]), j, list[i]) : null;
}

/** @param {Plan} plan @param {string} id @param {number} direction @returns {Plan} */
export function moveRoutine(plan, id, direction) {
  const routines = moved(plan.routines, indexOfRoutine(plan, id), direction);
  return routines ? { ...plan, routines } : plan;
}

// ---------- Blocks and slots ----------
// An exercise may appear in several blocks of a routine, but the edits here never put the primary
// exercise of one slot among the options of another slot in the same block.

// `edit` returns the new blocks, or nothing to refuse.
function editBlocks(plan, routineId, edit) {
  const i = indexOfRoutine(plan, routineId);
  const blocks = i < 0 ? null : edit(plan.routines[i].blocks);
  return blocks ? { ...plan, routines: replaced(plan.routines, i, { ...plan.routines[i], blocks }) } : plan;
}

// `edit` gets the slot and the other slots of its block and returns the new slot, or nothing.
function editSlot(plan, routineId, b, s, edit) {
  return editBlocks(plan, routineId, (blocks) => {
    const slot = blocks[b]?.slots[s];
    const next = slot && edit(slot, spliced(blocks[b].slots, s, 1));
    return next && replaced(blocks, b, { slots: replaced(blocks[b].slots, s, next) });
  });
}

/**
 * New block with one exercise at the end of the routine.
 * @param {Plan} plan @param {string} routineId @param {string} exerciseId @returns {Plan}
 */
export function addSlot(plan, routineId, exerciseId) {
  if (!has(plan, exerciseId)) return plan;
  return editBlocks(plan, routineId, (blocks) =>
    (blocks.length < LIMITS.blocks ? [...blocks, { slots: [newSlot(exerciseId)] }] : null));
}

/** @param {Plan} plan @param {string} routineId @param {number} b @param {number} s @returns {Plan} */
export function removeSlot(plan, routineId, b, s) {
  return editBlocks(plan, routineId, (blocks) => {
    if (!blocks[b]?.slots[s]) return null;
    const slots = spliced(blocks[b].slots, s, 1);
    if (slots.length) return replaced(blocks, b, { slots });
    return blocks.length > 1 ? spliced(blocks, b, 1) : null;
  });
}

/** @param {Plan} plan @param {string} routineId @param {number} b @param {number} direction @returns {Plan} */
export function moveBlock(plan, routineId, b, direction) {
  return editBlocks(plan, routineId, (blocks) => moved(blocks, b, direction));
}

/**
 * Makes block b and the one before it a superset.
 * @param {Plan} plan @param {string} routineId @param {number} b @returns {Plan}
 */
export function joinBlock(plan, routineId, b) {
  return editBlocks(plan, routineId, (blocks) => {
    const [first, second] = [blocks[b - 1], blocks[b]];
    if (!first || !second) return null;
    const slots = [...first.slots, ...second.slots];
    const clash = first.slots.some((x) => second.slots.some((y) =>
      options(x).includes(y.exerciseId) || options(y).includes(x.exerciseId)));
    return slots.length > LIMITS.slots || clash ? null : spliced(blocks, b - 1, 2, { slots });
  });
}

/**
 * Turns a superset into one block per slot.
 * @param {Plan} plan @param {string} routineId @param {number} b @returns {Plan}
 */
export function splitBlock(plan, routineId, b) {
  return editBlocks(plan, routineId, (blocks) => {
    const count = blocks[b]?.slots.length;
    if (!(count > 1) || blocks.length + count - 1 > LIMITS.blocks) return null;
    return spliced(blocks, b, 1, ...blocks[b].slots.map((slot) => ({ slots: [slot] })));
  });
}

/**
 * @param {Plan} plan
 * @param {string} routineId
 * @param {number} b
 * @param {number} s
 * @param {string} exerciseId
 * @returns {Plan}
 */
export function toggleAlternative(plan, routineId, b, s, exerciseId) {
  return editSlot(plan, routineId, b, s, (slot, others) => {
    const { alternatives } = slot;
    if (alternatives.includes(exerciseId)) return { ...slot, alternatives: alternatives.filter((a) => a !== exerciseId) };
    const refused = !has(plan, exerciseId) || slot.exerciseId === exerciseId
      || alternatives.length >= LIMITS.alternatives || others.some((o) => o.exerciseId === exerciseId);
    return refused ? null : { ...slot, alternatives: [...alternatives, exerciseId] };
  });
}

/**
 * Changes the slot's exercise. If it was an alternative, the two swap places.
 * @param {Plan} plan
 * @param {string} routineId
 * @param {number} b
 * @param {number} s
 * @param {string} exerciseId
 * @returns {Plan}
 */
export function replaceSlot(plan, routineId, b, s, exerciseId) {
  return editSlot(plan, routineId, b, s, (slot, others) => {
    if (!has(plan, exerciseId) || slot.exerciseId === exerciseId || others.some((o) => o.exerciseId === exerciseId)) return null;
    const alternatives = slot.alternatives.map((a) => (a === exerciseId ? slot.exerciseId : a));
    return { ...slot, exerciseId, alternatives };
  });
}

/**
 * Number of work sets in this routine; null takes the exercise's own, which is also the most that count.
 * @param {Plan} plan
 * @param {string} routineId
 * @param {number} b
 * @param {number} s
 * @param {number | null} count
 * @returns {Plan}
 */
export function setSlotCount(plan, routineId, b, s, count) {
  const valid = count === null || (Number.isInteger(count) && count >= 1 && count <= LIMITS.sets);
  return editSlot(plan, routineId, b, s, (slot) => (valid && slot.setCount !== count ? { ...slot, setCount: count } : null));
}

// ---------- Summaries ----------

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * „3 Sätze · 8–12 Wdh · Pause 2:00“ for an exercise in a slot with this setCount.
 * @param {Exercise} exercise @param {number | null} setCount @returns {string}
 */
export function slotText(exercise, setCount) {
  const [lo, hi] = exercise.range;
  const sets = Math.min(setCount ?? exercise.sets.length, exercise.sets.length);
  if (isCardio(exercise)) return `${sets > 1 ? `${sets} × ` : ''}${lo} Min.`;
  const unit = exercise.metric === 'seconds' ? 's' : 'Wdh';
  return `${counted(sets, 'Satz', 'Sätze')} · ${lo === hi ? lo : `${lo}–${hi}`} ${unit} · Pause ${formatClock(exercise.restSeconds)}`;
}

/**
 * „7 Übungen · ca. 60 Min.“
 * @param {Plan} plan @param {string} routineId @returns {string}
 */
export function routineText(plan, routineId, pace = 1) {
  const routine = plan.routines.find((r) => r.id === routineId);
  const count = routine.blocks.reduce((n, b) => n + b.slots.length, 0);
  return `${counted(count, 'Übung', 'Übungen')} · ca. ${estimateMinutes(plan, routineId, pace)} Min.`;
}
