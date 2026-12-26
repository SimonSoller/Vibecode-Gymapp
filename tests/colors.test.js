// The colours of style.css, in both looks and with each colour to choose from: contrasts, no colour written
// outside the variables, and theme.js, index.html and the manifest agreeing with them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const css = read('style.css');

/** The custom properties of the rule with exactly this selector. */
function block(selector) {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, selector);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}

// theme.js in a bare sandbox: its choices and the colours of the browser's bars.
function themeScript(look) {
  const metas = {};
  const window = {};
  vm.runInNewContext(read('theme.js'), {
    window,
    localStorage: { getItem: (key) => (key.endsWith('look') ? look : null) },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      documentElement: { dataset: {} },
      querySelector: (selector) => ({ setAttribute: (_, value) => { metas[selector.split('"')[1]] = value; } }),
    },
  });
  return { appearance: window.appearance, metas };
}

const LOOKS = { dark: block(':root'), light: { ...block(':root'), ...block(':root[data-look="light"]') } };
const COLORS = themeScript().appearance.options('color').map(([key]) => key);

/** [r, g, b, alpha] of a variable. */
function color(vars, name) {
  const value = vars[name];
  assert.ok(value, name);
  const reference = value.match(/^var\((--[\w-]+)\)$/);
  if (reference) return color(vars, reference[1]);
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).concat(1);
  }
  const [, r, g, b, a] = value.match(/^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/);
  return [+r, +g, +b, +a];
}

const mix = (front, back, share) => [0, 1, 2].map((i) => front[i] * share + back[i] * (1 - share)).concat(1);
/** `front` as seen on the opaque `back`. */
const over = (front, back) => mix(front, back, front[3]);

function ratio(a, b) {
  const luminance = (rgb) => {
    const [r, g, bl] = rgb.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

for (const [look, base] of Object.entries(LOOKS)) {
  for (const chosen of COLORS) {
    test(`${look}, ${chosen}: texts have 4.5:1, marks 3:1`, () => {
      const vars = { ...base, '--accent': `var(--${chosen})` };
      const c = (name) => color(vars, name);
      const share = (name) => parseFloat(vars[name]) / (vars[name].endsWith('%') ? 100 : 1);
      const card = c('--card');
      const on = (name) => over(c(name), card);
      const surfaces = {
        bg: c('--bg'), card, row: c('--row'), raised: c('--raised'),
        field: on('--field'), well: on('--well'), faint: on('--faint'),
        fieldInWell: over(c('--field'), on('--well')),
        tintSoft: mix(c('--accent'), card, share('--soft-share')),
        tintOn: mix(c('--accent'), card, share('--on-share')),
      };
      const bad = [];
      const check = (text, back, behind, min) => {
        const found = ratio(over(text, behind), behind);
        if (found < min) bad.push(`${back}: ${found.toFixed(2)} < ${min}`);
      };
      for (const [name, surface] of Object.entries(surfaces)) {
        check(c('--text'), `text on ${name}`, surface, 4.5);
        check(c('--muted'), `muted on ${name}`, surface, 4.5);
      }
      // --row is also the toast and the tint of browsers without color-mix.
      for (const name of ['bg', 'card', 'row', 'well', 'tintSoft', 'tintOn']) check(c('--accent'), `accent on ${name}`, surfaces[name], 4.5);
      // The glass floats over the page: whatever is behind it, white or black at worst.
      const accentText = mix(c('--accent'), c('--text'), share('--glass-mix'));
      for (const behind of [[255, 255, 255, 1], [0, 0, 0, 1]]) {
        const glass = over(c('--glass'), behind);
        const pill = over(c('--pill'), glass);
        check(c('--text'), 'text on glass', glass, 4.5);
        check(accentText, 'accent text on glass', glass, 4.5);
        check(accentText, 'accent text on the pill of the tabs', pill, 4.5);
        check(c('--accent'), 'icon on the pill of the tabs', pill, 3);
      }
      for (const name of ['bg', 'card']) check(c('--danger'), `danger on ${name}`, surfaces[name], 4.5);
      check(c('--on-accent'), 'on-accent on accent', c('--accent'), 4.5);
      check(c('--on-accent'), 'on-accent on danger', c('--danger'), 4.5);
      check(c('--on-done'), 'on-done on done', c('--done'), 4.5);
      for (const name of ['bg', 'card', 'row']) check(c('--accent'), `mark in accent on ${name}`, surfaces[name], 3);
      check(c('--done'), 'done on card', card, 3);
      // --row is also the surface of the next set and of an open one.
      check(c('--done'), 'done on row', surfaces.row, 3);
      for (const name of ['card', 'row']) check(c('--ring'), `ring of an open set on ${name}`, surfaces[name], 3);
      assert.deepEqual(bad, []);
    });
  }
}

test('the status bar strip and the icons of the settings keep their white readable', () => {
  const vars = LOOKS.dark;
  const white = [255, 255, 255, 1];
  assert.ok(ratio(white, color(vars, '--status-strip')) >= 4.5);
  for (const name of Object.keys(vars).filter((n) => n.startsWith('--icon-') && n !== '--icon-glyph')) {
    assert.ok(ratio(color(vars, '--icon-glyph'), color(vars, name)) >= 3, name);
  }
});

test('colours are written only in the variables at the top of style.css', () => {
  const rules = css.slice(css.indexOf('\n* {')).replace(/\/\*[\s\S]*?\*\//g, '');
  const literals = rules.match(/#[0-9a-f]{3,8}(?=[\s;,)])|\b(?:rgb|hsl)a?\(|\b(?:white|black)\b(?!-)/gi) ?? [];
  assert.deepEqual(literals.filter((found) => !/^#(error|main|bottom|toast|rest|tabs)$/.test(found)), []);
});

test('every colour to choose from has a value per look and a rule', () => {
  for (const chosen of COLORS) {
    for (const selector of [':root', ':root[data-look="light"]']) assert.ok(block(selector)[`--${chosen}`], `${selector} ${chosen}`);
    if (chosen !== 'sky') assert.equal(block(`:root[data-color="${chosen}"]`)['--accent'], `var(--${chosen})`);
  }
});

test('the bars of the browser have the colour of the page', () => {
  for (const [look, vars] of Object.entries(LOOKS)) {
    const { metas } = themeScript(look);
    assert.deepEqual(color({ found: metas['theme-color'] }, 'found'), color(vars, '--bg'), look);
    assert.equal(metas['color-scheme'], look);
  }
  const dark = themeScript().metas['theme-color'];
  assert.match(read('index.html'), new RegExp(`name="theme-color" content="${dark}"`));
  const manifest = JSON.parse(read('manifest.webmanifest'));
  for (const value of [manifest.theme_color, manifest.background_color]) assert.deepEqual(color({ value }, 'value'), color(LOOKS.dark, '--bg'));
});
