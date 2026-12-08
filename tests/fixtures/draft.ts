import { CompositeDecorator, ContentState, Editor, EditorState, type ContentBlock } from 'draft-js';
import 'draft-js/dist/Draft.css';
import { type ReactNode, createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { countInputs } from './counter';
import { SAMPLE_LINES } from './sample';

/**
 * Draft.js (X style), with the real library under React. Like X, an
 * @mention is styled text, not a chip. Draft.js re-renders its blocks from
 * its own state on every change (APL-13).
 */
const mentions = new CompositeDecorator([
  {
    strategy: (block: ContentBlock, found: (start: number, end: number) => void) => {
      for (const match of block.getText().matchAll(/@\w+/g)) {
        found(match.index, match.index + match[0].length);
      }
    },
    component: (props: { children: ReactNode }) =>
      h('span', { className: 'mention' }, props.children),
  },
]);

function DraftFixture() {
  const [state, setState] = useState(() =>
    EditorState.createWithContent(ContentState.createFromText(SAMPLE_LINES.join('\n')), mentions),
  );
  return h(Editor, { editorState: state, onChange: setState, placeholder: "What's happening?" });
}

countInputs();
const mount = document.getElementById('draft-host');
if (mount) createRoot(mount).render(h(DraftFixture));
