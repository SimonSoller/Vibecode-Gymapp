// Every view at three phone widths: nothing scrolls sideways, tab names stay on one line, every control
// has a name and is high enough to hit. The same walk shows that no view violates the security policy.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, onBoth, training } from './helpers.js';

const WIDTHS = [320, 390, 430];
const LONG = 'Einarmiges Kabelrudern auf der Schrägbank mit Untergriff';

function plan() {
  const p = demoPlan();
  p.exercises.find((e) => e.id === 'demo-rudern').name = LONG;
  return p;
}

const sessions = () => [21, 14, 7].map((days, i) => training({
  id: `l${i}`,
  date: daysAgo(days),
  bodyweight: 80,
  done: {
    'demo-kniebeuge': [[100 + 2.5 * i, 10, 1], [100, 10, 1]],
    'demo-liegestuetz': [[0, 12 + i]],
    'demo-rudern': [[15, 12]],
    'demo-plank': [[0, 60]],
  },
}));

// What is wrong with the page as it is drawn now.
function problems() {
  const found = [];
  const describe = (el) => `${el.tagName.toLowerCase()} „${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 40)}“`;
  const root = document.scrollingElement;
  if (root.scrollWidth > innerWidth) found.push(`page is ${root.scrollWidth} px wide`);
  for (const el of [document.querySelector('main'), ...document.querySelectorAll('dialog[open], .picker-body')]) {
    if (el.scrollWidth > el.clientWidth) found.push(`${el.tagName.toLowerCase()} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})`);
  }
  const visible = (el) => el.checkVisibility() && el.getClientRects().length > 0;
  for (const el of document.querySelectorAll('button, input:not([type=file]), textarea, a[href], summary')) {
    if (!visible(el)) continue;
    const box = el.getBoundingClientRect();
    if (box.height < 39.5) found.push(`${describe(el)} is only ${box.height} px high`);
    if (box.right > innerWidth + 0.5 || box.left < -0.5) found.push(`${describe(el)} leaves the screen`);
  }
  for (const tab of document.querySelectorAll('nav button')) {
    const range = document.createRange();
    range.selectNodeContents([...tab.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.data.trim())); // not the icon
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
    if (lines.size !== 1 || tab.scrollWidth > tab.clientWidth) found.push(`tab ${tab.textContent} does not fit on one line`);
  }
  return found;
}

const CONTROLS = ['button', 'textbox', 'link', 'checkbox', 'combobox', 'DisclosureTriangle'];

async function inspector(app) {
  const cdp = await app.context.newCDPSession(app.page);
  const bad = [];
  return {
    bad,
    async view(name) {
      // A detail slides in from the side: measured where it comes to rest.
      await app.main().evaluate((main) => Promise.all(main.getAnimations().map((a) => a.finished)));
      for (const width of WIDTHS) {
        await app.page.setViewportSize({ width, height: 700 });
        bad.push(...(await app.page.evaluate(problems)).map((p) => `${name} at ${width} px: ${p}`));
      }
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      const unnamed = nodes.filter((n) => !n.ignored && CONTROLS.includes(n.role?.value) && !n.name?.value?.trim());
      if (unnamed.length) bad.push(`${name}: ${unnamed.length} ${unnamed.map((n) => n.role.value).join(', ')} without a name`);
    },
  };
}

const close = async (app) => {
  await app.click('Abbrechen', app.dialog().last());
  await app.dialog().waitFor({ state: 'detached' });
};

onBoth('start, evaluation, history and data views fit and name their controls', async (app) => {
  const { page } = app;
  const look = await inspector(app);
  await look.view('first start');
  await app.click('Eigenen Plan erstellen');
  await look.view('picker');
  await app.click('Neue Übung anlegen');
  await look.view('new exercise');
  await app.click('Zurück');
  await close(app);
  for (const tab of ['Auswertung', 'Verlauf', 'Einstellungen']) {
    await app.tab(tab);
    await look.view(`empty ${tab}`);
  }
  await app.tab('Training');
  await app.seed({ plan: plan(), sessions: sessions() });
  await look.view('start page');

  await app.tab('Auswertung');
  await look.view('evaluation');
  await app.click('Muskeln');
  await app.unfold('Im Detail');
  await app.button(/^Brust /).click();
  await look.view('muscles');
  await app.click('Übungen');
  await app.button(/^Kniebeuge /).click();
  await app.click('Ändern');
  await look.view('exercise detail');
  await app.tab('Verlauf');
  await look.view('history');
  await app.button(/13\.03\.2026/).click();
  await app.button(/^Satz 1 bearbeiten/).first().click();
  await look.view('training detail');
  await app.click('Satz löschen');
  await look.view('delete set dialog');
  await close(app);
  await app.tab('Einstellungen');
  await look.view('data');
  await app.click('Alle Trainings löschen');
  await look.view('delete all dialog');
  await close(app);
  if (await app.button('Anleitung zum Einrichten').count()) {
    await app.click('Anleitung zum Einrichten');
    await look.view('timer guide');
    await app.click('Schließen', app.dialog());
  }
  await app.chooseFile('Plan importieren', 'x.json', '{}');
  await look.view('import errors');
  await app.answer('OK');
  assert.deepEqual(look.bad, []);
});

onBoth('workout and plan editor views fit and name their controls', async (app) => {
  const { page } = app;
  await app.seed({ plan: plan(), sessions: sessions() });
  const look = await inspector(app);
  await app.field('Körpergewicht (kg)').fill('7');
  await app.click('Training starten');
  await look.view('error banner');
  await app.click('Schließen', page.getByRole('alert'));
  await app.field('Körpergewicht (kg)').fill('80');
  await app.start('Ganzkörper (lang)');
  await app.set('Kniebeuge', 'Satz 1').click();
  await app.check('Klimmzug mit Unterstützung', 'Satz 1'); // Android: the countdown bar shows now
  await look.view('workout');
  await app.show('Kniebeuge');
  await look.view('workout, another block open');
  await app.click('Mehr zu Kniebeuge');
  await look.view('exercise menu');
  await close(app);
  await app.click('Übung hinzufügen');
  await look.view('workout picker');
  await close(app);
  await app.click('Training verwerfen');
  await look.view('discard dialog');
  await app.answer('Verwerfen');

  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await app.unfold(/^Alle Übungen im Plan/);
  await look.view('editor: plan');
  await app.click('Routine hinzufügen');
  await look.view('editor: new routine');
  await close(app);
  await app.button(/^Ganzkörper \(lang\)/).click();
  await look.view('editor: routine');
  await app.click('Routine: Aktionen');
  await look.view('editor: routine menu');
  await close(app);
  await app.click('Kniebeuge: Aktionen');
  await look.view('editor: exercise menu');
  await app.click('Alternative entfernen', app.dialog());
  await look.view('editor: remove alternative');
  await close(app);
  await app.button(new RegExp(`^${LONG} \\d`)).click();
  await app.unfold('Mehr');
  await app.field('Arbeitssätze').fill('99');
  await look.view('editor: exercise with weight list');
  await app.click('Durch festen Gewichtsschritt ersetzen');
  await look.view('editor: exercise with step');
  assert.deepEqual(look.bad, []);
});

appTest('the security policy is in force and its violations are noticed', async (app) => {
  await app.page.evaluate(() => document.body.setAttribute('style', 'color: red'));
  await app.page.waitForFunction(() => window.__test.csp.length > 0);
  // Expected here; every other test fails on these.
  await app.page.evaluate(() => { window.__test.csp.length = 0; });
  app.errors.length = 0;
});
