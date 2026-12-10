import { defineContentScript } from 'wxt/utils/define-content-script';
import { canvasFrame } from '../../content/canvas';
import { startClipboardPanel } from '../../content/clipboard-panel';
import { startContent } from '../../content/main';

/**
 * Nib's content script. It is never declared in the manifest: the background
 * registers it at runtime for the sites you enable, and injects it one time
 * when you call Nib on any other site (docs/PLAN.md section 3.9, D-08).
 */
export default defineContentScript({
  matches: [],
  registration: 'runtime',
  // WXT announces a newer copy of this script with a DOM event only, never
  // window.postMessage (PLAN 3.5).
  noScriptStartedPostMessage: true,
  main(ctx) {
    // Canvas editors (Google Docs, Figma): Nib reads nothing there. Their page
    // gets only the clipboard panel, their frames nothing (Phase 6d, CLP-02).
    const canvas = canvasFrame();
    if (canvas === 'panel') startClipboardPanel(ctx);
    else if (canvas === null) startContent(ctx);
  },
});
