// Motion that CSS cannot do by itself. It only follows: state, data and focus have changed already.
// Element.animate() ignores the reduced-motion rule of style.css, so every animation starts here.

const EASE = 'cubic-bezier(.32, .72, 0, 1)';
const POP = 'cubic-bezier(.34, 1.56, .64, 1)';

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function cancel(el, id) {
  for (const animation of el.getAnimations?.() ?? []) if (animation.id === id) animation.cancel();
}

/** Null without motion. An `id` replaces the animation of the same name on this element. */
export function animate(el, frames, options) {
  if (!el?.animate || reducedMotion()) return null;
  try {
    if (options.id) cancel(el, options.id);
    return el.animate(frames, { easing: EASE, ...options });
  } catch {
    return null; // motion must never block anything
  }
}

// ---------- Changing screens ----------

const FROM = { new: 'translateY(8px)', open: 'translateX(24px)', back: 'translateX(-24px)' };

/**
 * For every change of screen. `kind` is unset where nothing may move (system back, same screen); what a
 * former screen still had to draw is dropped then too. A change of tab ('tab') only draws new charts: the
 * marker of the tab bar shows it. `scope` names what the screen is about, see drawCharts().
 */
export function enterScreen(main, kind, scope) {
  settleCharts();
  if (!kind) return;
  if (FROM[kind]) animate(main, [{ opacity: 0, transform: FROM[kind] }, { opacity: 1, transform: 'none' }], { duration: 200, id: 'screen' });
  drawCharts(main, scope);
}

// ---------- Charts, when they are first seen ----------

const SEEN = 0.25; // of a chart's area
let watcher = null;
const waiting = new Map(); // chart -> its animations, held in their first frame, and its name
const drawn = new Set(); // names of the charts drawn since the start of the app

const dash = (offset) => ({ strokeDasharray: '1 1', strokeDashoffset: offset });
const FADE = [{ opacity: 0 }, { opacity: 1 }];
const each = (root, selector, frames, options) => [...root.querySelectorAll(selector)]
  .map((el) => animate(el, frames, { ...options, id: 'chart' })).filter(Boolean);

function draw(chart) {
  if (chart.matches('.chart')) {
    return [
      ...each(chart, '.line', [dash(1), dash(0)], { duration: 450 }),
      ...each(chart, 'circle', FADE, { duration: 180, delay: 320, fill: 'backwards' }),
    ];
  }
  if (chart.matches('.radar')) {
    const centre = { transformOrigin: '170px 146px' }; // see radarChart()
    return each(chart, '.cur, .pre, circle',
      [{ ...centre, transform: 'scale(0)' }, { ...centre, transform: 'scale(1)' }], { duration: 450 });
  }
  // The two pictures as a whole: far less work than each muscle of them by itself.
  if (chart.matches('.figure')) return each(chart, 'svg', FADE, { duration: 450 });
  return growBars(chart);
}

/** For the muscle bars unfolded by hand. */
export function unfoldBars(details) {
  if (!drawn.has('bars') && growBars(details).length) drawn.add('bars');
}

function growBars(root) {
  const left = { transformOrigin: '0 50%' };
  return each(root, '.muscle-bar .bar', [{ ...left, transform: 'scaleX(0)' }, { ...left, transform: 'scaleX(1)' }],
    { duration: 400 });
}

// What has not been drawn yet shows complete.
function settleCharts() {
  watcher?.disconnect();
  watcher = null;
  for (const { list } of waiting.values()) for (const animation of list) animation.cancel();
  waiting.clear();
}

const CHARTS = { '.chart': 'line', '.radar': 'radar', '.figure': 'figure', 'details[open] > ul': 'bars' };

// Each chart waits for its first time in view, once per start of the app: the line of another exercise is
// another chart. Without a working observer, none of them is ever hidden.
function drawCharts(root, scope) {
  if (reducedMotion()) return;
  try {
    watcher = new IntersectionObserver((entries, observer) => {
      for (const { target, intersectionRatio } of entries) {
        if (intersectionRatio < SEEN - 0.01) continue; // the first report comes for any overlap
        const found = waiting.get(target);
        if (found) {
          for (const animation of found.list) animation.play();
          drawn.add(found.name);
        }
        waiting.delete(target);
        observer.unobserve(target);
      }
    }, { threshold: SEEN });
    for (const chart of root.querySelectorAll(Object.keys(CHARTS).join())) {
      const kind = CHARTS[Object.keys(CHARTS).find((selector) => chart.matches(selector))];
      const name = kind === 'bars' ? kind : `${kind} ${scope}`;
      if (drawn.has(name)) continue;
      const list = draw(chart);
      if (!list.length) continue;
      waiting.set(chart, { list, name });
      for (const animation of list) animation.pause();
      watcher.observe(chart);
    }
  } catch {
    settleCharts();
  }
}

// ---------- Sets ----------

const FIELDS = '.set-fields, .set > .stepper, .set-actions';
const ROWS_MS = 220; // the opening and closing of a set
// Clips what is below the row's height; the record tag sticks out above and must stay whole.
const CLIP = 'inset(-10px -8px 0 -8px)';

/**
 * Call before a render that opens or closes the fields of a set, and the result after it, with the row
 * to bring into view: the rows then grow or shrink from their old height.
 */
export function glideRows() {
  const main = document.getElementById('main');
  const reveal = (selector, behavior) => selector && main.querySelector(selector)
    ?.scrollIntoView({ block: 'nearest', behavior });
  if (reducedMotion()) return (selector) => reveal(selector, 'auto');
  const top = main.scrollTop;
  const fields = new Set(main.querySelectorAll(FIELDS));
  // With the height it has now, in the middle of an animation too.
  const before = new Map([...main.querySelectorAll('.set')].map((row) => [row, row.getBoundingClientRect().height]));
  for (const row of before.keys()) cancel(row, 'rows');

  return (selector) => {
    const changes = [...main.querySelectorAll('.set')]
      .filter((row) => before.has(row))
      .map((row) => [row, before.get(row), row.getBoundingClientRect().height])
      .filter(([, from, to]) => Math.abs(from - to) > 0.5);
    // Where the scroll ends is found in the final layout, before the rows take their old height again.
    reveal(selector, 'auto');
    const target = main.scrollTop;
    for (const [row, from, to] of changes) {
      animate(row, [{ height: `${from}px`, clipPath: CLIP }, { height: `${to}px`, clipPath: CLIP }],
        { duration: ROWS_MS, id: 'rows' });
    }
    for (const el of main.querySelectorAll(FIELDS)) if (!fields.has(el)) animate(el, FADE, { duration: ROWS_MS });
    main.scrollTop = top;
    if (main.scrollTop !== target) main.scrollTo({ top: target, behavior: 'smooth' });
  };
}

/** Set rows light up one after another, once the rows that glideRows() moves have come to rest. */
export function wave(rows) {
  rows.forEach((row, k) => {
    const summary = row?.querySelector('.set-summary');
    if (!summary) return;
    // Resolved here, so that the keyframes need neither var() nor color-mix.
    const accent = getComputedStyle(summary).getPropertyValue('--accent').trim();
    const lit = (color) => ({ boxShadow: `inset 0 0 0 1.5px ${color}, inset 0 0 24px ${color}` });
    animate(summary, [lit('transparent'), { ...lit(accent), offset: 0.35 }, lit('transparent')],
      { delay: ROWS_MS + 130 * k, duration: 600, easing: 'ease-in-out', id: 'wave' });
  });
}

/** The set row that was just checked: the tick draws itself, a new record pops in. */
export function celebrate(row, delay = 0) {
  if (!row) return;
  const timing = { delay, fill: 'backwards' };
  const check = row.querySelector('.check');
  animate(check?.querySelector('.tick path'), [dash(1), dash(0)], { ...timing, duration: 200, id: 'tick' });
  animate(check, [{ transform: 'scale(.86)' }, { transform: 'scale(1)' }], { ...timing, duration: 240, easing: POP, id: 'pop' });
  const tag = row.querySelector('.record-tag');
  animate(tag, [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1)' }],
    { ...timing, duration: 260, easing: POP, id: 'pop' });
  animate(tag?.querySelector('.shine'),
    [{ opacity: 1, transform: 'translateX(-100%)' }, { opacity: 1, transform: 'translateX(100%)' }],
    { delay: delay + 220, duration: 450, easing: 'ease-in-out', id: 'shine' });
}

// ---------- Numbers ----------

/** The new number rolls in from below after plus (`direction` 1), from above after minus. */
export function roll(input, direction) {
  animate(input, [{ opacity: 0, transform: `translateY(${direction * 70}%)` }, { opacity: 1, transform: 'none' }],
    { duration: 140, id: 'roll' });
}

// ---------- Rows that move ----------

const ITEMS = '[data-glide]';
const GLIDE_MS = 250;
const names = new WeakMap();
let named = 0;

/** A data-glide name that stays with an object, for rows that have no id of their own. */
export function glideName(object) {
  if (!names.has(object)) names.set(object, `item-${named += 1}`);
  return names.get(object);
}

// The marked elements on screen by name, in document order; a name used twice is counted.
function items(main) {
  const found = new Map();
  for (const el of main.querySelectorAll(ITEMS)) {
    let n = 0;
    while (found.has(`${el.dataset.glide} ${n}`)) n += 1;
    found.set(`${el.dataset.glide} ${n}`, el);
  }
  return found;
}

/**
 * Call before a render that moves, adds or removes elements marked with data-glide, and the result after it,
 * with the one to keep in view. Each then glides from its old to its new place, a new one fades in.
 * Elements are told apart by their name, so one may change its parent, and marked ones may be nested.
 */
export function glideItems() {
  const main = document.getElementById('main');
  // Where each is now, in the middle of a glide too.
  const before = new Map([...items(main)].map(([name, el]) => [name, el.getBoundingClientRect()]));
  return (selector) => {
    for (const el of main.querySelectorAll(ITEMS)) cancel(el, 'glide');
    if (selector) main.querySelector(selector)?.scrollIntoView({ block: 'nearest' });
    if (reducedMotion()) return;
    const after = items(main);
    const kept = new Set([...after].filter(([name]) => before.has(name)).map(([, el]) => el));
    const shifts = new Map(); // element -> how far it is from its old place
    const faded = [];
    for (const [name, el] of after) {
      const outer = el.parentElement.closest(ITEMS);
      const from = before.get(name);
      if (!from) {
        // Not around a row that was there already, nor inside one that fades in as a whole.
        if (![...kept].some((other) => el.contains(other)) && !faded.some((other) => other.contains(el))) {
          faded.push(el);
          animate(el, FADE, { duration: GLIDE_MS, id: 'glide' });
        }
        continue;
      }
      const to = el.getBoundingClientRect();
      const shift = [from.left - to.left, from.top - to.top];
      shifts.set(el, shift);
      // An element around it takes it along.
      const [x, y] = shifts.get(outer) ?? [0, 0];
      const [dx, dy] = [shift[0] - x, shift[1] - y];
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        animate(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: GLIDE_MS, id: 'glide' });
      }
    }
  };
}
