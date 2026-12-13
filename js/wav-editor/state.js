// The editor's state and the few operations allowed to change it. No DOM, no audio output.
//
// Positions are whole numbers of frames, not seconds, so a cut always lands exactly between two
// frames and nothing is lost to rounding. Ranges include their start but not their end, so [0, 10]
// is ten frames long and one range can begin exactly where another stops.

import * as Wav from './wav.js';

const MIN_VIEW = 64; // closest zoom, in frames
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Returns a new, empty editor. Each call is independent of the others.
export function create() {
  const state = {
    wav: null, fileName: '',
    bytes: null,               // the audio being edited, in its original encoding
    frames: 0,
    samples: [], peaks: [],    // decoded copy, for drawing and playback only
    sel: [0, 0], view: [0, 0], // [start, end) in frames
    head: 0,
    playScope: 'file',         // what is playing, or last played: 'file' or 'selection'
    dirty: false,              // has unsaved edits
    snap: true,                // whether dragged edges jump to the playhead
  };

  // Decodes before changing anything, so running out of memory leaves the state intact.
  function setAudio(bytes, wav = state.wav) {
    // Decoding is the step that can fail, so it comes first. Object.assign then updates everything at once.
    const samples = Wav.decode(wav, bytes), peaks = samples.map(Wav.makePeaks);
    const frames = bytes.length / wav.align;

    Object.assign(state, { wav, bytes, frames, samples, peaks, sel: [0, frames], view: [0, frames], head: 0 });
  }

  // Leaves the playhead alone, so it can mark a spot while the selection is adjusted around it.
  function setSelection(a, b) {
    // Dragging leftwards gives the ends in reverse order.
    if (a > b) [a, b] = [b, a];

    a = clamp(a, 0, state.frames - 1);

    // The end is at least one frame after the start, so a selection is never empty.
    state.sel = [a, clamp(b, a + 1, state.frames)];
  }

  function setView(start, length) {
    // Settle the length first, because how far the view can start depends on it.
    length = clamp(Math.round(length), Math.min(MIN_VIEW, state.frames), state.frames);
    start = clamp(Math.round(start), 0, state.frames - length);

    state.view = [start, start + length];
  }

  // Zooms while keeping the point at `at` (0 to 1 across the view) in place.
  function zoom(at, factor) {
    const length = state.view[1] - state.view[0];
    const next = clamp(length * factor, Math.min(MIN_VIEW, state.frames), state.frames);

    // The view shrinks by (length - next) frames. Taking the share `at` of that from the left side
    // keeps the frame under the pointer where it is.
    setView(state.view[0] + at * (length - next), next);
  }

  return {
    state, setAudio, setSelection, setView, zoom,

    allSelected: () => state.sel[0] === 0 && state.sel[1] === state.frames,
    allVisible: () => state.view[0] === 0 && state.view[1] === state.frames,
    headInSelection: () => state.head >= state.sel[0] && state.head < state.sel[1],
  };
}
