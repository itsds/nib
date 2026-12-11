/**
 * A canvas editor, built like Google Docs (Phase 6d, CLP-*): the text is
 * drawn on a `<canvas>`, so there is none in the page's DOM; keys go to a
 * hidden same-origin frame whose body is editable; the editor keeps its own
 * selection and does its own copy, cut and paste through the clipboard
 * events. Nib can read none of it, and must not try: the tests copy here
 * with Ctrl+C, paste into Nib's panel, and paste the rewrite back with Ctrl+V.
 *
 * `#model` shows the text and the selection for the tests. `#events` counts
 * the clipboard, input and key events that reached this page's document from
 * outside the editor, as a canvas editor listening on its document would see
 * them (Figma does): Nib's panel must keep them all (CLP-10).
 */

const INITIAL = 'i has a apple. Teh meeting is tomorow.';

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`canvas editor fixture: #${id} missing`);
  return found;
}

const canvas = element('page', HTMLCanvasElement);
const modelOut = element('model', HTMLPreElement);
const eventsOut = element('events', HTMLOutputElement);
const context = canvas.getContext('2d');
if (!context) throw new Error('canvas editor fixture: no 2d context');
const ctx2d: CanvasRenderingContext2D = context;

let text = INITIAL;
let start = 0;
let end = 0;
let pastes = 0;
const pageEvents: Record<string, number> = {
  paste: 0,
  copy: 0,
  cut: 0,
  beforeinput: 0,
  input: 0,
  keydown: 0,
};

// The hidden frame that takes the keys, like Docs' "texteventtarget" iframe.
const frame = document.createElement('iframe');
frame.id = 'input-frame';
frame.title = 'Document input';
frame.tabIndex = -1;
document.body.append(frame);
const doc = frame.contentDocument;
if (!doc) throw new Error('canvas editor fixture: no frame document');
const frameDoc: Document = doc;
frameDoc.open();
frameDoc.close();
const editable = frameDoc.body;
editable.contentEditable = 'true';
editable.spellcheck = false;

function selected(): string {
  return text.slice(Math.min(start, end), Math.max(start, end));
}

function replaceSelection(insert: string): void {
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  text = text.slice(0, from) + insert + text.slice(to);
  start = end = from + insert.length;
  update();
}

/**
 * Docs keeps the selected text in its hidden frame, selected there, so the
 * browser's own copy has something to copy. The editor still sets the data.
 */
function mirror(): void {
  editable.textContent = selected() || '​';
  const range = frameDoc.createRange();
  range.selectNodeContents(editable);
  const selection = frameDoc.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function draw(): void {
  ctx2d.clearRect(0, 0, canvas.width, canvas.height);
  ctx2d.font = '16px sans-serif';
  ctx2d.textBaseline = 'top';
  const x0 = 12;
  const lineHeight = 24;
  const lines = text.split('\n');
  let offset = 0;
  lines.forEach((line, row) => {
    const y = 12 + row * lineHeight;
    const from = Math.max(Math.min(start, end) - offset, 0);
    const to = Math.min(Math.max(start, end) - offset, line.length);
    if (to > from) {
      const left = x0 + ctx2d.measureText(line.slice(0, from)).width;
      const width = ctx2d.measureText(line.slice(from, to)).width;
      ctx2d.fillStyle = '#c6dafc';
      ctx2d.fillRect(left, y - 2, width, lineHeight - 2);
    }
    ctx2d.fillStyle = '#202124';
    ctx2d.fillText(line, x0, y);
    if (start === end && end >= offset && end <= offset + line.length) {
      const caret = x0 + ctx2d.measureText(line.slice(0, end - offset)).width;
      ctx2d.fillRect(caret, y - 2, 1, lineHeight - 2);
    }
    offset += line.length + 1;
  });
}

function update(): void {
  modelOut.textContent = text;
  modelOut.dataset.start = String(Math.min(start, end));
  modelOut.dataset.end = String(Math.max(start, end));
  modelOut.dataset.pastes = String(pastes);
  mirror();
  draw();
}

function focusEditor(): void {
  frame.contentWindow?.focus();
  editable.focus();
}

canvas.addEventListener('mousedown', (event) => {
  event.preventDefault();
  start = end = text.length;
  focusEditor();
  update();
});

frameDoc.addEventListener('keydown', (event) => {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    start = 0;
    end = text.length;
    update();
    return;
  }
  // Copy, cut and paste: the browser fires the clipboard events below.
  if (mod && ['c', 'x', 'v'].includes(event.key.toLowerCase())) return;
  if (mod) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    end = Math.min(Math.max(end + step, 0), text.length);
    if (!event.shiftKey) start = end;
    update();
    return;
  }
  if (event.key === 'Backspace') {
    event.preventDefault();
    if (start === end) start = Math.max(end - 1, 0);
    replaceSelection('');
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    replaceSelection('\n');
    return;
  }
  if (event.key.length === 1) {
    event.preventDefault();
    replaceSelection(event.key);
  }
});

// The frame's own DOM never changes from typing: the editor draws instead.
frameDoc.addEventListener('beforeinput', (event) => event.preventDefault());

frameDoc.addEventListener('copy', (event) => {
  event.preventDefault();
  event.clipboardData?.setData('text/plain', selected());
});

frameDoc.addEventListener('cut', (event) => {
  event.preventDefault();
  event.clipboardData?.setData('text/plain', selected());
  replaceSelection('');
});

frameDoc.addEventListener('paste', (event) => {
  event.preventDefault();
  const pasted = event.clipboardData?.getData('text/plain') ?? '';
  pastes += 1;
  replaceSelection(pasted.replace(/\r\n?/g, '\n'));
});

// What reaches the page's own document from outside the editor (CLP-10).
for (const type of Object.keys(pageEvents)) {
  document.addEventListener(type, () => {
    pageEvents[type] = (pageEvents[type] ?? 0) + 1;
    eventsOut.textContent = JSON.stringify(pageEvents);
  });
}
eventsOut.textContent = JSON.stringify(pageEvents);

// For the tests: a long document (CLP-05) without typing 20,000 characters.
Object.assign(window, {
  canvasEditor: {
    setText(value: string) {
      text = value;
      start = end = value.length;
      update();
    },
  },
});

update();
focusEditor();
