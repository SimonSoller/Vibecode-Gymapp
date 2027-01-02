// "Less time": the sheet in which the time is chosen, for the start page and for the running workout.
import { roundedMinutes } from '../logic.js';
import { isCardio } from '../sessions.js';
import { shortenWorkout } from '../shorten.js';
import { h, patch, present, SECOND_TAP_MS } from './dom.js';
import { roll } from './motion.js';
import { segmented, shortName, stepperRow, unbroken } from './parts.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Shortened} Shortened */

const STEP = 5;
const CHOICES = 4;

export const setsText = (n) => (n === 1 ? '1 Satz' : `${n} Sätze`);
export const exercisesText = (n) => (n === 1 ? '1 Übung' : `${n} Übungen`);
/** "30 Min.", or "15 statt 30 Min." for a shortened walk. */
export const walkText = (n, planned) => (n < planned ? `${n} statt ${planned}\u00a0Min.` : `${planned}\u00a0Min.`);
/** "3 Sätze", or "2 statt 3 Sätze" for fewer than planned. */
export const todayText = (n, planned) => (n < planned ? `${n} statt ${setsText(planned)}` : setsText(n));

// An exercise with nothing left to do: gone, or over after what is done.
const leftOutText = (done) => (done ? `endet nach ${done === 1 ? '1 Satz' : `${done} Sätzen`}` : 'fällt weg');

const below = (minutes, step) => (Math.ceil(minutes / step) - 1) * step;

/** Up to four times below `top`, `step` apart and none under `least`. */
export function timesBelow(top, step, least) {
  return Array.from({ length: CHOICES }, (_, i) => below(top, step) - i * step).filter((n) => n >= least);
}

// Without what a name says in brackets, unless two exercises would then read the same.
function rowNames(names) {
  const short = names.map(shortName);
  return names.map((name, i) => (names.some((other, j) => other !== name && short[j] === short[i]) ? name : short[i]));
}

// − value +. Without a limit the value is the estimate of what is in, and + from the last step below `top`, the
// time of the whole, leads there (`whole`).
function timeStepper({ minutes, estimate, top, least, whole, set }) {
  const from = minutes ?? estimate;
  const down = from > least ? () => set(Math.max(least, below(from, STEP))) : null;
  const next = minutes === null ? null : (Math.floor(minutes / STEP) + 1) * STEP;
  let up = null;
  if (next !== null && next < top) up = () => set(next);
  else if (next !== null && whole) up = () => set(null);
  const button = (sign, label, action, direction) => h('button', {
    type: 'button',
    class: 'btn step',
    'aria-label': label,
    disabled: !action,
    onclick: action && ((e) => {
      const value = e.currentTarget.parentNode.querySelector('.time-value');
      action();
      roll(value, direction);
    }),
  }, sign);
  return stepperRow('stepper', null,
    button('−', 'Zeit verringern', down, -1),
    h('strong', { class: 'time-value' }, minutes !== null ? `${minutes} Min.`
      : [h('span', { class: 'sr-only' }, 'ohne Zeitlimit, '), `ca.\u00a0${estimate} Min.`]),
    button('+', 'Zeit erhöhen', up, 1));
}

/**
 * The sheet: title, times to pick, the stepper, what comes of it and a tick per exercise. A tap on one puts it
 * in or leaves it out. Resolves with the choice once confirmed, else with null.
 * @param {{ title: string, ok: string, minutes: number | null, force: Record<string, boolean>, least: number,
 *   whole: boolean, top: number, times: number[],
 *   preview: (minutes: number | null, force: Record<string, boolean>) => { line: string, valid: boolean,
 *     found: Shortened, rows: { key: string, id: string, name: string, text: string, on: boolean,
 *       changed: boolean, locked?: boolean }[] } }} options `whole`: „Ganz“ (no limit) is a choice. `top`: the
 *   time the whole takes; `times`: to pick from. `valid`: the choice can be confirmed
 * @returns {Promise<{ minutes: number | null, force: Record<string, boolean>, found: Shortened } | null>}
 */
export function timeSheet({ title, ok, minutes, force, least, whole, top, times, preview }) {
  const chosen = { minutes, force: { ...force } };

  return new Promise((resolve) => {
    let result = null;
    const el = h('dialog', { class: 'time-sheet', 'aria-labelledby': 'time-title' });
    // The second tap of a double tap on the row that opened the sheet must not choose anything in it.
    const opened = performance.now();
    el.addEventListener('click', (e) => {
      if (!e.isTrusted || !e.detail || e.timeStamp - opened >= SECOND_TAP_MS) return;
      e.stopPropagation();
      e.preventDefault();
    }, true);
    function render() {
      const seen = preview(chosen.minutes, chosen.force);
      const set = (next) => { chosen.minutes = next; render(); };
      const names = rowNames(seen.rows.map((row) => row.name));
      const options = [...(whole ? [[null, 'Ganz']] : []), ...times.map((n) => [n, String(n)])];
      patch(el, [
        h('div', { class: 'sheet-title', 'data-key': 'title' },
          // Focused first, not a button.
          h('h2', { id: 'time-title', tabindex: '-1', autofocus: true }, title),
          Object.keys(chosen.force).length > 0 && h('button', {
            type: 'button', class: 'btn quiet', onclick: () => { chosen.force = {}; render(); },
          }, 'Zurücksetzen')),
        options.length > 0 && segmented('Zeit wählen', options, chosen.minutes, (next) => {
          // „Ganz“ is the whole training, also without what was left out by hand.
          if (next === null) chosen.force = {};
          set(next);
        }, { 'data-key': 'times' }),
        timeStepper({
          minutes: chosen.minutes, estimate: roundedMinutes(seen.found.seconds), top, least, whole, set,
        }),
        h('p', { class: 'group-note outcome', 'aria-live': 'polite', 'data-key': 'outcome' }, unbroken(seen.line)),
        h('div', { class: 'sheet-list', 'data-key': 'list', 'data-scroll': true },
          h('div', { class: 'rows' }, seen.rows.map(({ key, id, text, on, changed, locked }, i) => h('label',
            { class: `nav-row choice-row today-row${on ? '' : ' out'}${changed ? ' changed' : ''}`, 'data-key': key },
            h('input', {
              type: 'checkbox',
              checked: on,
              disabled: locked,
              onchange: (e) => { chosen.force[id] = e.target.checked; render(); },
            }),
            h('span', { class: 'today-name' }, names[i]),
            h('small', null, unbroken(text)),
            h('span', { class: 'check-mark', 'aria-hidden': 'true' }))))),
        h('div', { class: 'dialog-actions', 'data-key': 'actions' },
          h('button', { type: 'button', class: 'btn cancel', onclick: () => el.close() }, 'Abbrechen'),
          h('button', {
            type: 'button',
            class: 'btn primary',
            disabled: !seen.valid,
            onclick: () => { result = { ...chosen, found: seen.found }; el.close(); },
          }, ok)),
      ]);
    }
    render();
    el.addEventListener('close', () => resolve(result));
    present(el, true);
  });
}

/**
 * Asks how much time is left and shows what stays of the workout. Resolves with the choice, or null.
 * @param {App} app
 * @param {{ pace: number, shown: () => number }} options the factor of this workout and the remaining
 *   minutes its header shows
 * @returns {Promise<(Shortened & { minutes: number }) | null>}
 */
export async function shortenSheet(app, { pace, shown }) {
  const { session } = app.state.active;
  const slots = session.blocks.flatMap((b) => b.slots);
  const done = slots.map(({ entry }) => entry.sets.filter((s) => s.type === 'work' && s.done).length);
  const planned = slots.map(({ entry }) => entry.sets.filter((s) => s.type === 'work').length);
  // Once for the sheet: what can be picked must not move under the finger while the header counts down.
  const left = shown();

  function preview(minutes, force) {
    const found = shortenWorkout(session, app.state.sessions, minutes,
      { overrides: app.state.muscles, force, pace, shown: shown() });
    const open = found.sets.map((n, i) => n - done[i]);
    const took = Math.ceil(found.seconds / 60);
    let line = `Noch ${exercisesText(open.filter((n) => n > 0).length)} · `
      + `${setsText(open.reduce((sum, n) => sum + n, 0))} · ca.\u00a0${took} Min.`;
    if (!found.fits) line = `Zu lang: ca.\u00a0${took} statt ${minutes} Min.`;
    else if (!found.sets.some(Boolean)) line = 'Dafür bleibt keine Übung übrig.';
    return {
      line,
      found,
      // Something to cut, and not everything.
      valid: (found.sets.some((n, i) => n !== planned[i]) || !!found.walk) && found.sets.some(Boolean),
      rows: slots.flatMap(({ entry }, i) => {
        if (done[i] >= planned[i]) return [];
        const n = found.sets[i];
        const on = n > done[i];
        const walk = isCardio(entry)
          && entry.sets.filter((s) => s.type === 'work' && !s.done).reduce((sum, s) => sum + s.value, 0);
        const now = found.walk?.[i] ?? walk;
        let text = leftOutText(done[i]);
        if (on) text = walk === false ? todayText(n, planned[i]) : walkText(now, walk);
        return [{
          key: `slot-${i}`,
          id: entry.exerciseId,
          name: entry.exerciseName,
          text,
          on,
          changed: on && (n < planned[i] || found.walk?.[i] != null),
          // Only its warmup is done: it stays.
          locked: !done[i] && entry.sets.some((s) => s.done),
        }];
      }),
    };
  }

  const choice = await timeSheet({
    title: 'Zeit wird knapp',
    ok: 'Kürzen',
    minutes: Math.max(STEP, below(left, STEP)),
    force: {},
    least: STEP,
    whole: false,
    top: left,
    // In steps of 5 once little is left.
    times: timesBelow(left, left > 30 ? 10 : STEP, STEP),
    preview,
  });
  return choice && { ...choice.found, minutes: choice.minutes };
}
