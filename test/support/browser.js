// Small stand-ins for the parts of a browser the app uses, so it can be tested in Node with nothing
// to install. They only do what the app needs. They don't lay out or draw anything, so how the page
// looks still has to be checked in a real browser.

import fs from 'node:fs';

export const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

/* ---------- Page ---------- */

class FakeElement extends EventTarget {
  constructor(page, tag, attributes = {}) {
    super();
    Object.assign(this, {
      page, tag, attributes, style: {}, textContent: '', value: '', className: '', disabled: false,
      hidden: 'hidden' in attributes,
      dataset: { command: attributes['data-command'] },
    });

    const classes = new Set();
    this.classList = { toggle: (name, on) => on ? classes.add(name) : classes.delete(name), contains: name => classes.has(name) };
  }

  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  matches(tag) { return this.tag === tag; }
  append() {}
  focus() { this.page.activeElement = this; }
  blur() { if (this.page.activeElement === this) this.page.activeElement = this.page.body; }

  // Like the real method, this counts as a click without a mouse, so `detail` is 0.
  click() { this.clicks = (this.clicks ?? 0) + 1; fire(this, 'click', { detail: 0 }); }
}

// Builds a document from the tags in index.html, so tests run against the buttons that really exist.
export function fakePage(source = html) {
  const page = { created: [] };
  const elements = [];

  for (const [, tag, rest] of source.matchAll(/<([a-z]\w*)((?:\s[^>]*)?)>/g)) {
    const attributes = {};
    for (const [, name, value] of rest.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attributes[name] = value ?? '';
    elements.push(new FakeElement(page, tag, attributes));
  }

  page.body = new FakeElement(page, 'body');
  page.activeElement = page.body;
  page.querySelector = selector => elements.find(e => '#' + e.attributes.id === selector) ?? null;
  page.querySelectorAll = () => elements.filter(e => 'data-command' in e.attributes);
  page.createElement = tag => {
    const element = new FakeElement(page, tag);
    page.created.push(element);
    return element;
  };

  // The canvas is 1000 pixels wide, so with 1000 frames in view, x positions and frames are the same.
  const canvas = page.querySelector('#wave');
  if (canvas) Object.assign(canvas, { clientWidth: 1000, clientHeight: 280, setPointerCapture() {}, getContext: () => canvas.pen ??= fakePen() });

  return page;
}

// Sends an event. `details` are the extra fields a real one would have, such as key or offsetX.
export function fire(target, type, { target: source, ...details } = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), details);

  // Key presses arrive at the window, but remember which element they were meant for.
  if (source) Object.defineProperty(event, 'target', { value: source });

  target.dispatchEvent(event);
  return event;
}

/* ---------- Canvas ---------- */

// A canvas context that writes down what it is asked to draw, along with the color at that moment.
export function fakePen() {
  const pen = { rects: [], texts: [], shapes: [], cleared: 0, fillStyle: '' };

  return Object.assign(pen, {
    clearRect() { pen.cleared++; pen.rects.length = pen.texts.length = pen.shapes.length = 0; },
    setTransform(scale) { pen.scale = scale; },
    fillRect(x, y, width, height) { pen.rects.push({ x, y, width, height, color: pen.fillStyle }); },
    fillText(text, x, y) { pen.texts.push({ text, x, y, color: pen.fillStyle }); },
    beginPath() { pen.path = []; },
    moveTo(x, y) { pen.path.push([x, y]); },
    lineTo(x, y) { pen.path.push([x, y]); },
    fill() { pen.shapes.push({ points: pen.path, color: pen.fillStyle }); },
  });
}

/* ---------- Audio ---------- */

// Stands in for the Web Audio API. Time only passes when a test changes audio.context.currentTime.
export function fakeAudio() {
  const audio = { contexts: 0, context: null, nodes: [], resume: async () => {} };

  audio.globals = {
    AudioContext: class {
      constructor() { audio.contexts++; audio.context = this; this.currentTime = 0; this.destination = 'speakers'; }
      resume() { return audio.resume(); }
    },
    AudioBuffer: class {
      constructor(options) { Object.assign(this, options, { channels: [] }); }
      copyToChannel(samples, channel) { this.channels[channel] = [...samples]; }
    },
    AudioBufferSourceNode: class {
      constructor(context, { buffer }) { this.buffer = buffer; audio.nodes.push(this); }
      connect(target) { this.target = target; }
      start() { this.started = true; }

      // A real node also reports that it ended when it is stopped, just a little later.
      stop() { this.stopped = true; queueMicrotask(() => this.onended()); }
    },
  };

  return audio;
}

/* ---------- Window ---------- */

// Puts a fake window in place of the missing browser globals. Returns handles for driving it.
export function installBrowser(page = fakePage()) {
  const win = new EventTarget(), theme = new EventTarget(), audio = fakeAudio();
  const browser = { page, win, theme, audio, frames: [], blobs: [], observed: [], answer: true, resize: null };

  Object.assign(globalThis, audio.globals, {
    window: win,
    document: page,
    devicePixelRatio: 1,
    addEventListener: win.addEventListener.bind(win),
    matchMedia: () => theme,
    getComputedStyle: element => ({ color: element.style.color, fontFamily: 'Typewriter' }),
    requestAnimationFrame: callback => browser.frames.push(callback),
    ResizeObserver: class {
      constructor(callback) { browser.resize = callback; }
      observe(element) { browser.observed.push(element); }
    },
  });
  win.confirm = () => browser.answer;

  URL.createObjectURL = blob => { browser.blobs.push(blob); return 'blob:test'; };
  URL.revokeObjectURL = () => {};

  // Runs one animation frame, like the browser does about 60 times a second.
  browser.frame = () => browser.frames.splice(0).forEach(callback => callback());

  return browser;
}
