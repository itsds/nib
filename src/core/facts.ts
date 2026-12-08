/**
 * Facts a rewrite must keep (docs/PLAN.md section 3.7, RWR-05): links,
 * emails, @mentions, money, dates, times, percentages and other numbers.
 * Each fact gets a key so the same fact written another way still matches
 * ("$1,200" and "$1200", "5 pm" and "5:00 PM"). Pure functions, no DOM.
 */

export type FactKind =
  'url' | 'email' | 'mention' | 'money' | 'date' | 'time' | 'percent' | 'number';

export interface Fact {
  kind: FactKind;
  /** As written in the text. */
  value: string;
  /** What it means, for comparing. */
  key: string;
}

export interface FactDiff {
  /** Facts in your text that the rewrite lost or changed, as you wrote them. */
  missing: string[];
  /** Facts in the rewrite that weren't in your text, as the rewrite wrote them. */
  added: string[];
}

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
] as const;
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
/** A number with optional thousands separators and decimals: 7, 1200, 1,200, 3.50. */
const AMOUNT = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
const SCALE = '(?:\\s?(k|m|bn|thousand|million|billion)(?![a-z]))?';

const CURRENCIES: Readonly<Record<string, string>> = {
  $: '$',
  us$: '$',
  usd: '$',
  dollar: '$',
  dollars: '$',
  '€': '€',
  eur: '€',
  euro: '€',
  euros: '€',
  '£': '£',
  gbp: '£',
  pound: '£',
  pounds: '£',
  '¥': '¥',
  jpy: '¥',
  yen: '¥',
  '₹': '₹',
  inr: '₹',
  rupee: '₹',
  rupees: '₹',
  aud: 'AUD',
  cad: 'CAD',
};
const SCALES: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  million: 1e6,
  bn: 1e9,
  billion: 1e9,
};

function amount(text: string): number {
  return Number(text.replace(/,/g, ''));
}

function money(currency: string, value: string, scale: string | undefined): string {
  const unit = CURRENCIES[currency.toLowerCase()] ?? currency.toUpperCase();
  const factor = scale ? (SCALES[scale.toLowerCase()] ?? 1) : 1;
  return `${unit}${amount(value) * factor}`;
}

function monthIndex(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase() as (typeof MONTHS)[number]) + 1;
}

function hours(hour: string, minute: string | undefined, half: string | undefined): string {
  let h = Number(hour) % 12;
  if (!half) h = Number(hour);
  else if (half.toLowerCase().startsWith('p')) h += 12;
  return `${h}:${minute ?? '00'}`;
}

/** A capture group the pattern always fills. */
function group(m: RegExpExecArray, index: number): string {
  return m[index] ?? '';
}

interface Rule {
  kind: FactKind;
  pattern: RegExp;
  key: (match: RegExpExecArray) => string;
  /** Characters to drop from the end of a match (punctuation after a link). */
  trim?: RegExp;
}

/** In order: a part of the text matched by one rule is not read again by the next. */
const RULES: readonly Rule[] = [
  {
    kind: 'url',
    pattern: /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi,
    trim: /[.,;:!?)\]}]+$/,
    key: (m) =>
      m[0]
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .replace(/\/$/, ''),
  },
  {
    kind: 'email',
    pattern: /\b[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi,
    key: (m) => m[0].toLowerCase(),
  },
  {
    kind: 'mention',
    pattern: /(?<![\w@.])@[a-z0-9_](?:[a-z0-9_.-]*[a-z0-9_])?/gi,
    key: (m) => m[0].toLowerCase(),
  },
  {
    kind: 'money',
    pattern: new RegExp(`(us\\$|[$€£¥₹])\\s?(${AMOUNT})${SCALE}`, 'gi'),
    key: (m) => money(group(m, 1), group(m, 2), m[3]),
  },
  {
    kind: 'money',
    pattern: new RegExp(`\\b(usd|eur|gbp|jpy|inr|aud|cad)\\s?(${AMOUNT})${SCALE}`, 'gi'),
    key: (m) => money(group(m, 1), group(m, 2), m[3]),
  },
  {
    kind: 'money',
    pattern: new RegExp(
      `(?<![\\w.])(${AMOUNT})${SCALE}\\s?(usd|eur|gbp|jpy|inr|aud|cad|dollars?|euros?|pounds?|yen|rupees?)\\b`,
      'gi',
    ),
    key: (m) => money(group(m, 3), group(m, 1), m[2]),
  },
  {
    kind: 'date',
    pattern: /\b(\d{4})-(\d{2})-(\d{2})\b/g,
    key: (m) => `${Number(m[1])}-${Number(m[2])}-${Number(m[3])}`,
  },
  {
    kind: 'date',
    pattern: /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g,
    key: (m) => `${Number(m[1])}/${Number(m[2])}/${Number(m[3])}`,
  },
  {
    // Dots only with a four-digit year, so version numbers (1.2.3) stay numbers.
    kind: 'date',
    pattern: /\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g,
    key: (m) => `${Number(m[1])}/${Number(m[2])}/${Number(m[3])}`,
  },
  {
    kind: 'date',
    pattern: new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, 'gi'),
    key: (m) => [monthIndex(group(m, 1)), Number(m[2]), m[3]].filter(Boolean).join('-'),
  },
  {
    kind: 'date',
    pattern: new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?![a-z])(?:,?\\s+(\\d{4})\\b)?`,
      'gi',
    ),
    key: (m) => [monthIndex(group(m, 2)), Number(m[1]), m[3]].filter(Boolean).join('-'),
  },
  {
    kind: 'time',
    pattern: /\b(\d{1,2})(?::([0-5]\d))?\s?([ap])(?:m|\.m\.)(?![a-z])/gi,
    key: (m) => hours(group(m, 1), m[2], m[3]),
  },
  {
    kind: 'time',
    pattern: /\b([01]?\d|2[0-3]):([0-5]\d)\b/g,
    key: (m) => hours(group(m, 1), m[2], undefined),
  },
  {
    kind: 'percent',
    pattern: new RegExp(`(?<![\\w.])(${AMOUNT})\\s?(?:%|percent\\b|per cent\\b)`, 'gi'),
    key: (m) => `${amount(group(m, 1))}%`,
  },
  {
    kind: 'number',
    // Not part of a word or version: COVID-19, mp3, v1.2.
    pattern: new RegExp(`(?<![\\w.,])(?<![a-z]-)(${AMOUNT})(?:st|nd|rd|th)?(?![\\w])`, 'gi'),
    key: (m) => String(amount(group(m, 1))),
  },
];

/** Every fact in `text`, in rule order. */
export function extractFacts(text: string): Fact[] {
  const facts: Fact[] = [];
  let rest = text;
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    let next = rest;
    for (let m = rule.pattern.exec(rest); m; m = rule.pattern.exec(rest)) {
      const value = rule.trim ? m[0].replace(rule.trim, '') : m[0];
      m[0] = value;
      facts.push({ kind: rule.kind, value: value.trim(), key: `${rule.kind}:${rule.key(m)}` });
      // Blank the match out so later rules don't read it again ("$5" is not also "5").
      next = next.slice(0, m.index) + ' '.repeat(value.length) + next.slice(m.index + value.length);
    }
    rest = next;
  }
  return facts;
}

function byKey(facts: Fact[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const fact of facts) if (!map.has(fact.key)) map.set(fact.key, fact.value);
  return map;
}

/** Facts lost or changed between your text and the rewrite (RWR-05). */
export function compareFacts(source: string, output: string): FactDiff {
  const before = byKey(extractFacts(source));
  const after = byKey(extractFacts(output));
  return {
    missing: [...before].filter(([key]) => !after.has(key)).map(([, value]) => value),
    added: [...after].filter(([key]) => !before.has(key)).map(([, value]) => value),
  };
}
