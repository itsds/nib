/**
 * Strings only the developer debug overlay has (src/debug, task 2.12): its
 * storage key, the test IDs on its elements and the popup switch's label.
 * scripts/verify-build.mjs fails a production build that contains any of
 * them; tests/unit/debug/debug.test.ts keeps them in step with the code.
 */
export const DEBUG_MARKERS = ['nib.debug.', 'nib-debug', 'nib-popup-debug', 'Debug overlay'];
