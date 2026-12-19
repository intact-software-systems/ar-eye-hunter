import { useEffect } from 'react';

import type { PageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';

/**
 * States the app's safe point to the page's reload at each change of `safe` (D1116 Q6); nothing while the page's reload
 * has not started.
 */
export function usePageReloadAtSafePoint(pageReload: PageReloadAtSafePoint | undefined, safe: boolean): void {
    useEffect(() => pageReload?.reloadIfSafe(safe), [pageReload, safe]);
}
