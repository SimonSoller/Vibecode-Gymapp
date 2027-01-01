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

// The page is laid out and scrolled once, at once, to where it ends. What is seen then moves by transforms
// and clipping alone: a height or a scroll position that changes in every frame stutters on the iPhone.
const FOLD_MS = 260; // a block shrinks, and what is below moves up
const OPEN_MS = 320; // a block grows
const HANDOVER_MS = 170; // when the next one starts to open, after a finished one began to fold
const SAMPLES = 30; // keyframes of a movement, with straight lines between them
const HEAD_GAP = 8; // between the header of the workout and a block brought below it
const FOLD_EASE = [0.4, 0, 0.2, 1];
const OPEN_EASE = [0.3, 0.1, 0.1, 1]; // a soft end

// The y of a cubic Bezier at x, as CSS draws it.
function bezier(x1, y1, x2, y2) {
  const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  return (x) => {
    if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
    let [low, high] = [0, 1];
    for (let i = 0; i < 20; i += 1) {
      const t = (low + high) / 2;
      if (at(x1, x2, t) < x) low = t;
      else high = t;
    }
    return at(y1, y2, low);
  };
}

// How far a movement is after `t` ms.
const course = (ease, start, ms) => {
  const curve = bezier(...ease);
  return (t) => curve((t - start) / ms);
};

const topOf = (el) => el.getBoundingClientRect().top;
// The lower edge of what is in view: the floating bars cover the rest of main.
export const viewBottom = (main) => main.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(main).scrollPaddingBottom) || 0);
const belowHead = (main) => topOf(main) + main.querySelector('.workout-head').offsetHeight + HEAD_GAP;

/** Scrolls at once so that `el` starts right below the sticky header of the workout. */
export function showBelowHead(el) {
  const main = document.getElementById('main');
  main.scrollTop += topOf(el) - belowHead(main);
}

const heights = new WeakMap(); // block on the move -> the height it shows at this moment

// A picture of what a block shows now, to lie in its place for a moment. Nothing may find anything in it.
function pictureOf(block, kind) {
  const copy = block.cloneNode(true);
  // A clone has the text a field started with, not what it holds now.
  const fields = [...block.querySelectorAll('input, textarea')];
  copy.querySelectorAll('input, textarea').forEach((field, i) => { field.value = fields[i].value; });
  copy.querySelector(':scope > .ghost')?.remove();
  for (const el of copy.querySelectorAll('[id], [data-key], [data-glide]')) {
    for (const name of ['id', 'data-key', 'data-glide']) el.removeAttribute(name);
  }
  const layer = document.createElement('div');
  layer.className = `ghost ${kind}${block.classList.contains('superset') ? ' superset' : ''}`;
  layer.dataset.key = 'ghost'; // the next render removes it
  layer.setAttribute('aria-hidden', 'true');
  layer.setAttribute('inert', '');
  const content = document.createElement('div');
  content.append(...copy.childNodes);
  layer.append(content);
  return layer;
}

// Adds a picture to a block for as long as `frames` of its `part` run.
function lay(block, layer, part, frames, options) {
  block.append(layer);
  const animation = animate(part, frames, { ...options, id: 'block', fill: 'both' });
  if (!animation) {
    layer.remove();
    return;
  }
  animation.onfinish = () => layer.remove();
  animation.oncancel = animation.onfinish;
}

// The label of a superset and the name of its first exercise: a folded row and an open card both have them.
const lasting = (block) => [block.querySelector(':scope > .superset-label'), block.querySelector(':scope > .exercise h2')]
  .filter(Boolean);

// Where those are within their block.
const placesIn = (block) => {
  const box = block.getBoundingClientRect();
  return lasting(block).map((el) => {
    const { left, top } = el.getBoundingClientRect();
    return { x: left - box.left, y: top - box.top, size: parseFloat(getComputedStyle(el).fontSize), text: el.textContent };
  });
};

// An opening block: what it showed before stays until `start`, then its content fades in, while the names
// go from their old places to the new ones without vanishing.
function unfold(block, was, places, start) {
  const stays = lasting(block);
  stays.forEach((el, i) => {
    const from = was.places.find((place) => place.text === places[i].text);
    if (!from) return;
    const { x, y, size } = places[i];
    animate(el, [
      { transformOrigin: '0 0', transform: `translate(${from.x - x}px, ${from.y - y}px) scale(${from.size / size})` },
      { transformOrigin: '0 0', transform: 'none' },
    ], { delay: start, duration: 240, easing: `cubic-bezier(${OPEN_EASE})`, fill: 'backwards', id: 'block' });
  });
  const fadeIn = (el) => {
    for (const child of el.children) {
      if (stays.includes(child)) continue;
      if (stays.some((kept) => child.contains(kept))) fadeIn(child);
      else animate(child, FADE, { delay: start + 50, duration: 220, fill: 'backwards', id: 'block' });
    }
  };
  fadeIn(block);
  if (was.picture) lay(block, was.picture, was.picture, [{ opacity: 1 }, { opacity: 0 }], { delay: start, duration: 90 });
}

// A folding block: under it lies the old card, whose content goes quickly and whose surface is cut down to
// the height of the row. What slides up passes over it.
function fold(block, was, frames, options) {
  for (const child of block.children) animate(child, FADE, { delay: 100, duration: 160, fill: 'backwards', id: 'block' });
  if (!was.picture) return;
  const shown = was.picture.dataset.spent ? 0 : 1;
  animate(was.picture.firstChild, [{ opacity: shown }, { opacity: 0 }], { duration: 110, easing: 'ease-out', fill: 'forwards', id: 'block' });
  lay(block, was.picture, was.picture, frames, options);
}

// How a block looks now, in the middle of a movement too: whether it shows rows, how high it is, a picture
// of it and that picture's height, which is more than what is seen of a block that is just growing or shrinking.
function lookOf(block, moving) {
  const layout = block.getBoundingClientRect().height;
  const height = heights.get(block)?.() ?? layout;
  const rows = block.querySelector(':scope > .ghost.row');
  // One that is about to open still shows its rows.
  const waiting = !!rows && Number(getComputedStyle(rows).opacity) > 0.5;
  const folded = waiting || block.classList.contains('folded');
  let picture = null;
  let drawn = layout;
  if (moving && waiting) picture = rows;
  else if (moving && !folded) picture = pictureOf(block, 'card');
  else if (moving) {
    picture = block.querySelector(':scope > .ghost.card'); // still folding: its surface goes on from here
    if (picture) {
      picture.dataset.spent = 'true'; // its content is gone already
      drawn = picture.offsetHeight;
    } else picture = pictureOf(block, 'row');
  }
  return { folded, height, drawn, picture, places: placesIn(block) };
}

/**
 * Call before a render that folds or opens blocks, and the result after it. The page takes its final layout
 * and scroll position at once: the part matching `selector` goes below the header ('head') or stays where it
 * was ('keep'), as far as the page can scroll. The block matching `above`, which ends where that one starts,
 * goes below the header instead if the next set is still in view then. The blocks then move there from their
 * old places, a shrinking one first and a growing one right after it.
 */
export function glideBlocks() {
  const main = document.getElementById('main');
  const all = () => [...main.querySelectorAll(':scope > .block')];
  const moving = !reducedMotion() && !!main.animate;
  // All as it looks now, in the middle of a movement too.
  const sizes = new Map(all().map((el) => [el, lookOf(el, moving)]));
  const tops = new Map([...main.querySelectorAll(':scope > *, .block > .exercise')].map((el) => [el, topOf(el)]));
  for (const animation of document.getAnimations?.() ?? []) {
    if (animation.id === 'block' || animation.id === 'edge') animation.cancel();
  }
  for (const layer of main.querySelectorAll('.ghost')) layer.remove();

  return (selector, place, above) => {
    let anchor = main.querySelector(selector);
    const move = (y) => { main.scrollTop += topOf(anchor) - y; };
    if (above) {
      const block = anchor;
      anchor = main.querySelector(above);
      move(belowHead(main));
      const next = main.querySelector('.set.next');
      if (next?.getBoundingClientRect().bottom > viewBottom(main)) anchor = block;
    }
    move(place === 'keep' ? tops.get(anchor) ?? viewBottom(main) : belowHead(main));
    if (moving) play(main, anchor.closest('.block'), place, sizes, tops);
  };
}

// Moves everything from where it was to where the finished layout has it.
function play(main, anchor, place, sizes, tops) {
  const head = main.querySelector('.workout-head');
  const items = [...main.children].filter((el) => el !== head);
  const boxes = items.map((el) => el.getBoundingClientRect());
  const list = items.map((el, i) => {
    const was = sizes.get(el);
    const { height, top } = boxes[i];
    const gap = i + 1 < items.length ? boxes[i + 1].top - boxes[i].bottom : 0;
    // A new block grows out of the gap before what follows it.
    const from = was ? was.height : el.matches('.block') ? -gap : height;
    const block = el.matches('.block');
    const folded = el.matches('.folded');
    const opens = !!was?.folded && !folded;
    // All is read here, before the first animation starts: in between, the styles would be computed again.
    return {
      el, was, gap, from, height, top, block, opens,
      folds: !!was && !was.folded && folded,
      round: block && getComputedStyle(el).borderBottomLeftRadius,
      places: opens && placesIn(el),
    };
  });
  const shrinks = list.some((item) => item.from - item.height > 0.5);
  const grows = list.some((item) => item.height - item.from > 0.5);
  // One after the other only where the workout moves on; a tap gets its answer at once.
  const start = place === 'head' && shrinks && list.some((item) => item.opens) ? HANDOVER_MS : 0;
  const shrinking = course(FOLD_EASE, 0, FOLD_MS);
  const growing = course(OPEN_EASE, start, OPEN_MS);
  for (const item of list) {
    const eased = item.height > item.from ? growing : shrinking;
    item.at = (t) => Math.max(0, item.from + (item.height - item.from) * eased(t));
  }
  const travel = shrinks ? shrinking : growing;
  const total = Math.max(shrinks ? FOLD_MS : 0, grows ? start + OPEN_MS : 0) || FOLD_MS;
  const times = Array.from({ length: SAMPLES + 1 }, (_, i) => (total * i) / SAMPLES);
  const options = { duration: total, easing: 'linear' };

  // One block that was there before leads; all others follow from the heights and gaps between.
  let lead = list.findIndex((item) => item.el === anchor);
  while (lead > 0 && !list[lead].was) lead -= 1;
  const leadFrom = tops.get(list[lead].el) ?? list[lead].top;
  const places = times.map((t) => {
    const y = [];
    y[lead] = leadFrom + (list[lead].top - leadFrom) * travel(t);
    for (let i = lead + 1; i < list.length; i += 1) y[i] = y[i - 1] + list[i - 1].at(t) + list[i - 1].gap;
    for (let i = lead - 1; i >= 0; i -= 1) y[i] = y[i + 1] - list[i].at(t) - list[i].gap;
    return y;
  });

  const view = main.getBoundingClientRect();
  list.forEach((item, i) => {
    // Nothing to do for what is out of view all the time.
    const tallest = Math.max(item.from, item.height);
    if (places.every((y) => y[i] > view.bottom) || places.every((y) => y[i] + tallest < view.top)) return;
    const { block, round } = item;
    if (item.folds) {
      const cut = (t) => Math.max(0, item.was.drawn - item.at(t));
      fold(item.el, item.was, times.map((t) => ({ clipPath: `inset(0px 0px ${cut(t)}px 0px round ${round})` })), options);
    } else if (block && item.height - item.from > 0.5) {
      // The lower corners stay round at the moving edge; the record tag above stays whole.
      animate(item.el, times.map((t) => ({ clipPath: `inset(-10px 0px ${item.height - item.at(t)}px 0px round 0px 0px ${round} ${round})` })),
        { ...options, id: 'edge' });
    }
    if (item.opens) unfold(item.el, item.was, item.places, start);
    else if (block && !item.was) {
      for (const child of item.el.children) animate(child, FADE, { duration: OPEN_MS, id: 'block' });
    }
    // Every block of a change is animated, one that stays too: what lies under it has to stay under it.
    animate(item.el, places.map((y) => ({ transform: `translateY(${y[i] - item.top}px)` })), { ...options, id: 'block' });
    if (block) heights.set(item.el, () => shownHeight(item, total));
  });
  // Stuck to the top or not, the header goes along instead of jumping.
  const shift = tops.get(head) - topOf(head);
  if (Math.abs(shift) > 0.5) {
    animate(head, times.map((t) => ({ transform: `translateY(${shift * (1 - travel(t))}px)` })), { ...options, id: 'block' });
  }
}

// Null once the movement is over: then the layout says it all.
function shownHeight(item, total) {
  const running = item.el.getAnimations().find((a) => a.id === 'block' && a.effect.getComputedTiming().duration === total);
  return running && running.playState !== 'finished' ? item.at(running.currentTime ?? 0) : null;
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
