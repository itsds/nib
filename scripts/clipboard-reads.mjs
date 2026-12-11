/**
 * Clipboard reads, in any bundle (PLAN 3.10 rule 13, CLP-16): the async
 * Clipboard API's read and readText, and the old execCommand('paste').
 * Writing (writeText, execCommand('copy')) stays: that is Copy.
 * scripts/verify-build.mjs fails a build that has any of them;
 * tests/unit/lint/security-rules.test.ts checks what they find.
 */
export const CLIPBOARD_READS = [
  ['readText', /\.readText\b/],
  ['clipboard.read', /\bclipboard\s*\.\s*read\b/],
  ["execCommand('paste')", /execCommand\(\s*["'`]paste["'`]/],
];
