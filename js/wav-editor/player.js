// Plays a range of decoded samples through the browser's audio engine, the Web Audio API.
//
// Web Audio connects nodes into a chain. The one here is as short as it gets:
//
//   AudioBufferSourceNode (the samples) -> context.destination (the speakers)
//
// onEnd is called when playback reaches the end by itself, but not when it is stopped.

export function create({ onEnd }) {
  // `source` is the node playing now, or null. `request` goes up on every play and stop.
  let context = null, source = null, request = 0;

  // What is playing, in frames, and when it started on the audio engine's clock.
  let from = 0, to = 0, rate = 1, startedAt = 0;

  function stop() {
    request++; // also cancels a play() that is still waiting for the audio engine
    if (!source) return;

    // Clear `source` before stopping, so the onended handler below can tell this wasn't a natural end.
    const node = source;
    source = null;
    node.stop();
  }

  async function play(samples, sampleRate, start, end) {
    stop();
    const turn = request;

    // Created on first play, because browsers keep audio off until the user does something.
    // resume() waits until the engine is running. The user may press stop or play again meanwhile,
    // and if they did, this request is out of date.
    context ??= new AudioContext();
    await context.resume();
    if (turn !== request) return;

    // Only the part being played is copied. The browser folds extra channels down to stereo.
    const buffer = new AudioBuffer({ length: end - start, numberOfChannels: samples.length, sampleRate });
    samples.forEach((s, c) => buffer.copyToChannel(s.subarray(start, end), c));

    // A source node can only be played once, so each play makes a new one.
    const node = new AudioBufferSourceNode(context, { buffer });
    node.connect(context.destination);
    node.onended = () => { if (source === node) { source = null; onEnd(); } };

    source = node; from = start; to = end; rate = sampleRate;
    startedAt = context.currentTime;
    node.start();
  }

  return {
    play, stop,

    playing: () => source !== null,

    // Worked out from the audio engine's own clock, so the playhead follows the sound.
    // Counting animation frames would drift. Only call this while playing.
    position: () => Math.min(to, from + Math.round((context.currentTime - startedAt) * rate)),
  };
}
