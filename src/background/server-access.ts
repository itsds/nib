import type { Logger } from '../shared/log';
import { accessNeeded, serverAccess } from '../shared/server-access';
import type { Settings } from '../shared/settings';
import type { PermissionsApi } from './sites';

export { accessNeeded, serverAccess } from '../shared/server-access';

/**
 * LTE-08: after a settings change, give back the access the old LanguageTool
 * server had, unless the new settings still need it (the same host, or an
 * enabled site there). Returns the pattern given back, or null. The log
 * holds whether it worked, never the address (LTE-20).
 */
export async function releaseServerAccess(
  previous: Settings | null,
  next: Settings,
  permissions: Pick<PermissionsApi, 'remove'>,
  log: Logger,
): Promise<string | null> {
  const before = previous ? serverAccess(previous) : null;
  if (!before || accessNeeded(next, before)) return null;
  const removed = await permissions.remove({ origins: [before] }).catch(() => false);
  log.info('diag', { kind: 'languagetool.access.released', ok: removed });
  return removed ? before : null;
}
