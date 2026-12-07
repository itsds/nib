/** Small runtime type guards shared by every context. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A web origin such as `https://mail.google.com` or `http://localhost:5173`. */
export const ORIGIN_RE = /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i;

export function isOrigin(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 253 && ORIGIN_RE.test(value);
}

/** Model IDs are settings (LLM-09), e.g. `claude-haiku-5-5`. No spaces, no text. */
export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,99}$/;
