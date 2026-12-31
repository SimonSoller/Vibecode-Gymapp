// "Less time": what the start page and the running workout share, and the sheet of the latter.
import { shortenWorkout } from '../shorten.js';
import { h, patch, present } from './dom.js';
import { stepper, unbroken } from './parts.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Session} Session */

const STEP = 5;
const MAX = 180;
const clamp = (n, min) => Math.min(MAX, Math.max(min, n));

export const setsText = (n) => (n === 1 ? '1 Satz' : `${n} Sätze`);
export const exercisesText = (n) => (n === 1 ? '1 Übung' : `${n} Übungen`);
/** "3 Sätze", or "2 statt 3 Sätze" for fewer than planned. */
export const todayText = (n, planned) => (n < planned ? `${n} statt ${setsText(planned)}` : setsText(n));

// An exercise with nothing left to do: gone, or over after what is done.
const leftOutText = (done) => (done ? `endet nach ${done === 1 ? '1 Satz' : `${done} Sätzen`}` : 'fällt weg');

/** What has been typed, as the time that counts; a first digit that is too little is still being typed. */
export const typedMinutes = (text, min) => (Number(text) >= Math.min(min, 10) ? clamp(Number(text), min) : null);
/** What stays in the field once it is left; null for nothing. */
export const settledMinutes = (text, min) => (Number(text) > 0 ? String(clamp(Number(text), min)) : null);

/**
 * A time between − and +, in steps of 5 and also to be typed. `set` gets the text of the field, or null
 * for no time, which only a field with `unlimited` keeps.
 * @param {{ label: string, below?: Node, text: string | null, min: number, set: (text: string | null) => void,
 *   unlimited?: { estimate: number }, fallback?: number }} options `unlimited`: empty is a choice; − then goes
 *   below `estimate`. `fallback`: else what an emptied field goes back to
 */
export function minutesStepper({ label, below, text, min, set, unlimited, fallback }) {
  const now = typedMinutes(text, min);
  const from = now ?? unlimited?.estimate ?? fallback;
  // To the next multiple of the step below and above.
  const down = () => set(String(clamp((Math.ceil(from / STEP) - 1) * STEP, min)));
  const next = (Math.floor(from / STEP) + 1) * STEP;
  const settle = () => set(settledMinutes(text, min) ?? (unlimited ? null : String(fallback)));
  let up = () => set(String(Math.min(MAX, next)));
  if (unlimited) up = now === null ? null : () => set(next > MAX ? null : String(next));
  else if (now === MAX) up = null;
  return stepper({
    key: 'time',
    label,
    below,
    text: text ?? '',
    placeholder: unlimited ? 'egal' : '',
    inputmode: 'numeric',
    minus: now !== null && now <= min ? null : down,
    plus: up,
    oninput: (e) => {
      const digits = e.target.value.replace(/\D/g, '').slice(0, 3);
      e.target.value = digits;
      set(digits || null);
    },
    onblur: () => {
      if ((settledMinutes(text, min) ?? null) !== text) settle();
    },
  });
}

/**
 * The exercises with a tick each: a tap puts one in or leaves it out.
 * @param {{ title: string, reset: (() => void) | null, rows: { key: string, name: string, text: string,
 *   on: boolean, locked?: boolean, toggle: (on: boolean) => void }[] }} options
 */
export const exerciseChoice = ({ title, reset, rows }) => h('section', { class: 'group today', 'data-key': 'today' },
  h('div', { class: 'today-head', 'data-key': 'head' },
    h('h2', { class: 'group-title' }, title),
    reset && h('button', { type: 'button', class: 'btn quiet', onclick: reset }, 'Zurücksetzen')),
  h('div', { class: 'rows', 'data-key': 'rows' }, rows.map(({ key, name, text, on, locked, toggle }) => h('label',
    { class: `nav-row choice-row today-row${on ? '' : ' out'}`, 'data-key': key },
    h('input', { type: 'checkbox', checked: on, disabled: locked, onchange: (e) => toggle(e.target.checked) }),
    h('span', { class: 'today-name' }, name),
    h('small', null, unbroken(text)),
    h('span', { class: 'check-mark', 'aria-hidden': 'true' })))));

/**
 * Asks how much time is left and shows what stays of the workout. Resolves with the choice, or null.
 * @param {App} app
 * @param {{ pace: number, shown: () => number }} options the factor of this workout and the remaining
 *   minutes its header shows
 * @returns {Promise<(import('../types.js').Shortened & { minutes: number }) | null>}
 */
export function shortenSheet(app, { pace, shown }) {
  const { session } = app.state.active;
  const slots = session.blocks.flatMap((b) => b.slots);
  const done = slots.map(({ entry }) => entry.sets.filter((s) => s.type === 'work' && s.done).length);
  const planned = slots.map(({ entry }) => entry.sets.filter((s) => s.type === 'work').length);
  const start = clamp((Math.ceil(shown() / STEP) - 1) * STEP, STEP);
  let text = String(start);
  let force = {};

  return new Promise((resolve) => {
    let result = null;
    const el = h('dialog', { class: 'shorten', 'aria-labelledby': 'shorten-title' });
    function render() {
      const minutes = typedMinutes(text, STEP);
      const found = minutes === null ? null
        : shortenWorkout(session, app.state.sessions, minutes,
          { overrides: app.state.muscles, force, pace, shown: shown() });
      const open = found ? found.sets.map((n, i) => n - done[i]) : [];
      const exercises = open.filter((n) => n > 0).length;
      const total = open.reduce((sum, n) => sum + n, 0);
      const took = found && Math.ceil(found.seconds / 60);
      // Nothing to cut, or a workout without any exercise.
      const useless = !found || found.sets.every((n, i) => n === planned[i]) || !found.sets.some(Boolean);
      let line = 'Wie viele Minuten hast du noch?';
      if (found && !found.fits) line = `Zu lang: ca.\u00a0${took} statt ${minutes} Min.`;
      else if (found && !found.sets.some(Boolean)) line = 'Dafür bleibt keine Übung übrig.';
      else if (found) line = `Noch ${exercisesText(exercises)} · ${setsText(total)} · ca.\u00a0${took} Min.`;
      const toggle = (id) => (on) => { force[id] = on; render(); };
      patch(el, [
        // Focused first: a focused field would open the keyboard.
        h('h2', { id: 'shorten-title', tabindex: '-1', autofocus: true, 'data-key': 'title' }, 'Zeit wird knapp'),
        h('div', { class: 'rows', 'data-key': 'time' }, minutesStepper({
          label: 'Noch Zeit',
          below: h('small', { class: 'stepper-unit' }, 'Minuten'),
          text,
          min: STEP,
          fallback: start,
          set: (next) => { text = next ?? ''; render(); },
        })),
        h('p', { class: 'group-note outcome', 'aria-live': 'polite', 'data-key': 'outcome' }, unbroken(line)),
        exerciseChoice({
          title: 'Noch offen',
          reset: Object.keys(force).length ? () => { force = {}; render(); } : null,
          rows: slots.flatMap(({ entry }, i) => {
            if (done[i] >= planned[i]) return [];
            const n = found ? found.sets[i] : planned[i];
            const on = n > done[i];
            return [{
              key: `slot-${i}`,
              name: entry.exerciseName,
              text: on ? todayText(n, planned[i]) : leftOutText(done[i]),
              on,
              // Only its warmup is done: it stays.
              locked: !done[i] && entry.sets.some((s) => s.done),
              toggle: toggle(entry.exerciseId),
            }];
          }),
        }),
        h('div', { class: 'dialog-actions', 'data-key': 'actions' },
          h('button', { type: 'button', class: 'btn cancel', onclick: () => el.close() }, 'Abbrechen'),
          h('button', {
            type: 'button',
            class: 'btn primary',
            disabled: useless,
            onclick: () => { result = { ...found, minutes }; el.close(); },
          }, 'Kürzen')),
      ]);
    }
    render();
    el.addEventListener('close', () => resolve(result));
    present(el, true);
  });
}

