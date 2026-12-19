import { startDefaultPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

/**
 * The page's one reload at a safe point, subscribed when the workshop first loads: before its seat connects, since a
 * signal is not stated again to a later subscriber, and once however often the player retries the entry.
 */
export const workshopPageReload = startDefaultPageReloadAtSafePoint(rallar.pageReload);
