// Choosing an exercise from all known ones, or creating a new one. Nothing is saved here.
import { searchExercises } from '../logic.js';
import { LIMITS, findByName, library, newExercise } from '../plan.js';
import { h, present, svg } from './dom.js';
import { LOAD_CHOICES, METRIC_CHOICES } from './parts.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Exercise} Exercise */

const ROWS = 50;
const dayMonth = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });

// Buttons of which exactly one is pressed: rows with a tick if they come with examples, else side by side.
function choices(label, options, selected, pick) {
  const rows = options.some(([, , example]) => example);
  const buttons = options.map(([value, text, example]) => h('button', {
    type: 'button',
    class: rows && 'nav-row choice-row',
    'aria-pressed': String(value === selected),
    onclick: (e) => {
      for (const button of buttons) button.setAttribute('aria-pressed', String(button === e.currentTarget));
      pick(value);
    },
  }, rows ? [
    h('span', { class: 'stat-text' }, h('span', null, text), h('small', null, example)),
    h('span', { class: 'check-mark', 'aria-hidden': 'true' }),
  ] : text));
  return h('div', { class: 'picker-group', role: 'group', 'aria-label': label },
    h('p', { class: 'muted' }, label),
    h('div', { class: rows ? 'rows' : 'segmented halves' }, buttons));
}

/**
 * Resolves with an exercise, which the plan need not hold yet, or with null.
 * @param {App} app @param {{ title: string, exclude?: string[] }} options @returns {Promise<Exercise | null>}
 */
export function pickExercise(app, { title, exclude = [] }) {
  const { plan, sessions, active } = app.state;
  const items = library(plan, active ? [...sessions, active.session] : sessions);
  return new Promise((resolve) => {
    let result = null;
    let query = '';
    let creating = false; // second step
    const el = h('dialog', { class: 'picker', 'aria-labelledby': 'picker-title' });
    const done = (exercise) => { result = exercise; el.close(); };

    // The heading takes the focus: a focused field would open the keyboard over the list.
    function show(heading, leave, leaveText, ...content) {
      el.replaceChildren(
        h('div', { class: 'picker-head' },
          h('h2', { id: 'picker-title', tabindex: '-1', autofocus: true }, heading),
          h('button', { type: 'button', class: 'btn quiet', onclick: leave }, leaveText)),
        ...content);
    }

    function row(label, detail, onclick) {
      return h('li', null, h('button', { type: 'button', class: `nav-row pick${detail ? '' : ' action'}`, onclick },
        h('span', { class: 'stat-text' }, h('span', null, label), detail && h('small', null, detail))));
    }

    function list() {
      creating = false;
      const rows = h('ul', { class: 'rows' });
      function fill() {
        const found = searchExercises(items, query, exclude);
        const text = query.trim();
        const known = findByName(items, text);
        const hidden = found.length - ROWS;
        rows.replaceChildren(...[
          ...found.slice(0, ROWS).map(({ exercise, lastDone }) => row(exercise.name,
            lastDone ? `zuletzt ${dayMonth.format(new Date(lastDone))}` : 'noch nie', () => done(exercise))),
          hidden > 0 && h('li', { class: 'plain-row muted' }, `${hidden} weitere: such nach dem Namen.`),
          !found.length && h('li', { class: 'plain-row muted' },
            known && exclude.includes(known.exercise.id) ? `„${known.exercise.name}“ ist schon dabei.` : 'Keine passende Übung.'),
          text && !known && row(`„${text}“ neu anlegen`, null, () => create(text)),
          !text && row('Neue Übung anlegen', null, () => create('')),
        ].filter(Boolean));
      }
      const search = h('input', {
        type: 'text',
        class: 'picker-search',
        'aria-label': 'Übung suchen',
        placeholder: 'Suchen oder neuer Name',
        autocomplete: 'off',
        enterkeyhint: 'search',
        maxlength: String(LIMITS.name),
        value: query,
        oninput: (e) => { query = e.target.value; fill(); },
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
      });
      const glass = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20' }));
      show(title, () => el.close(), 'Abbrechen', h('div', { class: 'search' }, glass, search), h('div', { class: 'picker-body' }, rows));
      fill();
    }

    function backToList() {
      list();
      el.querySelector('h2').focus();
    }

    function create(text) {
      creating = true;
      let loadType = 'external';
      // A name that can only mean walking starts with minutes.
      let metric = /^\s*(gehen|laufband|spazieren|spaziergang|walking)\s*(\(.*\))?\s*$/i.test(text) ? 'minutes' : 'reps';
      const name = h('input', {
        type: 'text', autocomplete: 'off', enterkeyhint: 'done', maxlength: String(LIMITS.name), value: text,
        oninput: (e) => { e.target.removeAttribute('aria-invalid'); error.hidden = true; },
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
      });
      const error = h('p', { class: 'field-error', role: 'alert', hidden: true });
      function submit() {
        const known = findByName(items, name.value)?.exercise;
        const taken = known && exclude.includes(known.id);
        const exercise = taken ? null : known ?? newExercise({ name: name.value, loadType, metric }, items);
        if (exercise) { done(exercise); return; }
        error.textContent = taken ? `„${known.name}“ ist schon dabei.` : 'Der Name darf nicht leer sein.';
        error.hidden = false;
        name.setAttribute('aria-invalid', 'true');
        name.focus();
      }
      const load = choices('Belastung', LOAD_CHOICES, loadType, (value) => { loadType = value; });
      load.hidden = metric === 'minutes'; // a walk has none
      show('Neue Übung', backToList, 'Zurück', h('div', { class: 'picker-body' },
        h('label', { class: 'field' }, h('span', null, 'Name'), name),
        error,
        load,
        choices('Zählen', METRIC_CHOICES, metric, (value) => { metric = value; load.hidden = value === 'minutes'; }),
        h('button', { type: 'button', class: 'btn primary wide big', onclick: submit }, 'Anlegen')));
      el.querySelector('h2').focus();
    }

    // Back gesture and Escape: from the second step to the list first.
    el.addEventListener('cancel', (e) => {
      if (!creating) return;
      e.preventDefault();
      backToList();
    });
    el.addEventListener('close', () => resolve(result));
    list();
    present(el, false);
  });
}
