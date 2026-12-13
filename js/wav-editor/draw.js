// Paints the waveform view.
//
// A canvas remembers pixels, not shapes, so nothing can be moved or updated once drawn. Every change
// means clearing it and painting again, back to front. To keep that manageable the picture is split
// into layers, the canvas version of components.
//
// Each layer is a function of (g, scene), where g is the canvas context. It reads the scene,
// sets every context property it relies on, and never changes app state.
//
// scene = { width, height, rate, frames, view, sel, head, channels, font, colors, toX }
//   view, sel: [start, end) in frames    head: playhead frame
//   channels:  [{ samples, peaks }]      toX:  frame -> x position

import * as Wav from './wav.js';

const RULER = 22;                         // height of the time ruler
const GRIP = { width: 9, height: 18 };    // tab at the top of each selection edge
const TRIANGLE = { width: 14, height: 11 }; // handle at each end of the playhead
const SNAP_DISTANCE = 8;                  // pixels within which a dragged grip jumps to the playhead
const LABEL_SPACING = 90;                 // minimum pixels between ruler labels
const STEPS = [.001, .002, .005, .01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200];

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/* ---------- Geometry, shared by drawing and pointer handling ---------- */

// A canvas has no elements to click, so input.js works out what is under the pointer itself. Both sides
// use the functions below, so what you see and what you can grab always line up.

// Converts between frames and x positions for the visible range.
export function scale(view, width) {
  const len = view[1] - view[0];

  return {
    toX: frame => (frame - view[0]) / len * width,
    toFrame: x => Math.round(view[0] + x / width * len),
  };
}

// Which selection edge is within reach of x: 0 for start, 1 for end, -1 for neither.
export function gripAt(x, sel, toX) {
  const d0 = Math.abs(x - toX(sel[0])), d1 = Math.abs(x - toX(sel[1]));

  return Math.min(d0, d1) > GRIP.width ? -1 : d0 < d1 ? 0 : 1;
}

// Whether a point is on one of the playhead's triangles. Only the two ends count. If the whole line could
// be grabbed, it would get in the way of a selection edge at the same spot.
export function onPlayheadHandle(x, y, head, toX, height) {
  const atAnEnd = y < RULER || y > height - RULER;

  return atAnEnd && Math.abs(x - toX(head)) <= TRIANGLE.width / 2 + 3; // a little extra, as it's a small target
}

// The frame at x, or exactly the marker's frame if x is close to it. One pixel can cover hundreds of
// frames, so without this it would be nearly impossible to line two things up precisely.
// A marker scrolled out of view is ignored, since a jump to something invisible would look like a bug.
export function snap(x, marker, view, width) {
  const { toX, toFrame } = scale(view, width);
  const visible = marker >= view[0] && marker <= view[1];

  return visible && Math.abs(x - toX(marker)) <= SNAP_DISTANCE ? marker : toFrame(x);
}

// Seconds between ruler labels: the smallest tidy step that leaves room for the text.
export function rulerStep(seconds, width) {
  return STEPS.find(s => s >= seconds / (width / LABEL_SPACING)) || STEPS.at(-1);
}

// Shows only as many decimals as the step needs: 0:05 when zoomed out, 0:05.25 up close.
export function rulerLabel(seconds, step) {
  const places = step < .01 ? 3 : step < .1 ? 2 : step < 1 ? 1 : 0;
  const ms = Math.round(seconds * 1000);

  return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(places).padStart(places ? 3 + places : 2, '0');
}

/* ---------- Layers ---------- */

function drawSelection(g, { height, sel, colors, toX }) {
  const x = toX(sel[0]);

  g.fillStyle = colors.select;
  g.fillRect(x, RULER, toX(sel[1]) - x, height - RULER);
}

function drawRuler(g, { width, rate, view, font, colors, toX }) {
  const step = rulerStep((view[1] - view[0]) / rate, width);
  g.font = `12px ${font}`;
  g.textBaseline = 'middle';

  // Count in whole steps and multiply, starting from the first step in view. Adding the step over
  // and over would build up rounding errors.
  for (let k = Math.ceil(view[0] / rate / step); k * step * rate <= view[1]; k++) {
    const x = toX(k * step * rate);

    g.fillStyle = colors.line;
    g.fillRect(x, 0, 1, RULER);

    g.fillStyle = colors.muted;
    g.fillText(rulerLabel(k * step, step), x + 4, RULER / 2);
  }

  g.fillStyle = colors.line;
  g.fillRect(0, RULER, width, 1);
}

// One lane per channel, one vertical bar per pixel. Each bar runs from the lowest to the highest
// sample in the slice of time that pixel covers, which is why loud parts look tall.
function drawWaveform(g, { width, height, frames, view, sel, channels, colors, toX }) {
  const lane = (height - RULER) / channels.length, perPixel = (view[1] - view[0]) / width;
  const x0 = toX(sel[0]), x1 = toX(sel[1]);

  channels.forEach(({ samples, peaks }, c) => {
    // Silence sits on the middle line. `amp` is the height of a full-volume sample, with a little margin.
    const middle = RULER + lane * (c + .5), amp = lane * .45;

    for (let x = 0; x < width; x++) {
      // Each slice reaches one frame into the next, so neighboring bars touch and the line has no gaps
      // when zoomed in far enough to see individual samples.
      const a = Math.min(frames - 1, Math.floor(view[0] + x * perPixel));
      const b = clamp(Math.ceil(view[0] + (x + 1) * perPixel) + 1, a + 1, frames);
      const [lo, hi] = Wav.minMax(samples, peaks, a, b).map(v => clamp(v, -1, 1));

      g.fillStyle = x >= x0 && x < x1 ? colors.accent : colors.waveOff;

      // At least one pixel tall, so silence shows as a line instead of nothing.
      g.fillRect(x, middle - hi * amp, 1, Math.max(1, (hi - lo) * amp));
    }

    if (c) {
      g.fillStyle = colors.line;
      g.fillRect(0, RULER + lane * c, width, 1);
    }
  });
}

function drawGrips(g, { width, height, sel, colors, toX }) {
  g.fillStyle = colors.accent;

  sel.forEach((frame, edge) => {
    const x = toX(frame);
    if (x < -1 || x > width + 1) return;

    // The line is centered on the edge, but kept inside the canvas so it stays visible at either end.
    // The tab points into the selection: right from the start edge, left from the end edge.
    g.fillRect(clamp(x - 1, 0, width - 2), RULER, 2, height - RULER);
    g.fillRect(edge === 0 ? x : x - GRIP.width, RULER, GRIP.width, GRIP.height);
  });
}

function drawPlayhead(g, { width, height, head, colors, toX }) {
  const x = toX(head);
  if (x < 0 || x > width) return;

  // Keep the two-pixel line inside the canvas, and center the triangles on it.
  const middle = clamp(x, 1, width - 1), half = TRIANGLE.width / 2;

  g.fillStyle = colors.playhead;
  g.fillRect(middle - 1, 0, 2, height);

  // One triangle hangs from the top and one stands on the bottom, both with their tip on the line.
  for (const [base, tip] of [[0, TRIANGLE.height], [height, height - TRIANGLE.height]]) {
    g.beginPath();
    g.moveTo(middle - half, base);
    g.lineTo(middle + half, base);
    g.lineTo(middle, tip);
    g.fill();
  }
}

// Back to front: later layers cover earlier ones. To add one, write its function and list it here.
const LAYERS = [drawSelection, drawRuler, drawWaveform, drawGrips, drawPlayhead];

export function render(g, scene) {
  g.clearRect(0, 0, scene.width, scene.height);

  for (const layer of LAYERS) layer(g, scene);
}
