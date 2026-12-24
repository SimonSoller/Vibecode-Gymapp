// Rest timer bar, end-of-rest signal, beep and screen wake lock.
import { formatClock, remainingSeconds } from '../logic.js';

// Older than this at the first look, the end of a rest is not announced by sound any more.
const BEEP_GRACE_MS = 4000;

let audio = null;

export function unlockAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'ambient';
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audio ||= new Ctx();
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch (error) {
    console.warn('Audio unavailable', error);
  }
}

function beep() {
  if (!audio) return;
  try {
    for (let i = 0; i < 3; i += 1) {
      const start = audio.currentTime + i * 0.28;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.5, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
      osc.connect(gain).connect(audio.destination);
      osc.start(start);
      osc.stop(start + 0.22);
    }
  } catch (error) {
    console.warn('Beep failed', error);
  }
}

export function initTimer(app) {
  const $ = (id) => document.getElementById(id);
  const bar = $('rest');
  let announced = null;

  function update() {
    const rest = app.state.active?.rest;
    bar.hidden = !rest;
    document.body.classList.toggle('has-rest', !!rest);
    if (!rest) {
      $('rest-status').textContent = '';
      return;
    }
    const now = Date.now();
    const left = remainingSeconds(rest.endAt, now);
    const over = left === 0;
    bar.classList.toggle('over', over);
    $('rest-label').textContent = over ? rest.label : `Pause · ${rest.label}`;
    $('rest-time').textContent = over ? 'Pause vorbei' : formatClock(left);
    $('rest-progress').value = rest.total > 0 ? Math.min(1, Math.max(0, 1 - (rest.endAt - now) / (rest.total * 1000))) : 1;
    $('rest-add').hidden = over;
    $('rest-skip').textContent = over ? 'OK' : 'Überspringen';
    const status = over ? 'Pause vorbei' : '';
    if ($('rest-status').textContent !== status) $('rest-status').textContent = status;
    if (over && announced !== rest.endAt && document.visibilityState === 'visible') {
      announced = rest.endAt;
      if (app.state.settings.sound && now - rest.endAt < BEEP_GRACE_MS) beep();
    }
  }

  $('rest-add').onclick = () => {
    const rest = app.state.active?.rest;
    if (!rest) return;
    rest.endAt = Math.max(rest.endAt, Date.now()) + 30000;
    rest.total += 30;
    app.persist();
    update();
  };
  $('rest-skip').onclick = () => {
    if (!app.state.active) return;
    app.state.active.rest = null;
    app.persist();
    update();
  };
  setInterval(update, 250);
  return update;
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
