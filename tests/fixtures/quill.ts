import Quill from 'quill';
import Embed from 'quill/blots/embed';
import 'quill/dist/quill.core.css';
import { countInputs } from './counter';
import { SAMPLE } from './sample';

/**
 * Quill 2 (LinkedIn, Slack and Gemini style), with the real library and a
 * mention embed (Quill wraps it in U+FEFF guards around a
 * `contenteditable="false"` node), and a Slack-style autocomplete that
 * opens when you type `:`, `@` or `#` (APL-11). Like the real ones, it
 * opens for typed input only, not for a paste.
 */
class MentionBlot extends Embed {
  static override blotName = 'mention';
  static override tagName = 'span';
  static override className = 'mention';

  static override create(value: string): HTMLElement {
    const node = super.create(value) as HTMLElement;
    node.textContent = value;
    return node;
  }

  static override value(node: HTMLElement): string {
    return node.textContent ?? '';
  }
}

countInputs();
Quill.register(MentionBlot);
const quill = new Quill('#quill-host', { modules: { toolbar: false } });
quill.root.id = 'quill';
quill.setContents([
  { insert: `${SAMPLE.first}\n${SAMPLE.second}\n${SAMPLE.mention.before}` },
  { insert: { mention: SAMPLE.mention.name } },
  { insert: `${SAMPLE.mention.after}\n${SAMPLE.rtl}\n` },
]);

/** The autocomplete: opens after typed `:`, `@` or `#`, closes on Escape or when the token ends. */
const popup = document.getElementById('quill-popup') as HTMLElement;
quill.root.addEventListener('input', (event) => {
  if (!(event instanceof InputEvent) || event.inputType !== 'insertText') return;
  // The text before the caret in its own text node: Quill's model updates later.
  const selection = document.getSelection();
  const before = selection?.anchorNode?.textContent?.slice(0, selection.anchorOffset) ?? '';
  popup.hidden = !/[:@#][^\s:@#]*$/.test(before);
});
quill.root.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') popup.hidden = true;
});
