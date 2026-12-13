// What each command does, using a real editor. How they are triggered is tested in input.test.js.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Wav, State, Commands } from '../js/wav-editor/index.js';
import { wavFile } from './support/wav-file.js';

// A real editor with stand-ins for everything around it. The default file has ten frames, numbered 0 to 9.
async function setup(data = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
  let playing = false;
  const app = {
    editor: State.create(),
    player: { play: async (samples, rate, from, to) => { playing = true; app.played = [from, to]; }, stop: () => { playing = false; }, playing: () => playing },
    says: [], saved: [], answer: true, changes: 0,
    say: (...args) => app.says.push(args),
    confirm: () => app.answer,
    download: (name, bytes) => app.saved.push([name, bytes]),
    changed: () => app.changes++,
  };

  const { run, canRun } = Commands.create(app);
  await run('openFile', { file: wavFile('a.wav', data) });
  return { app, run, canRun, state: app.editor.state, audio: () => [...app.editor.state.bytes] };
}

test('edits undo in reverse order, back to the original', async () => {
  const { run, canRun, state, audio } = await setup();

  run('select', { from: 2, to: 8 });
  run('keepSelection');
  assert.deepEqual(audio(), [2, 3, 4, 5, 6, 7]);

  run('select', { from: 1, to: 3 });
  run('deleteSelection');
  assert.deepEqual(audio(), [2, 5, 6, 7]);
  assert.equal(state.dirty, true);

  run('undo');
  assert.deepEqual(audio(), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(state.sel, [1, 3]);

  run('undo');
  assert.deepEqual(audio(), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(state.sel, [2, 8]);
  assert.equal(state.dirty, false);
  assert.equal(canRun('undo'), false);
});

test('only edits enter the history', async () => {
  const { run, canRun } = await setup();

  run('select', { from: 2, to: 8 });
  run('zoomToSelection');
  run('movePlayhead', { to: 4 });
  run('save');
  await run('togglePlay');

  assert.equal(canRun('undo'), false);
});

test('a command that isn’t enabled does nothing', async () => {
  const { run, canRun, audio } = await setup();
  assert.equal(canRun('keepSelection'), false);

  run('keepSelection');
  run('deleteSelection');
  run('undo');

  assert.equal(audio().length, 10);
});

test('nothing runs before a file is open', () => {
  const app = { editor: State.create(), player: {}, say() {}, changed() { assert.fail('ran'); } };
  const { run, canRun } = Commands.create(app);

  for (const name of ['togglePlay', 'selectAll', 'save', 'undo']) {
    assert.equal(canRun(name), false);
    run(name);
  }
});

test('a failed edit or undo changes nothing and explains why', async t => {
  const { app, run, canRun, audio, state } = await setup();
  const outOfMemory = () => { throw new RangeError('Array buffer allocation failed'); };
  run('select', { from: 2, to: 5 });

  const first = t.mock.method(app.editor, 'setAudio', outOfMemory);
  run('deleteSelection');
  assert.equal(audio().length, 10);
  assert.equal(state.dirty, false);
  assert.equal(canRun('undo'), false);
  assert.deepEqual(app.says.at(-1), ['Couldn’t make that edit. It’s too large for this browser’s memory.', true]);

  first.mock.restore();

  run('deleteSelection');
  const again = t.mock.method(app.editor, 'setAudio', outOfMemory);
  run('undo');
  assert.equal(audio().length, 7);

  again.mock.restore();
  run('undo');
  assert.equal(audio().length, 10, 'the undo is still available after failing once');
});

test('audio that can’t be decoded leaves the state as it was', async () => {
  const { app, state } = await setup();
  const before = { ...state };
  assert.throws(() => app.editor.setAudio(state.bytes, { ...state.wav, width: 0 }));
  assert.deepEqual(state, before);
});

test('save exports the selection, and only a full save counts as saved', async () => {
  const { app, run, state } = await setup();

  run('select', { from: 0, to: 5 });
  run('keepSelection');
  run('select', { from: 1, to: 3 });
  run('save');

  const [name, bytes] = app.saved[0];
  assert.equal(name, 'a-trimmed.wav');
  assert.deepEqual([...Wav.parseWav(bytes.buffer).bytes], [1, 2]);
  assert.equal(state.dirty, true);

  run('selectAll');
  run('save');
  assert.equal(state.dirty, false);
});

test('opening a file clears the history, but asks before losing edits', async () => {
  const { app, run, canRun, state } = await setup();

  run('select', { from: 2, to: 5 });
  run('deleteSelection');

  app.answer = false;
  await run('openFile', { file: wavFile('b.wav', [1, 2]) });
  assert.equal(state.fileName, 'a.wav');

  app.answer = true;
  await run('openFile', { file: wavFile('b.wav', [1, 2]) });
  assert.equal(state.fileName, 'b.wav');
  assert.equal(canRun('undo'), false);
});

test('a bad file keeps the current one, and the newest of two opens wins', async () => {
  const { app, run, state } = await setup();

  await run('openFile', { file: { name: 'x.wav', arrayBuffer: async () => new ArrayBuffer(3) } });
  assert.deepEqual(app.says.at(-1), ['Couldn’t open x.wav. This isn’t a WAV file.', true]);
  assert.equal(state.fileName, 'a.wav');

  let release;
  const slow = { name: 'slow.wav', arrayBuffer: () => new Promise(r => { release = r; }) };
  const first = run('openFile', { file: slow });
  await run('openFile', { file: wavFile('fast.wav', [1, 2]) });
  release(await wavFile('slow.wav', [1, 2, 3]).arrayBuffer()); // a good file, just too late
  await first;

  assert.deepEqual([state.fileName, state.frames], ['fast.wav', 2]);
  assert.equal(app.says.at(-1)[0], '');
});

test('edges stay in order and inside the file', async () => {
  const { run, state } = await setup();

  run('moveStart', { to: 99 });
  assert.deepEqual(state.sel, [9, 10]);

  run('moveStart', { to: -5 });
  run('moveEnd', { to: -5 });
  assert.deepEqual(state.sel, [0, 1]);

  run('movePlayhead', { to: 6 });
  run('endAtPlayhead');
  assert.deepEqual([state.sel, state.head], [[0, 6], 6]);

  run('movePlayhead', { to: 3 });
  run('startAtPlayhead');
  assert.deepEqual(state.sel, [3, 6]);
});

test('changing the selection stops playback', async () => {
  const { app, run } = await setup();

  await run('togglePlay');
  assert.equal(app.player.playing(), true);

  run('select', { from: 1, to: 4 });
  assert.equal(app.player.playing(), false);
});

test('two editors are independent', async () => {
  const a = await setup(), b = await setup();

  a.run('select', { from: 2, to: 5 });
  a.run('deleteSelection');

  assert.equal(a.audio().length, 7);
  assert.equal(b.audio().length, 10);
  assert.equal(b.canRun('undo'), false);
});

test('changing the selection never moves the playhead', async () => {
  const { run, state } = await setup();
  run('movePlayhead', { to: 5 });

  const changes = [
    ['select', { from: 2, to: 8 }],
    ['select', { from: 7, to: 9 }],
    ['moveStart', { to: 1 }],
    ['moveEnd', { to: 3 }],
    ['endAtPlayhead'],
    ['startAtPlayhead'],
    ['selectAll'],
  ];

  for (const [name, args] of changes) {
    run(name, args);
    assert.equal(state.head, 5, name);
  }
});

test('undo puts the playhead back where it was before the edit', async () => {
  const { run, state } = await setup();
  run('movePlayhead', { to: 5 });
  run('select', { from: 2, to: 8 });

  run('deleteSelection');
  run('undo');
  assert.deepEqual([state.sel, state.head], [[2, 8], 5]);
});

test('snap starts on, toggles, and is a setting rather than an edit', async () => {
  const { run, canRun, state } = await setup();
  assert.equal(state.snap, true);

  run('toggleSnap');
  assert.equal(state.snap, false);
  assert.equal(canRun('undo'), false);

  await run('openFile', { file: wavFile('b.wav', [1, 2]) });
  assert.equal(state.snap, false, 'opening a file keeps the setting');

  run('toggleSnap');
  assert.equal(state.snap, true);
});

test('dragging the playhead pauses playback until it is dropped', async () => {
  const { app, run, state } = await setup();
  run('togglePlay');

  run('dragPlayhead', { to: 4 });
  run('dragPlayhead', { to: 6 });
  assert.deepEqual([state.head, app.player.playing()], [6, false]);

  run('dropPlayhead');
  assert.equal(app.player.playing(), true, 'it was playing before');

  run('togglePlay');
  run('dragPlayhead', { to: 99 });
  run('dropPlayhead');
  assert.deepEqual([state.head, app.player.playing()], [9, false], 'it was paused before');
});

test('Play runs from the playhead to the end of the file, whatever is selected', async () => {
  const { app, run } = await setup();
  run('select', { from: 2, to: 6 });
  run('movePlayhead', { to: 4 });

  run('togglePlay');
  assert.deepEqual(app.played, [4, 10]);

  run('togglePlay');
  assert.equal(app.player.playing(), false);
});

test('Play selection always plays exactly the selection', async () => {
  const { app, run } = await setup();
  run('select', { from: 2, to: 6 });
  run('movePlayhead', { to: 4 });

  run('togglePlaySelection');
  assert.deepEqual(app.played, [2, 6]);

  run('togglePlaySelection');
  assert.equal(app.player.playing(), false);

  run('togglePlay');
  run('togglePlaySelection');
  assert.deepEqual([app.played, app.player.playing()], [[2, 6], true], 'takes over from Play');
});

test('moving the playhead while playing keeps to what was being played', async () => {
  const { app, run } = await setup();
  run('select', { from: 2, to: 6 });

  run('togglePlaySelection');
  run('movePlayhead', { to: 3 });
  assert.deepEqual(app.played, [3, 6]);

  run('movePlayhead', { to: 8 });
  assert.equal(app.player.playing(), false, 'left the selection');

  run('togglePlay');
  run('movePlayhead', { to: 1 });
  assert.deepEqual([app.played, app.player.playing()], [[1, 10], true]);
});

test('steps move the playhead by whole milliseconds and stop at the ends', async () => {
  // One second of audio at 8000 Hz, so 8 frames are one millisecond.
  const { run, state } = await setup(Array(8000).fill(128));

  const heads = ['skipForward', 'stepForward', 'stepBack', 'skipBack', 'stepBack'].map(name => { run(name); return state.head; });
  assert.deepEqual(heads, [800, 808, 800, 0, 0]);

  run('movePlayhead', { to: 7950 });
  run('skipForward');
  assert.equal(state.head, 7999);
});

test('many small steps add up exactly when a millisecond is not a whole number of frames', async () => {
  const { run, state } = await setup(Array(60000).fill(128));
  state.wav.rate = 44100;

  for (let i = 0; i < 1000; i++) run('stepForward');
  assert.equal(state.head, 44100);
});

test('stepping out of view scrolls the playhead back into it, without zooming', async () => {
  const { run, app, state } = await setup(Array(8000).fill(128));
  app.editor.setView(0, 100);
  run('movePlayhead', { to: 90 });

  run('skipForward');
  assert.ok(state.view[0] <= 890 && state.view[1] >= 890);
  assert.equal(state.view[1] - state.view[0], 100);
});

test('stepping during playback carries on from the new place', async () => {
  const { app, run } = await setup(Array(8000).fill(128));
  run('togglePlay');

  run('skipForward');
  assert.deepEqual([app.played, app.player.playing()], [[800, 8000], true]);
});

test('the view can be moved, fitted to the selection and reset', async () => {
  const { run, canRun, state } = await setup(Array(1000).fill(128));
  assert.equal(canRun('showAll'), false, 'already showing everything');

  run('select', { from: 400, to: 600 });
  run('zoomToSelection');
  assert.deepEqual(state.view, [390, 610], 'with a small margin');

  run('pan', { by: .5 });
  assert.deepEqual(state.view, [500, 720]);

  run('showAll');
  assert.deepEqual(state.view, [0, 1000]);

  run('zoom', { at: 0, factor: .5 });
  assert.deepEqual(state.view, [0, 500]);
});

test('problems with files, memory and playback are explained', async () => {
  const { app, run } = await setup();
  const said = () => app.says.at(-1);

  await run('openFile', { file: { name: 'gone.wav', arrayBuffer: async () => { throw Error('NotFoundError'); } } });
  assert.deepEqual(said(), ['Couldn’t open gone.wav. The file couldn’t be read.', true]);

  app.player.play = async () => { throw Error('No audio device.'); };
  await run('togglePlay');
  assert.deepEqual(said(), ['Couldn’t play this audio. No audio device. You can still trim and save it.', true]);

  app.download = () => { throw new RangeError('Invalid array length'); };
  run('save');
  assert.deepEqual(said(), ['Couldn’t save. It’s too large for this browser’s memory.', true]);
});
