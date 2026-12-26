// The look: marker of the active tab, progress bar of the workout, custom properties under the security
// policy and set rows with the longest text on the narrowest phone.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, onBoth, training } from './helpers.js';

const BLUE = 'rgb(108, 176, 255)';

const TABS = ['Training', 'Auswertung', 'Verlauf', 'Daten'];

/** Which tab the pill lies under, once it has stopped sliding. */
async function marked(app) {
  await app.page.waitForFunction(() => !document.querySelector('#tabs .marker').getAnimations().length);
  return app.page.evaluate(() => {
    const middle = (el) => { const box = el.getBoundingClientRect(); return box.left + box.width / 2; };
    const pill = middle(document.querySelector('#tabs .marker'));
    return [...document.querySelectorAll('#tabs button')].find((b) => Math.abs(middle(b) - pill) < 1)?.textContent.trim();
  });
}

onBoth('the marker lies under the active tab, and all tabs are equally wide', async (app) => {
  assert.equal(await marked(app), 'Training');
  for (const tab of [...TABS.slice(1), 'Training']) {
    await app.tab(tab);
    assert.equal(await marked(app), tab);
    assert.equal(await app.button(tab).getAttribute('aria-current'), 'page');
  }
  for (const width of [320, 430]) {
    await app.page.setViewportSize({ width, height: 700 });
    const widths = [];
    for (const tab of TABS) widths.push((await app.button(tab).boundingBox()).width);
    assert.ok(Math.max(...widths) - Math.min(...widths) < 1, `${widths} at ${width} px`);
    assert.equal(await marked(app), 'Training');
  }
});

/** The share of the bar that is filled, once it has stopped growing. */
async function filled(app) {
  await app.page.waitForFunction(() => !document.querySelector('.progress i').getAnimations().length);
  return app.page.evaluate(() => {
    const width = (selector) => document.querySelector(selector).getBoundingClientRect().width;
    return width('.progress i') / width('.progress');
  });
}

appTest('the progress bar grows with each work set and keeps its element', async (app) => {
  await app.seed();
  await app.start('Ganzkörper (kurz)');
  const total = Number((await app.page.getByText(/\d+\/\d+ Sätze/).textContent()).match(/\/(\d+)/)[1]);
  assert.equal(await filled(app), 0);
  await app.page.evaluate(() => { window.__bar = document.querySelector('.progress i'); });
  for (let done = 1; done <= 2; done += 1) {
    await app.page.getByRole('button', { name: /^Satz \d abhaken$/ }).first().click();
    assert.ok(Math.abs(await filled(app) - done / total) < 0.01);
  }
  await app.show('Kniebeuge'); // folded once its work sets were done
  await app.page.getByRole('button', { name: /wieder öffnen$/ }).first().click();
  assert.ok(Math.abs(await filled(app) - 1 / total) < 0.01);
  assert.ok(await app.page.evaluate(() => window.__bar === document.querySelector('.progress i')), 'morphed, not replaced');
});

appTest('custom properties are set and carried over without a style violation', async (app) => {
  const values = await app.page.evaluate(async () => {
    const { h, patch } = await import(new URL('ui/dom.js', location.href).href);
    const box = document.createElement('div');
    const read = () => [box.firstChild.style.getPropertyValue('--a'), box.firstChild.style.getPropertyValue('--b')];
    const seen = [];
    for (const vars of [{ '--a': 0.25, '--b': 1 }, { '--a': 0.5 }, undefined]) {
      patch(box, [h('i', { vars })]);
      seen.push(read());
    }
    return seen;
  });
  assert.deepEqual(values, [['0.25', '1'], ['0.5', ''], ['', '']]);
});

appTest('the longest set text stays inside its row at 320 px, and numbers are not cut apart', async (app) => {
  const plan = demoPlan();
  Object.assign(plan.exercises.find((e) => e.id === 'demo-liegestuetz'), { startWeight: 112.5, range: [15, 20] });
  await app.seed({ plan });
  await app.page.setViewportSize({ width: 320, height: 700 });
  await app.start('Ganzkörper (lang)');
  await app.show('Liegestütz');
  await app.set('Liegestütz', 'Satz 1').click();
  await app.click('RIR 1', app.exercise('Liegestütz'));
  await app.set('Liegestütz', 'Satz 1').click();
  const row = app.set('Liegestütz', 'Satz 1');
  assert.match(await row.textContent(), /KG \+ 112,5 kg × 15 @ 1 RIR/);
  const bad = await row.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const found = [...el.querySelectorAll('.set-text span, .target-rir')]
      .filter((n) => n.getBoundingClientRect().right > box.right + 0.5).map((n) => `${n.textContent} leaves the row`);
    found.push(...[...el.querySelectorAll('.together')].filter((n) => n.getClientRects().length > 1).map((n) => `${n.textContent} is broken`));
    return found;
  });
  assert.deepEqual(bad, []);
});

/** The number of lines the text of the first match takes, or of `word` within it. */
const lines = (locator, word) => locator.first().evaluate((el, part) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  if (part) {
    range.setStart(el.firstChild, el.textContent.indexOf(part));
    range.setEnd(el.firstChild, el.textContent.indexOf(part) + part.length);
  }
  const middles = [...range.getClientRects()].map((r) => r.top + r.height / 2).sort((a, b) => a - b);
  return middles.filter((y, i) => i === 0 || y - middles[i - 1] > 8).length;
}, word);

appTest('at 320 px values, the RIR, a tile word and the toast are not broken', async (app) => {
  // Both sets are a record in the second training, and offered one repetition more.
  const squats = (days, reps) => training({ id: `t${days}`, date: daysAgo(days), done: { 'demo-kniebeuge': [[30, reps, 1], [30, reps, 1]] } });
  await app.seed({ sessions: [squats(14, 7), squats(7, 8)] });
  await app.page.setViewportSize({ width: 320, height: 700 });
  await app.tab('Auswertung');
  const tileLabel = app.main().getByText(/^Bestleistung(en)? zuletzt$/);
  assert.equal(await lines(tileLabel, (await tileLabel.textContent()).split(' ')[0]), 1);

  await app.tab('Training');
  await app.start('Ganzkörper (kurz)');
  const knee = app.exercise('Kniebeuge');
  assert.equal(await lines(knee.getByText('RIR 0–1', { exact: true })), 1);
  assert.equal(await lines(knee.locator('.set-text .whole')), 1, 'the value moves as a whole');
  await app.set('Kniebeuge', 'Satz 1').click();
  assert.equal(await lines(knee.locator('.set-fields .together', { hasText: 'RIR' })), 1);
  await app.click(/^Vorschlag übernehmen/, knee);
  assert.equal(await lines(app.page.getByRole('status').getByText('2 Sätze übernommen', { exact: true })), 1);
});

appTest('a dot and its name tell on the other tabs that a workout is running', async (app) => {
  await app.seed();
  const tab = app.page.getByRole('navigation').getByRole('button', { name: /^Training/ });
  const look = () => tab.evaluate((el) => ({
    name: el.getAttribute('aria-label'),
    dot: getComputedStyle(el, '::after').backgroundColor,
    height: el.getBoundingClientRect().height,
    icon: el.querySelector('svg').getBoundingClientRect().top,
  }));
  const idle = await look();
  assert.equal(idle.name, null);
  await app.start('Ganzkörper (kurz)');
  assert.equal((await look()).name, null, 'not while the workout is on screen');
  await app.tab('Verlauf');
  assert.deepEqual(await look(), { ...idle, name: 'Training, läuft gerade', dot: BLUE });
  await app.tab('Training');
  assert.deepEqual(await look(), idle);
});

appTest('the accent is the blue of the icon, with readable text on it', async (app) => {
  const colours = await app.page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    const read = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
    const found = { accent: read('--accent'), on: read('--on-accent') };
    probe.remove();
    return found;
  });
  assert.equal(colours.accent, BLUE);
  const luminance = (rgb) => {
    const [r, g, b] = rgb.match(/\d+/g).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  assert.ok((luminance(colours.accent) + 0.05) / (luminance(colours.on) + 0.05) >= 4.5);
});
