// Everything the user can do, as commands. Buttons, keys and gestures all go through run().
//
// This is the command pattern: each action is an object that knows how to do its job and, for edits,
// how to reverse it. That gives undo, disabled buttons and error messages one shared home, instead
// of repeating them in every click handler.
//
// A command is { execute, undo?, enabled?, failed? }
//   undo:    present only on edits to the audio. These are the commands that enter the history.
//   enabled: whether the command can run now. Also decides if its button is disabled.
//   failed:  turns a reason into the message shown when execute or undo throws.

import * as Wav from './wav.js';

// Everything commands need from outside is passed in, so tests can swap in stand-ins:
//   editor    the state and the operations on it (state.js)
//   player    playback (player.js)
//   say       shows a status message; pass true as the second argument for an error
//   confirm   asks a yes or no question
//   download  hands a finished file to the user
//   changed   called after every command, so the screen can catch up
export function create(app) {
  const { editor, player, say } = app, { state } = editor;

  // Edits that can be undone, newest last.
  const history = [];

  // Whether playback should carry on once the playhead being dragged is dropped.
  let resume = false;

  // Counts attempts to open a file, so a slow one can tell that a newer one has started.
  let opening = 0;

  // Builds an edit command. It replaces the audio and remembers what it replaced.
  // Keeping the old bytes is cheaper than it sounds: a trim only makes a new view of the same memory.
  // `makeBytes` is a function so that the work happens when the command runs, not when it is created.
  function edit(makeBytes, message) {
    let before;

    return {
      enabled: () => !editor.allSelected(),
      execute() {
        // setAudio can run out of memory. It runs before anything else changes, so a failure is harmless.
        const { bytes, sel, head, dirty } = state;
        editor.setAudio(makeBytes());
        before = { bytes, sel, head, dirty };

        state.dirty = true;
        player.stop();
        say(message);
      },
      undo() {
        editor.setAudio(before.bytes);
        editor.setSelection(...before.sel);
        state.head = before.head;
        state.dirty = before.dirty;

        player.stop();
      },
      failed: reason => `Couldn’t make that edit. ${reason}`,
    };
  }

  // Playback was started for the old selection, so it stops when the selection changes.
  const select = (a, b) => { player.stop(); editor.setSelection(a, b); };

  // The selection is stored in frames, but the audio is bytes. `align` is the number of bytes per frame.
  const selectedBytes = () => state.sel.map(frame => frame * state.wav.align);

  // Plays from a frame to the end of the file, or to the end of the selection.
  function play(scope, from) {
    state.playScope = scope;
    return player.play(state.samples, state.wav.rate, from, scope === 'selection' ? state.sel[1] : state.frames);
  }

  // Carries on from the playhead after it was moved during playback. If only the selection was being
  // played and the playhead has left it, there is nothing left to play.
  function carryOn() {
    if (state.playScope === 'file' || editor.headInSelection()) return play(state.playScope, state.head);
  }

  // Trimming never depends on the sound working, so say that it can still be done.
  const playFailed = reason => `Couldn’t play this audio. ${reason} You can still trim and save it.`;

  // Moves the playhead. During playback the sound jumps there and carries on, as in most players.
  function jump(to) {
    const wasPlaying = player.playing();
    player.stop();
    state.head = Math.min(to, state.frames - 1);

    if (wasPlaying) return carryOn();
  }

  // Builds a command that moves the playhead by some milliseconds.
  function step(ms) {
    return {
      execute() {
        // A millisecond is rarely a whole number of frames: at 44.1 kHz it is 44.1. Moving between whole
        // milliseconds, instead of adding a rounded step each time, keeps the error from building up.
        const { rate } = state.wav;
        const target = Math.round(state.head / rate * 1000) + ms;
        const playing = jump(Math.max(0, Math.round(target * rate / 1000)));

        // When zoomed in, a step can leave the visible range. Scroll so the playhead is in the middle.
        const [from, to] = state.view;
        if (state.head < from || state.head > to) editor.setView(state.head - (to - from) / 2, to - from);

        return playing;
      },
      failed: playFailed,
    };
  }

  // Each entry is a function that returns a fresh command, so every edit has its own `before`.
  // Entries that need details, such as where to move to, take them as one object.
  const commands = {
    /* Edits */
    keepSelection: () => edit(() => state.bytes.subarray(...selectedBytes()), 'Kept the selection.'),
    deleteSelection: () => edit(() => Wav.removeRange(state.bytes, ...selectedBytes()), 'Deleted the selection.'),
    undo: () => ({
      enabled: () => history.length > 0,
      execute() {
        history.at(-1).undo();
        history.pop(); // only once the undo has worked
        say('Undid the last edit.');
      },
      failed: reason => `Couldn’t undo. ${reason}`,
    }),

    /* Selection and playhead */
    select: ({ from, to }) => ({ execute: () => select(from, to) }),
    selectAll: () => ({ execute: () => select(0, state.frames) }),

    // An edge stops one frame before the other instead of crossing it.
    moveStart: ({ to }) => ({ execute: () => select(Math.min(to, state.sel[1] - 1), state.sel[1]) }),
    moveEnd: ({ to }) => ({ execute: () => select(state.sel[0], Math.max(to, state.sel[0] + 1)) }),

    toggleSnap: () => ({ execute: () => { state.snap = !state.snap; } }),

    // If the playhead is past the other edge, that edge moves along with it.
    startAtPlayhead: () => ({ execute: () => select(state.head, Math.max(state.sel[1], state.head + 1)) }),

    endAtPlayhead: () => ({
      enabled: () => state.head > 0,
      execute: () => select(Math.min(state.sel[0], state.head - 1), state.head),
    }),

    movePlayhead: ({ to }) => ({ execute: () => jump(to), failed: playFailed }),

    // Small steps and larger skips, in milliseconds
    stepBack: () => step(-1),
    stepForward: () => step(1),
    skipBack: () => step(-100),
    skipForward: () => step(100),

    // Dragging moves the playhead many times a second, and restarting the sound each time would stutter.
    // So stay quiet while it moves, then carry on from where it was dropped.
    dragPlayhead: ({ to }) => ({
      execute() {
        resume ||= player.playing();
        player.stop();
        state.head = Math.min(to, state.frames - 1);
      },
    }),

    dropPlayhead: () => ({
      execute() {
        const wasPlaying = resume;
        resume = false;

        if (wasPlaying) return carryOn();
      },
      failed: playFailed,
    }),

    /* Playback */

    // Pauses whatever is playing. Otherwise plays the file from the playhead, so pressing it again resumes.
    togglePlay: () => ({
      execute: () => player.playing() ? player.stop() : play('file', state.head),
      failed: playFailed,
    }),

    // Always starts at the beginning of the selection, to check exactly what would be kept or saved.
    togglePlaySelection: () => ({
      execute: () => player.playing() && state.playScope === 'selection' ? player.stop() : play('selection', state.sel[0]),
      failed: playFailed,
    }),

    /* View */

    // at: the point to keep in place, from 0 to 1 across the view. factor: below 1 zooms in.
    zoom: ({ at, factor }) => ({ execute: () => editor.zoom(at, factor) }),

    // by: how far to move, as a share of the visible range. 1 is a whole screen.
    pan: ({ by }) => ({
      execute() {
        const length = state.view[1] - state.view[0];
        editor.setView(state.view[0] + by * length, length);
      },
    }),

    zoomToSelection: () => ({
      execute() {
        const length = state.sel[1] - state.sel[0];

        // Leave a 5% margin on each side, so both grips are visible.
        editor.setView(state.sel[0] - length * .05, length * 1.1);
      },
    }),

    showAll: () => ({ enabled: () => !editor.allVisible(), execute: () => editor.setView(0, state.frames) }),

    /* Files */
    openFile: ({ file }) => ({
      async execute() {
        if (state.dirty && !app.confirm('Open another file? Your unsaved edits will be lost.')) return;

        const turn = ++opening;
        say(`Opening ${file.name}…`);

        try {
          // Reading takes time, and another file may be dropped meanwhile. Only the newest one counts.
          const buffer = await file.arrayBuffer().catch(() => { throw Error('The file couldn’t be read.'); });
          if (turn !== opening) return; // a newer file was opened meanwhile

          const wav = Wav.parseWav(buffer);
          editor.setAudio(wav.bytes, wav);
        } catch (e) {
          if (turn === opening) throw e;
          return;
        }

        // The new audio is in place. Clear away what belonged to the old file.
        player.stop();
        state.fileName = file.name;
        state.dirty = false;
        history.length = 0;
        say('');
      },
      failed: reason => `Couldn’t open ${file.name}. ${reason}`,
    }),

    save: () => ({
      execute() {
        // Always a new name, so the original is never overwritten.
        const name = state.fileName.replace(/\.wave?$/i, '') + '-trimmed.wav';
        app.download(name, Wav.buildWav(state.wav, state.bytes.subarray(...selectedBytes())));

        // Saving only part of the audio leaves the rest unsaved.
        if (editor.allSelected()) state.dirty = false;
        say(`Sent ${name} to your browser’s downloads.`);
      },
      failed: reason => `Couldn’t save. ${reason}`,
    }),
  };

  // Nothing but opening a file makes sense until one is open.
  const usable = (name, command) => (state.wav || name === 'openFile') && (!command.enabled || command.enabled());

  function fail(command, error) {
    // Browsers report a failed allocation as a RangeError.
    const reason = error instanceof RangeError ? 'It’s too large for this browser’s memory.' : error.message;
    say(command.failed ? command.failed(reason) : reason, true);
  }

  // Runs a command by name. Commands that work in the background return a promise.
  function run(name, args) {
    const command = commands[name](args);
    if (!usable(name, command)) return;

    // An edit enters the history only if execute didn't throw.
    let result;
    try {
      result = command.execute();
      if (command.undo) history.push(command);
    } catch (e) { fail(command, e); }

    app.changed();
    return result?.then(() => app.changed(), e => { fail(command, e); app.changed(); });
  }

  return { run, canRun: name => Boolean(usable(name, commands[name]())) };
}
