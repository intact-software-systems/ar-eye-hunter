import { useEffect, useState } from 'react';

import {
    startDefaultPageReloadAtSafePoint,
    type PageReloadAtSafePoint
} from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';

import { loadBrowserRallarFacade } from '../legacy/rallar/load-browser-rallar-facade.ts';

/**
 * Subscribes the page's own Rallar facade to its reload signal once it loads, before an operator tool can connect it,
 * and states the page's safe point at each change. A page that runs no browser provider loads no facade.
 */
export function useOperatorPageReload(enabled: boolean, safe: boolean): void {
    const [pageReload, setPageReload] = useState<PageReloadAtSafePoint>();
    useEffect(() => {
        if (!enabled) {
            return;
        }
        let cancelled = false;
        let started: PageReloadAtSafePoint | undefined;
        void loadBrowserRallarFacade()
            .then((facade) => {
                if (!cancelled) {
                    started = startDefaultPageReloadAtSafePoint(facade.pageReload);
                    setPageReload(started);
                }
            })
            .catch(() => {
                // The sign-in effect reports a facade that cannot load.
            });
        return () => {
            cancelled = true;
            started?.stop();
        };
    }, [enabled]);
    useEffect(() => pageReload?.reloadIfSafe(safe), [pageReload, safe]);
}
