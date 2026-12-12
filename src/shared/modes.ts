/** The rewrite modes (docs/PLAN.md section 3.7), shared by the panel, the background and the desktop helper (Phase 6b). */
export const REWRITE_MODES = [
  'fix',
  'polish',
  'professional',
  'friendly',
  'concise',
  'simplify',
  'custom',
] as const;
export type RewriteMode = (typeof REWRITE_MODES)[number];

/** What each mode is called, in the panel and in the desktop helper's menu (Phase 6b). */
export const MODE_LABELS: Readonly<Record<RewriteMode, string>> = {
  fix: 'Fix only',
  polish: 'Polish',
  professional: 'Professional',
  friendly: 'Friendly',
  concise: 'Concise',
  simplify: 'Simplify',
  custom: 'Custom…',
};
