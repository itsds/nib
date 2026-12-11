import { pageSupport } from '../shared/sites';

/**
 * What Nib's content script does in a frame of a canvas editor (Phase 6d):
 * Google Docs, Sheets, Slides and Drawings, Figma (`pageSupport` → `canvas`).
 * Nib can't read their text, so it reads nothing there at all (CLP-02), even
 * if the site is one of yours (CLP-12).
 *
 * - `panel`: the canvas editor's own page. Only the clipboard panel runs
 *   (`clipboard-panel.ts`): you paste your text into Nib's box.
 * - `inert`: a frame inside such a page, like the hidden frame Google Docs
 *   types into, or a canvas editor embedded in a frame. Nothing runs.
 * - `null`: any other page; Nib works as usual.
 *
 * Only addresses are read: this frame's, and its top frame's when that one
 * has the same origin (a cross-origin top can't be read and isn't needed).
 */
export type CanvasFrame = 'panel' | 'inert' | null;

interface FrameLike {
  location: { href: string };
  top: { location: { href: string } } | null;
}

export function canvasFrame(win: FrameLike = window): CanvasFrame {
  const own = pageSupport(win.location.href) === 'canvas';
  const top = win.top;
  if (!top || Object.is(top, win)) return own ? 'panel' : null;
  // A frame built with document.open(), as Docs builds its input frame, has
  // its page's address: a frame is never the panel's place (CLP-12). A canvas
  // editor embedded in another site's page runs nothing either; the hotkey
  // opens the Scratchpad in the top frame there (CLP-18).
  if (own) return 'inert';
  let topUrl: string;
  try {
    topUrl = top.location.href;
  } catch {
    // Another origin: not a frame of the canvas editor's own page.
    return null;
  }
  return pageSupport(topUrl) === 'canvas' ? 'inert' : null;
}
