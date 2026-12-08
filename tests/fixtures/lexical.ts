import { createEmptyHistoryState, registerHistory } from '@lexical/history';
import { registerRichText } from '@lexical/rich-text';
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  DecoratorNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
  createEditor,
} from 'lexical';
import { countInputs } from './counter';
import { SAMPLE } from './sample';

/**
 * Lexical (WhatsApp Web style), with the real library: rich text, history,
 * and a mention as a decorator node (`contenteditable="false"`).
 */
type SerializedMention = Spread<{ name: string }, SerializedLexicalNode>;

class MentionNode extends DecoratorNode<null> {
  __name: string;

  static override getType(): string {
    return 'mention';
  }

  static override clone(node: MentionNode): MentionNode {
    return new MentionNode(node.__name, node.__key);
  }

  static override importJSON(json: SerializedMention): MentionNode {
    return new MentionNode(json.name);
  }

  constructor(name: string, key?: NodeKey) {
    super(key);
    this.__name = name;
  }

  override exportJSON(): SerializedMention {
    return { ...super.exportJSON(), name: this.__name };
  }

  override createDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'mention';
    span.contentEditable = 'false';
    span.textContent = this.__name;
    return span;
  }

  override updateDOM(): boolean {
    return false;
  }

  override isInline(): boolean {
    return true;
  }

  override decorate(): null {
    return null;
  }
}

countInputs();
const root = document.getElementById('lexical');
const editor = createEditor({
  namespace: 'fixture',
  nodes: [MentionNode],
  onError: (error) => {
    throw error;
  },
});
editor.setRootElement(root);
registerRichText(editor);
registerHistory(editor, createEmptyHistoryState(), 300);
editor.update(() => {
  const body = $getRoot();
  const paragraph = (...nodes: Parameters<ReturnType<typeof $createParagraphNode>['append']>) =>
    body.append($createParagraphNode().append(...nodes));
  paragraph($createTextNode(SAMPLE.first));
  paragraph($createTextNode(SAMPLE.second));
  paragraph(
    $createTextNode(SAMPLE.mention.before),
    new MentionNode(SAMPLE.mention.name),
    $createTextNode(SAMPLE.mention.after),
  );
  paragraph($createTextNode(SAMPLE.rtl));
});
