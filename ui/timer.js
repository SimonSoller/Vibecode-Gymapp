// Rest timer through an iOS shortcut, and the screen wake lock.

export const SHORTCUT_NAME = 'Pausentimer';

// Web apps cannot vibrate or alert on a locked iPhone, so the system timer does it. This leaves
// the app: save first. The shortcut receives the rest in seconds as text.
export function startIosTimer(seconds) {
  window.location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}&input=text&text=${seconds}`;
}

let lock = null;
let requesting = false;

// Keeps the screen on while a workout is active. Failure is not worth bothering the user.
export async function syncWakeLock(wanted) {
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
    } finally {
      requesting = false;
    }
  } catch {
    // Not supported or refused (for example in low power mode).
  }
}
