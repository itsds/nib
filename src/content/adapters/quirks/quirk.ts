import type { Strategy } from '../../apply';
import type { ExtractOptions } from '../../textmodel/extract';

/**
 * What Nib knows about one editor or site (docs/PLAN.md task 2.9 and
 * section 4, "Editor technology to expect"). A quirk is matched from the DOM
 * of the editing host, and from the address for a site whose editor has no
 * signature of its own. It reads nothing else and sends nothing.
 */
export interface Quirk {
  /** Short name, for diagnostics and the debug overlay. */
  name: string;
  /** True for this editing host. DOM checks only: no layout reads. */
  matches(host: HTMLElement): boolean;
  /** Extra parts to skip or treat as one character (TXT-12, TXT-13, FLD-16). */
  extract?: ExtractOptions;
  /**
   * Apply strategies, best first, for an edit inside one line (task 2.11).
   * Without it the Applier's default chain is used.
   */
  strategies?: readonly Strategy[];
}

/** The host's address, for site quirks. */
export function hostnameOf(host: HTMLElement): string {
  return host.ownerDocument.location?.hostname ?? '';
}
