// Building blocks and wording that several views share.
import { LIMITS } from '../formats.js';
import { formatNumber, formatWeight, parseNumber } from '../logic.js';
import { nextWeight } from '../progression.js';
import { isCardio } from '../sessions.js';
import { dialog, h } from './dom.js';
import { roll } from './motion.js';

/** @typedef {import('../types.js').Entry} Entry */
/** @typedef {import('../types.js').Exercise} Exercise */
/** @typedef {import('../types.js').LoadType} LoadType */
/** @typedef {import('../types.js').WorkoutSet} WorkoutSet */
/** @typedef {import('../types.js').StatMetric} StatMetric */

export const METRIC_NAMES = {
  e1rm: 'Maximalkraft', weight: 'Gewicht', volume: 'Volumen', reps: 'Wiederholungen', seconds: 'Längster Satz', total: 'Gesamtzeit',
  minutes: 'Minuten', level: 'Stufe',
};
export const LOAD_CHOICES = [
  ['external', 'Gewicht', 'z. B. Beinpresse oder Kurzhanteln'],
  ['bodyweight', 'Körpergewicht', 'z. B. Liegestütz oder Klimmzug'],
  ['assisted', 'Mit Unterstützung', 'z. B. Klimmzüge an der Maschine mit Gegengewicht'],
];
export const METRIC_CHOICES = [['reps', 'Wiederholungen'], ['seconds', 'Sekunden'], ['minutes', 'Minuten']];

const dateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
/** TT.MM.JJJJ */
export const formatDate = (iso) => dateFormat.format(new Date(iso));
export const grouped = (n) => Math.round(n).toLocaleString('de-DE');
export const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${formatNumber(Math.abs(n))}`;

/** @param {StatMetric} metric @param {number} value @param {LoadType} [loadType] @returns {string} */
export function formatValue(metric, value, loadType) {
  if (metric === 'e1rm') return `${formatNumber(Math.round(value * 10) / 10)} kg`;
  if (metric === 'weight') return formatWeight(loadType, Math.abs(value));
  if (metric === 'volume') return `${grouped(value)} kg`;
  if (metric === 'reps') return `${value} Wdh`;
  if (metric === 'minutes') return `${formatNumber(value)} Min.`;
  if (metric === 'level') return `Stufe ${formatNumber(value)}`;
  return `${formatNumber(value)} s`;
}

// Runs that must not break across lines: a number with its unit or the word it counts, „× 12“ and the RIR.
const GROUP = /(@ \d\+? RIR|Stufe \d+(?:[.,]\d+)*|× \d+(?:[.,]\d+)*(?: s\b)?|[+−±]?\d+(?:[.,]\d+)*(?: (?:kg|Wdh|s\b|%|min\b|Min\.|Uhr|Satz|Sätze|Trainings?|Übungen|Tagen|Wochen|Monaten))?)/;
const NUMBER = /([+−±]?\d+(?:[.,]\d+)*)/;

/**
 * A formatted set or value cut into numbers and the rest (units and signs); joined, it is the same text.
 * @param {string} text
 * @returns {{ keep: boolean, parts: { num: boolean, text: string }[] }[]} `keep`: stays on one line
 */
export function splitFigures(text) {
  return text.split(GROUP).map((run, i) => {
    const keep = i % 2 === 1;
    // The number in „@ 1 RIR“ is a note, not a value.
    const pieces = run.startsWith('@') ? [run] : run.split(NUMBER);
    return { keep, parts: pieces.map((piece, k) => ({ num: k % 2 === 1, text: piece })).filter((p) => p.text) };
  }).filter((group) => group.parts.length);
}

/** `text` as nodes that break no number from its unit, in the type around it. */
export const unbroken = (text) => splitFigures(String(text)).map(({ keep, parts }) => {
  const run = parts.map((p) => p.text).join('');
  return keep ? h('span', { class: 'together' }, run) : run;
});

/** `text` as nodes, numbers large and units small. */
export function figures(text) {
  return splitFigures(String(text)).map(({ keep, parts }) => {
    const nodes = parts.map((p) => (p.text.trim() ? h('span', { class: p.num ? 'num' : 'unit' }, p.text) : p.text));
    return keep ? h('span', { class: 'together' }, nodes) : nodes;
  });
}

/**
 * The bar with the back button, which stays at the top of a detail view. `up` names the level above; a
 * screen opened from another tab leads back there instead. The bar repeats the title once that has
 * scrolled away, see showBarTitle().
 */
export function backBar(app, up, title) {
  return h('div', { class: 'back-bar', 'data-key': 'back' },
    // Only an arrow, drawn by style.css.
    h('button', { type: 'button', class: 'btn back', 'aria-label': app.nav.returns() ? 'Zurück' : up, onclick: () => app.nav.back() }),
    // Drawn by style.css, and hidden from screen readers: the heading is there for them.
    h('span', { class: 'back-title', 'data-title': title, 'aria-hidden': 'true' }));
}

/**
 * Call after a render and on scrolling: once the heading has gone under the bar at the top, the bar shows
 * it. A detail view has its back bar, a main tab the #top-bar beside main, the workout a header of its own.
 */
export function showBarTitle(main) {
  const back = main.querySelector('.back-bar');
  const top = document.getElementById('top-bar');
  const heading = !main.querySelector('.workout-head') && main.querySelector('h1');
  const gone = !!heading && heading.getBoundingClientRect().bottom <= (back ?? top).getBoundingClientRect().bottom;
  // Both classes are outside what patch() compares.
  main.classList.toggle('titled', !!back && gone);
  top.classList.toggle('titled', !back && gone);
  if (heading) top.firstElementChild.dataset.title = heading.textContent;
}

/**
 * A segmented control, one of a few side by side.
 * @param {string} label name of the group @param {[unknown, string][]} options value and text
 */
export const segmented = (label, options, current, pick, { class: extra = '', ...attrs } = {}) => h('div',
  { class: `segmented ${extra}`.trim(), role: 'group', 'aria-label': label, ...attrs },
  options.map(([value, text]) => h('button', {
    type: 'button', 'data-key': text, 'aria-pressed': String(value === current), onclick: () => pick(value),
  }, text)));

// Groups: a title, one card of rows and a note below, as in the settings of the phone.
export const group = (key, title, rows, ...notes) => h('section', { class: 'group', 'data-key': key },
  title && h('h2', { class: 'group-title' }, title),
  h('div', { class: 'rows' }, rows),
  notes.some(Boolean) && h('div', { class: 'group-note muted' }, notes.map((note) => note && h('p', null, note))));

/** A name without what it says in brackets at its end, such as the kind of machine. */
export const shortName = (name) => name.replace(/\s*\([^()]*\)$/, '');

/** At the end of a row that leads on. */
export const chevron = () => h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›');

/**
 * A row holding one short value: the label left, the field and its unit right. A tap anywhere focuses it.
 * @param {string} label shown @param {string} name of the field, for screen readers
 */
export const fieldRow = (label, name, unit, props) => h('label', { class: 'field-row' },
  h('span', null, label),
  h('span', { class: 'field-value' },
    h('input', { type: 'text', autocomplete: 'off', 'aria-label': name, ...props }),
    h('span', { class: 'muted', 'aria-hidden': 'true' }, unit)));

const SUMMARY_LABELS = [['strong', 'Stark'], ['watch', 'Im Auge behalten'], ['next', 'Nächstes Mal']];

/**
 * The three points of an AI summary; without `ai`, grey bars in their place while it is being written.
 * `next` goes below the last point.
 */
export const summaryPoints = (ai, next) => h('ul', { class: 'ai-points' }, SUMMARY_LABELS.map(([key, label]) => h('li', null,
  h('strong', null, label),
  ai ? h('p', null, ai[key]) : h('p', { class: 'ai-wait', 'aria-hidden': 'true' }, h('span'), h('span')),
  key === 'next' && next)));

/**
 * A row with a switch at its end; a tap anywhere turns it. The real checkbox lies unseen over the row.
 * @param {Node} [icon] in front of the label
 */
export const switchRow = (label, on, change, icon) => h('label', { class: `nav-row switch-row${icon ? ' with-icon' : ''}` },
  icon,
  h('span', { class: 'row-label' }, label),
  h('input', { type: 'checkbox', role: 'switch', checked: on, onchange: (e) => change(e.target.checked) }),
  h('span', { class: 'switch', 'aria-hidden': 'true' }));

/**
 * A row that folds away what follows it, and brings it back. `attrs` are further attributes of the button.
 * @param {{ open: boolean, toggle: () => void, label: string, small?: string | null, icon?: Node,
 *   [attribute: string]: any }} props
 */
export const foldRow = ({ open, toggle, label, small = null, icon, ...attrs }) => h('button', {
  type: 'button', class: `nav-row fold-row${icon ? ' with-icon' : ''}`, 'aria-expanded': String(open), onclick: toggle,
  ...attrs,
}, icon, h('span', { class: 'row-label' }, h('span', null, label), small && h('small', null, small)), chevron());

export const tile = (value, label) => h('div', { class: 'tile' }, h('strong', null, figures(value)), h('span', null, unbroken(label)));

export const WEIGHT_LABEL = {
  external: 'Gewicht (kg)',
  bodyweight: 'Zusatzgewicht (kg)',
  assisted: 'Unterstützung (kg)',
};

export const setName = (entry, i) => {
  if (entry.sets[i].type === 'warmup') return 'Aufwärmsatz';
  return `Satz ${entry.sets.slice(0, i + 1).filter((s) => s.type === 'work').length}`;
};

/**
 * A textarea as high as its text: style.css draws `data-text` invisibly behind it, and that gives the height.
 * Call `fit` after setting the value by hand. `data-key` goes to the wrapper, which the views' patch sees.
 * @param {{ value: string, oninput: (e: any) => void, onblur?: (e: any) => void, [attribute: string]: any }} props
 */
export function growingTextarea({ value, oninput, onblur, 'data-key': key, ...attrs }) {
  // The space lets an empty last line count.
  const fit = (el) => el.parentNode.setAttribute('data-text', `${el.value} `);
  return h('div', { class: 'grow', 'data-key': key, 'data-text': `${value} ` },
    h('textarea', {
      ...attrs,
      rows: '1',
      value,
      oninput: (e) => { oninput(e); fit(e.target); },
      onblur: onblur && ((e) => { onblur(e); fit(e.target); }),
    }));
}

const RIR = [[0, '0'], [1, '1'], [2, '2+']];
function setWeight(set, linked, weight) {
  set.weight = weight;
  for (const other of linked) other.weight = weight;
}

/**
 * A name and its number between − and +, the one arrangement of the app. `after` goes below, such as why a
 * value cannot be. The number is rolled by roll() of ui/motion.js, which clicked buttons find beside them.
 */
export const stepperRow = (key, label, minus, field, plus, after) => h('div', { class: 'stepper', 'data-key': key },
  h('span', { class: 'stepper-label', 'data-key': 'label' }, label),
  h('div', { class: 'stepper-control', 'data-key': 'control' },
    minus, h('div', { class: 'number', 'data-key': 'number' }, field), plus),
  after);

/** @param {{ key: string, label: string, below?: Node | null, text: string, placeholder?: string, inputmode: string,
 *   minus: (() => void) | null, plus: (() => void) | null, onfocus?: () => void, oninput: (e: any) => void }} options */
function stepper({ label, below, text, placeholder, inputmode, minus, plus, onfocus, oninput, key }) {
  const step = (action, direction) => action && ((e) => {
    const input = e.currentTarget.parentNode.querySelector('input');
    action();
    roll(input, direction);
  });
  return stepperRow(key, below ? [label, below] : label,
    h('button', {
      type: 'button', class: 'btn step', 'aria-label': `${label} verringern`, disabled: !minus, onclick: step(minus, -1),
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
      type: 'button', class: 'btn step', 'aria-label': `${label} erhöhen`, disabled: !plus, onclick: step(plus, 1),
    }, '+'));
}

// The sets that follow while a weight is typed, per set. Decided when the field gets the focus, and kept
// across the re-render each keystroke causes, so that a half-typed number cannot pick up others.
const followers = new WeakMap();

// Weight, value and RIR controls; also used to edit finished sessions.
/**
 * `weightNote` goes below the name of the weight field.
 * @param {{ entry: Entry, set: WorkoutSet, exercise: Exercise | null, linked: () => WorkoutSet[], onChange: () => void,
 *   weightNote?: Node | null }} fields */
export function setFields({ entry, set, exercise, linked, onChange, weightNote }) {
  if (isCardio(entry)) return walkFields(set, onChange);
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
      below: weightNote,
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

const LEVEL_STEP = 0.5;

// Minutes and speed level of a walk. Nothing follows along: two speeds are two sets.
function walkFields(set, onChange) {
  const typed = (key, round) => (e) => {
    const value = parseNumber(e.target.value);
    // An emptied level is one not given.
    const given = key === 'weight' && e.target.value.trim() === '' ? 0 : value;
    e.target.setAttribute('aria-invalid', String(given === null || given > LIMITS.weight));
    if (given === null || given > LIMITS.weight) return;
    set[key] = round(given);
    onChange();
  };
  const change = (key, value) => () => { set[key] = value; onChange(); };
  return [
    stepper({
      key: 'value',
      label: 'Minuten',
      text: String(set.value),
      inputmode: 'numeric',
      minus: set.value > 0 ? change('value', Math.max(0, set.value - 1)) : null,
      plus: change('value', set.value + 1),
      oninput: typed('value', Math.round),
    }),
    stepper({
      key: 'weight',
      label: 'Stufe',
      text: set.weight ? formatNumber(set.weight) : '',
      placeholder: '-',
      inputmode: 'decimal',
      minus: set.weight > 0 ? change('weight', Math.max(0, set.weight - LEVEL_STEP)) : null,
      plus: change('weight', set.weight + LEVEL_STEP),
      oninput: typed('weight', (n) => Math.round(n * 100) / 100),
    }),
  ];
}

const explainRir = () => dialog({
  title: 'RIR',
  text: 'RIR heißt „Reps in Reserve“: so viele Wiederholungen hättest du noch geschafft.',
  items: ['0: keine mehr', '1: eine mehr', '2+: zwei oder mehr'],
  content: h('p', null, 'Die Angabe ist freiwillig, macht die Vorschläge aber genauer.'),
  ok: null,
  cancel: 'Schließen',
});

/** The three answers to how many repetitions were left; `pick` gets the value tapped and the event. */
export const rirButtons = (set, pick) => RIR.map(([value, text]) => h('button', {
  type: 'button',
  class: 'btn chip',
  'aria-label': `RIR ${text}`,
  'aria-pressed': String(set.rir === value),
  onclick: (e) => pick(value, e),
}, text));

export function rirChips(set, onChange) {
  return h('div', { class: 'rir', role: 'group', 'aria-label': 'RIR, Wiederholungen in Reserve', 'data-key': 'rir' },
    h('button', {
      type: 'button', class: 'btn quiet rir-help', 'aria-label': 'RIR erklären', 'aria-haspopup': 'dialog', onclick: explainRir,
    }, 'RIR', h('span', { class: 'help-mark', 'aria-hidden': 'true' }, '?')),
    h('div', { class: 'rir-chips' }, rirButtons(set, (value) => { set.rir = set.rir === value ? null : value; onChange(); })));
}
