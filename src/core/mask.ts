/**
 * Parts of a text that are not prose (docs/PLAN.md task 2.5, TXT-11): links,
 * emails, code, markdown link targets, @mentions, #hashtags, placeholders,
 * file paths and XML-like tags. An issue that touches one is dropped, so Nib
 * never "fixes" a URL, a variable name or a prompt's tags. Pure, no DOM.
 */

export type MaskKind =
  | 'fence'
  | 'code'
  | 'url'
  | 'email'
  | 'link'
  | 'tag'
  | 'placeholder'
  | 'path'
  | 'mention'
  | 'hashtag';

export interface Mask {
  kind: MaskKind;
  start: number;
  end: number;
}

interface Rule {
  kind: MaskKind;
  pattern: RegExp;
  /** The part of the match to mask (default: all of it). */
  span?: (match: RegExpExecArray) => { from: number; to: number };
}

/** Common file extensions, for file names without a folder ("notes.md"). */
const EXTENSIONS =
  'md|txt|json|ya?ml|toml|ini|cfg|conf|env|lock|log|csv|tsv|xml|html?|css|scss|less|' +
  'js|mjs|cjs|jsx|ts|mts|cts|tsx|py|ipynb|rb|go|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|' +
  'php|sh|bash|zsh|ps1|bat|sql|graphql|proto|vue|svelte|astro|dart|lua|r|scala|ex|exs|' +
  'pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|svg|webp|mp4|mp3|wav|zip|tar|gz|tgz|dmg|exe|apk';

/** Characters a URL may end with only when they close something it opened. */
const CLOSERS: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };

/** A URL without trailing punctuation, keeping a ')' that closes a '(' inside it. */
function urlEnd(url: string): number {
  let end = url.length;
  for (;;) {
    const last = url.charAt(end - 1);
    if (/[.,;:!?'"*_]/.test(last)) {
      end -= 1;
      continue;
    }
    const opener = CLOSERS[last];
    if (opener) {
      const body = url.slice(0, end);
      const opened = body.split(opener).length - 1;
      const closed = body.split(last).length - 1;
      if (closed > opened) {
        end -= 1;
        continue;
      }
    }
    return end;
  }
}

/** In order: what one rule masks, later rules never read again. */
const RULES: readonly Rule[] = [
  // ```lang … ``` or ~~~ … ~~~, up to the closing fence or the end of the text.
  {
    kind: 'fence',
    pattern: /^[ \t]*(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n[ \t]*\1[ \t]*(?=\n|$)|$)|$)/gm,
  },
  // `inline code` and ``code with a ` inside``.
  { kind: 'code', pattern: /(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g },
  // The target of a markdown link or image: [text](target "title"), and [id]: target.
  {
    kind: 'link',
    pattern: /\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"\n]*")?\)/g,
    span: (m) => ({ from: m.index + 1, to: m.index + m[0].length }),
  },
  {
    kind: 'link',
    pattern: /^[ \t]*\[[^\]\n]+\]:[ \t]*\S+/gm,
  },
  {
    kind: 'url',
    pattern: /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)[^\s<>"'`]+/gi,
    span: (m) => ({ from: m.index, to: m.index + urlEnd(m[0]) }),
  },
  { kind: 'email', pattern: /[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi },
  // {name}, {{name}}, ${name}, %NAME%, [[name]], <<name>>, [ALL CAPS].
  {
    kind: 'placeholder',
    pattern:
      /\{\{[^{}\n]+\}\}|\$?\{[^{}\n]+\}|%[A-Za-z_][\w-]*%|\[\[[^\]\n]+\]\]|<<[^<>\n]+>>|\[[A-Z][A-Z0-9_ ]*[A-Z0-9_]\](?!\()/g,
  },
  // <tag>, </tag>, <tag attr="x">, <br/>.
  { kind: 'tag', pattern: /<\/?[a-z][\w:.-]*(?:\s+[^<>\n]*?)?\s*\/?>/gi },
  // C:\folder\file, \\server\share.
  { kind: 'path', pattern: /(?:\b[a-z]:|\\)\\[^\s\\]+(?:\\[^\s\\]+)*\\?/gi },
  // /usr/bin/env, ~/notes.md, ./src/x.ts, src/core/mask.ts.
  {
    kind: 'path',
    pattern:
      /(?<![\w/.~-])(?:~|\.{1,2})?\/?(?:[\w.-]+\/)+[\w.-]*[\w-]|(?<![\w/.~-])(?:~|\.{1,2})\/[\w.-]+/g,
    span: (m) => ({ from: m.index, to: m.index + urlEnd(m[0]) }),
  },
  // notes.md, index.test.ts.
  {
    kind: 'path',
    pattern: new RegExp(`(?<![\\w./-])[\\w-]+(?:\\.[\\w-]+)*\\.(?:${EXTENSIONS})\\b`, 'gi'),
  },
  { kind: 'mention', pattern: /(?<![\w@.])@[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_])?/gu },
  // #hashtag, but not "#1" or a markdown heading ("# Title").
  { kind: 'hashtag', pattern: /(?<![\w#&/])#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*/gu },
];

/** Every masked span of `text`, sorted, never overlapping. */
export function maskSpans(text: string): Mask[] {
  const masks: Mask[] = [];
  let rest = text;
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    let next = rest;
    for (let m = rule.pattern.exec(rest); m; m = rule.pattern.exec(rest)) {
      const { from, to } = rule.span ? rule.span(m) : { from: m.index, to: m.index + m[0].length };
      // Empty, or reaching into a part an earlier rule masked: skip it.
      if (to <= from || rest.slice(from, to).includes('\u0000')) continue;
      masks.push({ kind: rule.kind, start: from, end: to });
      // Blank it out so later rules don't read it again (an email is not also a mention).
      next = next.slice(0, from) + '\u0000'.repeat(to - from) + next.slice(to);
    }
    rest = next;
  }
  return masks.sort((a, b) => a.start - b.start);
}

/** True when [start, end) overlaps a masked span; an empty span counts when it is strictly inside one. */
export function touchesMask(masks: readonly Mask[], start: number, end: number): boolean {
  return masks.some((mask) =>
    end > start ? start < mask.end && end > mask.start : start > mask.start && start < mask.end,
  );
}
