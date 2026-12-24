import test from 'node:test';
import assert from 'node:assert/strict';
import { muscleWikiUrl, normalizeName, SLUGS, videoUrl } from '../links.js';

const START = 'https://musclewiki.com/de-de';

test('MuscleWiki links a known name regardless of case and spaces', () => {
  for (const name of ['Triceps Dip', '  TRICEPS   dip ']) {
    assert.equal(muscleWikiUrl(name), `${START}/exercise/parralel-bar-dips`);
  }
  assert.equal(muscleWikiUrl('Schräge Brustpresse (Maschine)'), `${START}/exercise/machine-plate-loaded-incline-chest-press`);
  assert.ok(SLUGS.size > 0);
  for (const key of SLUGS.keys()) assert.equal(key, normalizeName(key));
});

test('unknown names are not guessed', () => {
  for (const name of ['Beinpresse (Kabel)', 'Dips', 'constructor', '__proto__', '']) assert.equal(muscleWikiUrl(name), START, name);
});

test('the video search encodes the name', () => {
  assert.equal(videoUrl('Drücken & Ziehen #2'),
    'https://www.youtube.com/results?search_query=Dr%C3%BCcken%20%26%20Ziehen%20%232%20Ausf%C3%BChrung');
});
