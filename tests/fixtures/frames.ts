/**
 * An about:blank frame whose editor is built from the parent page, the way
 * TinyMCE and CKEditor 4 build theirs (FLD-10). No address of its own: it
 * belongs to this page's origin.
 */
const frame = document.getElementById('blank');
const doc = frame instanceof HTMLIFrameElement ? frame.contentDocument : null;
if (doc) {
  const editor = doc.createElement('div');
  editor.id = 'blank-editor';
  editor.contentEditable = 'true';
  editor.setAttribute('style', 'min-height: 80px; border: 1px solid #888; padding: 8px');
  editor.textContent = 'Their going to the blank frame.';
  doc.body.append(editor);
}
