/**
 * Editors inside shadow roots (FLD-09): an open root with a contenteditable
 * and a textarea, and a closed root Nib can't see into, which it skips.
 * Built with DOM calls only.
 */
function editor(id: string, text: string): HTMLDivElement {
  const el = document.createElement('div');
  el.id = id;
  el.contentEditable = 'true';
  const p = document.createElement('p');
  p.textContent = text;
  el.append(p);
  return el;
}

function styled(root: ShadowRoot): void {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    '[contenteditable], textarea { display: block; border: 1px solid #888; padding: 8px; ' +
      'min-height: 60px; margin: 8px 0; font: 16px/1.5 system-ui, sans-serif; width: 90%; }',
  );
  root.adoptedStyleSheets = [sheet];
}

const open = document.getElementById('open-host')?.attachShadow({ mode: 'open' });
if (open) {
  styled(open);
  const area = document.createElement('textarea');
  area.id = 'shadow-ta';
  area.rows = 3;
  area.value = 'Their going home in the shadow.';
  open.append(editor('shadow-editor', 'i has a apple in the shadow.'), area);
}

const closed = document.getElementById('closed-host')?.attachShadow({ mode: 'closed' });
if (closed) {
  styled(closed);
  closed.append(editor('closed-editor', 'Private text in a closed root.'));
}
