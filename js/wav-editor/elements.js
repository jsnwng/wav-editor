// Finds every element the app uses, once, at startup. This is the full list of what index.html must
// contain.
//
// Keeping references is safe here because the page's elements are only ever updated, never removed
// and recreated. It isn't about speed: looking up an element is almost free. The point is to have one
// list, and to fail right away with a clear message if the page and the code disagree.

const SELECTORS = {
  dropZone: '#drop',              // shown until a file is open
  editorPanel: '#editor',         // shown after that
  openButton: '#open',
  chooseButton: '#open2',
  fileInput: '#file',             // hidden; the two buttons above click it

  // The open file and its waveform
  fileName: '#name',
  format: '#format',
  canvas: '#wave',
  elapsed: '#elapsed',            // where the playhead is, as a time
  total: '#total',

  // The selection
  start: '#start',
  end: '#end',
  selectionLength: '#selLength',

  status: '#status',              // messages and errors

  // The parts of buttons that change with the state. Labels have their own element, so updating one
  // leaves the icon beside it alone.
  playIcon: '#playIcon',
  playButton: '#playButton',
  playSelectionIcon: '#playSelectionIcon',
  playSelectionLabel: '#playSelectionLabel',
  saveLabel: '#saveLabel',
  snapButton: '#snapButton',
};

// `root` is the document, except in tests.
export function find(root = document) {
  const elements = {};

  for (const [name, selector] of Object.entries(SELECTORS)) {
    elements[name] = root.querySelector(selector);
    if (!elements[name]) throw Error(`Missing element: ${selector}`);
  }

  // Every button that runs a command.
  elements.commandButtons = [...root.querySelectorAll('[data-command]')];

  return elements;
}
