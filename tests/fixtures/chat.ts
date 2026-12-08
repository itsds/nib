/**
 * A chat composer where Enter sends and Shift+Enter starts a new line, as on
 * Slack, WhatsApp Web and Discord. Sending moves the text to the list and
 * clears the box (OVL-16: a hover card must not take Enter; TIM-09: the
 * underlines go with the text). The box sits on the window's bottom edge, so
 * a card must flip above the word (OVL-14).
 *
 * Task 3.11 adds what real apps do after you send (TIM-09, TIM-12,
 * SITE-CL-04), all from script with no input event:
 * - the Send button clears the box once the "server" answers, 400 ms later;
 * - the assistant prompt (a contenteditable box like claude.ai's) sends on
 *   Enter and is reset to an empty paragraph 300 ms later;
 * - #random changes the route with pushState and hides the #general view.
 */
const composer = document.getElementById('composer');
const list = document.getElementById('sent');
const count = document.getElementById('count');
let sent = 0;

if (composer instanceof HTMLTextAreaElement) {
  composer.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    const text = composer.value.trim();
    if (!text) return;
    const item = document.createElement('li');
    item.textContent = text;
    list?.append(item);
    composer.value = '';
    sent += 1;
    if (count) count.textContent = String(sent);
  });
}

function post(text: string): void {
  const item = document.createElement('li');
  item.textContent = text;
  list?.append(item);
  sent += 1;
  if (count) count.textContent = String(sent);
}

document.getElementById('send')?.addEventListener('click', () => {
  if (!(composer instanceof HTMLTextAreaElement)) return;
  const text = composer.value.trim();
  if (!text) return;
  setTimeout(() => {
    post(text);
    composer.value = '';
  }, 400);
});

const rich = document.getElementById('rich');
rich?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  const text = rich.textContent?.trim() ?? '';
  if (!text) return;
  setTimeout(() => {
    post(text);
    const empty = document.createElement('p');
    empty.append(document.createElement('br'));
    rich.replaceChildren(empty);
  }, 300);
});

const dock = document.getElementById('dock');
const randomView = document.getElementById('random-view');
function route(to: 'general' | 'random'): void {
  history.pushState({ to }, '', `#${to}`);
  if (dock) dock.style.display = to === 'random' ? 'none' : '';
  if (randomView) randomView.hidden = to !== 'random';
}
for (const to of ['general', 'random'] as const) {
  document.getElementById(`to-${to}`)?.addEventListener('click', (event) => {
    event.preventDefault();
    route(to);
  });
}
