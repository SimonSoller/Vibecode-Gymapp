// Rest timer (an iOS shortcut on the iPhone, a countdown in the app elsewhere) and the screen wake lock.
import { formatClock, remainingSeconds } from '../logic.js';

export const SHORTCUT_NAME = 'Pausentimer';

const agent = navigator.userAgent;
// iPads pretend to be a Mac.
export const isIos = /iPhone|iPad|iPod/.test(agent) || (agent.includes('Macintosh') && navigator.maxTouchPoints > 1);

const REST_KEY = 'restEndsAt'; // in localStorage, so the countdown survives Android closing the app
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
  updateRest();
}

export function stopRest() {
  if (isIos) return;
  localStorage.removeItem(REST_KEY);
  navigator.vibrate?.(0);
  updateRest();
}

/** Brings the countdown bar up to date; called regularly. */
export function updateRest() {
  if (isIos) return;
  const bar = document.getElementById('rest');
  const endsAt = Number(localStorage.getItem(REST_KEY));
  const now = Date.now();
  bar.hidden = now - endsAt > KEEP_MS;
  if (bar.hidden) return;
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
