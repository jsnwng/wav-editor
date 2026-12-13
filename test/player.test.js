// Playback, against a stand-in for the Web Audio API.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Player } from '../js/wav-editor/index.js';
import { fakeAudio } from './support/browser.js';

// Two channels of eight samples. These values survive being stored as Float32 exactly.
const samples = [[0, 1, 2, 3, 4, 5, 6, 7], [10, 11, 12, 13, 14, 15, 16, 17]].map(a => Float32Array.from(a));

function setup() {
  const audio = fakeAudio();
  Object.assign(globalThis, audio.globals);

  let ends = 0;
  return { audio, player: Player.create({ onEnd: () => ends++ }), ends: () => ends };
}

test('plays just the requested range, through the speakers, at the file’s rate', async () => {
  const { audio, player } = setup();
  await player.play(samples, 1000, 2, 5);

  const [node] = audio.nodes;
  assert.deepEqual(node.buffer.channels, [[2, 3, 4], [12, 13, 14]]);
  assert.deepEqual([node.buffer.length, node.buffer.numberOfChannels, node.buffer.sampleRate], [3, 2, 1000]);
  assert.deepEqual([node.target, node.started, player.playing()], ['speakers', true, true]);
});

test('the position follows the audio clock and stops at the end of the range', async () => {
  const { audio, player } = setup();
  await player.play(samples, 1000, 2, 5);
  assert.equal(player.position(), 2);

  audio.context.currentTime = .002;
  assert.equal(player.position(), 4);

  audio.context.currentTime = 1;
  assert.equal(player.position(), 5);
});

test('onEnd is called when playback finishes, but not when it is stopped', async () => {
  const { audio, player, ends } = setup();

  await player.play(samples, 1000, 0, 8);
  player.stop();
  await null; // let the stopped node report its end
  assert.deepEqual([audio.nodes[0].stopped, player.playing(), ends()], [true, false, 0]);

  await player.play(samples, 1000, 0, 8);
  audio.nodes[1].onended();
  assert.deepEqual([player.playing(), ends()], [false, 1]);
});

test('playing again replaces the current sound and reuses the audio engine', async () => {
  const { audio, player, ends } = setup();
  assert.equal(audio.contexts, 0, 'nothing is created before the first play');

  await player.play(samples, 1000, 0, 8);
  await player.play(samples, 1000, 4, 8);
  await null;

  assert.deepEqual(audio.nodes.map(node => Boolean(node.stopped)), [true, false]);
  assert.deepEqual([audio.contexts, player.playing(), ends()], [1, true, 0]);
});

test('stopping while the audio engine is still waking up cancels the sound', async () => {
  const { audio, player } = setup();
  let wake;
  audio.resume = () => new Promise(resolve => { wake = resolve; });

  const waiting = player.play(samples, 1000, 0, 8);
  player.stop();
  wake();
  await waiting;

  assert.deepEqual([audio.nodes.length, player.playing()], [0, false]);
});
