import { Bold, ClassicEditor, Essentials, Paragraph } from 'ckeditor5';
import 'ckeditor5/ckeditor5.css';
import { countInputs } from './counter';
import { SAMPLE_LINES } from './sample';

/**
 * CKEditor 5's classic editor, with the real library (GPL build). Its
 * editable root is `.ck-editor__editable`; CKEditor renders that element's
 * attributes itself, so the fixture adds no id.
 */
countInputs();
const mount = document.getElementById('ck-host');
const data = SAMPLE_LINES.map((line) => {
  // CKEditor reads HTML: escape the few characters that matter.
  const text = line
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/\u00a0/g, '&nbsp;');
  return `<p>${text}</p>`;
}).join('');
if (mount) {
  void ClassicEditor.create(mount, {
    licenseKey: 'GPL',
    plugins: [Essentials, Paragraph, Bold],
    toolbar: ['bold'],
    initialData: data,
  });
}
