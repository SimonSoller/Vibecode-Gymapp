// Small DOM helpers: element builder, in-place patching, long lists, dialogs and the error banner.
import { parseNumber } from '../logic.js';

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
 * `content` are further nodes, `actions` buttons that keep the dialog open. `ok: null` leaves only `cancel`.
 * @param {{ title: string, text?: string, items?: string[], content?: Node | Node[],
 *   actions?: { label: string, primary?: boolean, onclick: () => void }[], ok?: string | null,
 *   cancel?: string | null, danger?: boolean }} options
 * @returns {Promise<boolean>} whether `ok` was tapped
 */
export function dialog({ title, text, items, content, actions = [], ok = 'OK', cancel = 'Abbrechen', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const confirm = ok && h('button', {
      type: 'button',
      class: `btn ${danger ? 'danger' : 'primary'}`,
      disabled: danger,
      onclick: () => { result = true; el.close(); },
    }, ok);
    const el = h('dialog', { 'aria-labelledby': 'dialog-title' },
      // Focused first, so that a long dialog opens at its top.
      h('h2', { id: 'dialog-title', tabindex: '-1', autofocus: !!content }, title),
      text && h('p', null, text),
      items && h('ul', null, items.map((item) => h('li', null, item))),
      content,
      h('div', { class: 'dialog-actions' },
        actions.map(({ label, primary, onclick }) =>
          h('button', { type: 'button', class: `btn${primary ? ' primary' : ''}`, onclick }, label)),
        cancel && h('button', { type: 'button', class: 'btn', onclick: () => el.close() }, cancel),
        confirm));
    el.addEventListener('close', () => { el.remove(); resolve(result); });
    document.body.append(el);
    el.showModal();
    // The second tap of a double tap on the button that opened this dialog must not confirm it.
    if (danger) setTimeout(() => { confirm.disabled = false; }, 700);
  });
}

/**
 * A dialog with one large button per action {label, run, danger, disabled, hint}; false entries are
 * ignored. run() is called within the tap, so that it may switch apps or open a file picker.
 */
export function menu({ title, actions }) {
  const el = h('dialog', { class: 'menu', 'aria-labelledby': 'menu-title' },
    h('h2', { id: 'menu-title', tabindex: '-1', autofocus: true }, title),
    actions.filter(Boolean).map(({ label, run, danger, disabled, hint }) => {
      const button = h('button', {
        type: 'button',
        class: `btn wide${danger ? ' danger-quiet' : ''}`,
        disabled: disabled || danger,
        onclick: () => { el.close(); el.remove(); run(); },
      }, h('span', null, label), hint && h('small', null, hint));
      // The second tap of a double tap on the button that opened the menu must not delete anything.
      if (danger && !disabled) setTimeout(() => { button.disabled = false; }, 700);
      return button;
    }),
    h('button', { type: 'button', class: 'btn quiet wide', onclick: () => el.close() }, 'Abbrechen'));
  el.addEventListener('close', () => el.remove());
  document.body.append(el);
  el.showModal();
}

/**
 * For the back gesture: asks the topmost dialog to close, as Android and the Escape key do by themselves.
 * A dialog with steps of its own cancels the event and goes back one step. False without a dialog.
 */
export function dismissDialog() {
  const open = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (!open) return false;
  if (open.dispatchEvent(new Event('cancel', { cancelable: true }))) open.close();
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

export function toast(message) {
  const box = document.getElementById('toast');
  box.textContent = message;
  box.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.classList.remove('visible'); box.textContent = ''; }, 3000);
}
