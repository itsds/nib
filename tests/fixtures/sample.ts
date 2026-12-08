/**
 * The text every editor fixture starts with (docs/TESTING.md section 4,
 * Phase 2: "extract → anchor → apply round trip on every fixture"): a
 * mistake, an emoji, a repeated word, a no-break space, a mention and a
 * right-to-left line. Tests import it too, so expectations never drift.
 */
export const SAMPLE = {
  /** A mistake, an emoji and a repeated word. */
  first: 'i has a apple 🙂 and the the cat.',
  /** A no-break space between a number and its unit. */
  second: 'Their going to the park at 5\u00a0pm.',
  /** A paragraph with a mention: text, the chip, text. */
  mention: { before: 'ping ', name: '@sam', after: ' about teh plan.' },
  /** Right-to-left text with an English tail. */
  rtl: 'שלום עולם is hello world.',
} as const;

/** The paragraphs as plain lines, with the mention written as text. */
export const SAMPLE_LINES = [
  SAMPLE.first,
  SAMPLE.second,
  `${SAMPLE.mention.before}${SAMPLE.mention.name}${SAMPLE.mention.after}`,
  SAMPLE.rtl,
] as const;
