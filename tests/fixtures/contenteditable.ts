// Counts native input events (APL-09) and lets tests remove the compose window (RWR-15).
const counter = document.getElementById('inputs');
let seen = 0;
document.addEventListener('input', () => {
  seen += 1;
  if (counter) counter.textContent = String(seen);
});
document.getElementById('close-compose')?.addEventListener('click', () => {
  document.getElementById('compose')?.remove();
});
