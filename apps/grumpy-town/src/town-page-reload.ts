import { startDefaultPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

/**
 * The page's one reload at a safe point, subscribed when the first online module loads: before the lobby or a guest
 * invitation connects, since a signal is not stated again to a later subscriber.
 */
export const townPageReload = startDefaultPageReloadAtSafePoint(rallar.pageReload);
