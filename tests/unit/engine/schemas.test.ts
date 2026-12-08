import { describe, expect, it } from 'vitest';
import { CHECK_OUTPUT_FORMAT, parseCheckOutput } from '../../../src/engine/schemas';

const ISSUE = {
  paragraph_id: 'p1',
  original: 'teh',
  replacements: ['the'],
  context_before: '',
  context_after: 'cat',
  category: 'spelling',
  explanation: 'Misspelt word.',
  confidence: 'high',
};

describe('check output schema', () => {
  it('is the JSON schema of PLAN 3.7, inside the structured-outputs subset', () => {
    expect(CHECK_OUTPUT_FORMAT.type).toBe('json_schema');
    const schema = CHECK_OUTPUT_FORMAT.schema as {
      additionalProperties: boolean;
      required: string[];
      properties: { issues: { items: Record<string, unknown> } };
    };
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(['issues']);
    const item = schema.properties.issues.items as {
      additionalProperties: boolean;
      required: string[];
      properties: Record<string, { enum?: string[] }>;
    };
    expect(item.additionalProperties).toBe(false);
    expect([...item.required].sort()).toEqual(Object.keys(ISSUE).sort());
    expect(item.properties.category?.enum).toEqual([
      'spelling',
      'grammar',
      'punctuation',
      'word_choice',
      'clarity',
      'tone',
    ]);
    expect(item.properties.confidence?.enum).toEqual(['high', 'medium']);
    // Counts and lengths are enforced by Nib, not sent: they are outside the subset.
    const text = JSON.stringify(schema);
    for (const word of ['maxItems', 'minItems', 'maxLength', 'minLength']) {
      expect(text).not.toContain(word);
    }
  });

  it('parses a valid answer', () => {
    expect(parseCheckOutput(JSON.stringify({ issues: [ISSUE] }))).toEqual([ISSUE]);
    expect(parseCheckOutput('{"issues": []}')).toEqual([]);
  });

  it('LLM-07: anything else is null, never a throw', () => {
    for (const text of [
      '',
      'not json',
      '{"issues": [',
      'null',
      '{"issues": null}',
      JSON.stringify({ issues: [{ ...ISSUE, category: 'style' }] }),
      JSON.stringify({ issues: [{ ...ISSUE, replacements: 'the' }] }),
    ]) {
      expect(parseCheckOutput(text), text).toBeNull();
    }
  });
});
