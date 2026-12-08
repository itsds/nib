import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * React-controlled textareas. `#ta` accepts `insertText`. `#ta-strict`
 * ignores scripted multi-character `insertText` input, like sites that filter
 * input by its type, so React puts its old value back and Nib must fall back
 * to the native value setter plus an `input` event (APL-02). `#state` and
 * `#state-strict` show React's own state.
 */
function Controlled(props: { id: string; strict: boolean; initial: string }) {
  const [value, setValue] = useState(props.initial);
  return h(
    'label',
    null,
    props.strict ? 'Strict message' : 'Message',
    h('textarea', {
      id: props.id,
      rows: 5,
      cols: 60,
      value,
      onChange: (event: { target: HTMLTextAreaElement; nativeEvent: Event }) => {
        const native = event.nativeEvent;
        // Typing one character works; a scripted multi-character insert is ignored.
        if (
          props.strict &&
          native instanceof InputEvent &&
          native.inputType === 'insertText' &&
          (native.data?.length ?? 0) > 1
        ) {
          return;
        }
        setValue(event.target.value);
      },
    }),
    h('output', { id: props.id === 'ta' ? 'state' : 'state-strict' }, value),
  );
}

function App() {
  return h(
    'div',
    null,
    h(Controlled, { id: 'ta', strict: false, initial: 'i has a apple. Their going to the park.' }),
    h(Controlled, { id: 'ta-strict', strict: true, initial: 'we was late for the meeting.' }),
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(h(App));
