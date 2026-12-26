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
// Clips what is below the height of a row or block while it grows or shrinks, and rounds the lower corners
// like its surface. The record tag sticks out above and must stay whole; so does the light of a plain set row
// at the sides, see wave().
function clip(el) {
  const { borderBottomLeftRadius: left, borderBottomRightRadius: right } = getComputedStyle(el);
  const side = el.matches('.set:not(.next, .open, .current)') ? '-8px' : '0';
  return `inset(-10px ${side} 0 ${side} round 0 0 ${right} ${left})`;
}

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
      const clipPath = clip(row);
      animate(row, [{ height: `${from}px`, clipPath }, { height: `${to}px`, clipPath }], { duration: ROWS_MS, id: 'rows' });
    }
    for (const el of main.querySelectorAll(FIELDS)) if (!fields.has(el)) animate(el, FADE, { duration: ROWS_MS });
    main.scrollTop = top;
    if (main.scrollTop !== target) main.scrollTo({ top: target, behavior: 'smooth' });
  };
}

// ---------- Folding and opening blocks of the workout ----------

const BLOCK_MS = 300;
// Folding, the old content is gone before the row that takes its place shows, so that no two texts overlap.
const OUT = { duration: 110, easing: 'ease-out' };
const IN = { duration: 200, delay: 100, fill: 'backwards' };
const HEAD_GAP = 8; // between the header of the workout and a block brought below it

const topOf = (el) => el.getBoundingClientRect().top;
// The lower edge of what is in view: the floating bars cover the rest of main.
const viewBottom = (main) => main.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(main).scrollPaddingBottom) || 0);
const belowHead = (main) => topOf(main) + main.querySelector('.workout-head').offsetHeight + HEAD_GAP;

/** Scrolls at once so that `el` starts right below the sticky header of the workout. */
export function showBelowHead(el) {
  const main = document.getElementById('main');
  main.scrollTop += topOf(el) - belowHead(main);
}

// A picture of an open block's content, to fade out over it while it folds. Nothing may find anything in it.
function ghostOf(block) {
  const ghost = block.cloneNode(true);
  // A clone has the text a field started with, not what it holds now.
  const fields = [...block.querySelectorAll('input, textarea')];
  ghost.querySelectorAll('input, textarea').forEach((field, i) => { field.value = fields[i].value; });
  for (const el of ghost.querySelectorAll('[id], [data-key], [data-glide]')) {
    for (const name of ['id', 'data-key', 'data-glide']) el.removeAttribute(name);
  }
  const layer = document.createElement('div');
  layer.className = 'ghost';
  layer.dataset.key = 'ghost'; // the next render removes it
  layer.setAttribute('aria-hidden', 'true');
  layer.setAttribute('inert', '');
  layer.append(...ghost.childNodes);
  return layer;
}

function fadeOut(block, ghost) {
  block.append(ghost);
  const fade = animate(ghost, [{ opacity: 1 }, { opacity: 0 }], { ...OUT, id: 'block', fill: 'forwards' });
  if (!fade) {
    ghost.remove();
    return;
  }
  fade.onfinish = () => ghost.remove();
  fade.oncancel = fade.onfinish;
}

/**
 * Call before a render that folds or opens blocks, and the result after it: blocks grow and shrink from
 * their old height while the part matching `selector` goes, in the same movement, below the header
 * ('head') or stays where it was ('keep'), as far as the page can scroll. The block matching `above`, which
 * ends where that one starts, goes below the header instead if the next set is still in view then.
 */
export function glideBlocks() {
  const main = document.getElementById('main');
  const all = () => [...main.querySelectorAll(':scope > .block')];
  for (const block of all()) cancel(block, 'block');
  for (const ghost of main.querySelectorAll('.ghost')) ghost.remove(); // of a change still under way
  const sizes = new Map(all().map((el) => {
    const folded = el.classList.contains('folded');
    return [el, { height: el.getBoundingClientRect().height, folded, ghost: folded || reducedMotion() ? null : ghostOf(el) }];
  }));
  const tops = new Map([...main.querySelectorAll('.block, .block > .exercise')].map((el) => [el, topOf(el)]));

  return (selector, place, above) => {
    let anchor = main.querySelector(selector);
    const move = (y) => { main.scrollTop += topOf(anchor) - y; };
    // Where it ends is found in the final layout, before the blocks take their old height again.
    if (above) {
      const block = anchor;
      anchor = main.querySelector(above);
      move(belowHead(main));
      const next = main.querySelector('.set.next');
      if (next?.getBoundingClientRect().bottom > viewBottom(main)) anchor = block;
    }
    const from = tops.get(anchor) ?? viewBottom(main);
    move(place === 'keep' ? from : belowHead(main));
    const to = topOf(anchor);
    let clock = null;
    for (const block of all()) {
      const was = sizes.get(block);
      const { height } = block.getBoundingClientRect();
      if (was && Math.abs(was.height - height) > 0.5) {
        const clipPath = clip(block);
        clock = animate(block, [{ height: `${was.height}px`, clipPath }, { height: `${height}px`, clipPath }],
          { duration: BLOCK_MS, id: 'block' }) ?? clock;
      }
      const folded = block.classList.contains('folded');
      if (was?.folded === folded) continue;
      for (const child of block.children) animate(child, FADE, { ...(folded ? IN : { duration: BLOCK_MS }), id: 'block' });
      if (folded && was?.ghost) fadeOut(block, was.ghost);
    }
    if (clock) follow(main, clock, (progress) => move(from + (to - from) * progress));
  };
}

// Scrolls along with an animation, frame by frame, until a finger or the wheel takes over.
function follow(main, animation, step) {
  const takeover = ['touchmove', 'wheel'];
  let mine = true;
  const yieldScroll = () => { mine = false; };
  for (const type of takeover) main.addEventListener(type, yieldScroll, { passive: true });
  const frame = () => {
    const progress = animation.playState === 'finished' ? null : animation.effect.getComputedTiming().progress;
    const running = animation.playState !== 'idle'; // cancelled by the next change
    if (mine && running) step(progress ?? 1);
    if (mine && running && progress !== null) requestAnimationFrame(frame);
    else for (const type of takeover) main.removeEventListener(type, yieldScroll);
  };
  frame();
}

// ---------- Taking over a suggestion ----------

const PAUSE_MS = 300; // between the closing and the first light
const STEP_MS = 150; // from one row to the next
const LIT_MS = 600;
const TURN_MS = 130; // from a row's light to the change of its text
const OUT_MS = 175; // the old number leaves
const IN_MS = 220; // the new one arrives
const NOTE_MS = 260; // the line below fades in

const SHOWN = [{ opacity: 1 }, { opacity: 1 }];
const HIDDEN = [{ opacity: 0 }, { opacity: 0 }];

/** The texts of set rows as they are now, for wave(). None without motion. */
export const keepTexts = (rows) => (reducedMotion() ? [] : rows.map((row) => {
  const text = row.querySelector('.set-text');
  return { node: text.cloneNode(true), height: text.offsetHeight };
}));

/** Ends every change of text and its light at once. Before each render, which keeps the elements animated. */
export function settleTexts() {
  for (const animation of document.getAnimations?.() ?? []) if (animation.id === 'text') animation.cancel();
  for (const layer of document.querySelectorAll('.set-text.was, .wash')) layer.remove();
}

/**
 * Set rows light up one after another, once the rows that glideRows() moves have come to rest. A row shows
 * its text of `before` (see keepTexts) until it lights up. Call before the function glideRows() returned,
 * which has to see the height a row keeps until then.
 */
export function wave(rows, before = []) {
  rows.forEach((row, k) => {
    const summary = row?.querySelector('.set-summary');
    if (!summary) return;
    const delay = ROWS_MS + PAUSE_MS + STEP_MS * k;
    // Under the content of the row, in the shape of its surface.
    const wash = document.createElement('span');
    wash.className = 'wash';
    wash.dataset.key = 'wash';
    wash.setAttribute('aria-hidden', 'true');
    row.append(wash);
    const light = animate(wash, [{ opacity: 0 }, { opacity: 0.2, offset: 0.35 }, { opacity: 0 }],
      { delay, duration: LIT_MS, easing: 'ease-in-out', id: 'wave' });
    if (light) light.onfinish = () => wash.remove();
    else wash.remove();
    if (before[k]) turn(summary.querySelector('.set-text'), before[k], delay + TURN_MS);
  });
}

// Lays the old text over the new one until `at`, then numbers that differ roll to their new value.
function turn(text, was, at) {
  const play = (el, frames, options) => animate(el, frames, { ...options, id: 'text' });
  const vanish = (el) => play(el, HIDDEN, { delay: at, duration: 1, fill: 'forwards' });
  const appear = (el) => play(el, HIDDEN, { duration: at });
  const leave = (el, to) => play(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: to }],
    { delay: at, duration: OUT_MS, easing: 'ease-in', fill: 'forwards' });
  const arrive = (el, from, duration = IN_MS) => play(el, [{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }],
    { delay: at, duration, fill: 'backwards' });

  const layer = was.node;
  layer.classList.add('was'); // style.css hides it: only this animation shows it
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.key = 'was';
  const [value, note] = [text.querySelector(':scope > span'), text.querySelector(':scope > small')];
  const [oldValue, oldNote] = [layer.querySelector(':scope > span'), layer.querySelector(':scope > small')];
  const height = text.offsetHeight;
  text.append(layer);
  const shown = play(layer, SHOWN, { duration: at + OUT_MS });
  if (!shown) {
    layer.remove();
    return;
  }
  shown.onfinish = () => layer.remove();
  shown.oncancel = shown.onfinish;

  const parts = (el) => [...el.querySelectorAll('.num, .unit')];
  const [from, to] = [parts(oldValue), parts(value)];
  const shape = (list) => list.map((el) => (el.className === 'num' ? '#' : el.textContent)).join('|');
  if (shape(from) === shape(to)) {
    const number = (el) => Number(el.textContent.replace('−', '-').replace(',', '.'));
    to.forEach((next, i) => {
      const prev = from[i];
      if (prev.textContent === next.textContent) {
        vanish(prev);
        appear(next);
        return;
      }
      // A higher number comes from below.
      const side = number(next) > number(prev) ? 1 : -1;
      leave(prev, `translateY(${-80 * side}%)`);
      arrive(next, `translateY(${80 * side}%)`);
    });
  } else { // other wording: the whole line cross-fades
    leave(oldValue, 'none');
    arrive(value, 'none');
  }
  if (oldNote) vanish(oldNote);
  if (note) {
    if (note.textContent === oldNote?.textContent) appear(note);
    else arrive(note, 'none', NOTE_MS);
  }
  // A line more or less below: the row keeps its height until the change.
  if (was.height !== height) {
    play(text, [{ height: `${was.height}px` }, { height: `${height}px` }], { delay: at, duration: IN_MS, fill: 'backwards' });
  }
}

/**
 * The set row that was just checked, or its exercise once folded: the tick draws itself, a new record
 * pops in (`record` false: the tag is an older one).
 */
export function celebrate(row, delay = 0, record = true) {
  if (!row) return;
  const timing = { delay, fill: 'backwards' };
  const check = row.querySelector('.check, .mark.done');
  animate(check?.querySelector('.tick path'), [dash(1), dash(0)], { ...timing, duration: 200, id: 'tick' });
  animate(check, [{ transform: 'scale(.86)' }, { transform: 'scale(1)' }], { ...timing, duration: 240, easing: POP, id: 'pop' });
  const tag = record ? row.querySelector('.record-tag') : null;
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
    // All measured before anything moves: an element around one that is animated already takes it along.
    const places = new Map([...after.values()].map((el) => [el, el.getBoundingClientRect()]));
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
      const to = places.get(el);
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
