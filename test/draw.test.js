// The geometry shared with input, then what each layer draws.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Wav, Draw } from '../js/wav-editor/index.js';
import { fakePen } from './support/browser.js';

test('scale maps the visible range to the width and back', () => {
  const { toX, toFrame } = Draw.scale([1000, 3000], 500);
  assert.deepEqual([toX(1000), toX(2000), toX(3000)], [0, 250, 500]);
  assert.deepEqual([0, 250, 500].map(toFrame), [1000, 2000, 3000]);
});

test('gripAt finds the nearest edge within reach', () => {
  const at = x => Draw.gripAt(x, [100, 200], f => f);
  assert.deepEqual([91, 100, 109].map(at), [0, 0, 0]);
  assert.deepEqual([191, 200, 209].map(at), [1, 1, 1]);
  assert.deepEqual([90, 150, 210].map(at), [-1, -1, -1]);
});

test('ruler labels stay readable at every zoom level', () => {
  assert.equal(Draw.rulerStep(6, 768), 1);
  assert.equal(Draw.rulerStep(1e6, 100), 7200);
  assert.equal(Draw.rulerLabel(75, 1), '1:15');
  assert.equal(Draw.rulerLabel(3.5, .5), '0:03.5');
  assert.equal(Draw.rulerLabel(.002, .002), '0:00.002');
});

test('minMax gives the same answer from samples and from peaks', () => {
  const a = Float32Array.from({ length: Wav.BLOCK * 4 }, (_, i) => Math.sin(i / 50) * i / 1024);
  const peaks = Wav.makePeaks(a);
  assert.deepEqual(Wav.minMax(a, peaks, 0, a.length), [Math.min(...a), Math.max(...a)]);
  assert.deepEqual(Wav.minMax(a, peaks, 3, 40), [Math.min(...a.slice(3, 40)), Math.max(...a.slice(3, 40))]);
});

test('snap lands exactly on a nearby marker, but not on a distant or hidden one', () => {
  const view = [1000, 11000], width = 100; // 100 frames per pixel
  const at = (x, marker) => Draw.snap(x, marker, view, width);

  assert.equal(at(50, 6037), 6037);
  assert.equal(at(43, 6037), 6037);
  assert.equal(at(58, 6037), 6037);
  assert.equal(at(30, 6037), 4000);
  assert.equal(at(70, 6037), 8000);
  assert.equal(at(0, 900), 1000, 'the marker is just left of the view');
});

test('the playhead is grabbed by its triangles, not by its line', () => {
  const at = (x, y) => Draw.onPlayheadHandle(x, y, 100, f => f, 280);

  assert.deepEqual([at(100, 5), at(91, 5), at(109, 5)], [true, true, true]);
  assert.deepEqual([at(100, 275), at(91, 275), at(109, 275)], [true, true, true]);
  assert.deepEqual([at(100, 30), at(100, 140), at(100, 250)], [false, false, false], 'the line between them');
  assert.deepEqual([at(85, 5), at(115, 275)], [false, false], 'too far sideways');
});

/* ---------- Layers ---------- */

// Draws 200 frames on a 200 pixel wide canvas, so x positions and frames match. The first half of the
// sound is silent and the second half is at full volume.
function draw(changes = {}) {
  const samples = Float32Array.from({ length: 200 }, (_, i) => i < 100 ? 0 : i % 2 ? 1 : -1);
  const scene = {
    width: 200, height: 222, rate: 100, frames: 200, view: [0, 200], sel: [50, 150], head: 120,
    channels: [{ samples, peaks: Wav.makePeaks(samples) }],
    colors: { accent: 'accent', waveOff: 'waveOff', line: 'line', select: 'select', muted: 'muted', playhead: 'playhead' },
    ...changes,
  };

  const pen = fakePen();
  Draw.render(pen, { ...scene, toX: Draw.scale(scene.view, scene.width).toX });

  return { pen, drawn: color => pen.rects.filter(r => r.color === color) };
}

test('the waveform has one bar per pixel, colored by the selection, and louder is taller', () => {
  const { drawn } = draw();
  const bars = color => drawn(color).filter(r => r.width === 1);

  assert.deepEqual([bars('accent').length, bars('waveOff').length], [100, 100]);
  assert.equal(bars('accent')[0].x, 50);

  // The lane is 200 pixels high, and full volume takes up 45% of that each way.
  assert.deepEqual([bars('accent')[0].height, bars('accent').at(-1).height], [1, 180]);
});

test('each channel gets its own lane', () => {
  const samples = new Float32Array(200), channel = { samples, peaks: Wav.makePeaks(samples) };
  const middles = channels => new Set(draw({ channels }).drawn('waveOff').map(r => r.y));

  assert.deepEqual([...middles([channel])], [122]);
  assert.deepEqual([...middles([channel, channel])], [72, 172]);
});

test('the selection is shaded, with a line and a tab at each edge', () => {
  const { drawn } = draw();
  assert.deepEqual(drawn('select'), [{ x: 50, y: 22, width: 100, height: 200, color: 'select' }]);

  // Both tabs point into the selection.
  const tabs = drawn('accent').filter(r => r.width === 9);
  assert.deepEqual(tabs.map(r => r.x), [50, 141]);
});

test('both playhead triangles have their tip on the line', () => {
  const { pen, drawn } = draw();
  assert.deepEqual(drawn('playhead'), [{ x: 119, y: 0, width: 2, height: 222, color: 'playhead' }]);

  assert.deepEqual(pen.shapes.map(shape => shape.points), [
    [[113, 0], [127, 0], [120, 11]],
    [[113, 222], [127, 222], [120, 211]],
  ]);
});

test('the playhead line stays visible at both ends of the canvas', () => {
  const lineAt = head => draw({ head }).drawn('playhead')[0].x;

  assert.deepEqual([lineAt(0), lineAt(200)], [0, 198]);
});

test('selection edges stay visible at both ends of the canvas', () => {
  const lines = draw({ sel: [0, 200] }).drawn('accent').filter(r => r.width === 2);

  assert.deepEqual(lines.map(r => r.x), [0, 198]);
});

test('a playhead or edge outside the view isn’t drawn', () => {
  const { pen, drawn } = draw({ view: [160, 200], head: 120 });

  assert.deepEqual([drawn('playhead').length, pen.shapes.length, drawn('accent').length], [0, 0, 0]);
});

test('the ruler labels whole steps in view', () => {
  assert.deepEqual(draw().pen.texts.map(t => [t.text, t.x]), [['0:00', 4], ['0:01', 104], ['0:02', 204]]);
});
