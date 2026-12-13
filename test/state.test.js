// The state and its rules: what a selection and a view are allowed to be.

import test from 'node:test';
import assert from 'node:assert/strict';
import { State, Wav } from '../js/wav-editor/index.js';
import { wavFile } from './support/wav-file.js';

async function setup(frames = 1000) {
  const editor = State.create();
  const wav = Wav.parseWav(await wavFile('a.wav', Array(frames).fill(128)).arrayBuffer());
  editor.setAudio(wav.bytes, wav);

  return { editor, state: editor.state };
}

test('new audio starts fully selected, fully visible, with the playhead at the start', async () => {
  const { editor, state } = await setup();

  assert.deepEqual([state.frames, state.sel, state.view, state.head], [1000, [0, 1000], [0, 1000], 0]);
  assert.deepEqual([editor.allSelected(), editor.allVisible()], [true, true]);
});

test('a selection is in order, inside the audio and never empty', async () => {
  const { editor, state } = await setup();
  const select = (a, b) => { editor.setSelection(a, b); return state.sel; };

  assert.deepEqual(select(700, 300), [300, 700]);
  assert.deepEqual(select(-50, 5000), [0, 1000]);
  assert.deepEqual(select(400, 400), [400, 401]);
  assert.deepEqual(select(1000, 1000), [999, 1000]);
});

test('the view stays inside the audio and keeps its length', async () => {
  const { editor, state } = await setup();
  const view = (start, length) => { editor.setView(start, length); return state.view; };

  assert.deepEqual(view(100, 200), [100, 300]);
  assert.deepEqual(view(-100, 200), [0, 200]);
  assert.deepEqual(view(950, 200), [800, 1000]);
  assert.deepEqual(view(0, 9999), [0, 1000]);
  assert.deepEqual(view(0, 1), [0, 64], 'the closest zoom');
});

test('audio shorter than the closest zoom is shown whole', async () => {
  const { editor, state } = await setup(10);
  editor.setView(0, 1);

  assert.deepEqual(state.view, [0, 10]);
});

test('zooming keeps the point under the pointer in place', async () => {
  const { editor, state } = await setup();

  editor.zoom(.25, .5); // a quarter of the way across is frame 250
  assert.deepEqual(state.view, [125, 625]);

  editor.zoom(.25, 2);
  assert.deepEqual(state.view, [0, 1000], 'and back out');
});

test('the playhead counts as inside the selection at its start, but not at its end', async () => {
  const { editor, state } = await setup();
  editor.setSelection(200, 300);
  const inside = head => { state.head = head; return editor.headInSelection(); };

  assert.deepEqual([199, 200, 299, 300].map(inside), [false, true, true, false]);
});
