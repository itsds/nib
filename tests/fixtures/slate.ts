import { type ReactElement, type ReactNode, createElement as h, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { type Descendant, type Element as SlateElement, createEditor } from 'slate';
import { withHistory } from 'slate-history';
import { Editable, type RenderElementProps, Slate, withReact } from 'slate-react';
import { countInputs } from './counter';
import { SAMPLE } from './sample';

/**
 * Slate (Discord style), with the real library under React: paragraphs and
 * a mention as an inline void element (`contenteditable="false"`).
 */
type Node = { type?: string; name?: string };

const paragraph = (...children: object[]) => ({ type: 'paragraph', children });
const initial = [
  paragraph({ text: SAMPLE.first }),
  paragraph({ text: SAMPLE.second }),
  paragraph(
    { text: SAMPLE.mention.before },
    { type: 'mention', name: SAMPLE.mention.name, children: [{ text: '' }] },
    { text: SAMPLE.mention.after },
  ),
  paragraph({ text: SAMPLE.rtl }),
] as unknown as Descendant[];

function renderElement({ attributes, children, element }: RenderElementProps): ReactElement {
  const node = element as unknown as Node;
  const kids = children as ReactNode;
  if (node.type === 'mention') {
    return h(
      'span',
      { ...attributes, contentEditable: false, className: 'mention' },
      node.name,
      kids,
    );
  }
  return h('p', attributes, kids);
}

function SlateFixture() {
  const editor = useMemo(() => {
    const e = withHistory(withReact(createEditor()));
    const isMention = (el: SlateElement) => (el as unknown as Node).type === 'mention';
    const { isInline, isVoid } = e;
    e.isInline = (el) => isMention(el) || isInline(el);
    e.isVoid = (el) => isMention(el) || isVoid(el);
    return e;
  }, []);
  return h(Slate, {
    editor,
    initialValue: initial,
    children: h(Editable, { id: 'slate', renderElement, placeholder: 'Message #general' }),
  });
}

countInputs();
const mount = document.getElementById('slate-host');
if (mount) createRoot(mount).render(h(SlateFixture));
