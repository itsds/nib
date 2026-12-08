import { countInputs } from './counter';

/**
 * A Gmail-style compose dock (SITE-GM-01 to 03): each window's body is a
 * `g_editable` contenteditable with your text, a Smart-Compose-style grey
 * suggestion hidden from assistive tech, a signature and a quoted reply.
 * "New message" opens another window with an animation; × closes one
 * (FLD-13). Built with DOM calls only, like the rest of the fixtures.
 */

const dock = document.getElementById('dock');
let opened = 0;

function div(className: string | null, ...children: (Node | string)[]): HTMLDivElement {
  const el = document.createElement('div');
  if (className) el.className = className;
  el.append(...children);
  return el;
}

function compose(): HTMLElement {
  opened += 1;
  const n = opened;
  const window = document.createElement('section');
  window.className = 'compose opening';
  window.id = `compose-${n}`;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = '×';
  close.setAttribute('aria-label', `Close message ${n}`);
  close.addEventListener('click', () => window.remove());
  const title = document.createElement('span');
  title.textContent = `New message ${n}`;
  const header = document.createElement('header');
  header.append(title, close);

  const body = div('Am Al editable');
  body.id = `body-${n}`;
  body.contentEditable = 'true';
  body.setAttribute('g_editable', 'true');
  body.setAttribute('role', 'textbox');
  body.setAttribute('aria-label', 'Message Body');
  body.setAttribute('aria-multiline', 'true');
  const ghost = document.createElement('span');
  ghost.className = 'ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.textContent = ' Let me know if that works for you.';
  const signature = div('gmail_signature', '-- Alex, Example Corp');
  signature.dataset.smartmail = 'gmail_signature';
  const quoted = document.createElement('blockquote');
  quoted.className = 'gmail_quote';
  quoted.textContent = 'Can we meet this week? I have a few things to go over.';
  body.append(
    div(null, 'hi sam, can we meet tomorow at 3\u00a0pm?'),
    div(null, 'I has the the agenda ready.', ghost),
    div(null, document.createElement('br')),
    signature,
    div('gmail_quote', div('gmail_attr', 'On Mon, Sam wrote:'), quoted),
  );
  window.append(header, body);
  dock?.append(window);
  // The open animation (OVL tests in Phase 3 wait for it to finish).
  requestAnimationFrame(() => requestAnimationFrame(() => window.classList.remove('opening')));
  return window;
}

countInputs();
compose();
document.getElementById('new-message')?.addEventListener('click', () => compose());
