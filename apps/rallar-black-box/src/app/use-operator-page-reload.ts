import { useEffect, useState } from 'react';

import { usePageReloadAtSafePoint } from '@shared-react/page-reload/use-page-reload-at-safe-point.ts';
import {
    startDefaultPageReloadAtSafePoint,
    type PageReloadAtSafePoint
} from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';

import { loadBrowserRallarFacade } from '../legacy/rallar/load-browser-rallar-facade.ts';

export interface OperatorPageReloadInput {
    /** The page runs the browser Rallar provider; any other loads no facade. */
    readonly enabled: boolean;
    /** The operator page's safe point, `isOperatorReloadSafePoint`. */
    readonly safe: boolean;
}

/**
 * Subscribes the page's own Rallar facade to its reload signal once it loads, and states the page's safe point at each
 * change.
 */
export function useOperatorPageReload(input: OperatorPageReloadInput): void {
    const { enabled, safe } = input;
    const [pageReload, setPageReload] = useState<PageReloadAtSafePoint>();
    useEffect(() => {
        if (!enabled) {
            return;
        }
        let cancelled = false;
        let started: PageReloadAtSafePoint | undefined;
        // Assumes no tool connects the facade as it mounts: a child's effect runs before this one, so such a connect could
        // signal before this subscription.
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
    usePageReloadAtSafePoint(pageReload, safe);
}
