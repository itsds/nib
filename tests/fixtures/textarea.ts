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
