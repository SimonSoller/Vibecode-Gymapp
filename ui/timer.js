// Rest timer (an iOS shortcut on the iPhone, a countdown in the app elsewhere) and the screen wake lock.
import { formatClock, remainingSeconds, restShare } from '../logic.js';
import { animate, reducedMotion } from './motion.js';

export const SHORTCUT_NAME = 'Pausentimer';

const agent = navigator.userAgent;
// iPads pretend to be a Mac.
export const isIos = /iPhone|iPad|iPod/.test(agent) || (agent.includes('Macintosh') && navigator.maxTouchPoints > 1);

const REST_KEY = 'restEndsAt'; // in localStorage, so the countdown survives Android closing the app
const TOTAL_KEY = 'restTotal'; // the whole rest in ms, for the bar along the upper edge
const KEEP_MS = 60000; // how long the end of a rest stays visible
let alerted = false;

/** Opens the Shortcuts app with a new, empty shortcut (URL scheme documented by Apple). */
export function createShortcut() {
  window.location.href = 'shortcuts://create-shortcut';
}

// Call this directly from a tap: iOS ignores app switches requested later.
export function startRest(seconds) {
  if (isIos) {
    // Web apps cannot vibrate or alert on a locked iPhone, so the system timer does it.
    // The shortcut receives the rest in seconds as text.
    window.location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}&input=text&text=${seconds}`;
    return;
  }
  alerted = false;
  localStorage.setItem(REST_KEY, String(Date.now() + seconds * 1000));
  localStorage.setItem(TOTAL_KEY, String(seconds * 1000));
  updateRest();
}

export function stopRest() {
  if (isIos) return;
  localStorage.removeItem(REST_KEY);
  localStorage.removeItem(TOTAL_KEY);
  navigator.vibrate?.(0);
  updateRest();
}

const DOWN = [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(100%)', opacity: 0 }];
let sliding = null;

// The bar is hidden or shown at once; on the way out it stays as a picture above the tabs.
function setShown(bar, shown) {
  const settle = () => {
    bar.classList.remove('leaving');
    bar.removeAttribute('aria-hidden');
  };
  sliding?.cancel();
  settle();
  bar.hidden = !shown;
  document.body.classList.toggle('resting', shown); // style.css keeps room for it below main
  sliding = shown
    ? animate(bar, [...DOWN].reverse(), { duration: 220 })
    : animate(bar, DOWN, { duration: 180, easing: 'ease-in' });
  if (shown || !sliding) return;
  bar.classList.add('leaving');
  bar.setAttribute('aria-hidden', 'true');
  sliding.onfinish = settle;
}

let drain = null; // { animation, key }

function stopDrain(bar) {
  if (!drain) return;
  const { transform } = getComputedStyle(bar.querySelector('.rest-bar'));
  const scale = Number(transform.match(/matrix\(([^,]+)/)?.[1] ?? 1);
  bar.querySelector('.rest-bar rect').setAttribute('width', `${(scale * 100).toFixed(1)}%`);
  drain.animation?.cancel();
  drain = null;
}

// How much of the rest is left, as a bar that runs down.
function drawShare(bar, endsAt, now) {
  const graphic = bar.querySelector('.rest-bar');
  const total = Number(localStorage.getItem(TOTAL_KEY));
  const share = restShare(endsAt, total, now);
  const gliding = share > 0 && !reducedMotion() && !!graphic.animate;
  graphic.firstElementChild.setAttribute('width', gliding ? '100%' : `${(share * 100).toFixed(1)}%`);
  const key = `${endsAt}:${total}`;
  if (drain && (!gliding || drain.key !== key)) {
    drain.animation?.cancel();
    drain = null;
  }
  if (!gliding) return;
  drain ??= {
    key,
    animation: animate(graphic, [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
      { duration: total, easing: 'linear', fill: 'forwards' }),
  };
  // The animation has its own clock, which may have stood still in the background.
  const elapsed = total * (1 - share);
  if (drain.animation && Math.abs(drain.animation.currentTime - elapsed) > 300) drain.animation.currentTime = elapsed;
}

// A blocked storage must not stop the start of the app.
function stored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Brings the countdown bar up to date; called regularly. */
export function updateRest() {
  if (isIos) return;
  const bar = document.getElementById('rest');
  const endsAt = Number(stored(REST_KEY));
  const now = Date.now();
  const shown = now - endsAt <= KEEP_MS;
  if (shown === bar.hidden) {
    if (!shown) stopDrain(bar); // the picture on the way out stands still
    setShown(bar, shown);
  }
  if (!shown) return;
  drawShare(bar, endsAt, now);
  const left = remainingSeconds(endsAt, now);
  const text = left ? `Pause ${formatClock(left)}` : 'Pause vorbei';
  const label = bar.querySelector('span');
  if (label.textContent !== text) label.textContent = text;
  bar.classList.toggle('over', !left);
  bar.querySelector('button').textContent = left ? 'Stopp' : 'OK';
  if (!left && !alerted) {
    alerted = true;
    // Too late to be useful if the app was in the background meanwhile.
    if (now - endsAt < 3000) navigator.vibrate?.([400, 200, 400, 200, 400]);
  }
}

let lock = null;
let requesting = false;
let keepOn = false; // the latest wish, which may change while a request is under way

// Keeps the screen on while a workout is active. Failure is not worth bothering the user.
export async function syncWakeLock(wanted) {
  keepOn = wanted;
  try {
    if (!wanted) {
      const held = lock;
      lock = null;
      await held?.release();
      return;
    }
    if (lock || requesting || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    requesting = true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => { if (lock === sentinel) lock = null; });
      lock = sentinel;
      if (!keepOn) await syncWakeLock(false);
    } finally {
      requesting = false;
    }
  } catch {
    // Not supported or refused (for example in low power mode).
  }
}
