// Starts the app: create the parts, connect them, start drawing, then accept input.
//
// Each part does one job and knows as little as it can about the rest. This file wires them together:
//
//   input -> run(command) -> state changes -> changed() -> the next frame repaints

import { Elements, State, View, Player, Commands, Input } from './wav-editor/index.js';

// 1. The page, the state, and the parts that show or play it
const elements = Elements.find();
const editor = State.create();
const view = View.create(elements);
const player = Player.create({
  // Put the playhead back at the start of what was played, ready to play again.
  onEnd() {
    const { state } = editor;
    state.head = state.playScope === 'selection' ? state.sel[0] : 0;
    changed();
  },
});

// 2. Commands, the only way input changes anything
const { run, canRun } = Commands.create({
  editor, player, changed, download,
  say: view.say,
  confirm: message => window.confirm(message),
});

// 3. Render loop. It checks every frame but only repaints when something changed.
let needsRender = true;

// Marks the screen as out of date. Ten changes before the next frame still cost only one repaint.
function changed() { needsRender = true; }

function frame() {
  const playing = player.playing();

  // The playhead is the one thing that moves without a command.
  if (playing) editor.state.head = player.position();

  if (editor.state.wav && (needsRender || playing)) {
    // During playback only the playhead and clock move, so the buttons and fields can be left alone.
    if (needsRender) view.updateControls(editor, canRun, playing);
    needsRender = false;
    view.updateClock(editor.state);
    view.paint(editor.state);
  }

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// 4. Input last, so no event can arrive before everything above is ready
Input.bind({ run, editor, elements, say: view.say, changed });

// Browsers have no direct "save this" call, so make a temporary link to the data and click it.
function download(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));

  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();

  // The link keeps the whole file in memory. Release it once the download has had time to start.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
