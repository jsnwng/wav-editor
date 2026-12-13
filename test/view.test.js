// What the page shows for a given state.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Elements, State, View, Wav } from '../js/wav-editor/index.js';
import { installBrowser } from './support/browser.js';
import { wavFile } from './support/wav-file.js';

// One second of stereo silence at 1000 Hz, so one frame is one millisecond.
async function setup() {
  const browser = installBrowser(), elements = Elements.find(), editor = State.create();

  const wav = Wav.parseWav(await wavFile('', Array(2000).fill(128), { rate: 1000, channels: 2 }).arrayBuffer());
  editor.setAudio(wav.bytes, wav);
  editor.state.fileName = 'talk.wav';

  return { ...browser, elements, editor, state: editor.state, view: View.create(elements) };
}

const all = () => true;

test('shows the file, its format and the selection', async () => {
  const { elements, editor, view } = await setup();
  editor.setSelection(250, 750);
  view.updateControls(editor, all, false);

  assert.deepEqual([elements.dropZone.hidden, elements.editorPanel.hidden], [true, false]);
  assert.equal(elements.fileName.textContent, 'talk.wav');
  assert.equal(elements.format.textContent, '1 kHz · 8-bit · stereo');
  assert.equal(elements.total.textContent, '0:01.000');
  assert.deepEqual([elements.start.value, elements.end.value], ['0:00.250', '0:00.750']);
  assert.equal(elements.selectionLength.textContent, '0:00.500 long');
});

test('names unusual formats too', async () => {
  const { elements, editor, state, view } = await setup();
  state.wav = { ...state.wav, rate: 44100, bits: 32, code: 3, channels: 6 };
  view.updateControls(editor, all, false);

  assert.equal(elements.format.textContent, '44.1 kHz · 32-bit float · 6 channels');
});

test('a time field isn’t overwritten while someone is typing in it', async () => {
  const { elements, editor, view } = await setup();
  elements.start.focus();
  elements.start.value = '0:00.';

  view.updateControls(editor, all, false);
  assert.equal(elements.start.value, '0:00.');
  assert.equal(elements.end.value, '0:01.000');
});

test('the play buttons show what they will do', async () => {
  const { elements, editor, state, view } = await setup();
  const shown = (scope, playing) => {
    state.playScope = scope;
    view.updateControls(editor, all, playing);

    return [
      elements.playButton.getAttribute('aria-label'), elements.playIcon.getAttribute('href'),
      elements.playSelectionLabel.textContent, elements.playSelectionIcon.getAttribute('href'),
    ];
  };

  assert.deepEqual(shown('file', false), ['Play', '#icon-play', 'Play selection', '#icon-play']);
  assert.deepEqual(shown('file', true), ['Pause', '#icon-pause', 'Play selection', '#icon-play']);
  assert.deepEqual(shown('selection', true), ['Pause', '#icon-pause', 'Stop', '#icon-stop']);
  assert.deepEqual(shown('selection', false), ['Play', '#icon-play', 'Play selection', '#icon-play']);
});

test('buttons are disabled with their command, and Snap and Save follow the state', async () => {
  const { elements, editor, state, view } = await setup();

  view.updateControls(editor, name => name !== 'undo', false);
  assert.deepEqual(elements.commandButtons.filter(b => b.disabled).map(b => b.dataset.command), ['undo']);
  assert.deepEqual([elements.snapButton.getAttribute('aria-pressed'), elements.saveLabel.textContent], ['true', 'Save WAV']);

  state.snap = false;
  editor.setSelection(0, 500);
  view.updateControls(editor, all, false);
  assert.deepEqual([elements.snapButton.getAttribute('aria-pressed'), elements.saveLabel.textContent], ['false', 'Save selection']);
});

test('the clock shows the playhead', async () => {
  const { elements, state, view } = await setup();
  state.head = 321;
  view.updateClock(state);

  assert.equal(elements.elapsed.textContent, '0:00.321');
});

test('messages and errors look different', async () => {
  const { elements, view } = await setup();

  view.say('Oh no', true);
  assert.deepEqual([elements.status.textContent, elements.status.className], ['Oh no', 'error']);

  view.say('Fine');
  assert.deepEqual([elements.status.textContent, elements.status.className], ['Fine', '']);
});

test('painting uses every pixel of a high-resolution screen, and the page’s colors and typeface', async () => {
  const { elements: { canvas }, state, view } = await setup();
  globalThis.devicePixelRatio = 2;
  view.paint(state);

  assert.deepEqual([canvas.width, canvas.height, canvas.pen.scale], [2000, 560, 2]);
  assert.equal(canvas.pen.font, '12px Typewriter');

  const colors = new Set(canvas.pen.rects.map(r => r.color));
  for (const name of ['accent', 'line', 'select', 'playhead']) assert.ok(colors.has(`var(--${name})`), name);
});
