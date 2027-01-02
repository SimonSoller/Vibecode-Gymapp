// The plan editor on the data tab: plan, routine and exercise. Every valid change is saved at once.
import { formatNumber, paceOf, readNumber } from '../logic.js';
import * as P from '../plan.js';
import { isCardio } from '../sessions.js';
import { sharePlan } from './actions.js';
import { h, dialog, menu, showError, toast } from './dom.js';
import { glideItems, roll } from './motion.js';
import { backBar, chevron, group, growingTextarea, LOAD_CHOICES, METRIC_CHOICES, unbroken, stepperRow } from './parts.js';
import { pickExercise } from './picker.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Exercise} Exercise */
/** @typedef {import('../types.js').Routine} Routine */

const PROGRESSIONS = [['classic', 'Alle Sätze zusammen steigern'], ['dynamic', 'Jeden Satz einzeln steigern']];
const START_LABEL = {
  external: 'Startgewicht (kg)',
  bodyweight: 'Start-Zusatzgewicht (kg)',
  assisted: 'Start-Unterstützung (kg)',
};
const STEPS = [0.25, 0.5, 1, 1.25, 2, 2.5, 5, 7.5, 10, 15, 20, 25];

// A row that does something, in a card of rows.
const button = (label, onclick, props) => h('button', { type: 'button', class: 'nav-row action', onclick, ...props }, label);
// A row that leads on: a name and, below, what there is to know about it.
const openRow = (name, detail, onclick) => h('button', { type: 'button', class: 'nav-row plan-open', onclick },
  h('span', { class: 'stat-text' }, h('strong', null, name), h('small', null, detail)),
  chevron());
const options = (slot) => [slot.exerciseId, ...slot.alternatives];
const exerciseName = (app, id) => app.exercise(id).name;

function save(app, plan) {
  if (plan !== app.state.plan) app.savePlan(plan);
}

// Saves a change that moves, adds or removes rows; `moved` is the exercise whose row stays in view.
function rearrange(app, plan, moved) {
  if (plan === app.state.plan) return;
  const glide = glideItems();
  app.savePlan(plan);
  glide(moved && `[data-glide="${CSS.escape(`slot ${moved}`)}"]`);
}

// Lets the user choose an exercise and saves what `apply(plan, id)` makes of the plan holding it.
async function pickFor(app, title, exclude, apply) {
  const exercise = await pickExercise(app, { title, exclude });
  if (!exercise || app.state.active) return false;
  const held = P.withExercise(app.state.plan, exercise);
  const next = apply(held, exercise.id);
  if (next === held) {
    toast('Das ist hier nicht möglich');
    return false;
  }
  rearrange(app, next);
  return true;
}

// ---------- Fields ----------

// While typing, the field shows the draft, so that neither text nor cursor change under the user's
// fingers. `apply(text)` saves a valid value or returns why it cannot be one.
/**
 * @param {App} app
 * @param {{ key: string, label: string, value: string, apply: (text: string) => string | null, multiline?: boolean,
 *   [attribute: string]: any }} field */
function input(app, { key, value, apply, label, multiline, ...props }) {
  const { ui } = app.state;
  const draft = ui.draft?.key === key ? ui.draft : null;
  const attributes = {
    ...(!multiline && { type: 'text', enterkeyhint: 'done' }),
    autocomplete: 'off',
    'aria-label': label,
    'aria-invalid': draft?.error ? 'true' : null,
    'data-key': 'input',
    value: draft?.text ?? value,
    oninput: (e) => {
      const typed = { key, text: e.target.value };
      ui.draft = typed;
      typed.error = apply(typed.text);
      app.render();
    },
    onblur: (e) => {
      if (ui.draft?.key === key) ui.draft.text = null;
      e.target.value = value;
      e.target._value = value;
    },
    ...props,
  };
  const el = multiline ? growingTextarea(attributes) : h('input', attributes);
  return [el, draft?.error && h('p', { class: 'field-error', role: 'alert', 'data-key': 'error' }, draft.error)];
}

/**
 * @param {App} app
 * @param {{ key: string, label: string, value: string, apply: (text: string) => string | null, hint?: string,
 *   multiline?: boolean, maxlength?: string }} field */
function textField(app, { label, hint, ...field }) {
  return h('div', { class: 'field', 'data-key': field.key },
    h('span', { 'data-key': 'label' }, label),
    input(app, { label, ...field }),
    hint && h('small', { 'data-key': 'hint' }, hint));
}

/**
 * @param {App} app
 * @param {{ key: string, label: string, value: number | null, min: number, max: number, whole?: boolean,
 *   step?: number, apply: (n: number) => string | null | undefined | void, placeholder?: string, down?: number | null,
 *   up?: number | null }} options */
// Large buttons around a number, as in the workout. `down` and `up` are the next values.
function stepper(app, { key, label, value, min, max, whole = true, step = 1, apply, placeholder,
  down = value - step < min ? min : value - step, up = value + step > max ? max : value + step }) {
  const change = (next, sign, text) => h('button', {
    type: 'button', class: 'btn step', 'aria-label': `${label} ${text}`, 'data-key': text,
    disabled: next === null || !(sign * (next - value) > 0),
    onclick: (e) => {
      const number = e.currentTarget.parentNode.querySelector('.number input');
      app.state.ui.draft = null;
      apply(next);
      roll(number, sign);
    },
  }, sign > 0 ? '+' : '−');
  const [field, error] = input(app, {
    key,
    label,
    placeholder,
    value: value === null ? '' : formatNumber(value),
    inputmode: whole ? 'numeric' : 'decimal',
    onfocus: (e) => e.target.select(),
    apply: (text) => {
      const { value: n, error: why } = readNumber(text, { min, max, whole });
      return why ?? (apply(n) || null);
    },
  });
  return stepperRow(key, label, change(down, -1, 'verringern'), field, change(up, 1, 'erhöhen'), error);
}

/** @param {{ key: string, label: string, choices: string[][], selected: string, pick: (value: string) => void,
 *   disabled?: boolean }} options */
function choice({ key, label, choices, selected, pick, disabled }) {
  return h('div', { class: 'choices', role: 'group', 'aria-label': label, 'data-key': key },
    h('p', { class: 'muted', 'data-key': 'label' }, label),
    choices.map(([value, text]) => h('button', {
      type: 'button', class: 'btn choice', 'data-key': value, 'aria-pressed': String(value === selected),
      disabled: disabled && value !== selected, onclick: () => pick(value),
    }, text)));
}

const more = (label, onclick) => h('button', {
  type: 'button', class: 'btn quiet more', 'aria-label': label, 'data-key': 'more', onclick,
}, '⋯');

// ---------- Plan ----------

async function addRoutine(app) {
  const field = h('input', { type: 'text', autocomplete: 'off', enterkeyhint: 'done', maxlength: String(P.LIMITS.name) });
  const ok = await dialog({
    title: 'Neue Routine',
    content: h('label', { class: 'field' }, h('span', null, 'Name'), field),
    ok: 'Weiter',
  });
  if (!ok) return;
  const name = field.value.trim() || `Routine ${app.state.plan.routines.length + 1}`;
  const added = await pickFor(app, 'Erste Übung', [], (plan, id) => P.addRoutine(plan, name, id));
  if (added) app.nav.open({ editRoutine: app.state.plan.routines.at(-1).id });
}

function openExercise(app, id, slot = null) {
  app.state.ui.editorMore = false;
  app.nav.open({ editExercise: id, editSlot: slot });
}

const usedIn = (plan, id) => plan.routines.filter((r) => r.blocks.some((b) => b.slots.some((s) => options(s).includes(id))));

function planView(app) {
  const share = () => sharePlan(app).catch((e) => showError('Teilen fehlgeschlagen.', e));
  const { plan, ui } = app.state;
  const exercises = [...plan.exercises].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return [
    backBar(app, 'Einstellungen', 'Plan bearbeiten'),
    h('h1', { 'data-key': 'edit-title' }, 'Plan bearbeiten'),
    h('div', { class: 'rows', 'data-key': 'edit-plan-name' },
      textField(app, {
        key: 'plan-name', label: 'Name des Plans', value: plan.name, maxlength: String(P.LIMITS.name),
        apply: (text) => {
          if (!text.trim()) return 'Der Name darf nicht leer sein.';
          save(app, P.renamePlan(app.state.plan, text));
          return null;
        },
      })),
    h('h2', { class: 'group-title', 'data-key': 'edit-routines-title' }, 'Routinen'),
    h('ul', { class: 'rows', 'data-key': 'edit-routines' },
      plan.routines.map((routine) => h('li', { 'data-key': routine.id },
        openRow(routine.name, unbroken(P.routineText(plan, routine.id, paceOf(app.state.sessions))), () => app.nav.open({ editRoutine: routine.id })))),
      h('li', { 'data-key': 'add' }, button('Routine hinzufügen', () => addRoutine(app), { disabled: plan.routines.length >= P.LIMITS.routines }))),
    h('details', { class: 'all-exercises', 'data-key': 'edit-all', open: ui.editorAll, ontoggle: (e) => { ui.editorAll = e.currentTarget.open; } },
      h('summary', null, `Alle Übungen im Plan (${plan.exercises.length})`),
      h('ul', { class: 'rows' }, exercises.map((e) => {
        const routines = usedIn(plan, e.id);
        return h('li', { 'data-key': e.id },
          openRow(e.name, routines.length ? `in ${routines.map((r) => r.name).join(', ')}` : 'nicht verwendet', () => openExercise(app, e.id)));
      }))),
    h('div', { class: 'rows', 'data-key': 'edit-share' }, button('Plan als Datei teilen', share)),
  ];
}

// ---------- Routine ----------

function slotMenu(app, routine, b, s) {
  const { plan } = app.state;
  const block = routine.blocks[b];
  const slot = block.slots[s];
  const others = block.slots.filter((o) => o !== slot).map((o) => o.exerciseId);
  const superset = block.slots.length > 1;
  // An action that would change nothing is disabled.
  const edit = (label, next, more) => ({
    label, disabled: next === plan, run: () => rearrange(app, next, slot.exerciseId), ...more,
  });
  const whole = superset ? { hint: 'ganzer Supersatz' } : {};
  menu({
    title: exerciseName(app, slot.exerciseId),
    actions: [
      edit('Nach oben', P.moveBlock(plan, routine.id, b, -1), whole),
      edit('Nach unten', P.moveBlock(plan, routine.id, b, 1), whole),
      superset
        ? edit('Supersatz trennen', P.splitBlock(plan, routine.id, b))
        : edit('Mit voriger Übung als Supersatz', P.joinBlock(plan, routine.id, b)),
      {
        label: 'Alternative hinzufügen',
        disabled: slot.alternatives.length >= P.LIMITS.alternatives,
        run: () => pickFor(app, 'Alternative', [...options(slot), ...others],
          (held, id) => P.toggleAlternative(held, routine.id, b, s, id)),
      },
      slot.alternatives.length > 0 && {
        label: 'Alternative entfernen',
        run: () => menu({
          title: 'Alternative entfernen',
          actions: slot.alternatives.map((id) => edit(exerciseName(app, id), P.toggleAlternative(plan, routine.id, b, s, id))),
        }),
      },
      {
        label: 'Durch andere Übung ersetzen',
        run: () => pickFor(app, 'Ersetzen durch', [slot.exerciseId, ...others],
          (held, id) => P.replaceSlot(held, routine.id, b, s, id)),
      },
      edit('Aus Routine entfernen', P.removeSlot(plan, routine.id, b, s)),
    ],
  });
}

async function deleteRoutine(app, routine) {
  const yes = await dialog({
    title: `„${routine.name}“ löschen?`,
    text: 'Die Übungen bleiben im Plan, dein Verlauf bleibt erhalten.',
    ok: 'Löschen',
    danger: true,
  });
  if (!yes) return;
  app.nav.up();
  save(app, P.removeRoutine(app.state.plan, routine.id));
}

function routineMenu(app, routine) {
  const { plan } = app.state;
  const move = (label, direction) => {
    const next = P.moveRoutine(plan, routine.id, direction);
    return { label, hint: 'in der Liste der Routinen', disabled: next === plan, run: () => save(app, next) };
  };
  menu({
    title: routine.name,
    actions: [
      {
        label: 'Routine kopieren',
        disabled: plan.routines.length >= P.LIMITS.routines,
        run: () => {
          save(app, P.copyRoutine(app.state.plan, routine.id));
          toast('Kopie angelegt');
        },
      },
      move('Nach oben', -1),
      move('Nach unten', 1),
      { label: 'Routine löschen', danger: true, disabled: plan.routines.length <= 1, run: () => deleteRoutine(app, routine) },
    ],
  });
}

function routineView(app, routine) {
  const slotRow = (slot, b, s) => {
    const exercise = app.exercise(slot.exerciseId);
    return h('div', { class: 'plan-slot', 'data-key': `slot-${s}`, 'data-glide': `slot ${slot.exerciseId}` },
      h('div', { class: 'plan-row' },
        openRow(exercise.name, unbroken(P.slotText(exercise, slot.setCount)), () => openExercise(app, exercise.id, `${b}.${s}`)),
        more(`${exercise.name}: Aktionen`, () => slotMenu(app, routine, b, s))),
      slot.alternatives.length > 0 && h('div', { class: 'plan-alternatives' }, slot.alternatives.map((id) => h('button', {
        type: 'button', class: 'btn quiet', 'data-key': id, onclick: () => openExercise(app, id),
      }, `oder ${exerciseName(app, id)}`))));
  };
  return [
    backBar(app, 'Plan', routine.name),
    h('div', { class: 'title-row', 'data-key': 'edit-title' },
      h('h1', null, routine.name),
      more('Routine: Aktionen', () => routineMenu(app, routine))),
    h('div', { class: 'rows', 'data-key': `edit-name-${routine.id}` },
      textField(app, {
        key: `routine-${routine.id}`, label: 'Name der Routine', value: routine.name, maxlength: String(P.LIMITS.name),
        apply: (text) => {
          if (!text.trim()) return 'Der Name darf nicht leer sein.';
          save(app, P.renameRoutine(app.state.plan, routine.id, text));
          return null;
        },
      })),
    // One card, drawn by its rows, so that each takes its part of it along when it glides.
    h('div', { class: 'plan-blocks', 'data-key': 'edit-blocks' },
      routine.blocks.map((block, b) => {
        const superset = block.slots.length > 1;
        return h('article', {
          class: `plan-block${superset ? ' paired' : ''}`, 'data-key': `edit-block-${b}`,
          'data-glide': `block ${block.slots[0].exerciseId}`,
        },
          superset && h('p', { class: 'superset-label', 'data-key': 'label' }, 'Supersatz'),
          block.slots.map((slot, s) => slotRow(slot, b, s)));
      }),
      h('div', { 'data-key': 'edit-add', 'data-glide': 'add' },
        button('Übung hinzufügen', () => pickFor(app, 'Übung hinzufügen', [], (held, id) => P.addSlot(held, routine.id, id)),
          { disabled: routine.blocks.length >= P.LIMITS.blocks }))),
  ];
}

// ---------- Exercise ----------

async function removeExercise(app, exercise) {
  const yes = await dialog({
    title: `„${exercise.name}“ entfernen?`,
    text: 'Die Übung verschwindet aus dem Plan, dein Verlauf bleibt erhalten.',
    ok: 'Entfernen',
    danger: true,
  });
  if (!yes) return;
  app.nav.up();
  save(app, P.removeExercise(app.state.plan, exercise.id));
}

/** @param {App} app @param {Exercise} exercise @param {Routine} [routine] */
function exerciseView(app, exercise, routine) {
  const { plan, sessions, ui } = app.state;
  const { id, loadType, metric, range: [lo, hi], weights } = exercise;
  const update = (changes) => save(app, P.updateExercise(app.state.plan, id, changes, app.state.sessions));
  const field = (key) => `${id}-${key}`;
  const sets = exercise.sets.length;
  const warmup = exercise.warmup.length;
  const [b, s] = (ui.editSlot ?? '').split('.').map(Number);
  const slot = ui.editSlot ? routine?.blocks[b].slots[s] : null;
  const routines = usedIn(plan, id);
  const seconds = metric === 'seconds';
  const cardio = isCardio(exercise);
  // Another metric brings its own values; a walk turned into something else starts like a new exercise.
  const countAs = (next) => {
    if (isCardio({ metric: next })) return update(P.CARDIO);
    const range = next === 'seconds' ? [30, 60] : [8, 12];
    const from = cardio && { restSeconds: 120, weightStep: 2.5, sets: [{}, {}, {}] };
    return update({ metric: next, range, ...from });
  };
  const bound = (key, label, value, min, max, change) => stepper(app, {
    key: field(key), label, value, min, max, step: seconds ? 5 : 1, apply: (n) => update({ range: change(n) }),
  });
  const rename = (text) => {
    if (!text.trim()) return 'Der Name darf nicht leer sein.';
    if (text.trim().length > P.LIMITS.name) return 'Der Name ist zu lang.';
    const others = app.state.plan.exercises.filter((e) => e.id !== id).map((e) => ({ exercise: e }));
    if (P.findByName(others, text)) return 'Diesen Namen gibt es schon.';
    update({ name: text });
    return null;
  };
  const fixed = !P.canChangeKind(sessions, id);
  return [
    backBar(app, routine?.name ?? 'Plan', exercise.name),
    h('h1', { 'data-key': 'edit-title' }, exercise.name),
    slot && (routines.length > 1 || slot.setCount !== null) && group(field('slot'), null,
      stepper(app, {
        key: field('set-count'), label: 'Sätze in dieser Routine', value: Math.min(slot.setCount ?? sets, sets),
        min: 1, max: sets,
        apply: (n) => save(app, P.setSlotCount(app.state.plan, routine.id, b, s, n >= sets ? null : n)),
      }),
      `Nur in „${routine.name}“, höchstens so viele wie Arbeitssätze.`),
    routines.length > 1 && h('p', { class: 'muted', 'data-key': 'edit-shared' }, 'Gilt in allen Routinen'),
    h('div', { class: 'rows', 'data-key': field('main') },
      stepper(app, { key: field('sets'), label: 'Arbeitssätze', value: sets, min: 1, max: P.LIMITS.sets, apply: (n) => update({ sets: n }) }),
      cardio ? stepper(app, {
        key: field('duration'), label: 'Dauer (Min.)', value: lo, min: 1, max: P.LIMITS.minutes, step: 5,
        apply: (n) => update({ range: [n, n] }),
      }) : [stepper(app, {
        key: field('warmup'), label: 'Aufwärmsätze', value: warmup, min: 0, max: P.LIMITS.warmup,
        down: warmup > 0 ? warmup - 1 : null, // older plans may hold more than can be added now
        apply: (n) => update({ warmup: Array.from({ length: n }, () => ({})) }),
      }),
      bound('from', seconds ? 'Sekunden von' : 'Wiederholungen von', lo, 1, hi, (n) => [n, hi]),
      bound('to', seconds ? 'Sekunden bis' : 'Wiederholungen bis', hi, lo, P.LIMITS.range, (n) => [lo, n]),
      stepper(app, {
        key: field('rest'), label: 'Pause (Sekunden)', value: exercise.restSeconds, min: 0, max: P.LIMITS.rest, step: 15,
        apply: (n) => update({ restSeconds: n }),
      }),
      weights
        ? h('div', { class: 'weights', 'data-key': field('weights') },
          h('p', { class: 'muted' }, `Vorhandene Gewichte (kg): ${weights.map(formatNumber).join(' · ')}`),
          h('button', {
            type: 'button', class: 'btn wide',
            onclick: () => update({ weights: null, weightStep: exercise.weightStep ?? (weights[1] - weights[0] || 2.5) }),
          }, 'Durch festen Gewichtsschritt ersetzen'))
        : stepper(app, {
          key: field('step'), label: 'Gewichtsschritt (kg)', value: exercise.weightStep, min: P.MIN_STEP, max: P.LIMITS.weightStep,
          whole: false, placeholder: '-',
          down: STEPS.findLast((w) => w < exercise.weightStep) ?? null,
          up: STEPS.find((w) => w > (exercise.weightStep ?? 0)) ?? null,
          apply: (n) => update({ weightStep: n }),
        })]),
    h('details', { class: 'card', 'data-key': field('more'), open: ui.editorMore, ontoggle: (e) => { ui.editorMore = e.currentTarget.open; } },
      h('summary', null, 'Mehr'),
      textField(app, { key: field('name'), label: 'Name', value: exercise.name, maxlength: String(P.LIMITS.name), apply: rename }),
      !cardio && [stepper(app, {
        key: field('start'), label: START_LABEL[loadType], value: exercise.startWeight, min: 0, max: P.LIMITS.weight,
        whole: false, step: exercise.weightStep ?? 2.5, apply: (n) => update({ startWeight: n }),
      }),
      h('p', { class: 'muted explain', 'data-key': 'start-hint' }, 'Zählt nur, solange es kein Training mit dieser Übung gibt.'),
      choice({
        key: field('progression'), label: 'Steigerung', choices: PROGRESSIONS, selected: exercise.progression,
        pick: (progression) => update({ progression }),
      }),
      choice({
        key: field('load'), label: 'Belastung', choices: LOAD_CHOICES, selected: loadType, disabled: fixed,
        // A list holding 0 cannot become a list of external weights.
        pick: (next) => update({ loadType: next, ...(next === 'external' && weights?.[0] === 0 && { weights: null }) }),
      })],
      choice({
        key: field('metric'), label: 'Zählen', choices: METRIC_CHOICES, selected: metric, disabled: fixed,
        pick: (next) => next !== metric && countAs(next),
      }),
      fixed && h('p', { class: 'muted explain' }, `${cardio ? 'Die Zählweise ist' : 'Gewichtsart und Zählweise sind'} fest, `
        + 'weil es schon Trainings mit dieser Übung gibt. Alte und neue Werte wären nicht vergleichbar.'),
      textField(app, {
        key: field('note'), label: 'Notiz', value: exercise.note, multiline: true, maxlength: '1000',
        apply: (note) => { update({ note }); return null; },
      })),
    routines.length === 0 && plan.exercises.length > 1 && h('div', { class: 'rows', 'data-key': field('remove') },
      h('button', { type: 'button', class: 'danger centred', onclick: () => removeExercise(app, exercise) }, 'Aus dem Plan entfernen')),
  ];
}

/**
 * app.render keeps the editor fields pointing at things that exist.
 * @param {App} app
 */
export function renderEditor(app) {
  const { plan, ui } = app.state;
  const routine = plan.routines.find((r) => r.id === ui.editRoutine);
  if (ui.editExercise) return exerciseView(app, app.exercise(ui.editExercise), routine);
  return routine ? routineView(app, routine) : planView(app);
}
