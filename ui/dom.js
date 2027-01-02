// Small DOM helpers: element builder, in-place patching, long lists, dialogs and the error banner.
import { parseNumber } from '../logic.js';
import { animate, reducedMotion } from './motion.js';

const EVENTS = ['click', 'input', 'change', 'focus', 'blur', 'pointerdown', 'pointermove', 'toggle'];

export const h = (tag, ...rest) => build(document.createElement(tag), ...rest);
export const svg = (tag, ...rest) => build(document.createElementNS('http://www.w3.org/2000/svg', tag), ...rest);

function build(el, props, ...children) {
  for (const [key, val] of Object.entries(props || {})) {
    if (val === null || val === undefined || val === false) continue;
    if (key.startsWith('on')) el[key] = val;
    else if (key === 'value') { el.value = val; el._value = String(val); }
    // Custom properties for style.css. The security policy blocks the style attribute, not setProperty.
    else if (key === 'vars') for (const [name, v] of Object.entries(val)) el.style.setProperty(name, v);
    else el.setAttribute(key, val === true ? '' : val);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// Makes `parent`'s children look like `nodes` while keeping existing elements,
// so focus, caret and scroll position survive a re-render.
export function patch(parent, nodes) {
  const old = [...parent.childNodes];
  const keyed = new Map();
  for (const node of old) {
    const key = node.dataset?.key;
    if (key) keyed.set(key, node);
  }
  const used = new Set();
  const result = nodes.map((next, i) => {
    // A memoized node goes in as it is: morphing it into another one would take its children away.
    if (next.memoized) {
      used.add(next);
      return next;
    }
    const key = next.dataset?.key;
    const prev = key ? keyed.get(key) : old[i];
    if (prev && !used.has(prev) && prev.nodeName === next.nodeName && (prev.dataset?.key || '') === (key || '')) {
      used.add(prev);
      morph(prev, next);
      return prev;
    }
    return next;
  });
  for (const node of old) if (!used.has(node)) node.remove();
  result.forEach((node, i) => {
    if (parent.childNodes[i] !== node) parent.insertBefore(node, parent.childNodes[i] || null);
  });
}

function morph(prev, next) {
  if (prev.nodeType === Node.TEXT_NODE) {
    if (prev.data !== next.data) prev.data = next.data;
    return;
  }
  for (const { name } of [...prev.attributes]) if (name !== 'style' && !next.hasAttribute(name)) prev.removeAttribute(name);
  for (const { name, value } of [...next.attributes]) {
    if (name !== 'style' && prev.getAttribute(name) !== value) prev.setAttribute(name, value);
  }
  if (prev.hasAttribute('style') || next.hasAttribute('style')) morphStyle(prev.style, next.style);
  for (const ev of EVENTS) prev[`on${ev}`] = next[`on${ev}`];
  // Once tapped, the attribute says nothing.
  if (prev.type === 'radio' || prev.type === 'checkbox') prev.checked = next.hasAttribute('checked');
  if (prev.tagName === 'TEXTAREA' || prev.tagName === 'INPUT') {
    if (next._value !== undefined) syncValue(prev, next);
  } else {
    patch(prev, [...next.childNodes]);
  }
}

// Property by property: copying the style attribute would break the security policy.
function morphStyle(prev, next) {
  for (const name of [...prev]) if (!next.getPropertyValue(name)) prev.removeProperty(name);
  for (const name of [...next]) prev.setProperty(name, next.getPropertyValue(name));
}

function syncValue(prev, next) {
  const value = next._value;
  const changed = prev._value !== value;
  prev._value = value;
  if (prev.value === value) return;
  if (document.activeElement !== prev) { prev.value = value; return; }
  // The focused field keeps what the user typed unless the stored value moved away from it.
  if (!changed) return;
  if (prev.inputMode && parseNumber(prev.value) === parseNumber(value)) return;
  prev.value = value;
}

const FIRST_ROWS = 30; // several screens; the rest follows once these are on screen
const lists = new WeakMap();
const unfinished = new Set();

/** Appends the rows that longList has held back. */
export function fillLists() {
  for (const { el, items, rows, row } of unfinished) {
    for (let i = el.childElementCount; i < items.length; i += 1) el.append(rows[i] ??= row(items[i]));
  }
  unfinished.clear();
}

/**
 * A list that grows with every training, one row per item. It is built once per `data`, an object that is
 * replaced, never changed, when the rows would differ; so `row` must depend on nothing else. Coming on
 * screen, it shows the first rows at once and the others after that paint, to keep the tap quick.
 */
export function longList(data, attrs, items, row) {
  let list = lists.get(data);
  if (!list) {
    // patch() takes a memoized node as it is.
    list = { el: Object.assign(h('ul', attrs), { memoized: true }), items, rows: [], row };
    lists.set(data, list);
  }
  if (!list.el.isConnected) {
    list.el.replaceChildren(...items.slice(0, FIRST_ROWS).map((item, i) => list.rows[i] ??= row(item)));
    if (items.length > FIRST_ROWS) {
      unfinished.add(list);
      requestAnimationFrame(() => setTimeout(fillLists));
    }
  }
  return list.el;
}

/**
 * `content` are further nodes, `actions` buttons that keep the dialog open, with `href` a link to a page outside.
 * `ok: null` leaves only `cancel`.
 * @param {{ title: string, text?: string, items?: string[], content?: Node | Node[],
 *   actions?: { label: string, primary?: boolean, onclick?: () => void, href?: string }[], ok?: string | null,
 *   cancel?: string | null, danger?: boolean, accept?: () => boolean }} options `accept` can keep the dialog open
 * @returns {Promise<boolean>} whether `ok` was tapped
 */
export function dialog({ title, text, items, content, actions = [], ok = 'OK', cancel = 'Abbrechen', danger = false, accept }) {
  return new Promise((resolve) => {
    let result = false;
    const confirm = ok && h('button', {
      type: 'button',
      class: `btn ${danger ? 'danger' : 'primary'}`,
      disabled: danger,
      onclick: () => {
        if (accept && !accept()) return;
        result = true;
        el.close();
      },
    }, ok);
    const el = h('dialog', { 'aria-labelledby': 'dialog-title' },
      // Focused first, so that a long dialog opens at its top.
      h('h2', { id: 'dialog-title', tabindex: '-1', autofocus: !!content }, title),
      text && h('p', null, text),
      items && h('ul', null, items.map((item) => h('li', null, item))),
      content,
      h('div', { class: 'dialog-actions' },
        actions.map(({ label, primary, onclick, href }) => h(href ? 'a' : 'button', {
          ...(href ? { href, target: '_blank', rel: 'noopener noreferrer' } : { type: 'button' }),
          class: `btn${primary ? ' primary' : ''}`,
          onclick,
        }, label)),
        cancel && h('button', { type: 'button', class: 'btn cancel', onclick: () => el.close() }, cancel),
        confirm));
    el.addEventListener('close', () => resolve(result));
    // The iPhone's keyboard would cover a sheet at the lower edge.
    present(el, !el.querySelector('input, textarea'));
    // The second tap of a double tap on the button that opened this dialog must not confirm it.
    if (danger) setTimeout(() => { confirm.disabled = false; }, 700);
  });
}

/**
 * A dialog with one large button per action {label, run, danger, disabled, hint}; false entries are
 * ignored. `note` is a line under the title. run() is called within the tap, so that it may switch apps or open a file picker.
 * `choices` {label, pressed, run} are small buttons above them, three to a row.
 */
export function menu({ title, note, choices, actions }) {
  const el = h('dialog', { class: 'menu', 'aria-labelledby': 'menu-title' },
    h('h2', { id: 'menu-title', tabindex: '-1', autofocus: true }, title),
    note && h('p', { class: 'muted' }, note),
    choices && h('div', { class: 'menu-choices' }, choices.map(({ label, pressed, run }) => h('button', {
      type: 'button', class: 'btn', 'aria-pressed': String(pressed), onclick: () => { el.close(); run(); },
    }, label))),
    actions.filter(Boolean).map(({ label, run, danger, disabled, hint }) => {
      const button = h('button', {
        type: 'button',
        class: `btn wide${danger ? ' danger-quiet' : ''}`,
        disabled: disabled || danger,
        onclick: () => { el.close(); run(); },
      }, h('span', null, label), hint && h('small', null, hint));
      // The second tap of a double tap on the button that opened the menu must not delete anything.
      if (danger && !disabled) setTimeout(() => { button.disabled = false; }, 700);
      return button;
    }),
    h('button', { type: 'button', class: 'btn cancel wide', onclick: () => el.close() }, 'Abbrechen'));
  present(el, true);
}

/** Shows a modal dialog, at the lower edge as a `sheet`. Once closed it leaves the page by itself. */
export function present(el, sheet) {
  if (sheet) {
    el.classList.add('sheet');
    swipeAway(el);
  }
  el.close = () => {
    if (!el.open) return;
    HTMLDialogElement.prototype.close.call(el);
    leave(el);
  };
  el.addEventListener('close', () => leave(el)); // the Escape key closes without close()
  document.body.append(el);
  el.showModal();
}

/** What Escape does: a dialog with steps of its own cancels the event and goes back one step. */
function dismiss(el) {
  if (el.dispatchEvent(new Event('cancel', { cancelable: true }))) el.close();
}

// The second tap of a double tap on the button that opened a sheet comes sooner than this.
export const SECOND_TAP_MS = 400;
const DRAG_SLOP = 8; // px before a finger drags
const FLICK = 0.5; // px per ms

/** A sheet goes like „Abbrechen“ when it is swiped down or when one taps beside it. */
function swipeAway(el) {
  let drag = null; // { x, y, scrolls, atTop, moved, offset, samples: [time, way down] }
  let beside = false; // whether the finger came down beside the sheet
  let armed = false;
  setTimeout(() => { armed = true; }, SECOND_TAP_MS);
  // The backdrop belongs to the dialog: only the place tells them apart.
  const outside = ({ clientX, clientY }) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return clientX < left || clientX > right || clientY < top || clientY > bottom;
  };
  el.addEventListener('pointerdown', (e) => { beside = armed && e.target === el && outside(e); });
  el.addEventListener('click', (e) => {
    if (beside && e.target === el && outside(e)) dismiss(el);
    beside = false;
  });

  const springBack = () => {
    const from = el.style.transform;
    el.style.transform = '';
    animate(el, [{ transform: from }, { transform: 'none' }], { duration: 260, id: 'sheet' });
  };
  const drop = () => {
    if (drag?.moved && el.open) springBack();
    drag = null;
  };
  el.addEventListener('touchstart', (e) => {
    drop(); // a second finger
    const [finger] = e.touches;
    if (e.touches.length > 1 || outside(finger)) return;
    // What scrolls under the finger: a list of its own inside the sheet, else the sheet.
    const inner = e.target.closest?.('[data-scroll]');
    const box = inner && inner.scrollHeight > inner.clientHeight ? inner : el;
    drag = {
      x: finger.clientX, y: finger.clientY, scrolls: box.scrollHeight > box.clientHeight, atTop: box.scrollTop <= 0,
      moved: false, offset: 0, samples: [[e.timeStamp, 0]],
    };
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!drag || !el.open) return;
    const [dx, dy] = [e.touches[0].clientX - drag.x, e.touches[0].clientY - drag.y];
    const down = dy > 0 && dy >= Math.abs(dx);
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_SLOP) {
        // The browser must not start to scroll before it is known what this is.
        if (e.cancelable && (!drag.scrolls || (drag.atTop && down))) e.preventDefault();
        return;
      }
      if (!down || !drag.atTop || !e.cancelable) {
        drag = null; // scrolling, or nothing
        return;
      }
      drag.moved = true;
      el.style.animation = 'none'; // still coming up
      for (const animation of el.getAnimations?.() ?? []) if (animation.id === 'sheet') animation.cancel();
    }
    if (e.cancelable) e.preventDefault();
    drag.offset = Math.max(0, dy - DRAG_SLOP);
    drag.samples.push([e.timeStamp, dy]);
    el.style.transform = `translateY(${drag.offset}px)`;
  }, { passive: false });
  el.addEventListener('touchend', (e) => {
    if (!drag?.moved || !el.open) {
      drag = null;
      return;
    }
    if (e.cancelable) e.preventDefault(); // no click on the button under the finger
    const { offset, samples } = drag;
    drag = null;
    const recent = samples.filter(([time]) => e.timeStamp - time <= 100);
    const speed = recent.length > 1 ? (recent.at(-1)[1] - recent[0][1]) / Math.max(1, recent.at(-1)[0] - recent[0][0]) : 0;
    const far = offset > Math.min(120, el.offsetHeight / 4);
    if (speed > -0.1 && (far || speed > FLICK)) {
      // On its way at about the speed of the finger.
      const duration = Math.min(220, Math.max(100, (el.offsetHeight - offset) / Math.max(speed, 1)));
      el.release = { duration, easing: 'cubic-bezier(.25, .5, .75, 1)' };
      dismiss(el);
      if (!el.open) return;
      el.release = null;
    }
    springBack();
  });
  el.addEventListener('touchcancel', drop);
}

// The dialog is closed at once. For the animation it stays as a picture that nothing can find or touch.
function leave(el) {
  if (!el.isConnected || el.classList.contains('leaving')) return;
  if (reducedMotion()) {
    el.remove();
    return;
  }
  el.classList.add('leaving');
  el.setAttribute('inert', '');
  el.setAttribute('aria-hidden', 'true');
  el.removeAttribute('aria-labelledby');
  for (const node of el.querySelectorAll('[id]')) node.removeAttribute('id'); // the next dialog uses them
  if (el.contains(document.activeElement)) document.activeElement.blur();
  const low = el.classList.contains('sheet') || el.classList.contains('picker');
  // The backdrop is gone with the open state: a wide shadow fades in its place.
  const shade = (color) => `0 0 0 100vmax ${color}`;
  const backdrop = getComputedStyle(el).getPropertyValue('--backdrop');
  const animation = animate(el, [
    // A sheet that was swiped down goes on from where the finger left it.
    { transform: el.style.transform || 'none', opacity: 1, boxShadow: shade(backdrop) },
    { transform: low ? 'translateY(calc(100% + 8px))' : 'translateY(12px)', opacity: low ? 1 : 0, boxShadow: shade('transparent') },
  ], { duration: 180, easing: 'ease-in', fill: 'forwards', ...el.release });
  const gone = () => el.remove();
  if (!animation) {
    gone();
    return;
  }
  animation.onfinish = gone;
  animation.oncancel = gone;
  setTimeout(gone, 500); // in case it never finishes
}

const HOLD_MS = 400;
const REPEAT_MS = 90;
const SLOP = 10; // px a resting finger may move

/**
 * Holding a plus or minus button counts on. Each repetition clicks the button, which runs its handler of
 * the latest render and does nothing once it is disabled.
 */
export function holdSteps() {
  let hold = null; // { button, x, y, timer }
  let counted = false; // whether the click of the finger that is lifting must not add a step
  const stop = () => {
    clearTimeout(hold?.timer);
    hold = null;
  };
  const repeat = () => {
    const { button } = hold;
    if (!button.isConnected || button.disabled || document.visibilityState !== 'visible') {
      stop();
      return;
    }
    counted = true;
    hold.timer = setTimeout(repeat, REPEAT_MS); // before the click: its render must not slow the count
    button.click();
  };
  const stepButton = (e) => e.target.closest?.('.btn.step');
  document.addEventListener('pointerdown', (e) => {
    stop();
    counted = false;
    const button = stepButton(e);
    if (!button || button.disabled || !e.isPrimary || e.button !== 0) return;
    hold = { button, x: e.clientX, y: e.clientY, timer: setTimeout(repeat, HOLD_MS) };
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > SLOP) stop(); // scrolling, or slid off
  }, true);
  for (const type of ['pointerup', 'pointercancel', 'visibilitychange']) document.addEventListener(type, stop, true);
  window.addEventListener('blur', stop);
  document.addEventListener('click', (e) => {
    // Keyboard and screen reader clicks have no detail, the clicks of repeat() are not trusted. A pointer click
    // without a pointerdown since is the one of the hold, wherever the render has moved the buttons to.
    if (!counted || !e.isTrusted || !e.detail) return;
    counted = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);
  document.addEventListener('contextmenu', (e) => { if (stepButton(e)) e.preventDefault(); });
}

const STEERING = /^(Tab|Arrow(Up|Down|Left|Right)|Enter| |Escape)$/;
const TEXT_FIELD = 'input:not([type="checkbox"], [type="radio"]), textarea';

let pressed = false; // a finger or button is down, see trackInput

/**
 * Runs once the click under way has been handled, so that a change of the layout cannot take its target away.
 * A blur comes before the click, on a touch screen after the finger is lifted, with a mouse while it is down.
 */
export function afterTap(run) {
  if (!pressed) {
    setTimeout(run);
    return;
  }
  const types = ['pointerup', 'pointercancel'];
  const done = () => {
    for (const type of types) window.removeEventListener(type, done, true);
    setTimeout(run); // the click follows pointerup in the same task
  };
  for (const type of types) window.addEventListener(type, done, true);
}

/**
 * Marks <html> while the last input was a finger, pen or mouse; style.css then draws no focus ring. Safari
 * on the iPhone would draw one around whatever a script focuses after a tap.
 */
export function trackInput() {
  const { classList } = document.documentElement;
  document.addEventListener('pointerdown', () => { pressed = true; classList.add('pointer'); }, true);
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { pressed = false; }, true);
  document.addEventListener('keydown', (e) => {
    // Typing, also on the screen, is not steering with keys.
    const typing = e.key !== 'Tab' && e.key !== 'Escape' && e.target.matches?.(TEXT_FIELD);
    if (!typing && STEERING.test(e.key)) classList.remove('pointer');
  }, true);
}

/**
 * For the back gesture: asks the topmost dialog to close, as Android and the Escape key do by themselves.
 * A dialog with steps of its own cancels the event and goes back one step. False without a dialog.
 */
export function dismissDialog() {
  const open = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (!open) return false;
  dismiss(open);
  return true;
}

export function showError(message, error) {
  if (error) console.error(message, error);
  const box = document.getElementById('error');
  const detail = error?.message ? ` (${error.message})` : '';
  box.querySelector('span').textContent = message + detail;
  box.hidden = false;
}

export function hideError() {
  document.getElementById('error').hidden = true;
}

let toastTimer;

function hideToast() {
  clearTimeout(toastTimer);
  const box = document.getElementById('toast');
  box.classList.remove('visible', 'actionable');
  box.textContent = '';
}

/**
 * Says `message` for a moment. The one `action` {label, run(hadFocus)} stays a little longer.
 * @param {string} message
 * @param {{ label: string, run: (hadFocus: boolean) => void }} [action]
 */
export function toast(message, action) {
  hideToast();
  const box = document.getElementById('toast');
  box.append(h('span', null, message));
  if (action) {
    box.append(h('button', {
      type: 'button',
      class: 'btn quiet',
      onclick: (e) => {
        const hadFocus = e.currentTarget === document.activeElement;
        hideToast();
        action.run(hadFocus);
      },
    }, action.label));
  }
  box.classList.add('visible');
  box.classList.toggle('actionable', !!action);
  toastTimer = setTimeout(hideToast, action ? 6000 : 3000);
}

/** Takes away a toast whose action no longer fits what has happened since. */
export function dropToastAction() {
  if (document.getElementById('toast').classList.contains('actionable')) hideToast();
}
