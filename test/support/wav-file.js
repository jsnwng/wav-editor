// Makes small WAV files for tests.

import { Wav } from '../../js/wav-editor/index.js';

// 8-bit audio, so in mono one byte is one frame and results are easy to read. 128 is silence.
// Returns just enough of a browser File for the app to open it.
export function wavFile(name, data, { rate = 8000, channels = 1 } = {}) {
  // The "fmt " chunk: code, channels, rate, bytes per second, bytes per frame, bits per sample.
  const fmt = new DataView(new ArrayBuffer(16));
  [[0, 1], [2, channels], [12, channels], [14, 8]].forEach(([o, n]) => fmt.setUint16(o, n, true));
  fmt.setUint32(4, rate, true);
  fmt.setUint32(8, rate * channels, true);

  const format = { fmt: new Uint8Array(fmt.buffer), info: [], code: 1, align: channels };
  const file = Wav.buildWav(format, Uint8Array.from(data));

  return { name, arrayBuffer: async () => file.buffer };
}
