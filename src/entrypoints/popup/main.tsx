import { render } from 'preact';
import { App } from './App';
import panelCss from '../../content/ui/styles.css?inline';
import './style.css';

// The Scratchpad uses the same panel as pages, with the same styles.
const sheet = new CSSStyleSheet();
sheet.replaceSync(panelCss);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

/**
 * E2E builds open the popup as a tab, so the "current tab" is passed in
 * (`?tabId=`). Production builds ignore the parameter.
 */
function tabIdFromUrl(): number | null {
  if (import.meta.env.MODE !== 'e2e') return null;
  const id = Number(new URLSearchParams(location.search).get('tabId'));
  return Number.isInteger(id) && id > 0 ? id : null;
}

const root = document.getElementById('app');
if (root) render(<App tabId={tabIdFromUrl()} />, root);
