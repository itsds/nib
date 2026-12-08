import tinymce from 'tinymce';
import 'tinymce/icons/default';
import 'tinymce/models/dom';
import 'tinymce/skins/content/default/content.js';
import 'tinymce/skins/ui/oxide/content.js';
import 'tinymce/skins/ui/oxide/skin.js';
import 'tinymce/themes/silver';
import { SAMPLE_LINES } from './sample';

/**
 * TinyMCE, self-hosted from npm (GPL): the editor's body lives in an
 * iframe with no address of its own (FLD-10), so Nib must run in that frame.
 */
const escape = (line: string) =>
  line
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/\u00a0/g, '&nbsp;');

void tinymce.init({
  selector: '#tiny',
  license_key: 'gpl',
  menubar: false,
  toolbar: false,
  statusbar: false,
  promotion: false,
  branding: false,
  skin_url: 'default',
  content_css: 'default',
  height: 260,
  setup: (editor) => {
    editor.on('init', () => {
      editor.setContent(SAMPLE_LINES.map((line) => `<p>${escape(line)}</p>`).join(''));
    });
  },
});
