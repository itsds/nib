import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { CASES } from '../languagetool/cases';
import { recorded } from '../languagetool/replies';

/**
 * A fake LanguageTool server for the E2E suite (Phase 6c, task 6c.8). It
 * runs in the Playwright worker on 127.0.0.1 and a free port, so CI needs
 * no Docker and no network. Its answers are made of replies recorded from a
 * real LanguageTool 6.8 server (tests/languagetool/replies):
 *
 * - a text that is exactly one of the recorded cases gets that reply as it
 *   was recorded;
 * - any other text gets the recorded matches below wherever their words
 *   appear in it, at the right offsets, as LanguageTool would place them.
 *
 * Like the real server, it leaves out the rules and categories Nib turns
 * off (casual mode, LTE-11) and answers in the language Nib asks for, so
 * British spellings are only flagged for American English (LTE-10).
 *
 * `mode` makes it fail the ways ERRORS.md lists: not running, a wrong
 * address, too slow, an answer that isn't LanguageTool's, a server error.
 */

export type FakeMode = 'ok' | 'down' | 'not-found' | 'slow' | 'html' | 'not-languagetool' | 'error';

export interface FakeRequest {
  path: string;
  language: string;
  level: string;
  text: string;
  disabledRules: string[];
  disabledCategories: string[];
}

export interface FakeLanguageTool {
  /** `http://127.0.0.1:<port>`: what you type in Options. */
  url: string;
  mode: FakeMode;
  /** How long `slow` waits before it answers, in ms. */
  slowMs: number;
  /** Every check it answered so far (tests only: the server is in this process). */
  requests: FakeRequest[];
  /** Every HTTP request it saw, answered or not (`down` drops them, `not-found` refuses them). */
  hits: number;
  close(): Promise<void>;
}

interface Match {
  message: string;
  shortMessage?: string;
  replacements: { value: string }[];
  offset: number;
  length: number;
  context: { text: string; offset: number; length: number };
  sentence: string;
  rule: { id: string; category: { id: string }; issueType?: string };
  type?: { typeName: string };
  [key: string]: unknown;
}

interface Reply {
  language: { code: string; name: string; [key: string]: unknown };
  matches: Match[];
  [key: string]: unknown;
}

const reply = (name: string) => recorded(name) as Reply;

/** The recorded match of `rule` on `word` in the reply recorded for `name`. */
function recordedMatch(name: string, rule: string, word: string): Match {
  const found = reply(name).matches.find(
    (m) =>
      m.rule.id === rule &&
      m.context.text.slice(m.context.offset, m.context.offset + m.length) === word,
  );
  if (!found) throw new Error(`No recorded ${rule} on "${word}" in ${name}`);
  return found;
}

interface Template {
  /** Where the match goes: the whole regex match. */
  pattern: RegExp;
  /** Only for these languages. Absent: any. */
  languages?: readonly string[];
  match: (found: string) => Match;
}

const BRITISH = ['colour', 'centre', 'grey', 'organisation'] as const;

const TEMPLATES: readonly Template[] = [
  {
    pattern: /\bteh\b/g,
    match: () => recordedMatch('chat-neutral', 'MORFOLOGIK_RULE_EN_US', 'teh'),
  },
  {
    pattern: /(?<=\bI )has\b/g,
    match: () => recordedMatch('basic', 'BASE_FORM', 'has'),
  },
  {
    pattern: /\ba(?= [aeiou])/g,
    match: () => recordedMatch('basic', 'EN_A_VS_AN', 'a'),
  },
  {
    pattern: /(?<=^|[.!?] )i(?= )/g,
    match: () => recordedMatch('chat-neutral', 'UPPERCASE_SENTENCE_START', 'i'),
  },
  {
    pattern: /\bdont\b/g,
    match: () => recordedMatch('chat-neutral', 'EN_CONTRACTION_SPELLING', 'dont'),
  },
  {
    pattern: /\bgonna\b/g,
    match: () => recordedMatch('chat-neutral', 'GONNA', 'gonna'),
  },
  {
    pattern: /\bthe the\b/g,
    match: () => recordedMatch('repeat', 'ENGLISH_WORD_REPEAT_RULE', 'the the'),
  },
  {
    pattern: /\brevert back\b/g,
    match: () => recordedMatch('style', 'RETURN_BACK', 'revert back'),
  },
  {
    pattern: new RegExp(`\\b(${BRITISH.join('|')})\\b`, 'g'),
    languages: ['en-US'],
    match: (word) => recordedMatch('british-en-US', 'MORFOLOGIK_RULE_EN_US', word),
  },
];

/** The sentence around `offset`, as LanguageTool reports it. */
function sentenceAt(text: string, offset: number): string {
  const start = Math.max(0, text.lastIndexOf('. ', offset) + 1);
  const end = text.indexOf('.', offset);
  return text.slice(start, end === -1 ? text.length : end + 1).trim();
}

function matchesFor(request: FakeRequest): Match[] {
  const out: Match[] = [];
  for (const template of TEMPLATES) {
    if (template.languages && !template.languages.includes(request.language)) continue;
    for (const found of request.text.matchAll(template.pattern)) {
      const base = template.match(found[0]);
      if (request.disabledRules.includes(base.rule.id)) continue;
      if (request.disabledCategories.includes(base.rule.category.id)) continue;
      const offset = found.index;
      out.push({
        ...base,
        offset,
        length: found[0].length,
        context: { text: request.text, offset, length: found[0].length },
        sentence: sentenceAt(request.text, offset),
      });
    }
  }
  return out.sort((a, b) => a.offset - b.offset);
}

function answer(request: FakeRequest): Reply {
  const exact = CASES.find(
    (c) =>
      (c.contextBefore ?? '') + c.text === request.text &&
      (c.dialect === 'en-IN' ? 'en-GB' : c.dialect) === request.language &&
      (c.formality === 'formal') === (request.level === 'picky'),
  );
  if (exact) return reply(exact.name);
  if (request.text === 'Nib is checking that this server works.') return reply('test-connection');
  const base = reply('basic');
  return {
    ...base,
    language: { ...base.language, code: request.language },
    matches: matchesFor(request),
  };
}

function parse(path: string, body: string): FakeRequest {
  const form = new URLSearchParams(body);
  const list = (name: string) => (form.get(name) ?? '').split(',').filter(Boolean);
  return {
    path,
    language: form.get('language') ?? '',
    level: form.get('level') ?? 'default',
    text: form.get('text') ?? '',
    disabledRules: list('disabledRules'),
    disabledCategories: list('disabledCategories'),
  };
}

function send(res: http.ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
}

export async function startFakeLanguageTool(): Promise<FakeLanguageTool> {
  const state: Omit<FakeLanguageTool, 'url' | 'close'> = {
    mode: 'ok',
    slowMs: 15_000,
    requests: [],
    hits: 0,
  };
  const timers = new Set<NodeJS.Timeout>();
  const server = http.createServer((req, res) => {
    state.hits += 1;
    if (state.mode === 'down') {
      // Not running: the connection drops before any answer.
      req.socket.destroy();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const path = new URL(req.url ?? '/', 'http://fake').pathname;
      if (req.method !== 'POST' || path !== '/v2/check' || state.mode === 'not-found') {
        send(res, 404, 'text/plain', 'Not found');
        return;
      }
      const request = parse(path, Buffer.concat(chunks).toString('utf8'));
      state.requests.push(request);
      switch (state.mode) {
        case 'html':
          send(res, 200, 'text/html', '<!doctype html><title>Welcome</title><p>It works!</p>');
          return;
        case 'not-languagetool':
          send(res, 200, 'application/json', JSON.stringify({ status: 'ok', items: [] }));
          return;
        case 'error':
          send(res, 500, 'text/plain', 'Error: Internal Server Error');
          return;
        case 'slow': {
          const timer = setTimeout(() => {
            timers.delete(timer);
            send(res, 200, 'application/json', JSON.stringify(answer(request)));
          }, state.slowMs);
          timers.add(timer);
          return;
        }
        default:
          send(res, 200, 'application/json', JSON.stringify(answer(request)));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return Object.assign(state, {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const timer of timers) clearTimeout(timer);
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}
