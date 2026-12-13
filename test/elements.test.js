// Whether index.html and the code agree with each other.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Elements } from '../js/wav-editor/index.js';
import { fakePage, html } from './support/browser.js';

test('index.html contains every element the app needs', () => {
  const elements = Elements.find(fakePage());

  assert.equal(elements.canvas.tag, 'canvas');
  assert.equal(elements.commandButtons.length, 13);
});

test('a missing element stops startup and is named', () => {
  assert.throws(() => Elements.find(fakePage(html.replace('id="start"', 'id="strat"'))), /Missing element: #start/);
});

test('every icon in use is defined', () => {
  const view = fs.readFileSync(new URL('../js/wav-editor/view.js', import.meta.url), 'utf8');
  const used = new Set((html + view).match(/(?<=#)icon-(?!name)[\w-]+/g));

  assert.ok(used.has('icon-pause'));
  for (const id of used) assert.ok(html.includes(`<symbol id="${id}"`), id);
});
