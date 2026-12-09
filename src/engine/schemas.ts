import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from '../shared/zod';
import { type Issue, issueSchema } from '../shared/messages';

/**
 * The live check's output (docs/PLAN.md section 3.7, D-07). One zod schema is
 * both the JSON schema sent as `output_config.format` (through the SDK's
 * `zodOutputFormat`, as the claude-api skill shows) and the validator for the
 * answer. It stays inside the subset structured outputs support: no counts or
 * lengths. Those are enforced afterwards by the issue pipeline
 * (core/issues.ts): at most 15 issues per paragraph, a short explanation.
 */
export const checkOutputSchema = z.object({ issues: z.array(issueSchema) });
export type CheckOutput = z.infer<typeof checkOutputSchema>;

export const CHECK_OUTPUT_FORMAT = zodOutputFormat(checkOutputSchema);

/**
 * Parse the model's answer. Structured outputs make invalid JSON unlikely,
 * not impossible (LLM-07): anything that doesn't parse and validate gives
 * null, never a throw.
 */
export function parseCheckOutput(text: string): Issue[] | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = checkOutputSchema.safeParse(json);
  return parsed.success ? parsed.data.issues : null;
}
