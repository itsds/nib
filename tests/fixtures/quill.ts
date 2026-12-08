import Quill from 'quill';
import Embed from 'quill/blots/embed';
import 'quill/dist/quill.core.css';
import { countInputs } from './counter';
import { SAMPLE } from './sample';

/**
 * Quill 2 (LinkedIn, Slack and Gemini style), with the real library and a
 * mention embed (Quill wraps it in U+FEFF guards around a
 * `contenteditable="false"` node).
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
