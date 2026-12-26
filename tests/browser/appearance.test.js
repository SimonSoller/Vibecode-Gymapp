// Look and colour: the defaults, choosing them, surviving a restart, and the settings screen.
import assert from 'node:assert/strict';
import { appTest, backupFile, IPHONE, onBoth } from './helpers.js';

const WHITE = 'rgb(255, 255, 255)';
const radio = (app, name) => app.page.getByRole('radio', { name, exact: true });
const look = (app) => app.page.evaluate(() => {
  const root = document.documentElement;
  const meta = (name) => document.querySelector(`meta[name="${name}"]`).content;
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = 'var(--accent)';
  const accent = getComputedStyle(probe).color;
  probe.remove();
  return {
    look: root.dataset.look, color: root.dataset.color, accent, background: getComputedStyle(root).backgroundColor,
    theme: meta('theme-color'), scheme: meta('color-scheme'), bar: meta('apple-mobile-web-app-status-bar-style'),
  };
});
const DARK = {
  look: 'dark', color: 'sky', accent: 'rgb(0, 188, 255)', background: 'rgb(0, 0, 0)',
  theme: '#000000', scheme: 'dark', bar: 'black-translucent',
};
const LIGHT = {
  look: 'light', color: 'sky', accent: 'rgb(0, 105, 168)', background: 'rgb(242, 242, 247)',
  theme: '#f2f2f7', scheme: 'light', bar: 'default',
};

appTest('dark and sky blue are the default, also on a light system', async (app) => {
  await app.page.emulateMedia({ colorScheme: 'light' });
  await app.reload();
  assert.deepEqual(await look(app), DARK);
  await app.tab('Einstellungen');
  assert.ok(await radio(app, 'Dunkel').isChecked());
  assert.ok(await radio(app, 'Himmelblau').isChecked());
});

onBoth('a chosen look and colour apply at once and survive a restart', async (app) => {
  await app.tab('Einstellungen');
  await radio(app, 'Hell').check();
  assert.deepEqual(await look(app), LIGHT);
  await radio(app, 'Violett').check();
  const chosen = { ...LIGHT, color: 'violet', accent: 'rgb(127, 34, 254)' };
  assert.deepEqual(await look(app), chosen);
  await app.reload();
  assert.deepEqual(await look(app), chosen);
  await app.tab('Einstellungen');
  assert.ok(await radio(app, 'Hell').isChecked());
  assert.ok(await radio(app, 'Violett').isChecked());
});

appTest('the arrow keys move within look and colour', async (app) => {
  await app.tab('Einstellungen');
  await radio(app, 'Dunkel').focus();
  await app.page.keyboard.press('ArrowLeft');
  assert.ok(await radio(app, 'Hell').isChecked());
  assert.equal((await look(app)).look, 'light');
  await radio(app, 'Himmelblau').focus();
  await app.page.keyboard.press('ArrowRight');
  assert.equal((await look(app)).color, 'teal');
  assert.equal(await app.page.getByRole('radiogroup').count(), 2);
});

appTest('automatic follows the system while the app is open', async (app) => {
  await app.page.emulateMedia({ colorScheme: 'light' });
  await app.tab('Einstellungen');
  await radio(app, 'Automatisch').check();
  assert.deepEqual(await look(app), LIGHT);
  await app.page.emulateMedia({ colorScheme: 'dark' });
  await app.page.waitForFunction(() => document.documentElement.dataset.look === 'dark');
  assert.deepEqual(await look(app), DARK);
  await app.page.emulateMedia({ colorScheme: 'light' });
  await app.page.waitForFunction(() => document.documentElement.dataset.look === 'light');
});

appTest('the choice applies before the app has run', { load: false }, async (app) => {
  await app.page.addInitScript(() => {
    localStorage.setItem('workout-tracker-look', 'light');
    localStorage.setItem('workout-tracker-color', 'rose');
  });
  // Without the module only what comes before it can have set anything.
  app.server.overrides.set('app.js', '');
  try {
    await app.page.goto(app.server.url);
    const found = await look(app);
    assert.deepEqual([found.look, found.color, found.background, found.bar], ['light', 'rose', LIGHT.background, 'default']);
    assert.equal(await app.page.evaluate(() => getComputedStyle(document.querySelector('#tabs')).backgroundColor), WHITE);
  } finally {
    app.server.overrides.delete('app.js');
  }
});

appTest('unknown stored values count as the default', { load: false }, async (app) => {
  await app.page.addInitScript(() => {
    localStorage.setItem('workout-tracker-look', 'sepia');
    localStorage.setItem('workout-tracker-color', 'toString');
  });
  await app.load();
  assert.deepEqual(await look(app), DARK);
});

for (const device of ['Pixel 7', IPHONE]) {
  appTest(`a blocked storage does not stop the start [${device}]`, { device, load: false }, async (app) => {
    await app.page.addInitScript(() => {
      for (const name of ['getItem', 'setItem', 'removeItem']) {
        Storage.prototype[name] = () => { throw new DOMException('blocked', 'SecurityError'); };
      }
    });
    await app.load();
    await app.tab('Einstellungen');
    await radio(app, 'Hell').check();
    assert.deepEqual(await look(app), LIGHT);
  });
}

appTest('look and colour are of this device: no backup holds them, restoring keeps them', async (app) => {
  await app.seed();
  await app.tab('Einstellungen');
  await radio(app, 'Hell').check();
  await radio(app, 'Limette').check();
  const file = await app.shareFile('Sicherung erstellen');
  assert.doesNotMatch(file.text, /"look"|"color"|light|lime/);
  await app.chooseFile('Sicherung wiederherstellen', 'backup.json', backupFile());
  await app.answer('Überschreiben');
  await app.page.getByRole('status').filter({ hasText: 'wiederhergestellt' }).waitFor();
  const found = await look(app);
  assert.deepEqual([found.look, found.color], ['light', 'lime']);
});

/** The names of the rows of a group, with „(aus)“ for a disabled one. */
const rows = (app, title) => app.main().locator('section').filter({ has: app.page.getByRole('heading', { name: title, exact: true }) })
  .getByRole('button').evaluateAll((list) => list.map((el) => (
    `${el.querySelector('.row-label').textContent}${el.disabled ? ' (aus)' : ''}`)));

onBoth('the settings are groups of rows, high enough to hit', async (app) => {
  await app.tab('Einstellungen');
  assert.deepEqual(await rows(app, 'Trainingsplan'), ['Eigenen Plan erstellen', 'Plan importieren', 'Demo-Plan laden']);
  assert.deepEqual(await rows(app, 'Weitergeben'), ['Für KI teilen (aus)', 'CSV exportieren (aus)']);
  assert.deepEqual(await rows(app, 'Löschen'), ['Alle Trainings löschen (aus)']);
  await app.seed();
  await app.tab('Einstellungen');
  assert.deepEqual(await rows(app, 'Trainingsplan'), ['Plan bearbeiten', 'Plan importieren']);
  assert.deepEqual(await rows(app, 'Sicherung'), ['Sicherung erstellen', 'Sicherung wiederherstellen', 'Trainings importieren']);
  const timer = ['Timer testen (10 s)', ...(app.device === IPHONE ? ['Anleitung zum Einrichten'] : [])];
  assert.deepEqual(await rows(app, 'Pausentimer'), timer);
  const description = await app.button('Plan bearbeiten').evaluate((el) => document.getElementById(el.getAttribute('aria-describedby')).textContent);
  assert.equal(description, 'Demo-Plan');
  const low = await app.main().locator('.rows button, .swatches input').evaluateAll((list) => list
    .filter((el) => el.getBoundingClientRect().height < (el.type === 'radio' ? 44 : 48)).map((el) => el.textContent || el.value));
  assert.deepEqual(low, []);

  await app.tab('Training');
  await app.start();
  await app.tab('Einstellungen');
  assert.deepEqual(await rows(app, 'Trainingsplan'), ['Plan bearbeiten (aus)', 'Plan importieren (aus)']);
  await app.page.getByText('Während eines Trainings kann der Plan nicht geändert werden.').waitFor();
});
