/**
 * A chat composer where Enter sends and Shift+Enter starts a new line, as on
 * Slack, WhatsApp Web and Discord. Sending moves the text to the list and
 * clears the box (OVL-16: a hover card must not take Enter; TIM-09: the
 * underlines go with the text). The box sits on the window's bottom edge, so
 * a card must flip above the word (OVL-14).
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
