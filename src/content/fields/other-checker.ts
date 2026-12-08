/**
 * Another writing checker on the page (FLD-20, docs/PLAN.md task 2.13).
 *
 * DOM only: Nib looks for the attributes and elements these extensions add
 * to the page, by name. It reads none of their content, touches none of
 * their elements and makes no requests. No layout reads, so it is cheap to
 * call when a field gets focus.
 */

export type OtherChecker = 'Grammarly' | 'LanguageTool';

interface Signature {
  name: OtherChecker;
  /** Attributes the extension puts on <html> or <body>. */
  rootAttributes: readonly string[];
  /** Custom elements it adds to the page. */
  elements: string;
}

const SIGNATURES: readonly Signature[] = [
  {
    name: 'Grammarly',
    rootAttributes: ['data-gr-ext-installed', 'data-new-gr-c-s-check-loaded'],
    elements: 'grammarly-desktop-integration, grammarly-extension, grammarly-popups',
  },
  {
    name: 'LanguageTool',
    rootAttributes: ['data-lt-installed'],
    elements: 'lt-toolbar, lt-highlighter, lt-mirror',
  },
];

/** The first other checker found on the page, or null. */
export function otherChecker(doc: Document = document): OtherChecker | null {
  const roots = [doc.documentElement, doc.body];
  for (const signature of SIGNATURES) {
    const marked = roots.some((root) =>
      signature.rootAttributes.some((name) => root?.hasAttribute(name)),
    );
    if (marked || doc.querySelector(signature.elements)) return signature.name;
  }
  return null;
}

/** The one-time notice (FLD-20): Nib keeps working either way. */
export function otherCheckerNotice(name: OtherChecker): string {
  return `${name} is also checking this page, so you may see the same mistake marked twice. Consider turning one of them off for this site. Nib keeps working either way.`;
}
