// Which command each click, key, gesture and dropped file turns into.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Elements, Input, State, Wav } from '../js/wav-editor/index.js';
import { fire, installBrowser } from './support/browser.js';
import { wavFile } from './support/wav-file.js';

// One second at 1000 Hz on a canvas 1000 pixels wide, so x positions, frames and milliseconds all match.
// `run` only writes commands down. What they do is tested in commands.test.js.
async function setup() {
  const browser = installBrowser(), elements = Elements.find(), editor = State.create();
  const wav = Wav.parseWav(await wavFile('', Array(1000).fill(128), { rate: 1000 }).arrayBuffer());
  editor.setAudio(wav.bytes, wav);

  const ran = [], says = [];
  let changes = 0;
  Input.bind({
    editor, elements,
    run: (...command) => ran.push(command),
    say: (...message) => says.push(message),
    changed: () => changes++,
  });

  const { canvas } = elements, { win, page } = browser;
  const pointer = (type, x, y = 140, more = {}) => fire(canvas, 'pointer' + type, { offsetX: x, offsetY: y, button: 0, pointerId: 1, ...more });

  return {
    ...browser, elements, editor, state: editor.state, canvas, pointer, says, changes: () => changes,

    // Commands since the last time this was called.
    ran: () => ran.splice(0),

    drag(from, to, y) { pointer('down', from, y); pointer('move', to, y); pointer('up', to, y); },
    key: (key, more) => fire(win, 'keydown', { key, target: page.body, ...more }),
  };
}

/* ---------- Waveform ---------- */

test('a click moves the playhead, even if the hand shakes a little', async () => {
  const { pointer, ran } = await setup();
  pointer('down', 400);
  pointer('move', 402);
  pointer('up', 402);

  assert.deepEqual(ran(), [['movePlayhead', { to: 400 }]]);
});

test('dragging across the waveform selects, and stays inside it', async () => {
  const { drag, ran } = await setup();

  drag(400, 600);
  assert.deepEqual(ran(), [['select', { from: 400, to: 600 }]]);

  drag(400, 5000);
  assert.deepEqual(ran(), [['select', { from: 400, to: 1000 }]]);
});

test('dragging a grip moves that edge and keeps the other', async () => {
  const { editor, drag, ran } = await setup();
  editor.setSelection(300, 700);

  drag(302, 200);
  assert.deepEqual(ran(), [['select', { from: 700, to: 200 }]]);

  drag(698, 800);
  assert.deepEqual(ran(), [['select', { from: 300, to: 800 }]]);
});

test('a dragged grip snaps to the playhead only while snap is on, and a new selection never does', async () => {
  const { editor, state, drag, ran } = await setup();
  editor.setSelection(300, 700);
  state.head = 500;

  drag(300, 495);
  assert.deepEqual(ran(), [['select', { from: 700, to: 500 }]]);

  drag(400, 495);
  assert.deepEqual(ran(), [['select', { from: 400, to: 495 }]]);

  state.snap = false;
  drag(300, 495);
  assert.deepEqual(ran(), [['select', { from: 700, to: 495 }]]);
});

test('either triangle drags the playhead, without jumping to the pointer', async () => {
  const { state, drag, ran } = await setup();
  state.head = 500;

  // Grabbed 4 pixels right of center, so the playhead stays 4 pixels behind the pointer.
  for (const y of [5, 275]) {
    drag(504, 604, y);
    assert.deepEqual(ran(), [['dragPlayhead', { to: 600 }], ['dropPlayhead']]);
  }
});

test('a triangle wins over a grip at the same place, and the line between them doesn’t', async () => {
  const { editor, state, drag, ran } = await setup();
  editor.setSelection(500, 700);
  state.head = 500;

  drag(500, 600, 5);
  assert.equal(ran()[0][0], 'dragPlayhead');

  drag(500, 600, 140);
  assert.equal(ran()[0][0], 'select');
});

test('clicking a triangle leaves the playhead where it is', async () => {
  const { state, canvas, pointer, ran } = await setup();
  state.head = 500;

  pointer('down', 504, 5);
  pointer('up', 504, 5);
  fire(canvas, 'dblclick', { offsetX: 504, offsetY: 5 });
  assert.deepEqual(ran(), []);
});

test('a drag the browser takes over still drops the playhead, and then ends', async () => {
  const { state, pointer, ran } = await setup();
  state.head = 500;

  pointer('down', 500, 5);
  pointer('move', 600, 5);
  pointer('cancel', 600, 5);
  pointer('move', 700, 5);
  assert.deepEqual(ran(), [['dragPlayhead', { to: 600 }], ['dropPlayhead']]);
});

test('only the main mouse button starts a drag', async () => {
  const { pointer, ran } = await setup();
  pointer('down', 400, 140, { button: 2 });
  pointer('move', 600);
  pointer('up', 600);

  assert.deepEqual(ran(), []);
});

test('pressing on the waveform finishes typing in a time field', async () => {
  const { page, elements, pointer } = await setup();
  elements.start.focus();
  pointer('down', 400);

  assert.equal(page.activeElement, page.body);
});

test('the cursor shows what can be dragged', async () => {
  const { editor, state, canvas, pointer } = await setup();
  editor.setSelection(300, 700);
  state.head = 500;
  const cursorAt = (x, y) => { pointer('move', x, y); return canvas.style.cursor; };

  assert.deepEqual([cursorAt(300), cursorAt(500, 5), cursorAt(500, 140)], ['ew-resize', 'ew-resize', 'text']);
});

test('double-click selects everything', async () => {
  const { canvas, ran } = await setup();
  fire(canvas, 'dblclick', { offsetX: 400, offsetY: 140 });

  assert.deepEqual(ran(), [['selectAll']]);
});

test('scrolling zooms at the pointer, and sideways or with Shift moves along', async () => {
  const { canvas, ran } = await setup();
  const scroll = details => fire(canvas, 'wheel', { offsetX: 250, deltaX: 0, deltaY: 0, shiftKey: false, ...details });

  assert.equal(scroll({ deltaY: 100 }).defaultPrevented, true, 'the page itself doesn’t scroll');
  scroll({ deltaY: 9999 });
  const [[name, zoom], [, fast]] = ran();
  assert.deepEqual([name, zoom.at], ['zoom', .25]);
  assert.ok(zoom.factor > 1 && fast.factor < 1.5, 'zooms out, and fast wheels are held back');

  scroll({ deltaX: 100 });
  scroll({ deltaY: 100, shiftKey: true });
  assert.deepEqual(ran(), [['pan', { by: .1 }], ['pan', { by: .1 }]]);
});

/* ---------- Keyboard ---------- */

test('every shortcut runs its command', async () => {
  const { key, ran } = await setup();
  const shortcuts = [
    [' ', {}, 'togglePlay'], [' ', { shiftKey: true }, 'togglePlaySelection'],
    ['ArrowLeft', {}, 'stepBack'], ['ArrowLeft', { shiftKey: true }, 'skipBack'],
    ['ArrowRight', {}, 'stepForward'], ['ArrowRight', { shiftKey: true }, 'skipForward'],
    ['i', {}, 'startAtPlayhead'], ['I', { shiftKey: true }, 'startAtPlayhead'],
    ['o', {}, 'endAtPlayhead'], ['s', {}, 'toggleSnap'],
    ['z', { ctrlKey: true }, 'undo'], ['z', { metaKey: true }, 'undo'], ['a', { ctrlKey: true }, 'selectAll'],
  ];

  for (const [name, modifiers, command] of shortcuts) {
    assert.equal(key(name, modifiers).defaultPrevented, true, command);
    assert.deepEqual(ran(), [[command]]);
  }
});

test('other keys, typing, and Space on a focused button are left to the browser', async () => {
  const { key, elements, ran } = await setup();
  const ignored = [
    key('x'), key('s', { ctrlKey: true }), key('i', { altKey: true }),
    key('i', { target: elements.start }), key(' ', { target: elements.snapButton }),
  ];

  assert.deepEqual(ignored.map(e => e.defaultPrevented), Array(5).fill(false));
  assert.deepEqual(ran(), []);
});

/* ---------- Buttons and time fields ---------- */

test('each button runs its command, and gives up focus only after a mouse click', async () => {
  const { page, elements, ran } = await setup();

  for (const button of elements.commandButtons) {
    button.focus();
    fire(button, 'click', { detail: 1 });
    assert.deepEqual(ran(), [[button.dataset.command]]);
    assert.equal(page.activeElement, page.body);
  }

  elements.snapButton.focus();
  elements.snapButton.click(); // without a mouse
  assert.equal(page.activeElement, elements.snapButton);
});

test('a typed time moves the edge, and anything else is explained and put back', async () => {
  const { elements, says, ran } = await setup();

  elements.start.value = '0:00.250';
  fire(elements.start, 'change');
  assert.deepEqual(ran(), [['moveStart', { to: 250 }]]);

  elements.end.value = 'soon';
  fire(elements.end, 'change');
  assert.deepEqual(ran(), []);
  assert.equal(elements.end.value, '0:01.000');
  assert.deepEqual(says.at(-1), ['Enter a time like 1:23.456 or 83.456.', true]);
});

test('arrow keys in a time field nudge by 10 ms, and Enter finishes', async () => {
  const { page, editor, elements, ran } = await setup();
  editor.setSelection(300, 700);
  elements.end.focus();

  fire(elements.end, 'keydown', { key: 'ArrowUp' });
  fire(elements.end, 'keydown', { key: 'ArrowDown' });
  assert.deepEqual(ran(), [['moveEnd', { to: 710 }], ['moveEnd', { to: 690 }]]);

  fire(elements.end, 'keydown', { key: 'Enter' });
  assert.equal(page.activeElement, page.body);
});

/* ---------- Files and the window ---------- */

test('files open from either button or by dropping them', async () => {
  const { page, win, elements, ran } = await setup();
  const { fileInput } = elements, file = { name: 'a.wav' };

  elements.openButton.click();
  elements.chooseButton.click();
  assert.equal(fileInput.clicks, 2);

  fileInput.files = [file];
  fileInput.value = 'a.wav';
  fire(fileInput, 'change');
  assert.deepEqual(ran(), [['openFile', { file }]]);
  assert.equal(fileInput.value, '', 'so the same file can be chosen again');

  assert.equal(fire(win, 'dragover').defaultPrevented, true);
  assert.equal(page.body.classList.contains('dragging'), true);

  assert.equal(fire(win, 'drop', { dataTransfer: { files: [file] } }).defaultPrevented, true);
  assert.equal(page.body.classList.contains('dragging'), false);
  assert.deepEqual(ran(), [['openFile', { file }]]);

  fire(win, 'drop', { dataTransfer: { files: [] } }); // dropped text, for example
  assert.deepEqual(ran(), []);
});

test('the drop highlight goes away only when the pointer leaves the window', async () => {
  const { page, win, canvas } = await setup();
  fire(win, 'dragover');

  fire(win, 'dragleave', { relatedTarget: canvas });
  assert.equal(page.body.classList.contains('dragging'), true);

  fire(win, 'dragleave', { relatedTarget: null });
  assert.equal(page.body.classList.contains('dragging'), false);
});

test('leaving the page asks first only if there are unsaved edits', async () => {
  const { win, state } = await setup();
  assert.equal(fire(win, 'beforeunload').defaultPrevented, false);

  state.dirty = true;
  assert.equal(fire(win, 'beforeunload').defaultPrevented, true);
});

test('a new size or color theme repaints', async () => {
  const { canvas, observed, resize, theme, changes } = await setup();
  assert.deepEqual(observed, [canvas]);

  resize();
  fire(theme, 'change');
  assert.equal(changes(), 2);
});
