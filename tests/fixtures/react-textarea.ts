import { createElement as h, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * React-controlled textareas. `#ta` accepts `insertText`. `#ta-strict`
 * cancels `beforeinput`, like editors that block `execCommand`, so Nib must
 * fall back to the native value setter plus an `input` event (APL-02).
 * `#state` and `#state-strict` show React's own state.
 */
function Controlled(props: { id: string; strict: boolean; initial: string }) {
  const [value, setValue] = useState(props.initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !props.strict) return undefined;
    // Typing one character works; scripted multi-character inserts are cancelled.
    const block = (event: InputEvent) => {
      if (event.inputType.startsWith('insert') && (event.data?.length ?? 2) > 1)
        event.preventDefault();
    };
    el.addEventListener('beforeinput', block);
    return () => el.removeEventListener('beforeinput', block);
  }, [props.strict]);
  return h(
    'label',
    null,
    props.strict ? 'Strict message' : 'Message',
    h('textarea', {
      id: props.id,
      ref,
      rows: 5,
      cols: 60,
      value,
      onChange: (event: { target: HTMLTextAreaElement }) => setValue(event.target.value),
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
