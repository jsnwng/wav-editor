// WAV parsing, writing and sample math. No DOM access, so Node can test it directly.
//
// A WAV file is a RIFF container: a 12-byte header followed by labeled chunks.
//
//   offset  bytes  contents
//   0       4      "RIFF"
//   4       4      file size minus these first 8 bytes
//   8       4      "WAVE"
//   12      ...    chunks, one after another:
//                    4 bytes  label, such as "fmt " or "data"
//                    4 bytes  body length
//                    n bytes  body, plus one padding byte if n is odd
//
// "fmt " describes the audio and "data" holds it. Every number is little-endian (smallest byte
// first), which is why the DataView calls below pass `true` as their last argument.
//
// Audio is stored in frames. A frame is one moment in time: one sample for every channel, side
// by side. In 16-bit stereo a frame is 4 bytes, laid out as left, left, right, right.
//
// The app edits the original bytes and never re-encodes them. That is what makes it lossless.

/* ---------- Reading ---------- */

// Returns the format plus views into the original bytes. Throws an Error with a user-facing message.
//
//   fmt       the raw "fmt " body, kept so it can be written back unchanged
//   info      raw tag chunks (title, artist and so on)
//   code      1 for whole-number samples (PCM), 3 for floating point
//   channels  1 for mono, 2 for stereo, and so on
//   rate      frames per second
//   align     bytes per frame
//   bits      bits per sample, as stated by the file
//   width     bytes each sample takes up
//   bytes     the audio itself
export function parseWav(arrayBuffer) {
  const v = new DataView(arrayBuffer), size = arrayBuffer.byteLength;

  // Reads the four-letter label at offset o.
  const tag = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

  // RIFF sizes are 32-bit, so they run out at 4 GB. RF64 is a variant that stores larger sizes elsewhere.
  if (size >= 12 && tag(0) === 'RF64') throw Error('This is an RF64 file (over 4 GB format), which isn’t supported.');
  if (size < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw Error('This isn’t a WAV file.');

  // Walk the chunks, keeping the ones we need and stepping over the rest.
  let fmt = null, data = null;
  const info = [];
  for (let o = 12; o + 8 <= size;) {
    const id = tag(o), body = o + 8;

    // A recorder that crashed may leave a length that runs past the end of the file. Use what is there.
    const len = Math.min(v.getUint32(o + 4, true), size - body);
    const bytes = new Uint8Array(arrayBuffer, body, len); // a view of the file, not a copy

    if (id === 'fmt ') fmt = bytes;
    else if (id === 'data' && !data) data = bytes;
    else if (id === 'LIST' && len >= 4 && tag(body) === 'INFO') info.push(bytes);

    o = body + len + (len & 1); // (len & 1) is 1 for odd lengths, which skips the padding byte
  }

  if (!fmt || fmt.length < 16 || !data) throw Error('This WAV file is damaged: its format or audio section is missing.');

  // Inside "fmt ": code at 0, channels at 2, rate at 4, bytes per second at 8 (not needed),
  // bytes per frame at 12, bits per sample at 14.
  const f = new DataView(fmt.buffer, fmt.byteOffset, fmt.length);
  let code = f.getUint16(0, true);

  // 0xFFFE means "extensible", a longer layout often used for 24-bit and surround audio.
  // The real format code is at offset 24.
  if (code === 0xFFFE && fmt.length >= 26) code = f.getUint16(24, true);

  const channels = f.getUint16(2, true), rate = f.getUint32(4, true);
  const align = f.getUint16(12, true), bits = f.getUint16(14, true);

  // Measured from the frame size instead of `bits`, because samples can be padded: 20-bit audio takes 3 bytes.
  const width = align / channels;
  const ok = (code === 1 && [1, 2, 3, 4].includes(width)) || (code === 3 && [4, 8].includes(width));
  if (!channels || !rate || !ok) throw Error('This WAV uses a compressed or unusual encoding. Only PCM and float WAVs are supported.');

  // Ignore a partial frame at the end, so every later cut lands between whole frames.
  const frames = Math.floor(data.length / align);
  if (!frames) throw Error('This WAV file contains no audio.');

  return { fmt, info, code, channels, rate, align, bits, width, bytes: data.subarray(0, frames * align) };
}

/* ---------- Writing ---------- */

// Wraps audio bytes in a new WAV file, using the format and tags of the file they came from (w).
// Cue points and other position-based chunks are left out, because a trim would make them wrong.
export function buildWav(w, bytes) {
  const chunks = [['fmt ', w.fmt]];

  // Formats other than PCM should also state their length in frames, in a "fact" chunk.
  if (w.code !== 1) chunks.push(['fact', new Uint8Array(new Uint32Array([bytes.length / w.align]).buffer)]);

  for (const i of w.info) chunks.push(['LIST', i]);
  chunks.push(['data', bytes]);

  // Add up the size first, so the whole file can be allocated once:
  // 12 bytes of header, then for each chunk 8 bytes of label and length, the body, and any padding.
  const total = chunks.reduce((n, [, b]) => n + 8 + b.length + (b.length & 1), 12);
  const out = new Uint8Array(total), v = new DataView(out.buffer);
  const put = (o, s) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); v.setUint32(4, total - 8, true); put(8, 'WAVE');

  let o = 12;
  for (const [id, b] of chunks) {
    put(o, id); v.setUint32(o + 4, b.length, true); out.set(b, o + 8);
    o += 8 + b.length + (b.length & 1); // new arrays start as zeros, so the padding is already there
  }

  return out;
}

/* ---------- Decoding, for drawing and playback only ---------- */

// Turns raw bytes into one Float32Array per channel, with samples from -1 to 1, which is what the
// Web Audio API expects. Saving never uses this copy.
export function decode(w, bytes) {
  const n = bytes.length / w.align, v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);

  // Pick the reader once, outside the loop. Whole numbers are divided by the largest negative value
  // of their size (2^15 for 16-bit, for example), so the lowest sample becomes exactly -1.
  const read = w.code === 3
    ? (w.width === 4 ? o => v.getFloat32(o, true) : o => v.getFloat64(o, true))
    : { // 8-bit is the odd one out: it is unsigned, with silence at 128 instead of 0.
        1: o => (v.getUint8(o) - 128) / 128,
        2: o => v.getInt16(o, true) / 32768,

        // DataView has no 24-bit reader. Take the low 16 bits unsigned and the top 8 bits signed,
        // so the sign is kept, then shift the top part up and join the two.
        3: o => (v.getUint16(o, true) | v.getInt8(o + 2) << 16) / 8388608,
        4: o => v.getInt32(o, true) / 2147483648 }[w.width];

  // Channels are interleaved, so start at this channel's first sample and jump a whole frame each time.
  return Array.from({ length: w.channels }, (_, c) => {
    const a = new Float32Array(n);
    for (let i = 0, o = c * w.width; i < n; i++, o += w.align) a[i] = read(o);

    return a;
  });
}

/* ---------- Peaks, for drawing quickly ---------- */

// One pixel of a zoomed-out waveform can cover thousands of samples, and only the lowest and highest
// matter for drawing it. Scanning every sample on each repaint would be slow, so makePeaks does it
// once, in blocks of this many samples.
export const BLOCK = 256;

// Returns [lowest, highest, lowest, highest, ...], one pair per block, for one channel.
export function makePeaks(a) {
  const n = Math.ceil(a.length / BLOCK), p = new Float32Array(n * 2);

  for (let b = 0; b < n; b++) {
    let lo = Infinity, hi = -Infinity;
    for (let i = b * BLOCK, e = Math.min(i + BLOCK, a.length); i < e; i++) { if (a[i] < lo) lo = a[i]; if (a[i] > hi) hi = a[i]; }

    p[b * 2] = lo; p[b * 2 + 1] = hi;
  }

  return p;
}

// Lowest and highest sample from a up to, but not including, b.
// Long ranges use the peaks. They round out to whole blocks, so the result can include a few
// neighboring samples, which is too small a difference to matter at that zoom level.
// Short ranges read the samples themselves, so close-up views are exact.
export function minMax(samples, peaks, a, b) {
  let lo = Infinity, hi = -Infinity;

  if (b - a > BLOCK * 2) {
    for (let i = Math.floor(a / BLOCK), e = Math.min(Math.ceil(b / BLOCK), peaks.length / 2); i < e; i++) {
      if (peaks[i * 2] < lo) lo = peaks[i * 2];
      if (peaks[i * 2 + 1] > hi) hi = peaks[i * 2 + 1];
    }
  } else {
    for (let i = a; i < b; i++) { if (samples[i] < lo) lo = samples[i]; if (samples[i] > hi) hi = samples[i]; }
  }

  return [lo, hi];
}

/* ---------- Editing ---------- */

// Copies everything except the bytes from a up to, but not including, b. Both must fall on frame
// boundaries, or the channels after the cut would be scrambled.
//
// There is no matching function for a trim, because bytes.subarray(a, b) already does it without copying.
export function removeRange(bytes, a, b) {
  const out = new Uint8Array(bytes.length - (b - a));

  out.set(bytes.subarray(0, a));
  out.set(bytes.subarray(b), a);

  return out;
}

/* ---------- Times ---------- */

// Frame number to text, such as 1:23.456.
export function formatTime(frame, rate) {
  // Round to whole milliseconds first. Otherwise 59.9999 seconds would show as 0:60.000, not 1:00.000.
  const ms = Math.round(frame / rate * 1000);
  return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
}

// Accepts 83.456, 1:23.456 or 1:02:03. Returns a frame number, or null if it isn't a time.
export function parseTime(text, rate) {
  const parts = text.trim().split(':');
  if (parts.length > 3 || !parts.every(p => /^(\d+\.?\d*|\.\d+)$/.test(p))) return null;

  // Each colon makes everything before it worth 60 times more: 1:02:03 is (1 * 60 + 2) * 60 + 3 seconds.
  return Math.round(parts.reduce((t, p) => t * 60 + Number(p), 0) * rate);
}
