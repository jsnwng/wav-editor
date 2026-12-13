// Runs the whole app, from index.html to the saved file, with only the browser itself faked.
// main.js starts as soon as it is imported, so there is one app here and one story told in order.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Wav } from '../js/wav-editor/index.js';
import { fire, installBrowser } from './support/browser.js';
import { wavFile } from './support/wav-file.js';

// Lets pending promises finish, such as reading a file.
const settle = () => new Promise(resolve => setImmediate(resolve));

test('open, select, play, edit and save', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); // the saved file's link is cleaned up a minute later

  const browser = installBrowser(), { page, win, audio, frame } = browser;
  const $ = selector => page.querySelector(selector);
  const button = command => page.querySelectorAll().find(b => b.dataset.command === command);
  const pen = () => $('#wave').pen;

  await import('../js/main.js');
  frame();
  assert.equal(pen().cleared, 0, 'nothing to draw yet');

  // A file is dropped: 1000 frames at 1000 Hz, each one different enough to recognize later.
  const data = Array.from({ length: 1000 }, (_, i) => i % 251);
  fire(win, 'drop', { dataTransfer: { files: [wavFile('talk.wav', data, { rate: 1000 })] } });
  await settle();
  frame();
  assert.deepEqual([$('#editor').hidden, $('#name').textContent, $('#total').textContent], [false, 'talk.wav', '0:01.000']);

  frame();
  assert.equal(pen().cleared, 1, 'nothing changed, so nothing is repainted');

  // Select 200 to 600 by dragging.
  for (const [type, x] of [['down', 200], ['move', 600], ['up', 600]]) {
    fire($('#wave'), 'pointer' + type, { offsetX: x, offsetY: 140, button: 0, pointerId: 1 });
  }
  frame();
  assert.deepEqual([$('#start').value, $('#end').value], ['0:00.200', '0:00.600']);

  // Play the selection. The clock and playhead follow the sound, then return to the start.
  button('togglePlaySelection').click();
  await settle();
  audio.context.currentTime = .1;
  frame();
  assert.deepEqual([$('#elapsed').textContent, $('#playSelectionLabel').textContent], ['0:00.300', 'Stop']);

  audio.nodes.at(-1).onended();
  frame();
  assert.deepEqual([$('#elapsed').textContent, $('#playSelectionLabel').textContent], ['0:00.200', 'Play selection']);

  // Play the file to its end. This time the playhead returns to the start of the file.
  button('togglePlay').click();
  await settle();
  audio.nodes.at(-1).onended();
  frame();
  assert.equal($('#elapsed').textContent, '0:00.000');

  // Keep only the selection, and save it.
  button('keepSelection').click();
  frame();
  assert.deepEqual([$('#total').textContent, button('undo').disabled], ['0:00.400', false]);

  button('save').click();
  const link = page.created.find(e => e.tag === 'a');
  assert.deepEqual([link.download, link.href, link.clicks], ['talk-trimmed.wav', 'blob:test', 1]);

  const saved = Wav.parseWav(await browser.blobs[0].arrayBuffer());
  assert.deepEqual([...saved.bytes], data.slice(200, 600));
});
