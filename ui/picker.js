// Choosing an exercise from all known ones, or creating a new one. Nothing is saved here.
import { searchExercises } from '../logic.js';
import { LIMITS, findByName, library, newExercise } from '../plan.js';
import { h } from './dom.js';

const ROWS = 50;
const dayMonth = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });

const LOADS = [
  ['external', 'Gewicht', 'z. B. Beinpresse oder Kurzhanteln'],
  ['bodyweight', 'Körpergewicht', 'z. B. Liegestütz oder Klimmzug'],
  ['assisted', 'Mit Unterstützung', 'z. B. Klimmzüge an der Maschine mit Gegengewicht'],
];
const COUNTS = [['reps', 'Wiederholungen'], ['seconds', 'Sekunden']];

// Buttons of which exactly one is pressed.
function choices(label, options, selected, pick, props) {
  const buttons = options.map(([value, text, example]) => h('button', {
    type: 'button',
    class: `btn choice${example ? ' wide' : ''}`,
    'aria-pressed': String(value === selected),
    onclick: (e) => {
      for (const button of buttons) button.setAttribute('aria-pressed', String(button === e.currentTarget));
      pick(value);
    },
  }, h('span', null, text), example && h('small', null, example)));
  return h('div', { class: 'picker-group', role: 'group', 'aria-label': label },
    h('p', { class: 'muted' }, label),
    h('div', props, buttons));
}

/** Resolves with an exercise, which the plan need not hold yet, or with null. */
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
      return h('li', null, h('button', { type: 'button', class: 'btn wide pick', onclick },
        h('span', null, label), detail && h('small', null, detail)));
    }

    function list() {
      creating = false;
      const rows = h('ul', null);
      function fill() {
        const found = searchExercises(items, query, exclude);
        const text = query.trim();
        const known = findByName(items, text);
        const hidden = found.length - ROWS;
        rows.replaceChildren(...[
          ...found.slice(0, ROWS).map(({ exercise, lastDone }) => row(exercise.name,
            lastDone ? `zuletzt ${dayMonth.format(new Date(lastDone))}` : 'noch nie', () => done(exercise))),
          hidden > 0 && h('li', { class: 'muted' }, `${hidden} weitere: such nach dem Namen.`),
          !found.length && h('li', { class: 'muted' },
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
      show(title, () => el.close(), 'Abbrechen', search, h('div', { class: 'picker-body' }, rows));
      fill();
    }

    function backToList() {
      list();
      el.querySelector('h2').focus();
    }

    function create(text) {
      creating = true;
      let loadType = 'external';
      let metric = 'reps';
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
      show('Neue Übung', backToList, 'Zurück', h('div', { class: 'picker-body' },
        h('label', { class: 'field' }, h('span', null, 'Name'), name),
        error,
        choices('Belastung', LOADS, loadType, (value) => { loadType = value; }),
        choices('Zählen', COUNTS, metric, (value) => { metric = value; }, { class: 'row' }),
        h('button', { type: 'button', class: 'btn primary wide big', onclick: submit }, 'Anlegen')));
      el.querySelector('h2').focus();
    }

    // Back gesture and Escape: from the second step to the list first.
    el.addEventListener('cancel', (e) => {
      if (!creating) return;
      e.preventDefault();
      backToList();
    });
    el.addEventListener('close', () => { el.remove(); resolve(result); });
    document.body.append(el);
    list();
    el.showModal();
  });
}
