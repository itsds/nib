import { z } from 'zod';

/**
 * Nib's zod: import `z` from here, never from 'zod' (ESLint enforces it), so
 * this runs before any schema is built.
 *
 * Building an object schema makes zod probe whether `new Function('')` works,
 * to compile faster parsers. Extension pages forbid eval, so the probe always
 * fails, and Firefox reports each refused probe as a CSP error from Nib
 * (FFX-14). `jitless` skips the probe; parsing gives the same results without
 * eval, as it already did under the extension's policy.
 */
z.config({ jitless: true });

export { z };
