import { defineContentScript } from 'wxt/utils/define-content-script';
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
    startContent(ctx);
  },
});
