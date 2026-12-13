// Shows the current state on the page. Reads state, never changes it.
//
// The jobs are kept apart because playback needs only the first two on every frame:
//   paint           redraws the waveform canvas
//   updateClock     shows the playhead's position as a time
//   updateControls  updates the text, time fields and buttons

import * as Wav from './wav.js';
import * as Draw from './draw.js';

// elements comes from elements.js.
export function create(elements) {
  const { canvas } = elements, g = canvas.getContext('2d');

  // The colors live in styles.css as variables with a light and a dark version, but a canvas can't read
  // those. So set each one on a hidden element and ask the browser what it works out to.
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  const color = name => { probe.style.color = `var(--${name})`; return getComputedStyle(probe).color; };

  function paint(state) {
    // A canvas has two sizes: the space it takes up on the page, and the number of pixels it holds.
    // On high-resolution screens it needs more pixels than its page size, or it looks blurry.
    // Setting either dimension also wipes the canvas, so only do it when the size has changed.
    const width = canvas.clientWidth, height = canvas.clientHeight, dpr = devicePixelRatio || 1;
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }

    // Scale everything up to match, so the drawing code can think in page pixels.
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    Draw.render(g, {
      width, height, rate: state.wav.rate, frames: state.frames,
      view: state.view, sel: state.sel, head: state.head,
      font: getComputedStyle(canvas).fontFamily, // the same typeface as the rest of the page
      channels: state.samples.map((samples, c) => ({ samples, peaks: state.peaks[c] })),
      colors: {
        accent: color('accent'), waveOff: color('wave-off'), line: color('line'),
        select: color('select'), muted: color('muted'), playhead: color('playhead'),
      },
      toX: Draw.scale(state.view, width).toX,
    });
  }

  // Elapsed time counts from the start of the file, like the ruler, and not from the selection.
  function updateClock({ head, wav }) {
    elements.elapsed.textContent = Wav.formatTime(head, wav.rate);
  }

  function updateControls(editor, canRun, playing) {
    const { state } = editor, { wav, sel } = state;
    const time = frame => Wav.formatTime(frame, wav.rate);

    elements.dropZone.hidden = true;
    elements.editorPanel.hidden = false;

    elements.fileName.textContent = state.fileName;
    elements.format.textContent = [
      `${wav.rate / 1000} kHz`, `${wav.bits}-bit${wav.code === 3 ? ' float' : ''}`,
      ['mono', 'stereo'][wav.channels - 1] || `${wav.channels} channels`,
    ].join(' · ');
    elements.total.textContent = time(state.frames);

    // Leave a field alone while someone is typing in it.
    if (document.activeElement !== elements.start) elements.start.value = time(sel[0]);
    if (document.activeElement !== elements.end) elements.end.value = time(sel[1]);
    elements.selectionLength.textContent = time(sel[1] - sel[0]) + ' long';

    // Buttons name their command in the HTML, for example data-command="undo".
    for (const b of elements.commandButtons) b.disabled = !canRun(b.dataset.command);

    // aria-pressed tells screen readers that this is an on/off button. The styling follows it too.
    elements.snapButton.setAttribute('aria-pressed', state.snap);

    // These buttons say what they will do right now.
    elements.playIcon.setAttribute('href', playing ? '#icon-pause' : '#icon-play');
    elements.playButton.setAttribute('aria-label', playing ? 'Pause' : 'Play'); // it has no visible text
    elements.playButton.title = playing ? 'Pause' : 'Play from the playhead';

    // Stop rather than Pause, because this one always starts again from the beginning of the selection.
    const playingSelection = playing && state.playScope === 'selection';
    elements.playSelectionIcon.setAttribute('href', playingSelection ? '#icon-stop' : '#icon-play');
    elements.playSelectionLabel.textContent = playingSelection ? 'Stop' : 'Play selection';

    elements.saveLabel.textContent = editor.allSelected() ? 'Save WAV' : 'Save selection';
  }

  return {
    paint, updateClock, updateControls,

    say(message, isError) {
      elements.status.textContent = message;
      elements.status.className = isError ? 'error' : '';
    },
  };
}
