import { describe, expect, it } from 'vitest';
import { canvasFrame } from '../../../src/content/canvas';

/** A frame at `href` whose top frame is `top` (itself when it is the top). */
function frame(href: string, top?: { href: string } | 'cross-origin') {
  const win: {
    location: { href: string };
    top: { location: { href: string } } | null;
  } = { location: { href }, top: null };
  if (top === undefined) win.top = win;
  else if (top === 'cross-origin') {
    win.top = {
      get location(): { href: string } {
        throw new DOMException('Blocked a frame with origin', 'SecurityError');
      },
    };
  } else win.top = { location: top };
  return win;
}

const DOC = 'https://docs.google.com/document/d/abc/edit';

describe('canvasFrame (Phase 6d)', () => {
  it('CLP-02: a canvas editor’s own page gets the clipboard panel only', () => {
    expect(canvasFrame(frame(DOC))).toBe('panel');
    expect(canvasFrame(frame('https://docs.google.com/spreadsheets/d/abc/edit#gid=0'))).toBe(
      'panel',
    );
    expect(canvasFrame(frame('https://www.figma.com/design/abc/Name'))).toBe('panel');
  });

  it('CLP-12: a frame inside it (Docs’ hidden text-input frame) runs nothing', () => {
    expect(canvasFrame(frame('about:blank', { href: DOC }))).toBe('inert');
    expect(canvasFrame(frame('https://docs.google.com/static/x.html', { href: DOC }))).toBe(
      'inert',
    );
  });

  it('CLP-12: other pages of the same site work as any site', () => {
    expect(canvasFrame(frame('https://docs.google.com/document/u/0/'))).toBe('panel');
    expect(canvasFrame(frame('https://docs.google.com/forms/d/abc/edit'))).toBeNull();
    expect(canvasFrame(frame('https://www.figma.com/files/recents'))).toBeNull();
    expect(canvasFrame(frame('https://mail.google.com/mail/u/0/'))).toBeNull();
  });

  it('a frame whose top is another origin is judged by its own address', () => {
    expect(canvasFrame(frame('https://site.example/editor', 'cross-origin'))).toBeNull();
    // Google Docs embedded in another site's page: it is a canvas editor itself.
    expect(canvasFrame(frame(DOC, 'cross-origin'))).toBe('panel');
    expect(canvasFrame(frame('about:blank', { href: 'https://site.example/' }))).toBeNull();
  });
});
