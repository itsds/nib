/** Counts native input events, the way a site's own draft-save logic would see Nib's edits (APL-09). */
export function countInputs(): void {
  const counter = document.getElementById('inputs');
  let seen = 0;
  document.addEventListener('input', () => {
    seen += 1;
    if (counter) counter.textContent = String(seen);
  });
}
