import { describe, expect, it } from 'vitest';
import {
  parseSiteInput,
  siteLabel,
  describeSite,
  PRESET_SITES,
  defaultFormality,
  isOriginEnabled,
  originOf,
  originPattern,
  pageSupport,
  presetFor,
} from '../../../src/shared/sites';
import { isOrigin } from '../../../src/shared/guards';

describe('sites', () => {
  it('every preset origin is a valid origin with the formality from PLAN 3.6', () => {
    for (const site of PRESET_SITES)
      for (const origin of site.origins) expect(isOrigin(origin)).toBe(true);
    expect(defaultFormality('https://mail.google.com')).toBe('neutral');
    expect(defaultFormality('https://www.linkedin.com')).toBe('formal');
    expect(defaultFormality('https://claude.ai')).toBe('casual');
    expect(defaultFormality('https://unknown.example')).toBe('neutral');
    expect(presetFor('https://outlook.live.com')?.name).toBe('Outlook (web)');
    expect(presetFor('https://example.com')).toBeNull();
  });

  it('originOf keeps http(s) origins only', () => {
    expect(originOf('https://mail.google.com/mail/u/0/#inbox')).toBe('https://mail.google.com');
    expect(originOf('http://localhost:5173/x')).toBe('http://localhost:5173');
    expect(originOf('chrome://extensions')).toBeNull();
    expect(originOf('not a url')).toBeNull();
    expect(originOf(undefined)).toBeNull();
    expect(originOf('')).toBeNull();
  });

  it('originPattern drops the port, which Chrome match patterns cannot carry', () => {
    expect(originPattern('https://claude.ai')).toBe('https://claude.ai/*');
    expect(originPattern('http://localhost:5173')).toBe('http://localhost/*');
  });

  it('EXT-07: chrome:// pages, the Web Store, the PDF viewer and view-source: are restricted', () => {
    expect(pageSupport('chrome://extensions/')).toBe('restricted');
    expect(pageSupport('edge://settings')).toBe('restricted');
    expect(pageSupport('view-source:https://example.com/')).toBe('restricted');
    expect(pageSupport('https://chromewebstore.google.com/detail/x')).toBe('restricted');
    expect(pageSupport('https://chrome.google.com/webstore/category')).toBe('restricted');
    expect(pageSupport('https://microsoftedge.microsoft.com/addons/x')).toBe('restricted');
    expect(pageSupport('https://example.com/report.PDF')).toBe('restricted');
    expect(pageSupport(undefined)).toBe('restricted');
    expect(pageSupport('https://chrome.google.com/other')).toBe('ok');
  });

  it('FLD-18: Google Docs, Sheets and Slides are canvas editors', () => {
    expect(pageSupport('https://docs.google.com/document/d/abc/edit')).toBe('canvas');
    expect(pageSupport('https://docs.google.com/spreadsheets/d/abc/edit')).toBe('canvas');
    expect(pageSupport('https://docs.google.com/presentation/d/abc/edit')).toBe('canvas');
    expect(pageSupport('https://docs.google.com/forms/d/abc')).toBe('ok');
    expect(pageSupport('https://mail.google.com/mail/u/0/')).toBe('ok');
  });

  it('CLP-02: Google Drawings and Figma are canvas editors too; their other pages are not', () => {
    expect(pageSupport('https://docs.google.com/drawings/d/abc/edit')).toBe('canvas');
    expect(pageSupport('https://docs.google.com/document/u/1/d/abc/edit')).toBe('canvas');
    expect(pageSupport('https://www.figma.com/design/abc/Name?node-id=0-1')).toBe('canvas');
    expect(pageSupport('https://www.figma.com/file/abc/Name')).toBe('canvas');
    expect(pageSupport('https://www.figma.com/board/abc/Name')).toBe('canvas');
    expect(pageSupport('https://www.figma.com/slides/abc/Name')).toBe('canvas');
    expect(pageSupport('https://figma.com/design/abc/Name')).toBe('canvas');
    expect(pageSupport('https://www.figma.com/files/recents-and-sharing')).toBe('ok');
    expect(pageSupport('https://www.figma.com/')).toBe('ok');
    expect(pageSupport('https://docs.google.com/')).toBe('ok');
    // The file lists of Docs, Sheets and Slides aren't editors (CLP-12).
    expect(pageSupport('https://docs.google.com/document/u/0/')).toBe('ok');
    expect(pageSupport('https://docs.google.com/spreadsheets/u/1/?tgif=d')).toBe('ok');
    expect(pageSupport('https://example.com/document/d/abc')).toBe('ok');
    // A canvas editor's site can still be added: its other pages are ordinary (CLP-12).
    expect(parseSiteInput('docs.google.com')).toBe('https://docs.google.com');
  });

  it('isOriginEnabled matches settings keys exactly', () => {
    const settings = {
      sites: { 'https://claude.ai': { live: true, formality: 'casual' as const } },
    };
    expect(isOriginEnabled(settings, 'https://claude.ai')).toBe(true);
    expect(isOriginEnabled(settings, 'https://evil.claude.ai.test')).toBe(false);
    expect(isOriginEnabled(settings, null)).toBe(false);
    expect(isOriginEnabled({ sites: {} }, 'toString')).toBe(false);
  });
});

describe('describeSite (popup)', () => {
  const settings = {
    sites: { 'https://mail.google.com': { live: true, formality: 'neutral' as const } },
  };

  it('EXT-07: says Nib is not available on browser pages, the Web Store and PDFs', () => {
    for (const url of [
      undefined,
      'chrome://extensions/',
      'https://chromewebstore.google.com/detail/x',
      'https://example.com/file.pdf',
      'view-source:https://example.com/',
    ]) {
      expect(describeSite(url, settings)).toEqual({ kind: 'restricted' });
    }
  });

  it('FLD-18: says canvas editors are not supported', () => {
    expect(describeSite('https://docs.google.com/document/d/abc/edit', settings)).toEqual({
      kind: 'canvas',
      origin: 'https://docs.google.com',
      host: 'docs.google.com',
    });
  });

  it('says whether Nib is on for the site', () => {
    expect(describeSite('https://mail.google.com/mail/u/0/', settings)).toEqual({
      kind: 'enabled',
      origin: 'https://mail.google.com',
      host: 'mail.google.com',
    });
    expect(describeSite('http://localhost:3000/x', settings)).toEqual({
      kind: 'off',
      origin: 'http://localhost:3000',
      host: 'localhost:3000',
    });
  });

  it("recognises Nib's practice page; other Nib pages are restricted", () => {
    const root = 'chrome-extension://nibid/';
    expect(describeSite(`${root}practice.html`, settings, root)).toEqual({ kind: 'practice' });
    expect(describeSite(`${root}options.html`, settings, root)).toEqual({ kind: 'restricted' });
    expect(describeSite(`${root}practice.html`, settings)).toEqual({ kind: 'restricted' });
  });
});

describe('parseSiteInput (Options → Sites, task 4.2)', () => {
  it('turns what you type into an origin', () => {
    expect(parseSiteInput('notion.so')).toBe('https://notion.so');
    expect(parseSiteInput(' https://www.notion.so/some/page?x=1 ')).toBe('https://www.notion.so');
    expect(parseSiteInput('http://localhost:3000/app')).toBe('http://localhost:3000');
    expect(parseSiteInput('localhost')).toBe('https://localhost');
    expect(parseSiteInput('HTTPS://Mail.Google.com')).toBe('https://mail.google.com');
  });

  it("refuses what isn't a site Nib can run on", () => {
    expect(parseSiteInput('')).toBeNull();
    expect(parseSiteInput('not a site')).toBeNull();
    expect(parseSiteInput('intranet')).toBeNull();
    expect(parseSiteInput('chrome://extensions')).toBeNull();
    expect(parseSiteInput('ftp://example.com')).toBeNull();
    expect(parseSiteInput('file:///home/me/notes.txt')).toBeNull();
    expect(parseSiteInput('chromewebstore.google.com')).toBeNull();
    expect(parseSiteInput('https://')).toBeNull();
  });
});

describe('siteLabel', () => {
  it("uses a preset's name, with the host when a preset has several", () => {
    expect(siteLabel('https://mail.google.com')).toBe('Gmail');
    expect(siteLabel('https://outlook.live.com')).toBe('Outlook (web) — outlook.live.com');
    expect(siteLabel('https://www.notion.so')).toBe('www.notion.so');
    expect(siteLabel('http://localhost:3000')).toBe('localhost:3000');
  });
});
