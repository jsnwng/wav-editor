// Turns clicks, keys, gestures and dropped files into commands. Holds no editing logic.
//
// Each handler answers one question: what did the user mean? It then passes that to run() by name,
// and commands.js decides whether it is allowed and what happens.

import * as Wav from './wav.js';
import * as Draw from './draw.js';

const KEYS = { ' ': 'togglePlay', arrowleft: 'stepBack', arrowright: 'stepForward', i: 'startAtPlayhead', o: 'endAtPlayhead', s: 'toggleSnap' };
const SHIFT_KEYS = { ' ': 'togglePlaySelection', arrowleft: 'skipBack', arrowright: 'skipForward' };
const CTRL_KEYS = { z: 'undo', a: 'selectAll' };
const NUDGE = .01;       // seconds per arrow key press in a time field
const DRAG_THRESHOLD = 3; // pixels of movement before a click becomes a drag

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Connects everything. main.js calls this last, once the rest of the app is ready.
// elements comes from elements.js, and say shows a status message.
export function bind({ run, editor, elements, say, changed }) {
  const { state } = editor;

  bindButtons(run, elements);
  bindFiles(run, elements);
  bindKeys(run);
  bindTimeField(elements.start, 0, 'moveStart');
  bindTimeField(elements.end, 1, 'moveEnd');
  bindWaveform(run, state, elements.canvas);

  // Canceling this event makes the browser ask before closing a page with unsaved edits.
  addEventListener('beforeunload', e => { if (state.dirty) e.preventDefault(); });

  // Neither of these is a command, but both make the current picture out of date.
  new ResizeObserver(changed).observe(elements.canvas);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', changed);

  // The Start and End fields work the same way. `edge` is 0 for start and 1 for end.
  function bindTimeField(field, edge, command) {
    // Show where the edge ended up, which may not be what was asked for: edges can't cross or leave the file.
    const move = frame => {
      run(command, { to: frame });
      field.value = Wav.formatTime(state.sel[edge], state.wav.rate);
    };

    field.addEventListener('change', () => {
      const frame = Wav.parseTime(field.value, state.wav.rate);
      say(frame === null ? 'Enter a time like 1:23.456 or 83.456.' : '', frame === null);

      if (frame === null) field.value = Wav.formatTime(state.sel[edge], state.wav.rate);
      else move(frame);
    });

    field.addEventListener('keydown', e => {
      if (e.key === 'Enter') field.blur();
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;

      e.preventDefault();
      move(state.sel[edge] + (e.key === 'ArrowUp' ? 1 : -1) * Math.round(state.wav.rate * NUDGE));
    });
  }
}

function bindButtons(run, { commandButtons }) {
  for (const b of commandButtons) {
    b.addEventListener('click', e => {
      run(b.dataset.command);

      // After a mouse click, give up focus so Space goes back to meaning play or pause. `detail` is 0
      // when the button was pressed from the keyboard, and then focus has to stay where it is.
      if (e.detail > 0) b.blur();
    });
  }
}

function bindFiles(run, { openButton, chooseButton, fileInput }) {
  const open = file => { if (file) run('openFile', { file }); };
  const dragging = on => document.body.classList.toggle('dragging', on);

  openButton.addEventListener('click', () => fileInput.click());
  chooseButton.addEventListener('click', () => fileInput.click());

  // Clear the field afterwards. Otherwise choosing the same file again wouldn't count as a change.
  fileInput.addEventListener('change', e => { open(e.target.files[0]); e.target.value = ''; });

  // By default a browser opens a dropped file in place of the page. Canceling dragover and drop prevents that.
  // dragleave also fires when moving between elements. Only leaving the window has no relatedTarget.
  addEventListener('dragover', e => { e.preventDefault(); dragging(true); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) dragging(false); });
  addEventListener('drop', e => { e.preventDefault(); dragging(false); open(e.dataTransfer.files[0]); });
}

function bindKeys(run) {
  addEventListener('keydown', e => {
    // Leave typing alone, along with Alt shortcuts, which belong to the browser.
    if (e.target.matches('input') || e.altKey) return;
    if (e.key === ' ' && e.target.matches('button')) return; // Space presses a focused button

    // Keys with no Shift version of their own do the same thing with or without it.
    const key = e.key.toLowerCase();
    const command = e.ctrlKey || e.metaKey ? CTRL_KEYS[key] : e.shiftKey && SHIFT_KEYS[key] || KEYS[key];
    if (!command) return;

    e.preventDefault();
    run(command);
  });
}

// What a press on the waveform means depends on where it starts and whether it moves:
//   on a playhead triangle   dragging moves the playhead
//   on a grip                dragging moves that edge, snapping to the playhead if snap is on
//   elsewhere                dragging makes a new selection
//   without moving           a click, which puts the playhead there
function bindWaveform(run, state, canvas) {
  const scale = () => Draw.scale(state.view, canvas.clientWidth);
  const inside = x => clamp(x, 0, canvas.clientWidth);
  const frameAt = x => clamp(scale().toFrame(x), 0, state.frames);
  const gripAt = x => Draw.gripAt(x, state.sel, scale().toX);
  const onPlayhead = e => Draw.onPlayheadHandle(e.offsetX, e.offsetY, state.head, scale().toX, canvas.clientHeight);

  // Where a dragged grip should go: to the pointer, or to the playhead if that is close and snap is on.
  const snapAt = x => state.snap ? clamp(Draw.snap(x, state.head, state.view, canvas.clientWidth), 0, state.frames) : frameAt(x);

  // Works out what a press would do: { move: called with x while dragging, click?, drop? }
  function gestureAt(e) {
    const click = () => run('movePlayhead', { to: frameAt(e.offsetX) });

    if (onPlayhead(e)) {
      // The triangle is rarely grabbed dead center. Keep that offset, so it doesn't jump to the pointer.
      const offset = scale().toX(state.head) - e.offsetX;

      return {
        move: x => run('dragPlayhead', { to: frameAt(inside(x + offset)) }),
        drop: () => run('dropPlayhead'),
      };
    }

    const edge = gripAt(e.offsetX);

    if (edge >= 0) {
      // The opposite edge stays put.
      const anchor = state.sel[1 - edge];
      return { click, move: x => run('select', { from: anchor, to: snapAt(inside(x)) }) };
    }

    const anchor = frameAt(e.offsetX);
    return { click, move: x => run('select', { from: anchor, to: frameAt(inside(x)) }) };
  }

  // The gesture in progress, along with where it started and whether it has become a drag.
  let drag = null;

  canvas.addEventListener('pointerdown', e => {
    if (e.button) return;

    // Finish any typing in a time field first, then keep receiving this pointer's events even if it
    // leaves the canvas, so a drag can overshoot the edge.
    document.activeElement.blur();
    canvas.setPointerCapture(e.pointerId);

    drag = { ...gestureAt(e), startX: e.offsetX, moved: false };
  });

  canvas.addEventListener('pointermove', e => {
    // Not dragging: just show a resize cursor over anything that can be dragged sideways.
    if (!drag) { canvas.style.cursor = onPlayhead(e) || gripAt(e.offsetX) >= 0 ? 'ew-resize' : 'text'; return; }

    // Hands shake a little. Ignore tiny movements so a click stays a click.
    if (!drag.moved && Math.abs(e.offsetX - drag.startX) < DRAG_THRESHOLD) return;

    drag.moved = true;
    drag.move(e.offsetX);
  });

  canvas.addEventListener('pointerup', () => {
    if (drag?.moved) drag.drop?.();
    else drag?.click?.();
    drag = null;
  });

  // The browser can take over a gesture, for example when a touch turns into something else.
  canvas.addEventListener('pointercancel', () => {
    if (drag?.moved) drag.drop?.();
    drag = null;
  });

  canvas.addEventListener('dblclick', e => { if (!onPlayhead(e)) run('selectAll'); });

  canvas.addEventListener('wheel', e => {
    e.preventDefault();

    // Sideways scrolling, or Shift and scroll, moves along. Plain scrolling zooms around the pointer.
    // Math.exp makes equal scrolls zoom by equal ratios, so scrolling up and back down returns to the
    // same zoom. The limit on deltaY stops fast wheels from jumping too far.
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) run('pan', { by: (e.deltaX || e.deltaY) / canvas.clientWidth });
    else run('zoom', { at: e.offsetX / canvas.clientWidth, factor: Math.exp(clamp(e.deltaY, -200, 200) * .002) });
    // passive: false allows preventDefault above, which stops the page itself from scrolling.
  }, { passive: false });
}
