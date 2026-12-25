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

const FROM = { tab: 'translateY(8px)', open: 'translateX(24px)', back: 'translateX(-24px)' };

/** For another screen in `main`; `kind` is unset where nothing may move (system back, same screen). */
export function enterScreen(main, kind) {
  if (!FROM[kind]) return;
  animate(main, [{ opacity: 0, transform: FROM[kind] }, { opacity: 1, transform: 'none' }], { duration: 200, id: 'screen' });
  drawCharts(main);
}

// ---------- Charts, as they come on screen ----------

const dash = (offset) => ({ strokeDasharray: '1 1', strokeDashoffset: offset });
const FADE = [{ opacity: 0 }, { opacity: 1 }];
const each = (root, selector, frames, options) => {
  for (const el of root.querySelectorAll(selector)) animate(el, frames, options);
};

function drawCharts(root) {
  each(root, '.chart .line', [dash(1), dash(0)], { duration: 450, id: 'chart' });
  each(root, '.chart circle', FADE, { duration: 180, delay: 320, fill: 'backwards', id: 'chart' });
  // The centre of the radar, see radarChart().
  const centre = { transformOrigin: '170px 146px' };
  each(root, '.radar .cur, .radar .pre, .radar circle',
    [{ ...centre, transform: 'scale(0)' }, { ...centre, transform: 'scale(1)' }], { duration: 450, id: 'chart' });
  each(root, '.figure path.l1, .figure path.l2, .figure path.l3, .figure path.l4', FADE, { duration: 450, id: 'chart' });
  for (const details of root.querySelectorAll('details[open]')) growBars(details);
}

export function growBars(root) {
  const left = { transformOrigin: '0 50%' };
  each(root, '.muscle-bar .bar', [{ ...left, transform: 'scaleX(0)' }, { ...left, transform: 'scaleX(1)' }],
    { duration: 400, id: 'chart' });
}

// ---------- Sets ----------

const FIELDS = '.set-fields, .set > .stepper, .set-actions';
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
        { duration: 220, id: 'rows' });
    }
    for (const el of main.querySelectorAll(FIELDS)) if (!fields.has(el)) animate(el, FADE, { duration: 220 });
    main.scrollTop = top;
    if (main.scrollTop !== target) main.scrollTo({ top: target, behavior: 'smooth' });
  };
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
