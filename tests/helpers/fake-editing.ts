import { afterEach, beforeEach } from 'vitest';

/**
 * A fake editing engine for happy-dom, which has no `execCommand`: enough of
 * a browser's `insertText` and `undo` to drive the Applier's strategy chain.
 * Importing this file installs it around every test.
 */

export type Command = (command: string, value?: string) => boolean;

export const editing: { command: Command } = { command: () => false };
/** The `execCommand` names called in this test. */
export const calls: string[] = [];

beforeEach(() => {
  document.body.replaceChildren();
  document.getSelection()?.removeAllRanges();
  calls.length = 0;
  editing.command = () => false;
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: (name: string, _ui?: boolean, value?: string) => {
      calls.push(name);
      return editing.command(name, value);
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(document, 'execCommand');
});

export function textarea(value: string): HTMLTextAreaElement {
  const el = document.createElement('textarea');
  el.value = value;
  document.body.append(el);
  return el;
}

/** A contenteditable host built from test markup (DOMParser, never innerHTML). */
export function editable(markup: string): HTMLElement {
  const host = document.createElement('div');
  host.setAttribute('contenteditable', 'true');
  const parsed = new DOMParser().parseFromString(`<body>${markup}</body>`, 'text/html');
  host.append(...Array.from(parsed.body.childNodes));
  document.body.append(host);
  return host;
}

/** A browser-like textarea: `insertText` edits the selection and keeps an undo stack. */
export function nativeTextarea(el: HTMLTextAreaElement, transform = (text: string) => text): void {
  const undo: string[] = [];
  editing.command = (name, value) => {
    if (name === 'insertText' && value !== undefined) {
      undo.push(el.value);
      const start = el.selectionStart;
      const end = el.selectionEnd;
      el.value = el.value.slice(0, start) + transform(value) + el.value.slice(end);
      el.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: value }));
      return true;
    }
    if (name === 'undo') {
      const previous = undo.pop();
      if (previous === undefined) return false;
      el.value = previous;
      return true;
    }
    return false;
  };
}

/** A browser-like contenteditable: `insertText` replaces the selection with a text node. */
export function nativeEditable(host: HTMLElement, transform = (text: string) => text): void {
  const undo: Node[][] = [];
  editing.command = (name, value) => {
    const selection = document.getSelection();
    if (name === 'insertText' && value !== undefined && selection && selection.rangeCount > 0) {
      undo.push(Array.from(host.childNodes, (node) => node.cloneNode(true)));
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(transform(value)));
      return true;
    }
    if (name === 'undo') {
      const previous = undo.pop();
      if (!previous) return false;
      host.replaceChildren(...previous);
      return true;
    }
    return false;
  };
}
