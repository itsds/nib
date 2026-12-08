// Counts native input events, the way a site's own draft-save logic would see Nib's edits (APL-09).
const counter = document.getElementById('inputs');
let seen = 0;
document.addEventListener('input', () => {
  seen += 1;
  if (counter) counter.textContent = String(seen);
});

// An auto-format field: it upper-cases whatever you put in, so a rewrite never
// reads back as sent. Nib must undo and leave it exactly as it was (APL-10).
const shout = document.getElementById('shout');
if (shout instanceof HTMLTextAreaElement) {
  shout.addEventListener('input', () => {
    const upper = shout.value.toUpperCase();
    if (upper !== shout.value) shout.value = upper;
  });
}

// FLD-21: like a React component whose key changes on every keystroke, this
// field is replaced by a brand-new element (same id, value and caret) each
// time you type, and the new one takes focus.
function remountOnInput(field: HTMLTextAreaElement): void {
  field.addEventListener('input', () => {
    const fresh = field.cloneNode(false) as HTMLTextAreaElement;
    fresh.value = field.value;
    const caret = field.selectionEnd;
    field.replaceWith(fresh);
    fresh.focus();
    fresh.setSelectionRange(caret, caret);
    remountOnInput(fresh);
  });
}
const remount = document.getElementById('remount');
if (remount instanceof HTMLTextAreaElement) remountOnInput(remount);

// FLD-19: more than 50,000 characters.
const long = document.getElementById('long');
if (long instanceof HTMLTextAreaElement) long.value = 'A long draft. '.repeat(4_000);
