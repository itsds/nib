/**
 * The layout torture fixture (docs/TESTING.md section 4): nested scroll
 * containers, a transformed parent, an animating compose window, a menu that
 * covers a field, a fixed header, a wrapping issue, a dark theme, fullscreen,
 * a long document and right-to-left text. Each editor has one "teh" per
 * paragraph for the mock engine to flag.
 */

function fill(id: string, lines: number, text: (i: number) => string): void {
  const el = document.getElementById(id);
  if (!el) return;
  for (let i = 0; i < lines; i += 1) {
    const p = document.createElement('p');
    p.textContent = text(i);
    el.append(p);
  }
}

fill('nested', 12, (i) => `Nested line ${i + 1} keeps teh words inside two scroll boxes.`);
fill('long', 120, (i) => `Paragraph ${i + 1} of a long document has teh same mistake.`);

document.getElementById('slide')?.addEventListener('click', () => {
  document.getElementById('compose')?.classList.add('sliding');
});

document.getElementById('menu-button')?.addEventListener('click', () => {
  const menu = document.getElementById('menu');
  if (menu) menu.hidden = !menu.hidden;
});

document.getElementById('fullscreen')?.addEventListener('click', () => {
  void document.getElementById('stage')?.requestFullscreen();
});
