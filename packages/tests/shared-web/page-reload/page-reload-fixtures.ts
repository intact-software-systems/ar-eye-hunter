import type { BrowserPageReload } from '@shared-web/browser/page-reload/browser-page-reload.ts';
import {
    startPageReloadAtSafePoint,
    type PageReloadAtSafePoint
} from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import type {
    RallarPageReloadFacade,
    RallarPageReloadListener,
    RallarPageReloadSignal
} from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';

/** A page whose reload state hears every build and storage event and never signals. */
export const QUIET_PAGE_RELOAD: BrowserPageReload.Port = {
    facade: { state: () => ({ stale: null }), onSignal: () => () => {} },
    serverBuildSink: () => {},
    storageSink: () => {}
};

export const SERVER_BUILD_NEWER: RallarPageReloadSignal = {
    reason: 'server-build-newer',
    pageBuild: { id: 'a'.repeat(40), committedAtEpochMs: 1_000 },
    serverBuild: { id: 'b'.repeat(40), committedAtEpochMs: 2_000 }
};

/** A page reload facade the test signals by hand: a signal reaches every listener subscribed then and stays stale. */
export interface SignallingPageReload extends RallarPageReloadFacade {
    signal(signal?: RallarPageReloadSignal): void;
}

export function createSignallingPageReload(): SignallingPageReload {
    const listeners = new Set<RallarPageReloadListener>();
    let stale: RallarPageReloadSignal | null = null;
    return {
        state: () => ({ stale }),
        onSignal: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        signal: (signal = SERVER_BUILD_NEWER) => {
            stale = signal;
            for (const listener of [...listeners]) {
                void listener(signal);
            }
        }
    };
}

/** An app's reload at its safe point on a page that is never signalled, in the given tab or a fresh one. */
export function startQuietPageReloadAtSafePoint(
    tabStorage: PageReloadAtSafePoint.Input['tabStorage'] = createTabStorage()
): PageReloadAtSafePoint {
    return startPageReloadAtSafePoint({ pageReload: QUIET_PAGE_RELOAD.facade, reload: () => {}, tabStorage });
}

/** One browser tab's sessionStorage, which survives a reload of the page in it. */
export function createTabStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & {
    readonly items: Map<string, string>;
} {
    const items = new Map<string, string>();
    return {
        items,
        getItem: (key) => items.get(key) ?? null,
        setItem: (key, value) => {
            items.set(key, value);
        },
        removeItem: (key) => {
            items.delete(key);
        }
    };
}

/** A tab whose sessionStorage the browser denies, as in a sandboxed frame or with site data blocked. */
export const REFUSING_TAB_STORAGE: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem: () => {
        throw new DOMException('denied', 'SecurityError');
    },
    setItem: () => {
        throw new DOMException('denied', 'SecurityError');
    },
    removeItem: () => {
        throw new DOMException('denied', 'SecurityError');
    }
};
