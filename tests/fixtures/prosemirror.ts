import { baseKeymap, chainCommands, exitCode } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { DOMParser as PMDOMParser } from 'prosemirror-model';
import { schema } from 'prosemirror-schema-basic';
import { type Command, EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';

/**
 * A claude.ai / ChatGPT style editor: Enter sends and clears, Shift+Enter
 * adds a line (SITE-CL-01), Ctrl+Z undoes through ProseMirror's history.
 */
const sentList = document.getElementById('sent');

const send: Command = (state, dispatch) => {
  const text = state.doc.textBetween(0, state.doc.content.size, '\n', '\n');
  if (!text.trim()) return true;
  const item = document.createElement('li');
  item.textContent = text;
  sentList?.append(item);
  dispatch?.(state.tr.delete(0, state.doc.content.size));
  return true;
};

const hardBreak = schema.nodes.hard_break;
const insertBreak: Command = chainCommands(exitCode, (state, dispatch) => {
  if (hardBreak) dispatch?.(state.tr.replaceSelectionWith(hardBreak.create()).scrollIntoView());
  return true;
});

const initial = document.createElement('div');
for (const line of ['i has a apple. Their going to the park.', 'second paragraph has a error.']) {
  const p = document.createElement('p');
  p.textContent = line;
  initial.append(p);
}

const mount = document.getElementById('editor');
if (mount) {
  const view = new EditorView(mount, {
    state: EditorState.create({
      doc: PMDOMParser.fromSchema(schema).parse(initial),
      plugins: [
        history(),
        keymap({
          'Mod-z': undo,
          'Mod-y': redo,
          'Shift-Mod-z': redo,
          Enter: send,
          'Shift-Enter': insertBreak,
        }),
        keymap(baseKeymap),
      ],
    }),
  });
  view.dom.id = 'pm';
}
