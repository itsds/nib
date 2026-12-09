import { describe, expect, it } from 'vitest';
import { runPipeline, toDictionary, toLiveIssues, NO_FILTER } from '../../../src/core/issues';
import {
  CASUAL_DISABLED_CATEGORIES,
  DISABLED_RULES,
  LanguageToolEngine,
  type LanguageToolMatch,
  type LanguageToolReply,
  TEST_TEXT,
  atSentenceStart,
  categoryOf,
  checkBody,
  confidenceOf,
  explanationOf,
  languageFor,
  looksLikeName,
  mapMatches,
  parseReply,
  statusCode,
  onlyAccents,
  onlyCase,
  widen,
} from '../../../src/engine/languagetool';
import { MAX_ISSUES_PER_PARAGRAPH } from '../../../src/shared/constants';
import { LANGUAGETOOL_MODEL } from '../../../src/shared/engine-settings';
import { DIALECTS } from '../../../src/shared/settings';
import { CASES } from '../../languagetool/cases';
import { recorded, recordedCase } from '../../languagetool/replies';

/** A recorded reply, validated. */
function reply(name: string): LanguageToolReply {
  const parsed = parseReply(recorded(name));
  if (!parsed) throw new Error(`${name} is not a LanguageTool reply`);
  return parsed;
}

/** A recorded case run through the mapping and the issue pipeline, as the background does. */
function live(name: string) {
  const c = recordedCase(name);
  return toLiveIssues(mapMatches(reply(name), c, c.formality), c.text);
}

function summary(name: string) {
  return live(name).map((i) => [i.original, i.replacements[0], i.category, i.confidence]);
}

function match(overrides: Partial<LanguageToolMatch> = {}): LanguageToolMatch {
  return {
    message: 'Possible spelling mistake found.',
    shortMessage: 'Spelling mistake',
    replacements: [{ value: 'the' }],
    offset: 0,
    length: 3,
    rule: { id: 'MORFOLOGIK_RULE_EN_US', issueType: 'misspelling', category: { id: 'TYPOS' } },
    type: { typeName: 'UnknownWord' },
    ...overrides,
  };
}

interface Sent {
  url: string;
  init: RequestInit;
  body: URLSearchParams;
}

/** A fake fetch: records each request and answers with `respond`. Nothing leaves the machine. */
function server(respond: (sent: Sent) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fn = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = input instanceof Request ? input.url : input.toString();
    const body = init.body instanceof URLSearchParams ? init.body : new URLSearchParams();
    const call = { url, init, body };
    sent.push(call);
    if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return respond(call);
  };
  return Object.assign(fn, { sent });
}

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

/** Answers each request with the recorded reply for its text. */
function recordedServer() {
  return server(({ body }) => {
    const text = body.get('text');
    if (text === TEST_TEXT) return ok(recorded('test-connection'));
    const c = CASES.find(
      (x) =>
        (x.contextBefore ?? '') + x.text === text &&
        languageFor(x.dialect) === body.get('language'),
    );
    return ok(c ? recorded(c.name) : recorded('clean'));
  });
}

/** Waits for `signal` to abort, then fails the way fetch does. */
function hang(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {
      once: true,
    });
  });
}

const URL_LOCAL = 'http://localhost:8081';
const URL_REMOTE = 'https://lt.example.com';

describe('LanguageTool replies (task 6c.2)', () => {
  it('every recorded reply validates, and the server is LanguageTool 6.8', () => {
    for (const c of [...CASES.map((x) => x.name), 'test-connection']) {
      expect(reply(c).software.version, c).toBe('6.8');
    }
  });

  it('LTE-04: a reply that is not LanguageTool’s is refused', () => {
    const basic = recorded('basic') as Record<string, unknown>;
    expect(parseReply({ ...basic, software: { name: 'Other', version: '1' } })).toBeNull();
    expect(parseReply({ matches: [] })).toBeNull();
    expect(parseReply('<html></html>')).toBeNull();
    expect(parseReply({ ...basic, matches: [{ offset: -1 }] })).toBeNull();
  });
});

describe('mapping a match to an issue (LTE-10)', () => {
  it('LTE-10: the original is the text at the match, context is copied from the text, fixes are capped', () => {
    const c = recordedCase('basic');
    const raw = mapMatches(reply('basic'), c);
    expect(raw).toEqual([
      expect.objectContaining({
        original: 'has',
        replacements: ['have'],
        context_before: 'I ',
        context_after: ' a apple and',
        category: 'grammar',
        confidence: 'high',
      }),
      expect.objectContaining({ original: 'a', replacements: ['an'], category: 'grammar' }),
      expect.objectContaining({
        original: 'teh',
        replacements: ['the', 'ten', 'tea', 'tech', 'Ted'],
        context_before: 'a apple and ',
        context_after: ' car is red.',
        category: 'spelling',
      }),
    ]);
    expect(summary('basic')).toEqual([
      ['has', 'have', 'grammar', 'high'],
      ['a', 'an', 'grammar', 'high'],
      ['teh', 'the', 'spelling', 'high'],
    ]);
    // At most 3 fixes reach a card (the pipeline's cap), from LanguageTool's longer lists.
    for (const name of ['basic', 'french', 'hinglish', 'jargon']) {
      const c2 = recordedCase(name);
      for (const issue of toLiveIssues(mapMatches(reply(name), c2), c2.text)) {
        expect(issue.replacements.length).toBeLessThanOrEqual(3);
      }
    }
  });

  it('LTE-10: offsets count UTF-16 code units, so an emoji before a match keeps it whole', () => {
    const c = recordedCase('emoji');
    expect(c.text).toContain('😀');
    const issues = live('emoji');
    expect(issues.map((i) => i.original)).toEqual(['Lets', 'teh']);
    const teh = issues[1];
    expect(c.text.slice(teh?.start, teh?.end)).toBe('teh');
  });

  it('LTE-10: LanguageTool’s categories and issue types become Nib’s', () => {
    const cat = (category: string, issueType = 'misspelling') =>
      categoryOf(match({ rule: { id: 'R', issueType, category: { id: category } } }));
    expect(cat('TYPOS')).toBe('spelling');
    expect(cat('CASING', 'typographical')).toBe('spelling');
    expect(cat('GRAMMAR', 'grammar')).toBe('grammar');
    expect(cat('MISC')).toBe('grammar');
    expect(cat('PUNCTUATION', 'uncategorized')).toBe('punctuation');
    expect(cat('TYPOGRAPHY', 'whitespace')).toBe('punctuation');
    expect(cat('CONFUSED_WORDS')).toBe('word_choice');
    expect(cat('COLLOCATIONS', 'grammar')).toBe('word_choice');
    expect(cat('REDUNDANCY', 'style')).toBe('clarity');
    expect(cat('STYLE', 'register')).toBe('tone');
    // Unknown categories fall back on the issue type, then on clarity.
    expect(cat('SOMETHING_NEW', 'duplication')).toBe('grammar');
    expect(cat('SOMETHING_NEW', 'whitespace')).toBe('punctuation');
    expect(cat('SOMETHING_NEW', 'other')).toBe('clarity');
    expect(categoryOf(match({ rule: { id: 'R', category: { id: 'X' } } }))).toBe('clarity');
  });

  it('LTE-10: confidence is high only for plain correctness errors', () => {
    const high = match();
    expect(confidenceOf(high, 'spelling')).toBe('high');
    expect(confidenceOf(high, 'clarity')).toBe('medium');
    const picky = match({ rule: { ...high.rule, tags: ['picky'] } });
    expect(confidenceOf(picky, 'punctuation')).toBe('medium');
    expect(confidenceOf(match({ type: { typeName: 'Hint' } }), 'spelling')).toBe('medium');
    const consider = match({ rule: { ...high.rule, issueType: 'uncategorized' } });
    expect(confidenceOf(consider, 'punctuation')).toBe('medium');
    expect(summary('style')).toEqual([
      ['revert back', 'revert', 'clarity', 'medium'],
      ['discuss about it', 'discuss it', 'word_choice', 'medium'],
    ]);
    expect(summary('repeat')).toEqual([['the the', 'the', 'grammar', 'high']]);
  });

  it('LTE-10: the explanation drops LanguageTool’s <suggestion> markup and stays short', () => {
    expect(
      explanationOf(match({ message: 'Did you mean <suggestion>an</suggestion>?\n  Check it.' })),
    ).toBe('Did you mean “an”? Check it.');
    const long = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    expect(explanationOf(match({ message: long, shortMessage: 'Wrong article' }))).toBe(
      'Wrong article',
    );
    expect(explanationOf(match({ message: long, shortMessage: '' }))).toBe(long);
    expect(explanationOf(match({ message: '', shortMessage: 'Spelling mistake' }))).toBe(
      'Spelling mistake',
    );
  });

  it('LTE-10, TXT-09: a fix that adds or removes a space at its edge takes in the next word', () => {
    expect(summary('spacing')).toEqual([
      ['Hello ,', 'Hello, ', 'punctuation', 'high'],
      ['world.This', 'world. This', 'punctuation', 'high'],
      ['test .', 'test.', 'punctuation', 'high'],
    ]);
    // A space added after a mark, with the word before already in place.
    expect(widen('Hi.There', 2, 3, ['. '])).toEqual({ start: 2, end: 8, fixes: ['. There'] });
    // A space removed at the end takes in the word after.
    expect(widen('a b c', 2, 4, ['b'])).toEqual({ start: 2, end: 5, fixes: ['bc'] });
    // Nothing to take in at the very start.
    expect(widen(' ,x', 0, 2, [','])).toEqual({ start: 0, end: 2, fixes: [','] });
    expect(widen('plain', 0, 5, ['fixed'])).toEqual({ start: 0, end: 5, fixes: ['fixed'] });
  });

  it('LTE-10: a match outside the text, or of no length, is dropped', () => {
    const base = reply('clean');
    const text = 'Short text here.';
    const at = (offset: number, length: number) =>
      mapMatches({ ...base, matches: [match({ offset, length })] }, { text });
    expect(at(14, 5)).toEqual([]);
    expect(at(3, 0)).toEqual([]);
    expect(at(0, 5)).toHaveLength(1);
  });
});

describe('casual case (LTE-22)', () => {
  it('LTE-22: on a casual site a fix that only changes letter case goes; neutral and formal keep it', () => {
    const base = reply('clean');
    // Long enough that four unknown words don't make it look foreign (LTE-14).
    const text = 'omg I will see you on mondays, and tbh I think teh plan works well for all of us';
    const at = (original: string, fix: string) =>
      match({
        offset: text.indexOf(original),
        length: original.length,
        replacements: [{ value: fix }],
      });
    const matches = [
      at('omg', 'OMG'),
      at('mondays', 'Mondays'),
      at('tbh', 'TBH'),
      at('teh', 'the'),
    ];
    const originals = (formality: 'casual' | 'neutral' | 'formal') =>
      mapMatches({ ...base, matches }, { text }, formality).map((i) => i.original);
    expect(originals('casual')).toEqual(['teh']);
    expect(originals('neutral')).toEqual(['omg', 'mondays', 'tbh', 'teh']);
    expect(originals('formal')).toEqual(['omg', 'mondays', 'tbh', 'teh']);
    // Only the first fix counts: it is the one the card offers first.
    expect(onlyCase('omg', 'OMG')).toBe(true);
    expect(onlyCase('Omg', 'Omg')).toBe(false);
    expect(onlyCase('thx', 'Thanks')).toBe(false);
    expect(onlyCase('ngl', undefined)).toBe(false);
  });
});

describe('accents and titles (LTE-23, LTE-24)', () => {
  it('LTE-23: a fix that only adds or removes accents goes, at every formality', () => {
    const base = reply('clean');
    const text =
      'We met at the cafe in Reykjavik and the naive plan was teh best one we had all year.';
    const at = (original: string, fix: string, id = 'EN_DIACRITICS_REPLACE') =>
      match({
        offset: text.indexOf(original),
        length: original.length,
        replacements: [{ value: fix }],
        rule: { id, category: { id: 'TYPOS' }, issueType: 'misspelling' },
        type: { typeName: 'Other' },
      });
    const matches = [
      at('cafe', 'café', 'CAFE_DIACRITIC'),
      at('Reykjavik', 'Reykjavík'),
      at('naive', 'naïve'),
      at('teh', 'the', 'MORFOLOGIK_RULE_EN_US'),
    ];
    for (const formality of ['casual', 'neutral', 'formal'] as const) {
      expect(mapMatches({ ...base, matches }, { text }, formality).map((i) => i.original)).toEqual([
        'teh',
      ]);
    }
    expect(onlyAccents('cafe', 'café')).toBe(true);
    expect(onlyAccents('café', 'cafe')).toBe(true);
    expect(onlyAccents('cafe', 'cafes')).toBe(false);
    expect(onlyAccents('cafe', 'cafe')).toBe(false);
  });

  it('LTE-24: a capitalised word after a title is inside the sentence, so a name there is kept', () => {
    expect(atSentenceStart('Dr. Oyelaran', 4)).toBe(false);
    expect(atSentenceStart('We met Mrs. Wójcik', 12)).toBe(false);
    expect(atSentenceStart('Ask Prof. Adeyemi', 10)).toBe(false);
    // An ordinary sentence end still starts a sentence.
    expect(atSentenceStart('It rained. Oyelaran came', 11)).toBe(true);
    // "Drs." or a word ending in "dr." is no title.
    expect(atSentenceStart('I saw Sandr. Kayode', 13)).toBe(true);
    const base = reply('clean');
    const text = 'Dr. Oyelaran met Mr. Wójcik at the office.';
    const name = (original: string) =>
      match({ offset: text.indexOf(original), length: original.length });
    expect(
      mapMatches({ ...base, matches: [name('Oyelaran'), name('Wójcik')] }, { text }, 'formal'),
    ).toEqual([]);
  });
});

describe('request settings (LTE-11, LTE-12)', () => {
  it('LTE-11: dialects are sent as they are, Indian English as British', () => {
    expect(DIALECTS.map(languageFor)).toEqual(['en-US', 'en-GB', 'en-GB', 'en-AU', 'en-CA']);
    expect(checkBody('x', 'en-IN', 'neutral').get('language')).toBe('en-GB');
    // Sent as en-GB, American spelling is flagged; British spelling passes in en-GB.
    expect(summary('american-en-IN').map((i) => i[0])).toEqual(['color', 'center']);
    expect(live('british-en-GB')).toEqual([]);
    expect(summary('british-en-US').map((i) => i[1])).toEqual([
      'color',
      'center',
      'gray',
      'organization',
    ]);
  });

  it('LTE-12: neutral and formal checks; formal uses the picky level', () => {
    const neutral = checkBody('Hi there.', 'en-US', 'neutral');
    expect(neutral.get('level')).toBe('default');
    expect(neutral.get('disabledRules')?.split(',')).toEqual([...DISABLED_RULES]);
    expect(neutral.get('disabledCategories')).toBe('BRE_STYLE_OXFORD_SPELLING');
    expect(checkBody('Hi.', 'en-US', 'formal').get('level')).toBe('picky');
    // Picky finds more, all medium, so "High confidence only" hides them.
    expect(live('formal').length).toBeGreaterThan(live('formal-neutral').length);
    const pickyOnly = live('formal').filter(
      (i) => !live('formal-neutral').some((n) => n.original === i.original),
    );
    expect(pickyOnly.map((i) => i.original)).toEqual(['--', '...', 'x']);
    expect(pickyOnly.every((i) => i.confidence === 'medium')).toBe(true);
  });

  it('LTE-12: casual turns off casing, typography, style and redundancy, and a lowercase “i”', () => {
    const casual = checkBody('hi', 'en-US', 'casual');
    expect(casual.get('level')).toBe('default');
    expect(casual.get('disabledCategories')?.split(',')).toEqual([
      'BRE_STYLE_OXFORD_SPELLING',
      ...CASUAL_DISABLED_CATEGORIES,
    ]);
    expect(casual.get('disabledRules')).toContain('I_LOWERCASE');
    expect(summary('chat-neutral').map((i) => i[0])).toEqual(['i', 'dont', 'gonna', 'teh']);
    expect(summary('chat-casual')).toEqual([
      ['dont', "don't", 'spelling', 'high'],
      ['teh', 'the', 'spelling', 'high'],
    ]);
  });
});

describe('names, other languages and long paragraphs (LTE-13 to LTE-15)', () => {
  it('LTE-13: names, brands and acronyms LanguageTool doesn’t know are not flagged', () => {
    expect(reply('names').matches.map((m) => m.length)).toEqual([8, 7]);
    expect(live('names')).toEqual([]);
    expect(looksLikeName('We met Xiaoming.', 7, 'Xiaoming')).toBe(true);
    expect(looksLikeName('The KubeCon talk', 4, 'KubeCon')).toBe(true);
    expect(looksLikeName('Use GPT4 now', 4, 'GPT4')).toBe(true);
    expect(looksLikeName('Ask NASAA now', 4, 'NASAA')).toBe(true);
    // At the start of a sentence, a capital proves nothing: still checked.
    expect(looksLikeName('Teh car.', 0, 'Teh')).toBe(false);
    expect(looksLikeName('It ran. Teh car.', 8, 'Teh')).toBe(false);
    expect(looksLikeName('He said: "Teh car."', 10, 'Teh')).toBe(false);
    expect(looksLikeName('one\nTeh car', 4, 'Teh')).toBe(false);
    expect(looksLikeName('a teh car', 2, 'teh')).toBe(false);
    expect(atSentenceStart('Done! (Teh', 7)).toBe(true);
    expect(atSentenceStart('e.g Teh', 4)).toBe(false);
    expect(atSentenceStart('Note: Kubernetes', 6)).toBe(false);
  });

  it('LTE-13, LLM-03: the dictionary covers a lowercase word LanguageTool doesn’t know', () => {
    const c = recordedCase('jargon');
    const raw = mapMatches(reply('jargon'), c);
    expect(raw.map((i) => i.original)).toEqual(['frobnicator', 'teh']);
    const { issues, dropped } = runPipeline(raw, c.text, {
      ...NO_FILTER,
      dictionary: toDictionary(['frobnicator']),
    });
    expect(issues.map((i) => i.original)).toEqual(['teh']);
    expect(dropped.dictionary).toBe(1);
  });

  it('LTE-14, TXT-15: French and Hinglish get no issues; English chat that LanguageTool calls Polish does', () => {
    expect(reply('french').matches.length).toBeGreaterThan(5);
    expect(reply('french').language.detectedLanguage?.code).toBe('fr');
    expect(live('french')).toEqual([]);
    expect(reply('hinglish').matches.length).toBeGreaterThan(5);
    expect(live('hinglish')).toEqual([]);
    // Detection alone would drop English chat: LanguageTool calls short chat Polish or Slovak.
    const chat = reply('chat-casual');
    const polish = {
      ...chat,
      language: { ...chat.language, detectedLanguage: { code: 'pl-PL', confidence: 0.99 } },
    };
    expect(mapMatches(polish, recordedCase('chat-casual')).map((i) => i.original)).toEqual([
      'dont',
      'teh',
    ]);
    // A quarter of the words unknown is enough when detection agrees.
    const text = 'Wir gehen heute in den park now.';
    const two = [match({ offset: 0, length: 3 }), match({ offset: 4, length: 5 })];
    const german = {
      ...chat,
      matches: two,
      language: { ...chat.language, detectedLanguage: { code: 'de-DE', confidence: 0.9 } },
    };
    expect(mapMatches(german, { text })).toEqual([]);
    expect(mapMatches({ ...german, language: chat.language }, { text })).toHaveLength(2);
    // Too short to judge.
    expect(
      mapMatches({ ...german, matches: [match({ offset: 0, length: 3 })] }, { text: 'Wir ok' }),
    ).toHaveLength(1);
  });

  it('LTE-15: a part of a long paragraph is sent with the text before it; matches there are dropped', () => {
    const c = recordedCase('split');
    const r = reply('split');
    const before = c.contextBefore ?? '';
    expect(r.matches.map((m) => m.offset)).toEqual([
      before.indexOf('teh'),
      before.length + c.text.indexOf('went'),
    ]);
    const raw = mapMatches(r, c);
    expect(raw).toEqual([
      expect.objectContaining({
        original: 'went',
        replacements: ['gone'],
        context_before: 'Then he has ',
      }),
    ]);
    // A match across the boundary belongs to neither part.
    const across = { ...r, matches: [match({ offset: before.length - 2, length: 6 })] };
    expect(mapMatches(across, c)).toEqual([]);
  });
});

describe('LanguageToolEngine (task 6c.2)', () => {
  const paragraphs = [
    { id: 'u1', text: recordedCase('basic').text },
    {
      id: 'u2.1',
      text: recordedCase('split').text,
      contextBefore: recordedCase('split').contextBefore,
    },
  ];

  it('LTE-01, LTE-17: a check needs no key, sends one form per unit and costs nothing', async () => {
    const fetch = recordedServer();
    const engine = new LanguageToolEngine({ fetch });
    const result = await engine.check({
      serverUrl: URL_LOCAL,
      dialect: 'en-US',
      formality: 'neutral',
      paragraphs,
    });
    expect(result.outcome).toBe('ok');
    expect(result.issues.map((i) => [i.paragraph_id, i.original])).toEqual([
      ['u1', 'has'],
      ['u1', 'a'],
      ['u1', 'teh'],
      ['u2.1', 'went'],
    ]);
    expect(result.usage).toEqual({ inTokens: 0, outTokens: 0, model: LANGUAGETOOL_MODEL });
    expect(result.billed).toEqual([result.usage]);
    expect(fetch.sent.map((s) => s.url)).toEqual([
      `${URL_LOCAL}/v2/check`,
      `${URL_LOCAL}/v2/check`,
    ]);
    expect(fetch.sent[1]?.body.get('text')).toBe(
      `${recordedCase('split').contextBefore}${recordedCase('split').text}`,
    );
  });

  it('LTE-20: only your text and the check settings are sent, never a key, and no redirect is followed', async () => {
    const fetch = recordedServer();
    await new LanguageToolEngine({ fetch }).check({
      serverUrl: URL_REMOTE,
      dialect: 'en-GB',
      formality: 'casual',
      paragraphs: [paragraphs[0] as (typeof paragraphs)[number]],
    });
    const [sent] = fetch.sent;
    expect([...(sent?.body.keys() ?? [])].sort()).toEqual([
      'disabledCategories',
      'disabledRules',
      'language',
      'level',
      'text',
    ]);
    expect(sent?.init).toMatchObject({
      method: 'POST',
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    expect(new Headers(sent?.init.headers).has('authorization')).toBe(false);
  });

  it('LTE-02: a server that isn’t running is LT_UNREACHABLE; offline, a server elsewhere is OFFLINE', async () => {
    const refused = server(() => Promise.reject(new TypeError('Failed to fetch')));
    const request = { dialect: 'en-US', formality: 'neutral', paragraphs } as const;
    await expect(
      new LanguageToolEngine({ fetch: refused }).check({ ...request, serverUrl: URL_LOCAL }),
    ).rejects.toMatchObject({ code: 'LT_UNREACHABLE' });
    const offline = new LanguageToolEngine({ fetch: refused, isOnline: () => false });
    // LTE-18: a server on this computer doesn't need the internet.
    await expect(offline.check({ ...request, serverUrl: URL_LOCAL })).rejects.toMatchObject({
      code: 'LT_UNREACHABLE',
    });
    await expect(offline.check({ ...request, serverUrl: URL_REMOTE })).rejects.toMatchObject({
      code: 'OFFLINE',
    });
  });

  it('LTE-03: a wrong address (404, 405, a redirect) is LT_BAD_URL', async () => {
    const request = {
      serverUrl: URL_LOCAL,
      dialect: 'en-US',
      formality: 'neutral',
      paragraphs,
    } as const;
    for (const status of [404, 405]) {
      const fetch = server(() => new Response('Not found', { status }));
      await expect(new LanguageToolEngine({ fetch }).check(request)).rejects.toMatchObject({
        code: 'LT_BAD_URL',
      });
    }
    const redirect = server(() => new Response(null, { status: 302, headers: { location: '/x' } }));
    await expect(new LanguageToolEngine({ fetch: redirect }).check(request)).rejects.toMatchObject({
      code: 'LT_BAD_URL',
    });
    const opaque = server(() =>
      Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' }),
    );
    await expect(new LanguageToolEngine({ fetch: opaque }).check(request)).rejects.toMatchObject({
      code: 'LT_BAD_URL',
    });
  });

  it('LTE-04: a web page, other JSON or a broken reply is LT_BAD_RESPONSE', async () => {
    const request = {
      serverUrl: URL_LOCAL,
      dialect: 'en-US',
      formality: 'neutral',
      paragraphs,
    } as const;
    for (const body of [
      '<!doctype html><title>Router</title>',
      '{"status":"ok"}',
      '{"software":',
    ]) {
      const fetch = server(() => new Response(body, { status: 200 }));
      await expect(new LanguageToolEngine({ fetch }).check(request)).rejects.toMatchObject({
        code: 'LT_BAD_RESPONSE',
      });
    }
  });

  it('LTE-05: a server that takes too long is LT_TIMEOUT; your own cancel is ABORTED', async () => {
    const request = {
      serverUrl: URL_LOCAL,
      dialect: 'en-US',
      formality: 'neutral',
      paragraphs,
    } as const;
    const slow = server(({ init }) => hang(init.signal));
    await expect(
      new LanguageToolEngine({ fetch: slow, timeoutMs: 20 }).check(request),
    ).rejects.toMatchObject({ code: 'LT_TIMEOUT' });
    const controller = new AbortController();
    const pending = new LanguageToolEngine({ fetch: slow }).check({
      ...request,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' });
    // A body that stops halfway through is a timeout too.
    const stalled = server(({ init }) => {
      const body = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"software":'));
          init.signal?.addEventListener('abort', () =>
            c.error(new DOMException('aborted', 'AbortError')),
          );
        },
      });
      return new Response(body, { status: 200 });
    });
    await expect(
      new LanguageToolEngine({ fetch: stalled, timeoutMs: 20 }).check(request),
    ).rejects.toMatchObject({ code: 'LT_TIMEOUT' });
  });

  it('LTE-06: an error from the server is LT_SERVER_ERROR; its limit (429) is RATE_LIMITED', async () => {
    expect([400, 401, 413, 500, 502, 503].map(statusCode)).toEqual(
      Array(6).fill('LT_SERVER_ERROR'),
    );
    expect(statusCode(429)).toBe('RATE_LIMITED');
    expect(statusCode(404)).toBe('LT_BAD_URL');
    const request = {
      serverUrl: URL_LOCAL,
      dialect: 'en-US',
      formality: 'neutral',
      paragraphs,
    } as const;
    const busy = server(() => new Response('Too many', { status: 429 }));
    await expect(new LanguageToolEngine({ fetch: busy }).check(request)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
    const broken = server(() => new Response('Error: Internal', { status: 500 }));
    await expect(new LanguageToolEngine({ fetch: broken }).check(request)).rejects.toMatchObject({
      code: 'LT_SERVER_ERROR',
    });
  });

  it('Test connection sends a fixed sentence and reports the version, or the error', async () => {
    let clock = 0;
    const fetch = recordedServer();
    const engine = new LanguageToolEngine({ fetch, now: () => (clock += 25) });
    expect(await engine.test(URL_LOCAL)).toEqual({ ok: true, latencyMs: 25, version: '6.8' });
    expect(fetch.sent[0]?.body.get('text')).toBe(TEST_TEXT);
    const refused = server(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await new LanguageToolEngine({ fetch: refused }).test(URL_LOCAL)).toEqual({
      ok: false,
      code: 'LT_UNREACHABLE',
    });
    const thrown = server(() => {
      throw new Error('unexpected');
    });
    expect(await new LanguageToolEngine({ fetch: thrown }).test(URL_LOCAL)).toEqual({
      ok: false,
      code: 'LT_UNREACHABLE',
    });
  });
});

describe('the issue pipeline on LanguageTool issues (TXT-07, TXT-08, TXT-10, LLM-11)', () => {
  const base = () => reply('clean');
  const at = (
    text: string,
    from: number,
    original: string,
    fix: string,
    extra: Partial<LanguageToolMatch> = {},
  ) =>
    match({
      offset: text.indexOf(original, from),
      length: original.length,
      replacements: [{ value: fix }],
      ...extra,
    });

  it('TXT-07: the same word twice is underlined at each place, told apart by its context', () => {
    const text = 'I saw teh cat and later teh dog in the park.';
    const matches = [at(text, 0, 'teh', 'the'), at(text, 8, 'teh', 'the')];
    const issues = toLiveIssues(mapMatches({ ...base(), matches }, { text }), text);
    expect(issues.map((i) => i.start)).toEqual([6, 24]);
  });

  it('TXT-08: every original is cut from the text at its offsets, so every recorded issue anchors', () => {
    for (const c of CASES) {
      const out = runPipeline(mapMatches(reply(c.name), c, c.formality), c.text, NO_FILTER);
      expect(out.dropped['not-found'] ?? 0, c.name).toBe(0);
    }
  });

  it('TXT-10: of two overlapping matches, the correctness one is kept', () => {
    const text = 'Yesterday I has finished the long report for the team.';
    const grammar = at(text, 0, 'I has', 'I have', {
      rule: { id: 'HE_VERB_AGR', issueType: 'grammar', category: { id: 'GRAMMAR' } },
      type: { typeName: 'Other' },
    });
    const style = at(text, 0, 'has finished', 'finished', {
      rule: { id: 'REDUNDANCY', issueType: 'style', category: { id: 'STYLE' } },
      type: { typeName: 'Other' },
    });
    const issues = toLiveIssues(
      mapMatches({ ...base(), matches: [style, grammar] }, { text }),
      text,
    );
    expect(issues.map((i) => [i.original, i.category])).toEqual([['I has', 'grammar']]);
  });

  it(`LLM-11: more than ${MAX_ISSUES_PER_PARAGRAPH} matches in a paragraph: the first ${MAX_ISSUES_PER_PARAGRAPH} by priority`, () => {
    const text = Array.from({ length: 20 }, (_, i) => `Item ${i + 1} has teh value.`).join(' ');
    const matches = Array.from({ length: 20 }, (_, i) =>
      match({
        offset: text.indexOf(`Item ${i + 1} has teh`) + `Item ${i + 1} has `.length,
        length: 3,
      }),
    );
    const issues = toLiveIssues(mapMatches({ ...base(), matches }, { text }), text);
    expect(issues).toHaveLength(MAX_ISSUES_PER_PARAGRAPH);
  });
});
