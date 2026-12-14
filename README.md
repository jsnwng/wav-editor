# WAV Editor

Trim WAV files in your browser without re-encoding them.

**[Try it: wav-editor.jsnwng.dev](https://wav-editor.jsnwng.dev/)**

**Your audio never leaves your computer.** There is no upload and no server processing your files. Opening, editing, playback and saving all happen in your browser.

![A waveform with the middle section selected, ready to save](docs/screenshot.jpg)

## Use it

1. Drop in a WAV file.
2. Drag across the waveform to select the part you want. Adjust the edges, or type exact times.
3. Click **Play selection** to hear just that part.
4. Click **Save selection**. You get a new file, and the original isn't changed.

To trim to an exact spot, put the playhead there by clicking, dragging one of its triangles, or pausing playback at the right moment, then drag an edge of the selection toward it. The edge snaps to the playhead exactly. Turn this off with the **Snap** button if it gets in the way.

You can also delete a section from the middle, zoom in by scrolling, and undo any edit.

| Key | Action |
| --- | --- |
| <kbd>Space</kbd> | Play from the playhead, or pause |
| <kbd>Shift</kbd>+<kbd>Space</kbd> | Play the selection, or stop |
| <kbd>←</kbd> / <kbd>→</kbd> | Move the playhead by 1 ms, or by 100 ms with <kbd>Shift</kbd> |
| <kbd>I</kbd> / <kbd>O</kbd> | Set the selection start / end at the playhead |
| <kbd>S</kbd> | Turn snapping on or off |
| <kbd>Ctrl</kbd>+<kbd>A</kbd> | Select everything |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | Undo |
| <kbd>↑</kbd> / <kbd>↓</kbd> in a time field | Nudge by 10 ms |

## Your audio is never sent to a server

A web server delivers the page itself, like any website. After that, the work happens on your device:

- **No uploads.** Your browser reads the file directly from your disk, and edits stay in memory.
- **No backend.** The app is only static HTML, CSS and JavaScript. There is no API, database or account.
- **No tracking.** The code has no analytics, cookies or third-party scripts.
- **A browser-enforced safeguard.** The page's content security policy blocks scripts from opening connections (`connect-src 'none'`) and forms from being submitted (`form-action 'none'`).

Check it yourself: load the page, disconnect from the internet, then open, trim and save a file. It all still works. You can also watch the Network tab in your browser's developer tools while you edit.

## Lossless

Cuts copy the original audio bytes, so the sample rate, bit depth and every remaining sample stay the same. Title and artist tags are kept.

## What it supports

- PCM WAV at 8, 16, 24 and 32 bits, and float WAV at 32 and 64 bits, with any number of channels
- Browsers with CSS `light-dark()`: Chrome and Edge 123+, Firefox 120+, Safari 17.5+

## Limits

- Compressed WAVs (such as ADPCM) and RF64 files aren't supported.
- The whole file is held in memory, so recordings of an hour or more can be slow or fail to open.
- Cuts have no fade, so cutting in the middle of a loud sound can click.
- Cue markers and other position-based metadata are dropped, because they would be wrong after a trim.

## Architecture

The app keeps two versions of the audio: the **original bytes**, which are what gets edited and saved, and a **decoded copy**, used only for drawing and playback. Nothing from the decoded copy is ever written to your file, which is why edits are lossless.

```
WAV file ── DataView ──> original bytes ── trim / delete ── DataView ──> saved WAV
                               │
                               └── DataView ──> decoded samples ──┬──> waveform (canvas)
                                                                  └──> AudioContext ──> speakers
```

### Structure: commands

Everything you can do is a command. Buttons, keys, mouse gestures and dropped files all call `run('commandName', args)`, and nothing else changes the audio or the selection in response to input.

```
input.js ── run() ──> commands.js ──> state.js ──> render loop ──> view.js ──> draw.js
                            └───────> player.js (sound)
```

- A command has an `execute` function. Edits to the audio also have `undo`, and only those enter the undo history, so selecting and zooming don't clutter it.
- A command can have an `enabled` check, which both blocks it and greys out its button. Buttons name their command in the HTML with `data-command`.
- If a command fails, for example by running out of memory, the audio stays as it was and the command never enters the history.

`main.js` starts everything in order: find the page's elements, create the state, view and player, create the commands, start the render loop, then bind input handlers last, so no event can arrive before the app is ready. The render loop checks every animation frame but only repaints when something changed or audio is playing.

To add a feature, add a command in `commands.js`, then point a button or key at it.

### Reading and writing: `DataView`

A WAV file is a series of labeled chunks holding little-endian binary numbers. [`DataView`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/DataView) reads and writes numbers of a chosen size and byte order at any position, which suits this format well. `js/wav-editor/wav.js` uses it to:

- **Parse the file.** `parseWav` walks the chunks to find the format (channels, sample rate, bit depth) and the audio data.
- **Decode samples.** `decode` turns each sample into a number from -1 to 1, using methods such as `getInt16` and `getFloat32`. There is no 24-bit method, so those samples are assembled from a 16-bit and an 8-bit read.
- **Write the new header.** `buildWav` copies the original format and the remaining audio bytes, then uses `setUint32` to fill in the new sizes.

<img src="docs/editing-pipeline.png" width="560" alt="How an edit works: the WAV reader finds the audio, the original bytes are trimmed or cut without re-encoding, and the WAV writer adds a header with the new sizes before download.">

A trim is a new view of the same bytes, with nothing copied. A delete copies the bytes on either side of the cut into a new array. Both cut on whole frames (one sample from every channel), so channels never drift out of step.

### Playback: `AudioContext`

[`AudioContext`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext) is the browser's audio engine. `js/wav-editor/player.js` uses it only to play the selection:

1. The context is created the first time you press play, because browsers restrict audio until you interact with the page.
2. The selected samples are copied into an [`AudioBuffer`](https://developer.mozilla.org/en-US/docs/Web/API/AudioBuffer) at the file's own sample rate.
3. An [`AudioBufferSourceNode`](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode) plays that buffer through your speakers.
4. The context's `currentTime` clock positions the playhead, so it follows the audio rather than a separate timer.

The browser may resample audio to match your sound device during playback. That affects only what you hear, not the saved file.

### Drawing: canvas layers

`js/wav-editor/draw.js` paints the waveform view as a stack of small functions, from back to front: selection, ruler, waveform, grips, playhead. Each one receives the canvas context and a `scene` object describing what to show, and never changes app state. When something changes, `js/wav-editor/view.js` builds a new scene and repaints everything.

A canvas has no elements to click, so drawing and pointer handling share the same geometry helpers (`scale`, `gripAt`, `onPlayheadHandle` and `snap`). That keeps the handles you see lined up with the handles you can grab.

## Development

There is no build step and nothing to install, but the page has to come from a web server, because browsers block ES modules on pages opened straight from disk. From the project folder, run one of these:

```sh
npx serve
python -m http.server 8000
```

Open the address it prints (for Python, http://localhost:8000). After editing a file, reload the page.

| File | Role |
| --- | --- |
| `js/main.js` | Creates and connects everything, runs the render loop, binds input |
| `js/wav-editor/index.js` | Lists the modules below as one package |
| `js/wav-editor/commands.js` | Every user action, plus the undo history |
| `js/wav-editor/state.js` | The state: audio, selection, visible range, playhead |
| `js/wav-editor/wav.js` | WAV parsing, writing and sample math |
| `js/wav-editor/player.js` | Playback |
| `js/wav-editor/elements.js` | Finds every page element the app uses, once |
| `js/wav-editor/view.js` | Updates the page and canvas from the state |
| `js/wav-editor/draw.js` | The waveform view, painted in layers |
| `js/wav-editor/input.js` | Turns clicks, keys and gestures into commands |

The code is native ES modules, with no globals. `index.js` only lists exports, so importing it starts nothing. `main.js` creates the live editor, and tests can create as many separate ones as they need.

Run the tests with `npm test` (Node 22 or later, nothing to install). Each module has its own test file, and `test/main.test.js` runs the whole app from opening a file to saving it. The tests use the real `index.html` with small stand-ins for browser features (`test/support/browser.js`), so they can't tell you how the page looks or sounds. Check that in a browser.

## License

[MIT](LICENSE)
