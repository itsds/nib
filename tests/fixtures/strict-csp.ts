/**
 * A page like Gmail or GitHub (PRV-07): tests/e2e/sites.ts serves it with a
 * strict Content Security Policy and `require-trusted-types-for 'script'`,
 * so any string written to an HTML sink throws. The page itself only counts
 * policy violations, so the tests can check Nib caused none.
 */
const violations: string[] = [];
document.addEventListener('securitypolicyviolation', (event) => {
  violations.push(`${event.effectiveDirective}: ${event.blockedURI || event.sample}`);
});
Object.assign(window, { cspViolations: violations });
