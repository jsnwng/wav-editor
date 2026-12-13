// The file format: reading, writing, decoding, times and peaks.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Wav } from '../js/wav-editor/index.js';

const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };

const chunk = (id, body, size = body.length) =>
  Buffer.concat([Buffer.from(id), u32(size), body, Buffer.alloc(body.length & 1)]);

const riff = (...chunks) => {
  const body = Buffer.concat([Buffer.from('WAVE'), ...chunks]);
  return Buffer.concat([Buffer.from('RIFF'), u32(body.length), body]);
};

const fmt = (code, channels, rate, bits) => {
  const align = channels * bits / 8;
  return chunk('fmt ', Buffer.concat([u16(code), u16(channels), u32(rate), u32(rate * align), u16(align), u16(bits)]));
};

// A Buffer can sit inside a shared pool, so copy it into an ArrayBuffer of its own.
const parse = buf => Wav.parseWav(new Uint8Array(buf).buffer);
const audio = n => Buffer.from(Array.from({ length: n }, (_, i) => i * 37 % 251));

const formats = [[1, 1, 8], [1, 2, 16], [1, 2, 24], [1, 6, 24], [1, 1, 32], [3, 2, 32], [3, 1, 64]];
for (const [code, channels, bits] of formats) {
  test(`${bits}-bit ${code === 3 ? 'float' : 'PCM'}, ${channels} channel(s): a trim keeps bytes identical`, () => {
    const align = channels * bits / 8, data = audio(align * 101);
    const w = parse(riff(fmt(code, channels, 48000, bits), chunk('data', data)));
    assert.deepEqual([w.channels, w.rate, w.bits, w.align], [channels, 48000, bits, align]);

    const out = Buffer.from(Wav.buildWav(w, w.bytes.subarray(10 * align, 61 * align)));
    assert.equal(out.readUInt32LE(4), out.length - 8);

    const again = parse(out);
    assert.deepEqual(Buffer.from(again.fmt), Buffer.from(w.fmt));
    assert.deepEqual(Buffer.from(again.bytes), data.subarray(10 * align, 61 * align));
  });
}

test('decodes full scale, zero and sign for each sample type', () => {
  const f32 = Buffer.alloc(12), f64 = Buffer.alloc(24);
  [-1, 0, .5].forEach((x, i) => { f32.writeFloatLE(x, i * 4); f64.writeDoubleLE(x, i * 8); });

  const cases = [
    [1, 8, [0x00, 0x80, 0xC0]],
    [1, 16, [0, 0x80, 0, 0, 0, 0x40]],
    [1, 24, [0, 0, 0x80, 0, 0, 0, 0, 0, 0x40]],
    [1, 32, [0, 0, 0, 0x80, 0, 0, 0, 0, 0, 0, 0, 0x40]],
    [3, 32, f32], [3, 64, f64],
  ];

  for (const [code, bits, data] of cases) {
    const w = parse(riff(fmt(code, 1, 44100, bits), chunk('data', Buffer.from(data))));
    assert.deepEqual([...Wav.decode(w, w.bytes)[0]], [-1, 0, .5], `${bits}-bit, format ${code}`);
  }
});

test('separates interleaved channels', () => {
  const w = parse(riff(fmt(1, 2, 44100, 8), chunk('data', Buffer.from([0, 128, 0, 128]))));
  assert.deepEqual(Wav.decode(w, w.bytes).map(c => [...c]), [[-1, -1], [0, 0]]);
});

test('reads WAVE_FORMAT_EXTENSIBLE', () => {
  const base = fmt(0xFFFE, 2, 48000, 24).subarray(8);
  const guid = Buffer.from('0100000000001000800000aa00389b71', 'hex');
  const ext = chunk('fmt ', Buffer.concat([base, u16(22), u16(24), u32(3), guid]));

  const w = parse(riff(ext, chunk('data', audio(60))));
  assert.equal(w.code, 1);
  assert.equal(parse(Buffer.from(Wav.buildWav(w, w.bytes))).fmt.length, 40);
});

test('keeps tags, drops cue points, and skips odd-sized chunks', () => {
  const info = Buffer.concat([Buffer.from('INFO'), chunk('INAM', Buffer.from('Hi!\0'))]);
  const w = parse(riff(chunk('junk', Buffer.from('abc')), fmt(1, 1, 8000, 8),
    chunk('cue ', u32(0)), chunk('LIST', info), chunk('data', audio(5))));
  const out = Buffer.from(Wav.buildWav(w, w.bytes));
  assert.ok(out.includes('Hi!'));
  assert.ok(!out.includes('cue '));
  assert.equal(out.length % 2, 0);
  assert.equal(parse(out).bytes.length, 5);
});

test('float files get a fact chunk with the new length', () => {
  const w = parse(riff(fmt(3, 1, 44100, 32), chunk('data', audio(400))));
  const out = Buffer.from(Wav.buildWav(w, w.bytes.subarray(0, 40)));
  assert.equal(out.readUInt32LE(out.indexOf('fact') + 8), 10);
});

test('opens unfinished recordings and ignores a partial last frame', () => {
  const w = parse(riff(fmt(1, 2, 44100, 16), chunk('data', audio(42), 0xFFFFFFFF)));
  assert.equal(w.bytes.length, 40);
});

test('rejects files it cannot edit, with a clear message', () => {
  const data = chunk('data', audio(40));
  assert.throws(() => parse(Buffer.alloc(0)), /isn’t a WAV/);
  assert.throws(() => parse(Buffer.from('not a wav file')), /isn’t a WAV/);
  assert.throws(() => parse(Buffer.concat([Buffer.from('RF64'), Buffer.alloc(40)])), /RF64/);
  assert.throws(() => parse(riff(data)), /damaged/);
  assert.throws(() => parse(riff(fmt(1, 1, 44100, 16))), /damaged/);
  assert.throws(() => parse(riff(fmt(2, 1, 44100, 8), data)), /compressed/);
  assert.throws(() => parse(riff(fmt(1, 0, 44100, 16), data)), /compressed/);
  assert.throws(() => parse(riff(fmt(1, 1, 0, 16), data)), /compressed/);
  assert.throws(() => parse(riff(fmt(1, 1, 44100, 16), chunk('data', Buffer.alloc(0)))), /no audio/);
});

test('truncated files never crash with an unexpected error', () => {
  const whole = riff(fmt(1, 2, 44100, 16), chunk('data', audio(40)));
  for (let n = 0; n < whole.length; n++) {
    try { parse(whole.subarray(0, n)); }
    catch (e) { assert.match(e.message, /WAV/, `cut at ${n}: ${e.message}`); }
  }
});

test('removeRange joins both sides', () => {
  const b = Uint8Array.of(0, 1, 2, 3, 4, 5);
  assert.deepEqual([...Wav.removeRange(b, 2, 4)], [0, 1, 4, 5]);
  assert.deepEqual([...Wav.removeRange(b, 0, 2)], [2, 3, 4, 5]);
  assert.deepEqual([...Wav.removeRange(b, 4, 6)], [0, 1, 2, 3]);
});

test('times parse and format', () => {
  assert.equal(Wav.parseTime('1:23.456', 1000), 83456);
  assert.equal(Wav.parseTime(' 83.456 ', 1000), 83456);
  assert.equal(Wav.parseTime('1:02:03', 1), 3723);
  for (const bad of ['', 'x', '1:', '-1', '1:2:3:4']) assert.equal(Wav.parseTime(bad, 1000), null, bad);
  assert.equal(Wav.formatTime(83456, 1000), '1:23.456');
  assert.equal(Wav.formatTime(59999.9, 1000), '1:00.000');
});

test('peaks cover every sample, including a short last block', () => {
  const a = new Float32Array(Wav.BLOCK + 1);
  a[3] = -.5; a[9] = .75; a[Wav.BLOCK] = .25;
  assert.deepEqual([...Wav.makePeaks(a)], [-.5, .75, .25, .25]);
});
